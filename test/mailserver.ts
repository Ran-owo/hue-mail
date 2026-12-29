import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { ImapFlow } from 'imapflow'
import { SMTPServer } from 'smtp-server'

export const PASSWORD = 'test-pass'

export interface SentMail { from: string; to: string[]; raw: string }

export interface MailServer {
  imapPort: number
  smtpPort: number
  sent: SentMail[]
  /** 直接操作服务器，模拟另一个客户端 */
  other(user: string): Promise<ImapFlow>
  stopImap(): Promise<void>
  startImap(): Promise<void>
  close(): Promise<void>
}

const waitPort = async (port: number) => {
  for (let i = 0; i < 100; i++) {
    const ok = await new Promise<boolean>((r) => {
      const s = connect(port, '127.0.0.1', () => { s.destroy(); r(true) })
      s.on('error', () => r(false))
    })
    if (ok) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`port ${port} did not open`)
}

// 能力集与文件夹名对齐 imap.exmail.qq.com
const config = (dir: string, port: number, user: string, group: string) => `
dovecot_config_version = 2.4.0
dovecot_storage_version = 2.4.0
base_dir = ${dir}/run
state_dir = ${dir}/state
log_path = ${dir}/dovecot.log
protocols = imap
listen = 127.0.0.1
ssl = no
auth_allow_cleartext = yes
auth_mechanisms = plain login
default_internal_user = ${user}
default_internal_group = ${group}
default_login_user = ${user}
mail_driver = maildir
mail_home = ${dir}/home/%{user}
mail_path = ~/Maildir
mailbox_list_layout = fs
mail_uid = ${user}
mail_gid = ${group}
first_valid_uid = 1
first_valid_gid = 1
imap_capability = IMAP4rev1 MOVE IDLE UIDPLUS NAMESPACE CHILDREN ID AUTH=PLAIN AUTH=LOGIN
passdb static {
  password = ${PASSWORD}
}
userdb static {
}
namespace inbox {
  inbox = yes
  separator = /
  mailbox "Sent Messages" {
    auto = subscribe
  }
  mailbox Drafts {
    auto = subscribe
  }
  mailbox "Deleted Messages" {
    auto = subscribe
  }
  mailbox Junk {
    auto = subscribe
  }
}
service imap-login {
  chroot =
  inet_listener imap {
    port = ${port}
  }
}
service anvil {
  chroot =
}
service stats {
  chroot =
}
`

export async function startMailServer(imapPort = 11143, smtpPort = 11587): Promise<MailServer> {
  const dir = mkdtempSync(join(tmpdir(), 'huemail-'))
  chmodSync(dir, 0o755)
  for (const d of ['run', 'state', 'home']) mkdirSync(join(dir, d))
  const { username } = userInfo()
  const group = execFileSync('id', ['-gn'], { encoding: 'utf8' }).trim()
  writeFileSync(join(dir, 'dovecot.conf'), config(dir, imapPort, username, group))
  let proc: ChildProcess
  const startImap = async () => {
    proc = spawn('/usr/sbin/dovecot', ['-F', '-c', join(dir, 'dovecot.conf')], { stdio: 'inherit' })
    await waitPort(imapPort)
  }
  const stopImap = () => new Promise<void>((r) => { proc.once('exit', () => r()); proc.kill('SIGTERM') })
  await startImap()

  const sent: SentMail[] = []
  const other = async (user: string) => {
    const c = new ImapFlow({ host: '127.0.0.1', port: imapPort, secure: false, auth: { user, pass: PASSWORD }, logger: false })
    c.on('error', () => {})
    await c.connect()
    return c
  }
  const smtp = new SMTPServer({
    authOptional: false, allowInsecureAuth: true, disabledCommands: ['STARTTLS'],
    logger: false,
    onAuth: (auth, _s, cb) => (auth.password === PASSWORD ? cb(null, { user: auth.username }) : cb(new Error('535 Login fail'))),
    onRcptTo: (a, _s, cb) => (a.address.startsWith('nobody@') ? cb(Object.assign(new Error('mailbox not found'), { responseCode: 550 })) : cb()),
    onData: (stream, session, cb) => {
      const chunks: Buffer[] = []
      stream.on('data', (c: Buffer) => chunks.push(c))
      stream.on('end', () => {
        const from = session.envelope.mailFrom
        const raw = Buffer.concat(chunks)
        const to = session.envelope.rcptTo.map((r) => r.address)
        sent.push({ from: from ? from.address : '', to, raw: raw.toString('utf8') })
        void Promise.all(to.filter((t) => t.endsWith('@example.com')).map(async (t) => {
          const c = await other(t)
          await c.append('INBOX', raw)
          await c.logout()
        })).then(() => cb(), cb)
      })
    },
  })
  await new Promise<void>((r) => smtp.listen(smtpPort, '127.0.0.1', r))

  return {
    imapPort, smtpPort, sent, other, startImap, stopImap,
    async close() {
      await new Promise<void>((r) => smtp.close(() => r()))
      await stopImap()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
