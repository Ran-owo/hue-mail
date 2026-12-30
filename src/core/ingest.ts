import type { Address, Attachment, Role } from '../shared/types.ts'
import type { Db } from './db.ts'
import { baseSubject, isReplySubject, makeSnippet, type BodyPart } from './mime.ts'

export interface IncomingMessage {
  uid: number
  msgid: string
  refs: string[]
  subject: string
  from: Address
  to: Address[]
  cc: Address[]
  bcc: Address[]
  replyTo: Address[]
  date: number
  seen: boolean
  flagged: boolean
  attachments: Attachment[]
  bodies: BodyPart[]
  unsubscribe: string | null
}

const DAY = 86_400_000

function resolveThread(db: Db, accountId: number, m: IncomingMessage): number {
  const ids = [m.msgid, ...m.refs]
  const marks = ids.map(() => '?').join(',')
  const found = db.all<{ thread_id: number }>(
    `SELECT DISTINCT thread_id FROM thread_ids WHERE account_id = ? AND msgid IN (${marks}) ORDER BY thread_id`,
    accountId, ...ids,
  ).map((r) => r.thread_id)

  let thread = found[0]
  for (const other of found.slice(1)) {
    db.run('UPDATE messages SET thread_id = ? WHERE account_id = ? AND thread_id = ?', thread, accountId, other)
    db.run('UPDATE thread_ids SET thread_id = ? WHERE account_id = ? AND thread_id = ?', thread, accountId, other)
    db.run('UPDATE research_todos SET thread_id = ? WHERE account_id = ? AND thread_id = ?', thread, accountId, other)
    db.run('UPDATE OR IGNORE research_project_threads SET thread_id = ? WHERE account_id = ? AND thread_id = ?', thread, accountId, other)
    db.run('DELETE FROM research_project_threads WHERE account_id = ? AND thread_id = ?', accountId, other)
  }
  // 部分客户端回复时不带 References，用主题兜底
  if (thread === undefined && m.refs.length === 0 && isReplySubject(m.subject)) {
    const base = baseSubject(m.subject)
    if (base) {
      thread = db.all<{ thread_id: number; subject: string }>(
        `SELECT thread_id, subject FROM messages WHERE account_id = ? AND subject LIKE '%' || ? AND date BETWEEN ? AND ?
         ORDER BY date DESC LIMIT 20`,
        accountId, base, m.date - 60 * DAY, m.date + DAY,
      ).find((r) => baseSubject(r.subject) === base)?.thread_id as number
    }
  }
  thread ??= db.get<{ n: number }>('SELECT COALESCE(MAX(thread_id), 0) + 1 AS n FROM thread_ids')!.n
  for (const id of ids) {
    db.run('INSERT OR IGNORE INTO thread_ids (account_id, msgid, thread_id) VALUES (?, ?, ?)', accountId, id, thread)
  }
  return thread
}

const people = (m: { from: Address; to: Address[]; cc: Address[] }) =>
  [m.from, ...m.to, ...m.cc].map((a) => `${a.name} ${a.addr}`).join(' ')

export function indexMessage(db: Db, id: number): void {
  const r = db.get<{ subject: string; from_name: string; from_addr: string; to_json: string; cc_json: string; plain: string }>(
    'SELECT subject, from_name, from_addr, to_json, cc_json, plain FROM messages WHERE id = ?', id,
  )!
  const names = people({ from: { name: r.from_name, addr: r.from_addr }, to: JSON.parse(r.to_json), cc: JSON.parse(r.cc_json) })
  db.run('DELETE FROM fts WHERE rowid = ?', id)
  db.run('INSERT INTO fts (rowid, subject, people, body) VALUES (?, ?, ?, ?)', id, r.subject, names, r.plain)
}

function learnContacts(db: Db, accountId: number, list: Address[], weight: number): void {
  for (const a of list) {
    if (!a.addr.includes('@')) continue
    db.run(
      `INSERT INTO contacts (account_id, addr, name, weight) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET weight = weight + excluded.weight,
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE name END`,
      accountId, a.addr.toLowerCase(), a.name, weight,
    )
  }
}

/** 返回新插入的本地 id；如果是本机刚移动/发送的邮件被服务器确认，则返回 null。 */
export function ingest(db: Db, accountId: number, folder: { id: number; role: Role | null }, m: IncomingMessage): number | null {
  const pending = db.get<{ id: number }>(
    'SELECT id FROM messages WHERE srv_folder = ? AND srv_uid IS NULL AND msgid = ? LIMIT 1', folder.id, m.msgid,
  )
  if (pending) {
    db.run('UPDATE messages SET srv_uid = ?, srv_seen = ?, srv_flagged = ? WHERE id = ?',
      m.uid, Number(m.seen), Number(m.flagged), pending.id)
    return null
  }
  const thread = resolveThread(db, accountId, m)
  const hasAtt = m.attachments.some((a) => !a.inline)
  const { id } = db.run(
    `INSERT INTO messages (account_id, thread_id, folder_id, seen, flagged, srv_folder, srv_uid, srv_seen, srv_flagged,
       msgid, refs, subject, from_name, from_addr, to_json, cc_json, bcc_json, reply_json, date, sort_date,
       attachments, has_att, parts, body_state, unsubscribe)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    accountId, thread, folder.id, Number(m.seen), Number(m.flagged), folder.id, m.uid, Number(m.seen), Number(m.flagged),
    m.msgid, JSON.stringify(m.refs), m.subject, m.from.name, m.from.addr.toLowerCase(),
    JSON.stringify(m.to), JSON.stringify(m.cc), JSON.stringify(m.bcc), JSON.stringify(m.replyTo),
    m.date, m.date, JSON.stringify(m.attachments), Number(hasAtt), JSON.stringify(m.bodies),
    m.bodies.length === 0 ? 1 : 0, m.unsubscribe,
  )
  indexMessage(db, id)
  if (folder.role === 'sent') learnContacts(db, accountId, [...m.to, ...m.cc], 10)
  else if (folder.role !== 'junk' && folder.role !== 'trash') learnContacts(db, accountId, [m.from], 1)
  return id
}

export function storeBody(db: Db, id: number, html: string | null, plain: string): void {
  db.tx(() => {
    db.run('UPDATE messages SET html = ?, plain = ?, snippet = ?, body_state = 1 WHERE id = ?', html, plain, makeSnippet(plain), id)
    indexMessage(db, id)
  })
}

export function purgeMessage(db: Db, id: number): void {
  db.run('DELETE FROM fts WHERE rowid = ?', id)
  db.run('DELETE FROM messages WHERE id = ?', id)
}
