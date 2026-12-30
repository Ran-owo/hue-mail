import type { SQLInputValue } from 'node:sqlite'
import type {
  Action, ActionResult, Address, Attachment, Counts, Folder, Message, Role, ThreadItem, ThreadPage, ThreadQuery, View,
} from '../shared/types.ts'
import { school, reserved } from './folder-policy.ts'
import type { Db } from './db.ts'
import { parseSearch, type Condition } from './search.ts'

const roles = ['inbox', 'sent', 'drafts', 'junk', 'trash', 'archive']
const HOLD_MS = 6000

const inRoles = (...r: Role[]) => `m.folder_id IN (SELECT id FROM folders WHERE account_id = m.account_id AND role IN (${r.map((x) => `'${x}'`).join(',')}))`
const visible = `NOT ${inRoles('trash', 'junk', 'drafts')}`

function viewCondition(view: string, now: number): Condition {
  if (view === 'inbox') return { sql: `${inRoles('inbox')} AND (m.snooze_until IS NULL OR m.snooze_until <= ?)`, args: [now] }
  if (view === 'snoozed') return { sql: 'm.snooze_until > ?', args: [now] }
  if (view === 'starred') return { sql: `m.flagged = 1 AND ${visible}`, args: [] }
  if (view === 'all') return { sql: visible, args: [] }
  if (view.startsWith('folder:')) return { sql: 'm.folder_id = ?', args: [Number(view.slice(7))] }
  if (view === 'drafts') {
    // 本机草稿在 drafts 表里，这里排除它们上传到服务器的副本
    return { sql: `${inRoles('drafts')} AND NOT EXISTS (SELECT 1 FROM drafts d WHERE m.msgid LIKE '<hue-draft-' || d.id || '.%')`, args: [] }
  }
  if (roles.includes(view)) return { sql: inRoles(view as Role), args: [] }
  return { sql: '0', args: [] }
}

const filters = { all: '1', unread: 'm.seen = 0', starred: 'm.flagged = 1', attachment: 'm.has_att = 1' }

interface Row {
  id: number; account_id: number; thread_id: number; folder_id: number; seen: number; flagged: number
  msgid: string; refs: string; subject: string; from_name: string; from_addr: string
  to_json: string; cc_json: string; bcc_json: string; reply_json: string
  date: number; sort_date: number; snooze_until: number | null; snippet: string; attachments: string
  html: string | null; plain: string; body_state: number; unsubscribe: string | null
  role: Role | null; folder_name: string
}

const rowColumns = (body: boolean) => `m.id, m.account_id, m.thread_id, m.folder_id, m.seen, m.flagged, m.msgid, m.refs, m.subject,
  m.from_name, m.from_addr, m.to_json, m.cc_json, m.bcc_json, m.reply_json, m.date, m.sort_date, m.snooze_until, m.snippet,
  m.attachments, ${body ? 'm.html, m.plain,' : ''} m.body_state, m.unsubscribe, f.role, f.name AS folder_name`

export function toMessage(r: Row): Message {
  return {
    id: r.id, accountId: r.account_id, threadId: r.thread_id, folderId: r.folder_id, folderRole: r.role, folderName: r.folder_name,
    msgid: r.msgid, references: JSON.parse(r.refs), subject: r.subject,
    from: { name: r.from_name, addr: r.from_addr },
    to: JSON.parse(r.to_json), cc: JSON.parse(r.cc_json), bcc: JSON.parse(r.bcc_json), replyTo: JSON.parse(r.reply_json),
    date: r.date, seen: !!r.seen, flagged: !!r.flagged, snippet: r.snippet, attachments: JSON.parse(r.attachments),
    html: r.html, text: r.plain, bodyLoaded: r.body_state === 1, unsubscribe: r.unsubscribe,
  }
}

export function getMessage(db: Db, id: number): Message | null {
  const r = db.get<Row>(`SELECT ${rowColumns(true)} FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?`, id)
  return r ? toMessage(r) : null
}

/** 同一封邮件可能同时在“已发送”和“收件箱”（给自己抄送），只显示一份。 */
function dedupe(rows: Row[]): Row[] {
  const seen = new Map<string, Row>()
  for (const r of rows) {
    const prev = seen.get(r.msgid)
    if (!prev || (prev.role === 'sent' && r.role !== 'sent')) seen.set(r.msgid, r)
  }
  return [...seen.values()]
}

export function threadMessages(db: Db, threadId: number): Message[] {
  const rows = db.all<Row>(
    `SELECT ${rowColumns(true)} FROM messages m JOIN folders f ON f.id = m.folder_id
     WHERE m.thread_id = ? AND m.deleted = 0 AND f.role IS NOT 'drafts' ORDER BY m.date, m.id`, threadId)
  const live = rows.filter((r) => r.role !== 'trash')
  return dedupe(live.length ? live : rows).map(toMessage)
}

