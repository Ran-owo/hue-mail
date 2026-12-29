import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defaultSettings,
  type Account, type AccountInput, type Action, type ActionResult, type Address, type Api, type AppEvent, type Attachment,
  type Counts, type Draft, type DraftAttachment, type Folder, type Message, type OutboxItem, type Role, type Rule,
  type ServerConfig, type Settings, type SyncStatus, type Template, type ThreadItem, type ThreadPage, type ThreadQuery, type View,
} from '../shared/types.ts'
import { Drafts, listOutbox } from './compose.ts'
import { Db } from './db.ts'
import { createClient, explain, fetchPart, fetchSource, type Credentials } from './imap.ts'
import { decodeText, htmlToText } from './mime.ts'
import { createTransport, Sender } from './sender.ts'
import { AccountSync } from './sync.ts'
import { applyAction, getCounts, getMessage, listFolders, listThreads, threadMessages, undoAction, wakeSnoozed } from './threads.ts'

export interface EngineOptions {
  dir: string
  encrypt(plain: string): string
  decrypt(secret: string): string
  emit(e: AppEvent): void
}

export type ShellMethod = 'pickFiles' | 'openAttachment' | 'saveAttachment' | 'saveAllAttachments' | 'saveSource' | 'print'
  | 'openExternal' | 'version' | 'setDefaultMail' | 'setBadge'
type CoreApi = Omit<Api, ShellMethod>

const PUSH_DELAY = 6200

interface AccountRow { id: number; email: string; name: string; signature: string; config: string; secret: string }

export class Engine implements CoreApi {
  private readonly db: Db
  private readonly opts: EngineOptions
  private readonly draftStore: Drafts
  private readonly sender: Sender
  private readonly syncs = new Map<number, AccountSync>()
  private readonly cacheDir: string
  private snoozeTimer: NodeJS.Timeout | null = null

  constructor(opts: EngineOptions) {
    this.opts = opts
    this.cacheDir = join(opts.dir, 'cache')
    mkdirSync(this.cacheDir, { recursive: true })
    this.db = new Db(join(opts.dir, 'mail.db'))
    this.draftStore = new Drafts(this.db, join(opts.dir, 'drafts'), async (id, part) => {
      const { data, meta } = await this.attachment(id, part)
      return { data, type: meta.type, name: meta.name }
    })
    this.sender = new Sender({
      db: this.db, drafts: this.draftStore, emit: opts.emit,
      account: (id) => this.account(id), credentials: (id) => this.credentials(id), sync: (id) => this.syncs.get(id),
      delay: (ms) => new Promise((r) => setTimeout(r, ms)),
    })
  }

  start(): void {
    for (const a of this.accounts()) this.startSync(a.id)
    this.sender.start()
    this.wake()
    this.snoozeTimer = setInterval(() => this.wake(), 20_000)
  }

  /** 退出前尽量把刚做的操作写回服务器；没写完的留在数据库里，下次启动继续。 */
  async shutdown(timeout = 4000): Promise<void> {
    if (this.snoozeTimer) clearInterval(this.snoozeTimer)
    this.db.run('UPDATE messages SET hold_until = 0 WHERE hold_until > 0')
    const dirty = this.db.all<{ account_id: number }>(
      'SELECT DISTINCT account_id FROM messages WHERE srv_uid IS NOT NULL AND (seen <> srv_seen OR flagged <> srv_flagged OR deleted = 1 OR folder_id <> srv_folder)')
    const push = Promise.allSettled(dirty.map(async (d) => {
      const s = this.syncs.get(d.account_id)
      if (s && s.current.state !== 'offline' && s.current.state !== 'auth') await s.push(await s.connection())
    }))
    await Promise.race([Promise.all([push, this.sender.stop()]), new Promise((r) => setTimeout(r, timeout))])
    await Promise.all([...this.syncs.values()].map((s) => s.stop()))
    this.db.close()
  }

  reconnect(): void {
    for (const s of this.syncs.values()) s.reconnect()
  }

