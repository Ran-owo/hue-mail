import type { Language } from './languages.ts'
import type { DraftAttachment, ThreadItem, View } from './types.ts'
import type { RevisionInput, RevisionRecord } from './revision.ts'
import type { RevisionExtraction } from './revision-extract.ts'

export interface Paper {
  fileId: string
  name: string
  size: number
  modified: number
}
export interface Library {
  projects: string[]
  project: string
  files: Paper[]
  hiddenFiles: Paper[]
}
export interface ProxyConfig {
  endpoint: string
  model: string
  hasToken: boolean
}
export interface MailSample {
  subject: string
  snippet: string
}
export const groups = ['投稿进度', '返修与校样', '审稿邀请', '学术交流', '其他'] as const
export interface Finding {
  category: (typeof groups)[number]
  summary: string
  next: string
  deadline: string
}
export interface SiteBox {
  x: number
  y: number
  width: number
  height: number
}

export interface BundleResult {
  attachment: DraftAttachment
  manifestHtml: string
  archiveName: string
}

export interface ProjectLink {
  uuid: string
  projectUuid: string
  messageId: string | null
  project: string
  accountId: number
  threadId: number
  subject: string
  snippet: string
  date: number
  linkedAt: number
}

export interface Deadline {
  raw: string
  dueAt: number
  timeZone: string
  dateOnly: boolean
}
export interface ResearchProject {
  uuid: string
  name: string
  accountId: number
}
export interface HueSyncStatus {
  enabled: boolean
  pending: number
  lastSync: number | null
  error: string | null
}
export interface ResearchTodo {
  uuid: string
  projectUuid: string | null
  messageId: string | null
  dueTimezone: string | null
  timeZone: string | null
  deadlineText: string
  dateOnly: boolean
  id: number
  accountId: number | null
  threadId: number | null
  project: string
  title: string
  note: string
  dueAt: number | null
  done: boolean
  createdAt: number
  updatedAt: number
}

export interface ResearchTodoInput {
  /** 精确时间优先于旧版 dueAt。无时区时默认 Asia/Shanghai。 */
  deadlineText?: string
  dueTimezone?: string
  timeZone?: string
  messageId?: string | null
  id?: number
  accountId?: number | null
  threadId?: number | null
  project?: string
  title: string
  note?: string
  dueAt?: number | null
}

export type JournalDiscipline = 'general' | 'cs_ai' | 'energy_ee' | 'edu_social' | 'sci_bio'

export interface JournalNode {
  id: string
  publisherId: string
  flagshipId?: string
  name: string
  cnName?: string
  abbr: string
  issn: string
  eissn?: string
  discipline: JournalDiscipline
  tierHint: string
  oaType: 'hybrid' | 'gold_oa' | 'diamond_oa' | 'subscription'
  submissionUrl: string
  scholarQuery: string
  scopeTags: string[]
  checklistTemplate: string[]
}

export interface JournalPublisher {
  id: string
  name: string
  cnName: string
  tagline: string
  accentColor: string
  flagshipName: string
  flagshipSummary: string
  journals: JournalNode[]
}

export interface PaperSearchQuery {
  query: string
  issn?: string
  journalName?: string
  source?: 'all' | 'openalex' | 'arxiv'
  yearFrom?: number
  yearTo?: number
  minCitations?: number
  sortBy?: 'relevance' | 'cited' | 'date'
  limit?: number
}

export interface PaperSearchItem {
  id: string
  source: 'openalex' | 'arxiv'
  title: string
  authors: string[]
  year: number | null
  venue: string
  issn?: string
  doi?: string
  abstract?: string
  citedByCount?: number
  pdfUrl?: string
  landingUrl: string
  bibtex: string
}

export interface PaperSearchResponse {
  items: PaperSearchItem[]
  warnings: string[]
  scholarUrl: string
}

