import type { ImapFlow } from 'imapflow'
import { archivePath, ARCHIVE_DEFAULT, reserved } from './folder-policy.ts'
import type { Role, SyncStatus } from '../shared/types.ts'
import type { Db } from './db.ts'
import { createClient, explain, fetchBodies, fetchHeaders, folderRole, isAuthError, type Credentials } from './imap.ts'
import { ingest, purgeMessage, storeBody } from './ingest.ts'
import type { BodyPart } from './mime.ts'

export interface FolderRow { id: number; path: string; name: string; role: Role | null; uidvalidity: string | null; status: string; synced: number; pending: number }

export interface SyncHooks {
  status(s: SyncStatus): void
  changed(): void
  /** 收件箱新邮件（首次同步除外），用于规则和通知 */
  arrived(ids: number[]): void
  /** 每轮推送前调用，用于上传草稿 */
  beforePush(sync: AccountSync): Promise<void>
  school?: boolean
  research?(client: ImapFlow): Promise<void>
  offlineDays(): number
  /** 有尚未到静默期的草稿时，返回应当再次同步的时间 */
  draftDue(accountId: number): number | null
}

const BATCH = 200
const DAY = 86_400_000
const order: (Role | null)[] = ['inbox', 'sent', 'drafts', 'archive', null, 'junk', 'trash']
const chunk = <T>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n))

export class AccountSync {
  readonly accountId: number
  private readonly db: Db
  private readonly credentials: () => Promise<Credentials>
  private readonly hooks: SyncHooks
  private client: ImapFlow | null = null
  private watcher: ImapFlow | null = null
  private connecting: Promise<ImapFlow> | null = null
  private running: Promise<void> | null = null
  private again = false
  private stopped = false
  private timer: NodeJS.Timeout | null = null
  private due = 0
  private failures = 0
  private lastFull = 0
  private lastList = 0
  current: SyncStatus

  constructor(db: Db, accountId: number, credentials: () => Promise<Credentials>, hooks: SyncHooks) {
    this.db = db
    this.accountId = accountId
    this.credentials = credentials
    this.hooks = hooks
    this.current = { accountId, state: 'connecting', detail: '正在连接' }
  }

  private report(state: SyncStatus['state'], detail: string): void {
    this.current = { accountId: this.accountId, state, detail }
    this.hooks.status(this.current)
  }

  /** 请求一轮同步；进行中则在结束后再跑一轮。 */
  request(delay = 0): void {
    if (this.stopped) return
    const due = Date.now() + delay
    if (this.timer && this.due <= due) return
    if (this.timer) clearTimeout(this.timer)
    this.due = due
    this.timer = setTimeout(() => void this.run(), delay)
  }

  run(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.running = this.loop().finally(() => { this.running = null })
    return this.running
  }

  private async loop(): Promise<void> {
    try {
      do {
        this.again = false
        await this.pass()
      } while (this.again && !this.stopped)
      this.failures = 0
      this.report('idle', '')
      await this.watch()
      const now = Date.now()
      const held = this.db.get<{ t: number | null }>('SELECT MIN(hold_until) AS t FROM messages WHERE account_id = ? AND hold_until > ?', this.accountId, now)!.t
      const next = Math.min(held ?? Infinity, this.hooks.draftDue(this.accountId) ?? Infinity)
      this.request(Math.max(100, Math.min(60_000, next - now + 100)))
    } catch (e) {
      if (this.stopped) return
      this.dropClient()
      if (isAuthError(e)) {
        this.report('auth', explain(e))
        return
      }
      this.report('offline', explain(e))
      this.request(Math.min(60_000, 3000 * 2 ** this.failures++))
    }
  }

  async connection(): Promise<ImapFlow> {
    if (this.client?.usable) return this.client
    this.connecting ??= (async () => {
      const client = createClient(await this.credentials())
      if (this.stopped) throw new Error('账户已停止同步')
      await client.connect()
      if (this.stopped) {
        client.close()
        throw new Error('账户已停止同步')
      }
      this.client = client
      return client
    })().finally(() => { this.connecting = null })
    return this.connecting
  }

  private dropClient(): void {
    this.client?.close()
    this.client = null
  }