function summarize(db: Db, threadId: number, view: string, now: number): Omit<ThreadItem, 'date'> & { date: number } {
  const all = db.all<Row>(
    `SELECT ${rowColumns(false)} FROM messages m JOIN folders f ON f.id = m.folder_id
     WHERE m.thread_id = ? AND m.deleted = 0 ORDER BY m.date, m.id`, threadId)
  const hidden: Role[] = ['trash', 'junk', 'drafts']
  const kept = hidden.includes(view as Role) ? all.filter((r) => r.role === view) : all.filter((r) => !r.role || !hidden.includes(r.role))
  const rows = dedupe(kept.length ? kept : all)
  const last = rows[rows.length - 1]
  const people = new Map<string, { name: string; addr: string; unread: boolean }>()
  for (const r of rows) {
    const list: Address[] = view === 'sent' ? JSON.parse(r.to_json) : [{ name: r.from_name, addr: r.from_addr }]
    for (const a of list) {
      const prev = people.get(a.addr)
      people.set(a.addr, { name: a.name || a.addr, addr: a.addr, unread: !r.seen || !!prev?.unread })
    }
  }
  const snoozed = rows.map((r) => r.snooze_until).filter((t): t is number => t !== null && t > now)
  return {
    kind: 'thread', key: `t${threadId}`, threadId,
    people: [...people.values()], subject: rows[0].subject, snippet: last.snippet, date: last.date,
    count: rows.length, unread: rows.some((r) => !r.seen), starred: rows.some((r) => !!r.flagged),
    attachments: rows.flatMap((r) => (JSON.parse(r.attachments) as Attachment[]).filter((a) => !a.inline).map((a) => a.name)),
    snoozeUntil: snoozed.length ? Math.min(...snoozed) : null, folderName: last.role ? '' : last.folder_name,
  }
}

export function listThreads(db: Db, q: ThreadQuery, now = Date.now()): ThreadPage {
  const conditions: Condition[] = []
  let view: string = q.view
  if (q.search?.trim()) {
    const parsed = parseSearch(q.search, now)
    view = parsed.scope ?? 'all'
    if (parsed.scope && !['inbox', 'starred', 'snoozed', 'all', ...roles].includes(parsed.scope)) {
      const folder = db.get<{ id: number }>('SELECT id FROM folders WHERE account_id = ? AND lower(name) = ?', q.accountId, parsed.scope)
      view = folder ? `folder:${folder.id}` : 'none'
    }
    conditions.push(...parsed.conditions)
  }
  conditions.push(viewCondition(view, now), { sql: filters[q.filter ?? 'all'], args: [] })
  const args: SQLInputValue[] = conditions.flatMap((c) => c.args)
  const ids = db.all<{ thread_id: number; d: number }>(
    `SELECT m.thread_id, MAX(m.sort_date) AS d FROM messages m
     WHERE m.account_id = ? AND m.deleted = 0 AND ${conditions.map((c) => `(${c.sql})`).join(' AND ')}
     GROUP BY m.thread_id ORDER BY d DESC LIMIT ?`,
    q.accountId, ...args, q.limit + 1)
  return {
    items: ids.slice(0, q.limit).map((r) => summarize(db, r.thread_id, view, now)),
    hasMore: ids.length > q.limit,
  }
}

export function getCounts(db: Db, accountId: number, now = Date.now()): Counts {
  const threads = (cond: Condition) => db.get<{ n: number }>(
    `SELECT COUNT(DISTINCT m.thread_id) AS n FROM messages m WHERE m.account_id = ? AND m.deleted = 0 AND ${cond.sql}`, accountId, ...cond.args)!.n
  const unread = (view: string) => {
    const c = viewCondition(view, now)
    return threads({ sql: `m.seen = 0 AND ${c.sql}`, args: c.args })
  }
  const folders: Record<number, number> = {}
  for (const r of db.all<{ folder_id: number; n: number }>(
    'SELECT folder_id, COUNT(DISTINCT thread_id) AS n FROM messages WHERE account_id = ? AND seen = 0 AND deleted = 0 GROUP BY folder_id', accountId)) {
    folders[r.folder_id] = r.n
  }
  const email=db.get<{email:string}>('SELECT email FROM accounts WHERE id=?',accountId)?.email
  if (email && school(email)) for (const f of listFolders(db,accountId)) if (reserved(f.name)) delete folders[f.id]
  const local = (sql: string) => db.get<{ n: number }>(sql, accountId)!.n
  return {
    inbox: unread('inbox'), junk: unread('junk'), snoozed: threads(viewCondition('snoozed', now)),
    drafts: local('SELECT COUNT(*) AS n FROM drafts WHERE account_id = ? AND queued = 0') + threads(viewCondition('drafts', now)),
    outbox: local('SELECT COUNT(*) AS n FROM outbox WHERE account_id = ?'), folders,
  }
}