export interface SavePaperPdfInput {
  project: string
  title: string
  pdfUrl: string
  doi?: string
}
export interface SavedPaper {
  savedPath: string
  fileName: string
  size: number
}
export interface Bookmark {
  uuid: string
  project: string
  title: string
  doi: string
  landingUrl: string
  paperId: string
}
export interface TargetJournal {
  uuid: string
  project: string
  journalId: string
  name: string
  issn: string
}
export interface BookmarkInput {
  accountId?: number
  project: string
  kind: 'paper'
  title: string
  doi?: string
  url: string
  venue: string
  paperId?: string
}
export interface BookmarkApi {
  saveBookmark(input:BookmarkInput): Promise<void>
  deleteBookmark(accountId:number,uuid:string): Promise<void>
  listBookmarks(accountId: number, project?: string): Promise<Bookmark[]>
}
export interface AtlasApi extends BookmarkApi {
  listJournals(): Promise<JournalPublisher[]>
  searchPapers(query: PaperSearchQuery): Promise<PaperSearchResponse>
  savePaperPdf(input: SavePaperPdfInput): Promise<SavedPaper>
  bookmarkPaper(accountId: number, project: string, paper: PaperSearchItem): Promise<Bookmark>
  pinTargetJournal(accountId: number, project: string, journal: Pick<JournalNode,'id'>): Promise<TargetJournal>
  listTargetJournals(accountId: number, project?: string): Promise<TargetJournal[]>
}
declare global {
  interface Window {
    hueResearch: AtlasApi & {
      syncStatus(accountId:number): Promise<HueSyncStatus>
      syncNow(accountId:number): Promise<void>
      setHueSyncEnabled(accountId:number,enabled:boolean): Promise<HueSyncStatus>
    }
  }
}

export type ResearchTab = 'files' | 'todos' | 'atlas' | 'search' | 'mail' | 'sites' | 'model' | 'revision'

export type RevisionRef = Pick<RevisionInput, 'accountId' | 'messageRowId' | 'msgid' | 'threadId'>
export interface RevisionSource {
  ref: RevisionRef
  subject: string
  from: string
  recipients: string[]
  text: string
  attachments: { name: string; part: string }[]
  saved: RevisionRecord | null
}
export interface RevisionReply {
  source: RevisionRef
  todoId: number
  project: string
  files: Paper[]
  body: string
  language: 'zh' | 'en'
}

export interface ResearchContext {
  accountId: number
  view: View
  items: ThreadItem[]
  selected: number[]
  openId: number | null
  accent: string
  tab?: ResearchTab
  site?: string
  draftId?: string
  revision?: RevisionRef
}

export type ResearchReturn =
  | { kind: 'star'; threadId: number; starred: boolean }
  | { kind: 'thread'; threadId: number }
  | { kind: 'move'; threadIds: number[] }
  | { kind: 'compose'; subject: string; body: string }
  | { kind: 'revision-draft'; draftId: string }
  | { kind: 'papers'; project: string; names: string[]; bundle: boolean }

export type WorkspaceCommand =
  | { kind: 'open'; context: ResearchContext; dragged?: boolean }
  | { kind: 'layout'; left: number }
  | { kind: 'detach' | 'dock' | 'close' | 'fullscreen' | 'minimize' | 'maximize' | 'hide' }
  | { kind: 'mail'; action: ResearchReturn }

export interface ResearchApi extends Omit<AtlasApi, keyof BookmarkApi> {
  revisionSource(source: RevisionRef): Promise<RevisionSource>
  revisionList(accountId: number): Array<RevisionRef & { todoId: number }>
  saveRevision(input: RevisionInput): Promise<RevisionRecord>
  revisionAttachment(source: RevisionRef, project: string, part: string): Promise<string>
  revisionReply(input: RevisionReply): Promise<string>
  extractRevisionAI(config: ProxyConfig, text: string): Promise<RevisionExtraction>
  parseDeadline(text: string, fallbackZone?: string): Deadline
  researchWindow(command: WorkspaceCommand): void
  setPapersHidden(project: string, fileIds: string[], hidden: boolean): Promise<Library>
  papers(project?: string, create?: boolean): Promise<Library>
  importPapers(project: string, paths?: string[]): Promise<Library>
  savePaper(messageId: number, part: string): Promise<string>
  showPapers(project: string, file?: string): Promise<void>
  attachPapers(draftId: string, project: string, names: string[]): Promise<DraftAttachment[]>
  bundlePapers(draftId: string, project: string, names: string[]): Promise<BundleResult>
  researchConfig(): ProxyConfig
  configureResearch(endpoint: string, model: string, token: string): ProxyConfig
  organizeResearch(config: ProxyConfig, samples: MailSample[]): Promise<Finding[]>
  translateText(messageId: number, target: Language, text: string): Promise<string>
  siteText(revision: number): Promise<string>
  researchWeb(action: 'open' | 'resize' | 'back' | 'reload' | 'close', box?: SiteBox, url?: string): void
}
