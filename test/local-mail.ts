import { randomUUID } from 'node:crypto'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { text } from 'node:stream/consumers'
import { SMTPServer } from 'smtp-server'
import { parseHeaders } from '../src/core/mime.ts'

const host = '127.0.0.1'
const email = 'me@example.invalid'
const sentPath = 'Sent Messages'
export type CopyMode = 'none' | 'original' | 'rewrite'
interface Mail { id: string; subject: string; to: string; date: Date; body?: string; file?: Buffer }

// 只构造测试用的两种 FETCH 应答：收件箱为纯文本（可带一个附件），已发送只取信封。
function fetchRow(m: Mail, uid: number, query: string): string {
  const fields = [`UID ${uid}`]
  const incoming = m.body !== undefined
  if (query.includes('FLAGS')) fields.push(`FLAGS (${incoming ? '' : '\\Seen'})`)
  if (query.includes('INTERNALDATE')) {
    const utc = m.date.toUTCString()
    fields.push(`INTERNALDATE "${utc.slice(5, 16).replaceAll(' ', '-')} ${utc.slice(17, 25)} +0000"`)
  }
  if (query.includes('ENVELOPE')) {
    // 样本的 To 只有一个不带显示名的地址。
    const address = (addr: string) => `((NIL NIL "${addr.replace('@', '" "')}"))`
    const from = incoming ? 'office@example.invalid' : email
    fields.push(`ENVELOPE (NIL "${m.subject}" ${address(from)} NIL NIL ${address(m.to)} NIL NIL NIL "${m.id}")`)
  }
  if (query.includes('BODYSTRUCTURE')) {
    let structure = incoming ? `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${Buffer.byteLength(m.body!)} 1)` : 'NIL'
    if (m.file) {
      const file = `("APPLICATION" "PDF" NIL NIL NIL "BASE64" ${m.file.toString('base64').length} NIL ("ATTACHMENT" ("FILENAME" "notice.pdf")))`
      structure = `(${structure} ${file} "MIXED")`
    }
    fields.push(`BODYSTRUCTURE ${structure}`)
  }
  const part = query.match(/BODY\.PEEK\[(\d+)\]/)?.[1]
  if (part) {
    const data = part === '1' ? m.body : part === '2' ? m.file?.toString('base64') : undefined
    if (data !== undefined) fields.push(`BODY[${part}] {${Buffer.byteLength(data)}}\r\n${data}`)
  }
  return `* ${uid} FETCH (${fields.join(' ')})`
}