  private async watch(): Promise<void> {
    if (this.watcher?.usable || this.stopped) return
    const w = createClient(await this.credentials())
    if (this.stopped) return
    this.watcher = w
    const poke = () => this.request(300)
    w.on('close', () => {
      if (this.watcher === w) this.watcher = null
      this.request(2000)
    })
    await w.connect()
    await w.mailboxOpen('INBOX', { readOnly: true })
    w.on('exists', poke)
    w.on('expunge', poke)
    w.on('flags', () => { this.lastFull = 0; poke() })
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.client?.close()
    this.watcher?.close()
    await this.running?.catch(() => {})
  }

  /** 网络切换或系统唤醒后，旧连接可能已失效但尚未报错。 */
  reconnect(): void {
    this.watcher?.close()
    this.dropClient()
    this.failures = 0
    this.request()
  }

  folders(): FolderRow[] {
    return this.db.all<FolderRow>('SELECT * FROM folders WHERE account_id = ?', this.accountId)
      .sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))
  }

  private async pass(): Promise<void> {
    if (!this.client?.usable) this.report('connecting', '正在连接')
    const client = await this.connection()
    const full = Date.now() - this.lastFull > 5 * 60_000
    if (Date.now() - this.lastList > 5 * 60_000) await this.listFolders(client)
    await this.hooks.beforePush(this)
    await this.push(client)
    for (const f of this.folders()) {
      if (this.stopped) return
      if (!f.pending) await this.pull(client, f, full)
    }
    await this.push(client)
    if (full) this.lastFull = Date.now()
    await this.hooks.research?.(client)
    await this.prefetch(client)
  }

  async listFolders(client: ImapFlow): Promise<void> {
    const list = (await client.list()).filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    const archive = archivePath(list)
    if (this.hooks.school) {
      for (let i = list.length - 1; i >= 0; i--) if (reserved(list[i].name)) list.splice(i, 1)
    }
    this.db.tx(() => {
      // Resolve a provisional archive before upserting actual paths (including a second alias).
      const pending = this.folders().find(f => f.pending && f.role === 'archive')
      if (archive && pending) {
        const existing = this.folders().find(f => f.path === archive && f.id !== pending.id)
        if (existing) {
          this.db.run('UPDATE messages SET folder_id = ? WHERE folder_id = ?', existing.id, pending.id)
          this.db.run('DELETE FROM folders WHERE id = ?', pending.id)
        } else this.db.run('UPDATE folders SET path = ?, pending = 0 WHERE id = ?', archive, pending.id)
      }
      const taken = new Set<Role>()
      for (const f of list) {
        let role = f.path === archive ? 'archive' as const : folderRole(f)
        if (role === 'archive' && f.path !== archive) role = null
        if (role && taken.has(role)) role = null
        if (role) taken.add(role)
        this.db.run(
          `INSERT INTO folders (account_id, path, name, role) VALUES (?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET name = excluded.name, role = excluded.role, pending = 0`,
          this.accountId, f.path, f.name, role)
      }
      const paths = new Set(list.map((f) => f.path))
      for (const f of this.folders()) {
        if (f.pending || paths.has(f.path)) continue
        for (const m of this.db.all<{ id: number }>('SELECT id FROM messages WHERE srv_folder = ? OR folder_id = ?', f.id, f.id)) purgeMessage(this.db, m.id)
        this.db.run('DELETE FROM folders WHERE id = ?', f.id)
      }
      // 归档文件夹只在第一次真正归档时才到服务器上创建
      if (!this.folders().some((f) => f.role === 'archive')) {
        this.db.run("INSERT INTO folders (account_id, path, name, role, pending) VALUES (?, ?, ?, 'archive', 1)", this.accountId, ARCHIVE_DEFAULT, ARCHIVE_DEFAULT)
      }
    })
    this.lastList = Date.now()
    this.hooks.changed()
  }

  /** 腾讯企业邮把用户文件夹放在“其他文件夹”之下，新建时沿用同一层级。 */
  async createFolder(name: string): Promise<string> {
    const client = await this.connection()
    const all = await client.list()
    if (this.hooks.school && (reserved(name) || all.some(f => f.delimiter && name.split(f.delimiter).some(reserved)))) {
      throw Error('这是科研同步专用文件夹。')
    }
    const parent = all.find((f) => f.name === '其他文件夹')
    const { path } = await client.mailboxCreate(parent ? [parent.path, name] : [name])
    return path
  }

  async push(client: ImapFlow): Promise<void> {
    const now = Date.now()
    const dirty = `srv_uid IS NOT NULL AND hold_until <= ? AND account_id = ?`
    const byFolder = (cond: string) => Map.groupBy(
      this.db.all<{ id: number; srv_uid: number; srv_folder: number; folder_id: number }>(
        `SELECT id, srv_uid, srv_folder, folder_id FROM messages WHERE ${dirty} AND ${cond}`, now, this.accountId),
      (r) => r.srv_folder)
    const pathOf = (id: number) => this.db.get<FolderRow>('SELECT * FROM folders WHERE id = ?', id)!

    const inFolder = async (folderId: number, fn: () => Promise<void>) => {
      const lock = await client.getMailboxLock(pathOf(folderId).path)
      try { await fn() } finally { lock.release() }
    }

    for (const [column, flag] of [['seen', '\\Seen'], ['flagged', '\\Flagged']] as const) {
      for (const value of [1, 0]) {
        for (const [folder, rows] of byFolder(`deleted = 0 AND ${column} = ${value} AND srv_${column} <> ${value}`)) {
          await inFolder(folder, async () => {
            for (const part of chunk(rows, BATCH)) {
              const uids = part.map((r) => r.srv_uid).join(',')
              const ok = value
                ? await client.messageFlagsAdd(uids, [flag], { uid: true })
                : await client.messageFlagsRemove(uids, [flag], { uid: true })
              if (!ok) throw new Error('服务器没有接受标记修改')
              for (const r of part) this.db.run(`UPDATE messages SET srv_${column} = ? WHERE id = ?`, value, r.id)
            }
          })
        }
      }
    }

    for (const [folder, rows] of byFolder('deleted = 1')) {
      await inFolder(folder, async () => {
        for (const part of chunk(rows, BATCH)) {
          if (!await client.messageDelete(part.map((r) => r.srv_uid).join(','), { uid: true })) throw new Error('服务器没有接受删除操作')
          this.db.tx(() => part.forEach((r) => purgeMessage(this.db, r.id)))
        }
      })
    }

    for (const [folder, rows] of byFolder('deleted = 0 AND folder_id <> srv_folder')) {
      for (const [target, group] of Map.groupBy(rows, (r) => r.folder_id)) {
        let dest = pathOf(target)
        if (dest.pending) {
          // A different device may already have created it since the last LIST.
          const path = archivePath(await client.list()) ?? await this.createFolder(dest.name)
          this.db.run('UPDATE folders SET path = ?, pending = 0 WHERE id = ?', path, target)
          dest = pathOf(target)
        }
        await inFolder(folder, async () => {
          for (const part of chunk(group, BATCH)) {
            const res = await client.messageMove(part.map((r) => r.srv_uid).join(','), dest.path, { uid: true })
            if (!res) throw new Error(`无法移动到“${dest.name}”`)
            // 没有 COPYUID 时 uid 留空，由目标文件夹的下一次拉取按 Message-ID 认领
            for (const r of part) this.db.run('UPDATE messages SET srv_folder = ?, srv_uid = ? WHERE id = ?', target, res.uidMap?.get(r.srv_uid) ?? null, r.id)
          }
        })
      }
    }
  }

  async pull(client: ImapFlow, f: FolderRow, full: boolean): Promise<void> {
    const s = await client.status(f.path, { messages: true, uidNext: true, uidValidity: true, unseen: true })
    if (!s) return
    const status = `${s.uidValidity}:${s.uidNext}:${s.messages}:${s.unseen}`
    const unresolved = this.db.get('SELECT 1 FROM messages WHERE srv_folder = ? AND srv_uid IS NULL', f.id)
    if (status === f.status && !full && !unresolved) return

    if (f.uidvalidity && f.uidvalidity !== String(s.uidValidity)) {
      this.db.run('UPDATE messages SET srv_uid = NULL WHERE srv_folder = ?', f.id)
    }
    this.db.run('UPDATE folders SET uidvalidity = ? WHERE id = ?', String(s.uidValidity), f.id)

    let remote: number[]
    const flags = new Map<number, Set<string>>()
    const lock = await client.getMailboxLock(f.path)
    try {
      const found = s.messages ? await client.search({ all: true }, { uid: true }) : []
      if (!found) throw new Error(`无法读取“${f.name}”`)
      remote = found.sort((a, b) => b - a)
      const oldest = full ? 1 : remote[Math.min(remote.length, 1000) - 1]
      if (remote.length) {
        for (const m of await client.fetchAll(`${oldest}:*`, { uid: true, flags: true }, { uid: true })) flags.set(m.uid, m.flags ?? new Set())
      }
    } finally {
      lock.release()
    }

    const local = new Map(this.db.all<{ id: number; srv_uid: number; srv_seen: number; srv_flagged: number }>(
      'SELECT id, srv_uid, srv_seen, srv_flagged FROM messages WHERE srv_folder = ? AND srv_uid IS NOT NULL', f.id).map((r) => [r.srv_uid, r]))
    const present = new Set(remote)
    let touched = false
    this.db.tx(() => {
      for (const [uid, r] of local) {
        if (!present.has(uid)) {
          purgeMessage(this.db, r.id)
          touched = true
          continue
        }
        const fl = flags.get(uid)
        if (!fl) continue
        for (const [column, name, known] of [['seen', '\\Seen', r.srv_seen], ['flagged', '\\Flagged', r.srv_flagged]] as const) {
          const value = Number(fl.has(name))
          if (value === known) continue
          // 本地有未回写的修改时保留本地意图，只更新服务器侧的记录
          this.db.run(`UPDATE messages SET ${column} = CASE WHEN ${column} = srv_${column} THEN ? ELSE ${column} END, srv_${column} = ? WHERE id = ?`, value, value, r.id)
          touched = true
        }
      }
    })

    const missing = remote.filter((uid) => !local.has(uid))
    const arrived: number[] = []
    let done = 0
    for (const uids of chunk(missing, BATCH)) {
      if (this.stopped) return
      if (missing.length > BATCH) this.report('syncing', `正在同步${f.role === 'inbox' ? '收件箱' : `“${f.name}”`} ${done}/${missing.length}`)
      const messages = await fetchHeaders(client, f.path, uids)
      this.db.tx(() => {
        for (const m of messages) {
          const id = ingest(this.db, this.accountId, f, m)
          if (id !== null && !m.seen) arrived.push(id)
        }
      })
      done += uids.length
      this.hooks.changed()
    }
    this.db.tx(() => {
      for (const r of this.db.all<{ id: number }>('SELECT id FROM messages WHERE srv_folder = ? AND srv_uid IS NULL', f.id)) {
        purgeMessage(this.db, r.id)
        touched = true
      }
      this.db.run('UPDATE folders SET status = ?, synced = 1 WHERE id = ?', status, f.id)
    })
    if (f.role === 'inbox' && f.synced && arrived.length) {
      await this.loadBodies(client, arrived)
      this.hooks.arrived(arrived)
    }
    if (touched || missing.length) this.hooks.changed()
  }

  async loadBodies(client: ImapFlow, ids: number[]): Promise<void> {
    const rows = this.db.all<{ id: number; srv_uid: number; srv_folder: number; parts: string }>(
      `SELECT id, srv_uid, srv_folder, parts FROM messages WHERE body_state = 0 AND srv_uid IS NOT NULL AND id IN (${ids.map(() => '?').join(',')})`, ...ids)
    for (const [folder, group] of Map.groupBy(rows, (r) => r.srv_folder)) {
      const f = this.db.get<FolderRow>('SELECT * FROM folders WHERE id = ?', folder)!
      const bodies = await fetchBodies(client, f.path, group.map((g) => ({ uid: g.srv_uid, parts: JSON.parse(g.parts) as BodyPart[] })))
      for (const g of group) {
        const body = bodies.get(g.srv_uid)
        if (body) storeBody(this.db, g.id, body.html, body.plain)
      }
    }
  }

  private async prefetch(client: ImapFlow): Promise<void> {
    const days = this.hooks.offlineDays()
    const since = days === 0 ? 0 : Date.now() - days * DAY
    const tried = new Set<number>()
    for (;;) {
      if (this.stopped || this.again) return
      const ids = this.db.all<{ id: number }>(
        `SELECT m.id FROM messages m JOIN folders f ON f.id = m.srv_folder
         WHERE m.account_id = ? AND m.body_state = 0 AND m.srv_uid IS NOT NULL AND m.date >= ? AND f.role IS NOT 'junk' AND f.role IS NOT 'trash'
         ORDER BY m.date DESC LIMIT ?`, this.accountId, since, 20 + tried.size,
      ).map((r) => r.id).filter((id) => !tried.has(id)).slice(0, 20)
      if (!ids.length) return
      ids.forEach((id) => tried.add(id))
      this.report('syncing', '正在下载邮件正文')
      await this.loadBodies(client, ids)
      this.hooks.changed()
    }
  }
}