  private changed(accountId: number): void {
    this.opts.emit({ type: 'changed', accountId })
  }

  private wake(): void {
    for (const { accountId, id } of wakeSnoozed(this.db)) {
      this.changed(accountId)
      this.notify(id)
      this.syncs.get(accountId)?.request(500)
    }
  }

  private notify(id: number): void {
    const m = getMessage(this.db, id)!
    this.opts.emit({ type: 'new-mail', accountId: m.accountId, threadId: m.threadId, from: m.from.name || m.from.addr, subject: m.subject, snippet: m.snippet })
  }

  private startSync(accountId: number): void {
    const sync = new AccountSync(this.db, accountId, () => this.credentials(accountId), {
      status: (status) => this.opts.emit({ type: 'status', status }),
      changed: () => this.changed(accountId),
      arrived: (ids) => this.arrived(accountId, ids),
      beforePush: (s) => this.sender.uploadDrafts(s),
      draftDue: (id) => this.sender.draftDue(id),
      offlineDays: () => this.settings().offlineDays,
    })
    this.syncs.set(accountId, sync)
    sync.request()
  }

  // —— 账户 ——

  private accountRow(id: number): AccountRow {
    const r = this.db.get<AccountRow>('SELECT * FROM accounts WHERE id = ?', id)
    if (!r) throw new Error('账户不存在')
    return r
  }

  private toAccount(r: AccountRow): Account {
    return { id: r.id, email: r.email, name: r.name, signature: r.signature, ...(JSON.parse(r.config) as ServerConfig) }
  }

  private account(id: number): Account {
    return this.toAccount(this.accountRow(id))
  }

  private credentials(id: number): Credentials {
    const r = this.accountRow(id)
    return { ...(JSON.parse(r.config) as ServerConfig), email: r.email, password: this.opts.decrypt(r.secret) }
  }

  accounts(): Account[] {
    return this.db.all<AccountRow>('SELECT * FROM accounts ORDER BY id').map((r) => this.toAccount(r))
  }

  statuses(): SyncStatus[] {
    return [...this.syncs.values()].map((s) => s.current)
  }

  private async verify(c: Credentials): Promise<void> {
    const client = createClient(c)
    try {
      await client.connect()
      await client.logout()
    } catch (e) {
      client.close()
      throw new Error(`收信服务器：${explain(e)}`)
    }
    const transport = createTransport(c)
    try {
      await transport.verify()
    } catch (e) {
      throw new Error(`发信服务器：${explain(e)}`)
    } finally {
      transport.close()
    }
  }

  async addAccount(input: AccountInput): Promise<Account> {
    const { password, name, ...rest } = input
    const email = input.email.trim().toLowerCase()
    if (this.db.get('SELECT 1 FROM accounts WHERE email = ?', email)) throw new Error('这个邮箱已经添加过了')
    const config: ServerConfig = {
      imapHost: rest.imapHost, imapPort: rest.imapPort, imapSecure: rest.imapSecure,
      smtpHost: rest.smtpHost, smtpPort: rest.smtpPort, smtpSecure: rest.smtpSecure,
    }
    await this.verify({ ...config, email, password })
    const { id } = this.db.run('INSERT INTO accounts (email, name, config, secret) VALUES (?, ?, ?, ?)',
      email, name.trim() || email.split('@')[0], JSON.stringify(config), this.opts.encrypt(password))
    this.startSync(id)
    this.opts.emit({ type: 'accounts' })
    return this.account(id)
  }

  updateAccount(id: number, patch: { name?: string; signature?: string }): void {
    const a = { ...this.account(id), ...patch }
    this.db.run('UPDATE accounts SET name = ?, signature = ? WHERE id = ?', a.name, a.signature, id)
    this.opts.emit({ type: 'accounts' })
  }

