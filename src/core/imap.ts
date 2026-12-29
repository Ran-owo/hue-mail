import { ImapFlow, type FetchMessageObject, type ListResponse } from 'imapflow'
import type { Address, Role, ServerConfig } from '../shared/types.ts'
import type { IncomingMessage } from './ingest.ts'
import { decodeText, decodeTransfer, htmlToText, messageIds, parseHeaders, readStructure, unflow, type BodyPart } from './mime.ts'

export interface Credentials extends ServerConfig {
  email: string
  password: string
  accessToken?: string
}

/** 除本机回环地址外一律要求加密连接，避免密码明文传输。 */
export const mustEncrypt = (host: string): boolean => host !== '127.0.0.1' && host !== 'localhost'

export function createClient(c: Credentials): ImapFlow {
  const client = new ImapFlow({
    host: c.imapHost, port: c.imapPort, secure: c.imapSecure,
    ...(!c.imapSecure && mustEncrypt(c.imapHost) ? { doSTARTTLS: true } : {}),
    auth: c.accessToken ? { user: c.email, accessToken: c.accessToken } : { user: c.email, pass: c.password },
    clientInfo: { name: 'Hue Mail', version: '1.4.1', vendor: 'Hue Mail' },
    logger: false, maxIdleTime: 4 * 60_000, autoIdleDelay: 500,
  })
  // 断线时 close 事件会随后触发，重连逻辑统一放在那里
  client.on('error', () => {})
  return client
}

const byFlag: Record<string, Role> = {
  '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Junk': 'junk', '\\Trash': 'trash', '\\Archive': 'archive',
}

export function folderRole(f: ListResponse): Role | null {
  if (f.path.toUpperCase() === 'INBOX') return 'inbox'
  return (f.specialUse && byFlag[f.specialUse]) || null
}

const headerQuery = {
  uid: true, flags: true, envelope: true, internalDate: true, bodyStructure: true,
  headers: ['references', 'in-reply-to', 'list-unsubscribe'],
}

const addresses = (list: { name?: string; address?: string }[] | undefined): Address[] =>
  (list ?? []).filter((a) => a.address).map((a) => ({ name: (a.name ?? '').trim(), addr: a.address! }))

function toIncoming(m: FetchMessageObject, folderPath: string): IncomingMessage {
  const env = m.envelope ?? {}
  const headers = parseHeaders(m.headers)
  const inReplyTo = messageIds(headers.get('in-reply-to') ?? env.inReplyTo)
  const refs = [...new Set([...messageIds(headers.get('references')), ...inReplyTo])]
  const { bodies, attachments } = readStructure(m.bodyStructure)
  const received = m.internalDate ? new Date(m.internalDate).getTime() : Date.now()
  const sent = env.date ? new Date(env.date).getTime() : NaN
  return {
    uid: m.uid,
    msgid: env.messageId?.trim() || `<${folderPath}.${m.uid}.${received}@no-id>`,
    refs, subject: env.subject ?? '', from: addresses(env.from)[0] ?? { name: '', addr: '' },
    to: addresses(env.to), cc: addresses(env.cc), bcc: addresses(env.bcc), replyTo: addresses(env.replyTo),
    // 发件方时钟可能错误，偏差超过一天时以服务器收到的时间为准
    date: Number.isNaN(sent) || Math.abs(sent - received) > 86_400_000 ? received : sent,
    seen: !!m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged'),
    attachments, bodies, unsubscribe: headers.get('list-unsubscribe') ?? null,
  }
}

export async function fetchHeaders(client: ImapFlow, path: string, uids: number[]): Promise<IncomingMessage[]> {
  const lock = await client.getMailboxLock(path)
  try {
    const list = await client.fetchAll(uids.join(','), headerQuery, { uid: true })
    return list.map((m) => toIncoming(m, path))
  } finally {
    lock.release()
  }
}

export interface Body {
  html: string | null
  plain: string
}