export function listFolders(db: Db, accountId: number): Folder[] {
  return db.all<{ id: number; path: string; name: string; role: Role | null }>(
    'SELECT id, path, name, role FROM folders WHERE account_id = ? ORDER BY name', accountId,
  ).map((f) => ({ ...f, accountId, unread: 0 }))
}

interface Snapshot { id: number; folder_id: number; seen: number; flagged: number; deleted: number; snooze_until: number | null; sort_date: number }
const undoStack = new Map<number, Snapshot[]>()
let undoToken = 0

/** 选中的是会话，操作只作用于当前视图可见的那部分邮件，已发送的邮件不会被归档或移走。 */
function targets(db: Db, threadIds: number[], action: Action, view: View): Snapshot[] {
  const marks = threadIds.map(() => '?').join(',')
  let scope = `NOT ${inRoles('drafts')}`
  if (['archive', 'move', 'snooze', 'junk', 'inbox'].includes(action.type)) scope += ` AND NOT ${inRoles('sent')}`
  if (view === 'trash' || view === 'junk') scope += ` AND ${inRoles(view)}`
  else scope += ` AND NOT ${inRoles('trash')}`
  if (action.type === 'archive' || action.type === 'snooze') scope += ` AND NOT ${inRoles('archive', 'junk')}`
  return db.all<Snapshot>(
    `SELECT m.id, m.folder_id, m.seen, m.flagged, m.deleted, m.snooze_until, m.sort_date FROM messages m
     WHERE m.thread_id IN (${marks}) AND m.deleted = 0 AND ${scope} ORDER BY m.date DESC, m.id DESC`, ...threadIds)
}

export function applyAction(db: Db, threadIds: number[], action: Action, view: View, now = Date.now()): ActionResult {
  if (!threadIds.length) return { count: 0, undo: null }
  return db.tx(() => {
    let rows = targets(db, threadIds, action, view)
    if (!rows.length) return { count: 0, undo: null }
    const accountId = db.get<{ account_id: number }>('SELECT account_id FROM messages WHERE id = ?', rows[0].id)!.account_id
    const folderOf = (role: Role) => {
      const f = db.get<{ id: number }>('SELECT id FROM folders WHERE account_id = ? AND role = ?', accountId, role)
      if (!f) throw new Error(role === 'archive' ? '服务器上还没有“归档”文件夹，请等待首次同步完成' : '服务器上没有对应的文件夹')
      return f.id
    }
    const set = (sql: string, ...args: SQLInputValue[]) => {
      for (const r of rows) db.run(`UPDATE messages SET ${sql}, hold_until = ? WHERE id = ?`, ...args, now + HOLD_MS, r.id)
    }
    const move = (folder: number) => set('folder_id = ?, snooze_until = NULL', folder)
    let undoable = true
    switch (action.type) {
      case 'read': set('seen = 1'); undoable = false; break
      case 'unread': set('seen = 0'); undoable = false; break
      case 'star': {
        // 与 Gmail 一致：给会话加星标只标记最新一封
        const newest = new Map<number, Snapshot>()
        for (const r of rows) {
          const t = db.get<{ thread_id: number }>('SELECT thread_id FROM messages WHERE id = ?', r.id)!.thread_id
          if (!newest.has(t)) newest.set(t, r)
        }
        rows = [...newest.values()]
        set('flagged = 1'); undoable = false; break
      }
      case 'unstar': set('flagged = 0'); undoable = false; break
      case 'archive': move(folderOf('archive')); break
      case 'trash': move(folderOf('trash')); break
      case 'junk': move(folderOf('junk')); break
      case 'inbox': move(folderOf('inbox')); break
      case 'move': move(action.folderId); break
      case 'snooze': set('snooze_until = ?', action.until); break
      case 'unsnooze': set('snooze_until = NULL'); break
      case 'delete': set('deleted = 1'); break
    }
    if (!undoable) return { count: threadIds.length, undo: null }
    undoStack.set(++undoToken, rows)
    undoStack.delete(undoToken - 20)
    return { count: threadIds.length, undo: undoToken }
  })
}

export function undoAction(db: Db, token: number): void {
  const rows = undoStack.get(token)
  if (!rows) return
  undoStack.delete(token)
  db.tx(() => {
    for (const r of rows) {
      db.run('UPDATE messages SET folder_id = ?, seen = ?, flagged = ?, deleted = ?, snooze_until = ?, sort_date = ?, hold_until = 0 WHERE id = ?',
        r.folder_id, r.seen, r.flagged, r.deleted, r.snooze_until, r.sort_date, r.id)
    }
  })
}

export function wakeSnoozed(db: Db, now = Date.now()): { accountId: number; id: number }[] {
  const due = db.all<{ id: number; account_id: number }>(
    'SELECT id, account_id FROM messages WHERE snooze_until <= ? AND deleted = 0', now)
  for (const r of due) db.run('UPDATE messages SET snooze_until = NULL, sort_date = ?, seen = 0 WHERE id = ?', now, r.id)
  return due.map((r) => ({ accountId: r.account_id, id: r.id }))
}