  async updatePassword(id: number, password: string): Promise<void> {
    await this.verify({ ...this.credentials(id), password })
    this.db.run('UPDATE accounts SET secret = ? WHERE id = ?', this.opts.encrypt(password), id)
    await this.syncs.get(id)?.stop()
    this.startSync(id)
  }

  async removeAccount(id: number): Promise<void> {
    await this.syncs.get(id)?.stop()
    this.syncs.delete(id)
    for (const d of this.db.all<{ id: string }>('SELECT id FROM drafts WHERE account_id = ?', id)) this.draftStore.remove(d.id)
    this.db.tx(() => {
      for (const m of this.db.all<{ id: number }>('SELECT id FROM messages WHERE account_id = ?', id)) {
        this.db.run('DELETE FROM fts WHERE rowid = ?', m.id)
      }
      this.db.run('DELETE FROM accounts WHERE id = ?', id)
    })
    // 缓存按邮件编号命名，编号会被复用，因此整体清空
    rmSync(this.cacheDir, { recursive: true, force: true })
    mkdirSync(this.cacheDir, { recursive: true })
    this.opts.emit({ type: 'accounts' })
  }

  sync(accountId: number): void {
    const s = this.syncs.get(accountId)
    if (s?.current.state === 'offline') s.reconnect()
    else s?.request()
  }

  // —— 文件夹 ——

  folders(accountId: number): Folder[] {
    const counts = getCounts(this.db, accountId).folders
    return listFolders(this.db, accountId).map((f) => ({ ...f, unread: counts[f.id] ?? 0 }))
  }

  counts(accountId: number): Counts {
    return getCounts(this.db, accountId)
  }

  private folderRow(id: number): { id: number; account_id: number; path: string; role: Role | null } {
    const f = this.db.get<{ id: number; account_id: number; path: string; role: Role | null }>('SELECT * FROM folders WHERE id = ?', id)
    if (!f) throw new Error('文件夹不存在')
    return f
  }

  async createFolder(accountId: number, name: string): Promise<void> {
    const sync = this.syncs.get(accountId)!
    try {
      await sync.createFolder(name.trim())
      await sync.listFolders(await sync.connection())
    } catch (e) {
      throw new Error(`没能新建文件夹：${explain(e)}`)
    }
  }

  async renameFolder(folderId: number, name: string): Promise<void> {
    const f = this.folderRow(folderId)
    const sync = this.syncs.get(f.account_id)!
    try {
      const client = await sync.connection()
      const info = (await client.list()).find((x) => x.path === f.path)
      if (!info) throw new Error('文件夹已不在服务器上')
      const { newPath } = await client.mailboxRename(f.path, [info.parentPath, name.trim()].filter(Boolean))
      this.db.run('UPDATE folders SET path = ?, name = ? WHERE id = ?', newPath, name.trim(), folderId)
      await sync.listFolders(client)
    } catch (e) {
      throw new Error(`没能重命名：${explain(e)}`)
    }
  }

  async deleteFolder(folderId: number): Promise<void> {
    const f = this.folderRow(folderId)
    const sync = this.syncs.get(f.account_id)!
    const trash = sync.folders().find((x) => x.role === 'trash')
    if (!trash) throw new Error('服务器上没有“已删除”文件夹')
    try {
      const client = await sync.connection()
      const lock = await client.getMailboxLock(f.path)
      try {
        if (client.mailbox && client.mailbox.exists && !await client.messageMove('1:*', trash.path)) throw new Error('邮件无法移到“已删除”')
      } finally {
        lock.release()
      }
      this.db.tx(() => {
        this.db.run('UPDATE messages SET folder_id = srv_folder WHERE folder_id = ? AND srv_folder <> ?', f.id, f.id)
        this.db.run('UPDATE messages SET folder_id = CASE WHEN folder_id = srv_folder THEN ? ELSE folder_id END, srv_folder = ?, srv_uid = NULL WHERE srv_folder = ?', trash.id, trash.id, f.id)
      })
      await client.mailboxClose()
      await client.mailboxDelete(f.path)
      await sync.listFolders(client)
      sync.request()
    } catch (e) {
      throw new Error(`没能删除文件夹：${explain(e)}`)
    }
  }

