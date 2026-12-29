import type { Language } from './languages.ts'
import type { DraftAttachment } from './types.ts'

export interface Paper { name: string; size: number; modified: number }
export interface Library { projects: string[]; project: string; files: Paper[] }
export interface ProxyConfig { endpoint: string; model: string; hasToken: boolean }
export interface MailSample { subject: string; snippet: string }
export const groups = ['投稿进度', '返修与校样', '审稿邀请', '学术交流', '其他'] as const
export interface Finding { category: typeof groups[number]; summary: string; next: string; deadline: string }
export interface SiteBox { x: number; y: number; width: number; height: number }

export interface BundleResult {
  attachment: DraftAttachment
  manifestHtml: string
  archiveName: string
}

export interface ProjectLink {
  project: string
  accountId: number
  threadId: number
  subject: string
  snippet: string
  date: number
  linkedAt: number
}

export interface ResearchTodo {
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
  id?: number
  accountId?: number | null
  threadId?: number | null
  project?: string
  title: string
  note?: string
  dueAt?: number | null
}

export interface ResearchApi {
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
