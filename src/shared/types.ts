import type { ResearchApi, BookmarkApi } from './research.ts'

export interface Address {
  name: string
  addr: string
}

export type Role = 'inbox' | 'sent' | 'drafts' | 'junk' | 'trash' | 'archive'

export interface ServerConfig {
  microsoftClientId?: string
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
}

export interface AccountInput extends ServerConfig {
  email: string
  name: string
  password: string
}

export interface Account extends ServerConfig {
  id: number
  email: string
  name: string
  signature: string
}

export interface Folder {
  id: number
  accountId: number
  path: string
  name: string
  role: Role | null
  unread: number
}

/** `folder:<id>` 表示用户自建文件夹 */
export type View =
  | 'inbox' | 'starred' | 'snoozed' | 'sent' | 'drafts' | 'outbox'
  | 'archive' | 'all' | 'junk' | 'trash' | `folder:${number}`

export type ListFilter = 'all' | 'unread' | 'starred' | 'attachment'

export interface ThreadQuery {
  accountId: number
  view: View
  search?: string
  filter?: ListFilter
  limit: number
}

export interface ThreadItem {
  kind: 'thread' | 'draft'
  key: string
  threadId: number
  draftId?: string
  /** 来自其他客户端、尚未导入本机的服务器草稿 */
  draftMessageId?: number
  people: { name: string; addr: string; unread: boolean }[]
  subject: string
  snippet: string
  date: number
  count: number
  unread: boolean
  starred: boolean
  attachments: string[]
  snoozeUntil: number | null
  folderName: string
}

export interface ThreadPage {
  items: ThreadItem[]
  hasMore: boolean
}

export interface Attachment {
  part: string
  name: string
  type: string
  size: number
  cid: string | null
  inline: boolean
  encoding: string
}

export interface Message {
  id: number
  accountId: number
  threadId: number
  folderId: number
  folderRole: Role | null
  folderName: string
  msgid: string
  references: string[]
  subject: string
  from: Address
  to: Address[]
  cc: Address[]
  bcc: Address[]
  replyTo: Address[]
  date: number
  seen: boolean
  flagged: boolean
  snippet: string
  attachments: Attachment[]
  html: string | null
  text: string | null
  bodyLoaded: boolean
  unsubscribe: string | null
}

export type Action =
  | { type: 'read' | 'unread' | 'star' | 'unstar' | 'archive' | 'trash' | 'junk' | 'inbox' | 'delete' | 'unsnooze' }
  | { type: 'move'; folderId: number }
  | { type: 'snooze'; until: number }

export interface ActionResult {
  count: number
  undo: number | null
}

export interface DraftAttachment {
  id: string
  name: string
  type: string
  size: number
}

export interface Draft {
  id: string
  accountId: number
  to: Address[]
  cc: Address[]
  bcc: Address[]
  subject: string
  html: string
  quote: string
  attachments: DraftAttachment[]
  inReplyTo: string | null
  references: string[]
  replyToMessageId: number | null
  receipt: boolean
  updatedAt: number
}

export type OutboxState = 'pending' | 'sending' | 'failed'

export interface OutboxItem {
  id: number
  accountId: number
  draft: Draft
  sendAt: number
  scheduled: boolean
  state: OutboxState
  error: string | null
}

export interface Counts {
  inbox: number
  junk: number
  drafts: number
  outbox: number
  snoozed: number
  folders: Record<number, number>
}

export interface Rule {
  id: number
  accountId: number
  from: string
  to: string
  subject: string
  hasAttachment: boolean
  markRead: boolean
  star: boolean
  moveTo: number | 'archive' | 'trash' | null
}

export interface Template {
  id: number
  name: string
  html: string
}

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  accent: 'jade' | 'lake' | 'plum' | 'amber' | 'graphite'
  density: 'comfortable' | 'compact'
  undoSeconds: 0 | 5 | 10 | 20 | 30
  remoteImages: 'ask' | 'always'
  trustedSenders: string[]
  notifications: boolean
  closeToTray: boolean
  openAtLogin: boolean
  /** 0 表示全部 */
  offlineDays: number
  shortcuts: boolean
}

export const defaultSettings: Settings = {
  theme: 'system',
  accent: 'lake',
  density: 'comfortable',
  undoSeconds: 5,
  remoteImages: 'ask',
  trustedSenders: [],
  notifications: true,
  closeToTray: true,
  openAtLogin: false,
  offlineDays: 90,
  shortcuts: true,
}

export interface SyncStatus {
  accountId: number
  state: 'connecting' | 'syncing' | 'idle' | 'offline' | 'auth'
  detail: string
}