  // —— 邮件 ——

  threads(q: ThreadQuery): ThreadPage {
    const page = listThreads(this.db, q)
    if (q.view !== 'drafts' || q.search?.trim()) return page
    const remote = page.items.map((t): ThreadItem => {
      const m = this.db.get<{ id: number }>(
        "SELECT m.id FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.thread_id = ? AND f.role = 'drafts' AND m.deleted = 0 ORDER BY m.date DESC", t.threadId)!
      return { ...t, kind: 'draft', key: `s${m.id}`, draftMessageId: m.id, unread: false }
    })
    const local = this.draftStore.list(q.accountId).map((d): ThreadItem => ({
      kind: 'draft', key: `d${d.id}`, threadId: 0, draftId: d.id,
      people: [...d.to, ...d.cc].map((a) => ({ name: a.name || a.addr, addr: a.addr, unread: false })),
      subject: d.subject, snippet: htmlToText(d.html).replace(/\s+/g, ' ').slice(0, 200), date: d.updatedAt, count: 1,
      unread: false, starred: false, attachments: d.attachments.map((a) => a.name), snoozeUntil: null, folderName: '',
    }))
    return { items: [...local, ...remote].sort((a, b) => b.date - a.date), hasMore: page.hasMore }
  }

  thread(threadId: number): Message[] {
    return threadMessages(this.db, threadId)
  }

  private message(id: number): Message {
    const m = getMessage(this.db, id)
    if (!m) throw new Error('邮件已不在本机')
    return m
  }

  private locate(id: number): { sync: AccountSync; path: string; uid: number } {
    const r = this.db.get<{ account_id: number; srv_uid: number | null; path: string }>(
      'SELECT m.account_id, m.srv_uid, f.path FROM messages m JOIN folders f ON f.id = m.srv_folder WHERE m.id = ?', id)
    if (!r) throw new Error('邮件已不在本机')
    if (r.srv_uid === null) throw new Error('这封邮件正在移动，请稍后再试')
    return { sync: this.syncs.get(r.account_id)!, path: r.path, uid: r.srv_uid }
  }

  async loadBody(messageId: number): Promise<Message> {
    const m = this.message(messageId)
    if (m.bodyLoaded) return m
    const { sync } = this.locate(messageId)
    try {
      await sync.loadBodies(await sync.connection(), [messageId])
    } catch (e) {
      throw new Error(explain(e))
    }
    const loaded = this.message(messageId)
    if (!loaded.bodyLoaded) throw new Error('服务器没有返回这封邮件的正文')
    this.changed(m.accountId)
    return loaded
  }

  act(threadIds: number[], action: Action, view: View): ActionResult {
    const result = applyAction(this.db, threadIds, action, view)
    this.touched(threadIds)
    return result
  }

  private touched(threadIds: number[]): void {
    const accounts = new Set(threadIds.flatMap((t) =>
      this.db.all<{ account_id: number }>('SELECT DISTINCT account_id FROM messages WHERE thread_id = ?', t).map((r) => r.account_id)))
    for (const id of accounts) {
      this.changed(id)
      this.syncs.get(id)?.request(PUSH_DELAY)
    }
  }

  markMessageUnread(messageId: number): void {
    const m = this.message(messageId)
    this.db.run('UPDATE messages SET seen = 0 WHERE thread_id = ? AND date >= ?', m.threadId, m.date)
    this.touched([m.threadId])
  }

  undo(token: number): void {
    undoAction(this.db, token)
    for (const [id, s] of this.syncs) {
      this.changed(id)
      s.request(500)
    }
  }

  emptyFolder(accountId: number, role: 'trash' | 'junk'): number {
    const { changes } = this.db.run(
      'UPDATE messages SET deleted = 1 WHERE deleted = 0 AND folder_id = (SELECT id FROM folders WHERE account_id = ? AND role = ?)', accountId, role)
    this.changed(accountId)
    this.syncs.get(accountId)?.request()
    return changes
  }