export function decodeBody(parts: BodyPart[], data: Map<string, Buffer>): Body {
  const html: string[] = []
  const plain: string[] = []
  const mixed = parts.some((p) => p.kind === 'html')
  for (const p of parts) {
    const raw = data.get(p.part)
    if (!raw) throw new Error('服务器没有返回邮件正文，请稍后重试')
    let text = decodeText(decodeTransfer(raw, p.encoding), p.charset)
    if (p.kind === 'plain' && p.flowed) text = unflow(text)
    if (p.kind === 'html') {
      html.push(text)
      plain.push(htmlToText(text))
    } else {
      plain.push(text.trim())
      if (mixed) html.push(`<div style="white-space:pre-wrap">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>`)
    }
  }
  return { html: html.length ? html.join('<br>') : null, plain: plain.join('\n\n') }
}

export async function fetchBodies(client: ImapFlow, path: string, items: { uid: number; parts: BodyPart[] }[]): Promise<Map<number, Body>> {
  const groups = new Map<string, typeof items>()
  for (const i of items) {
    const key = i.parts.map((p) => p.part).join(',')
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  const out = new Map<number, Body>()
  const lock = await client.getMailboxLock(path)
  try {
    for (const [key, group] of groups) {
      const found = await client.fetchAll(group.map((g) => g.uid).join(','), { uid: true, bodyParts: key.split(',') }, { uid: true })
      for (const m of found) {
        const item = group.find((g) => g.uid === m.uid)
        if (item && m.bodyParts) out.set(m.uid, decodeBody(item.parts, m.bodyParts))
      }
    }
  } finally {
    lock.release()
  }
  return out
}

export async function fetchPart(client: ImapFlow, path: string, uid: number, part: string, encoding: string): Promise<Buffer> {
  const lock = await client.getMailboxLock(path)
  try {
    const m = await client.fetchOne(String(uid), { uid: true, bodyParts: [part] }, { uid: true })
    const data = m && m.bodyParts?.get(part)
    if (!data) throw new Error('附件已不在服务器上')
    return decodeTransfer(data, encoding)
  } finally {
    lock.release()
  }
}

export async function fetchSource(client: ImapFlow, path: string, uid: number): Promise<Buffer> {
  const lock = await client.getMailboxLock(path)
  try {
    const m = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true })
    if (!m || !m.source) throw new Error('邮件已不在服务器上')
    return m.source
  } finally {
    lock.release()
  }
}

interface MailError extends Error {
  code?: string
  authenticationFailed?: boolean
  responseCode?: number
  response?: string
  responseText?: string
  command?: string
}

export const isAuthError = (e: unknown): boolean =>
  !!(e as MailError).authenticationFailed || (e as MailError).code === 'EAUTH' || (e as MailError).code === 'ELOCALCREDENTIALS'

export function explain(e: unknown): string {
  const err = e as MailError
  if (err.code === 'ELOCALCREDENTIALS') return err.message
  if (isAuthError(err)) {
    return '登录被服务器拒绝。请确认邮箱地址和密码；如果开启了安全登录，需要填写“客户端专用密码”。也可能是登录过于频繁，请稍后再试。'
  }
  switch (err.code) {
    case 'ENOTFOUND': case 'EAI_AGAIN': case 'EDNS':
      return '找不到邮件服务器，请检查网络连接或服务器地址。'
    case 'ECONNREFUSED': case 'ETIMEDOUT': case 'ESOCKET': case 'ECONNRESET': case 'CONNECT_TIMEOUT': case 'ENETUNREACH':
    case 'EHOSTUNREACH': case 'ECONNECTION': case 'NoConnection': case 'GREETING_TIMEOUT': case 'EConnectionClosed':
      return '连接不上邮件服务器，请检查网络、代理或防火墙设置。'
    case 'ERR_TLS_CERT_ALTNAME_INVALID': case 'CERT_HAS_EXPIRED': case 'DEPTH_ZERO_SELF_SIGNED_CERT': case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE': case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY': case 'ETLS':
      return '无法验证邮件服务器的安全连接，已停止连接。腾讯企业邮请使用 imap.exmail.qq.com 和 smtp.exmail.qq.com。'
  }
  return err.response || err.responseText || err.message
}