export type AppEvent =
  | { type: 'research-init'; context: import('./research.ts').ResearchContext }
  | { type: 'research-mode'; mode: 'docked' | 'detached' | 'closed'; fullscreen: boolean }
  | { type: 'research-return'; accountId: number; action: import('./research.ts').ResearchReturn }
  | { type: 'open-site'; url: string }
  | { type: 'research-site'; host: string; warning: string; revision: number }
  | { type: 'changed'; accountId: number }
  | { type: 'accounts' }
  | { type: 'status'; status: SyncStatus }
  | { type: 'sent'; outboxId: number }
  | { type: 'send-failed'; outboxId: number; error: string }
  | { type: 'new-mail'; accountId: number; threadId: number; from: string; subject: string; snippet: string }
  | { type: 'open-thread'; accountId: number; threadId: number }
  | { type: 'compose'; to: string; subject: string; body: string; cc: string }

export interface Api extends ResearchApi, BookmarkApi {
  accounts(): Account[]
  statuses(): SyncStatus[]
  addAccount(input: AccountInput): Promise<Account>
  updateAccount(id: number, patch: { name?: string; signature?: string }): void
  updatePassword(id: number, password: string): Promise<void>
  removeAccount(id: number): Promise<void>
  folders(accountId: number): Folder[]
  createFolder(accountId: number, name: string): Promise<void>
  renameFolder(folderId: number, name: string): Promise<void>
  deleteFolder(folderId: number): Promise<void>
  counts(accountId: number): Counts
  threads(query: ThreadQuery): ThreadPage
  thread(threadId: number): Message[]
  loadBody(messageId: number): Promise<Message>
  act(threadIds: number[], action: Action, view: View): ActionResult
  markMessageUnread(messageId: number): void
  undo(token: number): void
  emptyFolder(accountId: number, role: 'trash' | 'junk'): number
  source(messageId: number): Promise<string>
  sync(accountId: number): void
  contacts(accountId: number, query: string): Address[]
  newDraft(accountId: number): Draft
  getDraft(id: string): Draft
  importDraft(messageId: number): Promise<Draft>
  saveDraft(draft: Draft): void
  deleteDraft(id: string): void
  attachPaths(draftId: string, paths: string[]): DraftAttachment[]
  attachData(draftId: string, name: string, type: string, data: Uint8Array): DraftAttachment
  attachFromMessage(draftId: string, messageId: number): Promise<DraftAttachment[]>
  send(draft: Draft, sendAt: number | null): OutboxItem
  cancelSend(outboxId: number): Draft
  sendNow(outboxId: number): void
  outbox(accountId: number): OutboxItem[]
  rules(accountId: number): Rule[]
  saveRule(rule: Rule): void
  deleteRule(id: number): void
  templates(): Template[]
  saveTemplate(template: Template): void
  deleteTemplate(id: number): void
  syncStatus(accountId:number): import('./research.ts').HueSyncStatus
  syncNow(accountId:number): void
  favoriteSenders(accountId:number): string[]
  setFavoriteSender(accountId:number, address:string, on:boolean): void
  deleteResearchProject(accountId:number, uuid:string): void
  hueSyncStatus(accountId: number): import('./research.ts').HueSyncStatus
  setHueSyncEnabled(accountId: number, enabled: boolean): import('./research.ts').HueSyncStatus
  syncResearch(accountId: number): void
  researchProjects(accountId: number): import('./research.ts').ResearchProject[]
  createResearchProject(accountId: number, name: string): import('./research.ts').ResearchProject
  researchTodos(project?: string): import('./research.ts').ResearchTodo[]
  saveResearchTodo(input: import('./research.ts').ResearchTodoInput): import('./research.ts').ResearchTodo
  toggleResearchTodo(id: number, done: boolean): void
  deleteResearchTodo(id: number): void
  projectThreads(project: string, accountId: number): import('./research.ts').ProjectLink[]
  linkProjectThread(project: string, accountId: number, threadId: number): void
  unlinkProjectThread(project: string, accountId: number, threadId: number): void
  settings(): Settings
  setSettings(patch: Partial<Settings>): Settings
  // 以下由 Electron 外壳实现
  pickFiles(draftId: string): Promise<DraftAttachment[]>
  openAttachment(messageId: number, part: string): Promise<void>
  saveAttachment(messageId: number, part: string): Promise<string | null>
  saveAllAttachments(messageId: number): Promise<string | null>
  saveSource(messageId: number): Promise<string | null>
  print(html: string): Promise<void>
  openExternal(url: string): Promise<void>
  openReader(threadId: number, dragged?: boolean): void | Promise<void>
  version(): string
  setDefaultMail(): Promise<void>
  /** 任务栏角标，PNG data URL */
  setBadge(image: string | null, label: string): void
}

export type ApiMethod = keyof Api

export interface Bridge {
  call<M extends ApiMethod>(method: M, ...args: Parameters<Api[M]>): Promise<Awaited<ReturnType<Api[M]>>>
  on(listener: (event: AppEvent) => void): () => void
  pathForFile(file: File): string
}