  async sourceData(messageId: number): Promise<Buffer> {
    const { sync, path, uid } = this.locate(messageId)
    try {
      return await fetchSource(await sync.connection(), path, uid)
    } catch (e) {
      throw new Error(explain(e))
    }
  }

  async source(messageId: number): Promise<string> {
    return decodeText(await this.sourceData(messageId), '')
  }

  subjectOf(messageId: number): string {
    return this.message(messageId).subject
  }

  attachmentList(messageId: number): Attachment[] {
    return this.message(messageId).attachments.filter((a) => !a.inline)
  }

  attachmentMeta(messageId: number, part: string): Attachment {
    const meta = this.message(messageId).attachments.find((a) => a.part === part)
    if (!meta) throw new Error('附件不存在')
    return meta
  }

  async attachment(messageId: number, part: string): Promise<{ data: Buffer; meta: Attachment }> {
    const meta = this.attachmentMeta(messageId, part)
    const file = join(this.cacheDir, `${messageId}-${part}`)
    if (existsSync(file)) return { data: readFileSync(file), meta }
    const { sync, path, uid } = this.locate(messageId)
    try {
      const data = await fetchPart(await sync.connection(), path, uid, part, meta.encoding)
      writeFileSync(file, data)
      return { data, meta }
    } catch (e) {
      throw new Error(explain(e))
    }
  }

  contacts(accountId: number, query: string): Address[] {
    const q = `%${query.trim().replace(/[\\%_]/g, '\\$&')}%`
    return this.db.all<Address>(
      "SELECT name, addr FROM contacts WHERE account_id = ? AND (addr LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\') ORDER BY weight DESC LIMIT 8",
      accountId, q, q).map((r) => ({ ...r }))
  }

  // —— 写信 ——

  newDraft(accountId: number): Draft {
    return this.draftStore.create(accountId)
  }

  getDraft(id: string): Draft {
    return this.draftStore.get(id)
  }