/** 仅支持测试实际使用的 IMAP 对话。每次独立监听回环随机端口，不投递到外部。 */
export async function startLocalMail(mode: CopyMode = 'none') {
  const password = randomUUID()
  const inbox: Mail[] = []
  const sent: Mail[] = []
  const delivered: { to: string[]; raw: string }[] = []
  const appended: string[] = []
  const sockets = new Set<Socket>()
  const watchers = new Set<Socket>()

  // 从实际 SMTP / APPEND 原文提取信头（长 Message-ID 可能折行）。
  // 模拟服务器代存后不主动推送已发送计数，下一次 SELECT / STATUS / NOOP 才可见。
  function save(raw: string, rewrite = false) {
    const headers = parseHeaders(Buffer.from(raw.split('\r\n\r\n', 1)[0]))
    const subject = headers.get('subject') ?? ''
    const id = rewrite ? '<server-copy@example.invalid>' : headers.get('message-id') ?? ''
    sent.push({ subject, id, to: headers.get('to') ?? '', date: new Date() })
  }

  const smtp = new SMTPServer({
    logger: false, disableReverseLookup: true, disabledCommands: ['STARTTLS'], allowInsecureAuth: true,
    onAuth(auth, _s, cb) {
      if (auth.username === email && auth.password === password) cb(null, { user: 'test' })
      else cb(new Error('认证失败'))
    },
    onData(stream, session, cb) {
      void text(stream).then((raw) => {
        delivered.push({ to: session.envelope.rcptTo.map((a) => a.address), raw })
        if (mode !== 'none') save(raw, mode === 'rewrite')
        cb()
      }, cb)
    },
  })

  const imap = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => { sockets.delete(socket); watchers.delete(socket) })
    socket.on('error', () => socket.destroy())
    const reply = (s: string) => socket.write(`${s}\r\n`)
    let selected = inbox
    let readOnly = false
    let idle = ''
    let loggedIn = false
    let literal: { tag: string; size: number } | undefined
    let buffer = Buffer.alloc(0)
    reply('* OK IMAP4rev1')
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      while (buffer.length) {
        if (literal) {
          if (buffer.length < literal.size + 2) return
          const raw = buffer.toString('utf8', 0, literal.size)
          buffer = buffer.subarray(literal.size + 2)
          appended.push(raw)
          save(raw)
          reply(`* ${sent.length} EXISTS\r\n${literal.tag} OK [APPENDUID 1 ${sent.length}] APPEND`)
          literal = undefined
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.toString('utf8', 0, end)
        buffer = buffer.subarray(end + 2)
        if (line === 'DONE' && idle) {
          watchers.delete(socket)
          reply(`${idle} OK IDLE`)
          idle = ''
          continue
        }
        const request = /^(\S+) ((?:UID )?[A-Z]+) ?(.*)$/.exec(line)
        if (!request) return socket.destroy()
        const [, tag, command, args] = request
        if (!loggedIn && !['CAPABILITY', 'LOGIN', 'LOGOUT'].includes(command)) return socket.destroy()
        const box = args.includes(sentPath) ? sent : inbox
        switch (command) {
          case 'CAPABILITY': reply('* CAPABILITY IMAP4rev1 NAMESPACE UIDPLUS IDLE'); break
          case 'LOGIN':
            loggedIn = args === `"${email}" "${password}"`
            if (!loggedIn) { reply(`${tag} NO [AUTHENTICATIONFAILED] LOGIN`); continue }
            break
          case 'LOGOUT': return socket.end(`* BYE LOGOUT\r\n${tag} OK LOGOUT\r\n`)
          case 'NAMESPACE': reply('* NAMESPACE (("" "/")) NIL NIL'); break
          case 'LIST': case 'LSUB':
            reply(`* ${command} () "/" "INBOX"`)
            if (!args.includes('INBOX')) reply(`* ${command} () "/" "${sentPath}"`)
            break
          case 'STATUS':
            reply(`* STATUS "${box === inbox ? 'INBOX' : sentPath}" (MESSAGES ${box.length} UIDNEXT ${box.length + 1} UIDVALIDITY 1 UNSEEN ${box === inbox ? box.length : 0})`)
            break
          case 'SELECT': case 'EXAMINE':
            selected = box
            readOnly = command === 'EXAMINE'
            reply(`* FLAGS (\\Seen)\r\n* ${box.length} EXISTS\r\n* OK [UIDVALIDITY 1] OK\r\n* OK [UIDNEXT ${box.length + 1}] OK`)
            reply(`${tag} OK [${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${command}`)
            continue
          case 'NOOP': reply(`* ${selected.length} EXISTS`); break
          case 'IDLE':
            idle = tag
            if (selected === inbox && readOnly) watchers.add(socket)
            reply('+ IDLE')
            continue
          case 'UID SEARCH': reply(`* SEARCH ${selected.map((_, i) => i + 1).join(' ')}`); break
          case 'UID FETCH': case 'FETCH': {
            // 样本只追加不删除，序号即 UID；引擎按单个编号、逗号列表或 n:* 请求。
            const range = args.split(' ')[0]
            selected.forEach((m, i) => {
              if (range.endsWith(':*') ? i + 1 >= parseInt(range) : range.split(',').includes(String(i + 1))) {
                reply(fetchRow(m, i + 1, args))
              }
            })
            break
          }
          case 'APPEND': {
            const match = args.match(/\{(\d+)\}$/)
            if (box !== sent || !match) return socket.destroy()
            literal = { tag, size: Number(match[1]) }
            reply('+ APPEND')
            continue
          }
          default: reply(`${tag} BAD ${command}`); continue
        }
        reply(`${tag} OK ${command}`)
      }
    })
  })

  async function close() {
    for (const socket of sockets) socket.destroy()
    await Promise.all([
      new Promise<void>((done) => imap.close(() => done())),
      new Promise<void>((done) => smtp.close(done)),
    ])
  }
  try {
    await new Promise<void>((done, fail) => imap.once('error', fail).listen(0, host, done))
    await new Promise<void>((done, fail) => smtp.once('error', fail).listen(0, host, done))
  } catch (e) {
    await close()
    throw e
  }
  return {
    account: {
      email, name: '测试', password,
      imapHost: host, imapPort: (imap.address() as AddressInfo).port, imapSecure: false,
      smtpHost: host, smtpPort: (smtp.server.address() as AddressInfo).port, smtpSecure: false,
    },
    delivered, appended, sent, close,
    get watching() { return watchers.size > 0 },
    receive(subject: string, body: string, file?: Buffer) {
      const encoded = `=?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`
      inbox.push({ id: `<in-${inbox.length + 1}@example.invalid>`, subject: encoded, to: email, body, file, date: new Date() })
      for (const socket of watchers) socket.write(`* ${inbox.length} EXISTS\r\n`)
    },
  }
}