  async importDraft(messageId: number): Promise<Draft> {
    const m = await this.loadBody(messageId)
    const draft = this.draftStore.create(m.accountId, {
      to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject,
      html: m.html ?? (m.text ?? '').split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`).join(''),
      inReplyTo: m.references.at(-1) ?? null, references: m.references,
    })
    for (const a of m.attachments) {
      const { data } = await this.attachment(messageId, a.part)
      if (a.inline) draft.html = draft.html.replaceAll(`cid:${a.cid}`, `data:${a.type};base64,${data.toString('base64')}`)
      else draft.attachments.push(this.draftStore.attachData(draft.id, a.name, a.type, data))
    }
    this.draftStore.save(draft)
    this.db.run('UPDATE messages SET deleted = 1 WHERE id = ?', messageId)
    this.changed(m.accountId)
    return draft
  }

  saveDraft(draft: Draft): void {
    this.draftStore.save(draft)
    this.changed(draft.accountId)
    this.syncs.get(draft.accountId)?.request(5000)
  }

  deleteDraft(id: string): void {
    const row = this.db.get<{ account_id: number }>('SELECT account_id FROM drafts WHERE id = ?', id)
    if (!row) {
      this.draftStore.remove(id)
      return
    }
    this.sender.discard(id, row.account_id)
    this.changed(row.account_id)
    this.syncs.get(row.account_id)?.request(1000)
  }

  attachPaths(draftId: string, paths: string[]): DraftAttachment[] {
    return paths.map((p) => this.draftStore.attachPath(draftId, p))
  }

  attachData(draftId: string, name: string, type: string, data: Uint8Array): DraftAttachment {
    return this.draftStore.attachData(draftId, name, type, data)
  }

  async attachFromMessage(draftId: string, messageId: number): Promise<DraftAttachment[]> {
    const out: DraftAttachment[] = []
    for (const a of this.attachmentList(messageId)) {
      const { data } = await this.attachment(messageId, a.part)
      out.push(this.draftStore.attachData(draftId, a.name, a.type, data))
    }
    return out
  }

  send(draft: Draft, sendAt: number | null): OutboxItem {
    return this.sender.queue(draft, sendAt, this.settings().undoSeconds)
  }

  cancelSend(outboxId: number): Draft {
    return this.sender.cancel(outboxId)
  }

  sendNow(outboxId: number): void {
    this.sender.sendNow(outboxId)
  }

  outbox(accountId: number): OutboxItem[] {
    return listOutbox(this.db, 'o.account_id = ?', accountId)
  }

  // —— 规则、模板、设置 ——

  rules(accountId: number): Rule[] {
    return this.db.all<{ id: number; data: string }>('SELECT id, data FROM rules WHERE account_id = ? ORDER BY id', accountId)
      .map((r) => ({ ...(JSON.parse(r.data) as Rule), id: r.id }))
  }

  saveRule(rule: Rule): void {
    if (rule.id) this.db.run('UPDATE rules SET data = ? WHERE id = ?', JSON.stringify(rule), rule.id)
    else this.db.run('INSERT INTO rules (account_id, data) VALUES (?, ?)', rule.accountId, JSON.stringify(rule))
  }

  deleteRule(id: number): void {
    this.db.run('DELETE FROM rules WHERE id = ?', id)
  }

  private arrived(accountId: number, ids: number[]): void {
    const has = (text: string, needle: string) => !needle || text.toLowerCase().includes(needle.toLowerCase())
    const text = (list: Address[]) => list.map((a) => `${a.name} ${a.addr}`).join(' ')
    const rules = this.rules(accountId)
    for (const id of ids) {
      for (const r of rules) {
        const m = this.message(id)
        const match = has(text([m.from]), r.from) && has(text([...m.to, ...m.cc]), r.to) && has(m.subject, r.subject)
          && (!r.hasAttachment || m.attachments.some((a) => !a.inline))
        if (!match) continue
        if (r.markRead) this.db.run('UPDATE messages SET seen = 1 WHERE id = ?', id)
        if (r.star) this.db.run('UPDATE messages SET flagged = 1 WHERE id = ?', id)
        if (typeof r.moveTo === 'number') {
          this.db.run('UPDATE messages SET folder_id = ? WHERE id = ? AND EXISTS (SELECT 1 FROM folders WHERE id = ?)', r.moveTo, id, r.moveTo)
        } else if (r.moveTo) {
          this.db.run('UPDATE messages SET folder_id = (SELECT id FROM folders WHERE account_id = ? AND role = ?) WHERE id = ?', accountId, r.moveTo, id)
        }
      }
      const m = this.message(id)
      if (m.folderRole === 'inbox' && !m.seen) this.notify(id)
    }
  }

  templates(): Template[] {
    return this.db.all<Template>('SELECT id, name, html FROM templates ORDER BY name').map((t) => ({ ...t }))
  }

  saveTemplate(t: Template): void {
    if (t.id) this.db.run('UPDATE templates SET name = ?, html = ? WHERE id = ?', t.name, t.html, t.id)
    else this.db.run('INSERT INTO templates (name, html) VALUES (?, ?)', t.name, t.html)
  }

  deleteTemplate(id: number): void {
    this.db.run('DELETE FROM templates WHERE id = ?', id)
  }

  settings(): Settings {
    const r = this.db.get<{ value: string }>("SELECT value FROM kv WHERE key = 'settings'")
    return { ...defaultSettings, ...(r ? JSON.parse(r.value) as Partial<Settings> : {}) }
  }

  setSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.settings(), ...patch }
    this.db.run("INSERT OR REPLACE INTO kv (key, value) VALUES ('settings', ?)", JSON.stringify(next))
    if (patch.offlineDays !== undefined) for (const s of this.syncs.values()) s.request()
    return next
  }
}
