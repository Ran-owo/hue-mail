import { tr, locale } from './i18n.ts'
import { create } from 'zustand'
import {
  defaultSettings,
  type Account, type Action, type AppEvent, type Counts, type Draft, type Folder, type ListFilter, type Message, type OutboxItem,
  type Settings, type SyncStatus, type ThreadItem, type View,
} from '../shared/types.ts'
import { api } from './api.ts'
import { displayName, parseAddresses } from './format.ts'
import { buildQuote } from './html.ts'
import type { ResearchTab, RevisionRef } from '../shared/research.ts'

export interface Toast { id: number; text: string; tone: 'info' | 'error'; action?: { label: string; run: () => void } }
export interface ComposerState { draft: Draft; mode: 'normal' | 'minimized' | 'full' }
export type SettingsTab = 'general' | 'account' | 'rules' | 'templates' | 'shortcuts' | 'about'
export type Modal =
  | { kind: 'settings'; tab: SettingsTab }
  | { kind: 'palette' }
  | { kind: 'research'; dragged?: boolean; draftId?: string; onFiles?: (files: Draft['attachments']) => void; onBundle?: (res: import('../shared/research.ts').BundleResult) => void; tab?: ResearchTab; site?: string; revision?: RevisionRef }
  | { kind: 'move'; threadIds: number[] }
  | { kind: 'addAccount' }
  | { kind: 'source'; text: string }
  | { kind: 'prompt'; title: string; value: string; submit: string; run: (value: string) => Promise<void> }
  | { kind: 'confirm'; title: string; body: string; submit: string; run: () => Promise<void> | void }

interface State {
  ready: boolean
  accounts: Account[]
  accountId: number
  view: View
  filter: ListFilter
  search: string
  items: ThreadItem[]
  hasMore: boolean
  limit: number
  loading: boolean
  outbox: OutboxItem[]
  folders: Folder[]
  counts: Counts
  statuses: Record<number, SyncStatus>
  settings: Settings
  openId: number | null
  messages: Message[]
  selected: Set<number>
  toasts: Toast[]
  composers: ComposerState[]
  modal: Modal | null
}

const emptyCounts: Counts = { inbox: 0, junk: 0, drafts: 0, outbox: 0, snoozed: 0, folders: {} }
const PAGE = 60

export const useStore = create<State>()(() => ({
  ready: false, accounts: [], accountId: 0, view: 'inbox', filter: 'all', search: '', items: [], hasMore: false, limit: PAGE, loading: true,
  outbox: [], folders: [], counts: emptyCounts, statuses: {}, settings: defaultSettings, openId: null, messages: [], selected: new Set(),
  toasts: [], composers: [], modal: null,
}))

const get = useStore.getState
const set = useStore.setState

// —— 提示 ——

let toastId = 0
export function toast(text: string, opts: { tone?: Toast['tone']; action?: Toast['action']; ms?: number } = {}): number {
  const id = ++toastId
  // 普通提示只留最新一条，错误提示保留到用户看过
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.tone === 'error').slice(-2), { id, text, tone: opts.tone ?? 'info', action: opts.action }] }))
  setTimeout(() => dismiss(id), opts.ms ?? (opts.tone === 'error' ? 8000 : 5000))
  return id
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
export const fail = (e: unknown) => { toast((e as Error).message, { tone: 'error' }) }

/** 包装界面事件里的异步操作，失败时给出提示 */
export const run = (fn: () => Promise<unknown>) => { fn().catch(fail) }

// —— 数据加载 ——

let loadSeq = 0
export async function reload(): Promise<void> {
  const { accountId, view, filter, search, limit, openId } = get()
  if (!accountId) return
  const seq = ++loadSeq
  const [page, counts, folders, outbox, messages] = await Promise.all([
    api.threads({ accountId, view, filter, search, limit }), api.counts(accountId), api.folders(accountId), api.outbox(accountId),
    openId === null ? [] : api.thread(openId),
  ])
  if (seq !== loadSeq) return
  const items = page.items
  const before = get().items
  // 在“未读”里打开邮件后它会变成已读，此时让它留在原位，避免列表跳动
  const kept = before.findIndex((t) => t.kind === 'thread' && t.threadId === openId)
  if (openId !== null && messages.length && kept >= 0 && (filter === 'unread' || /is:unread/.test(search)) && !items.some((t) => t.threadId === openId)) {
    items.splice(Math.min(kept, items.length), 0, { ...before[kept], unread: messages.some((m) => !m.seen), starred: messages.some((m) => m.flagged) })
  }
  const visible = new Set(items.map((t) => t.threadId))
  set((s) => ({
    items, hasMore: page.hasMore, counts, folders, outbox, loading: false,
    messages: s.openId === openId ? messages : s.messages,
    openId: s.openId === openId && !messages.length ? null : s.openId,
    selected: new Set([...s.selected].filter((id) => visible.has(id))),
  }))
}

let reloadTimer = 0
function reloadSoon(): void {
  window.clearTimeout(reloadTimer)
  reloadTimer = window.setTimeout(() => run(reload), 80)
}

async function loadAccounts(): Promise<void> {
  const accounts = await api.accounts()
  const { accountId } = get()
  const current = accounts.some((a) => a.id === accountId) ? accountId : accounts[0]?.id ?? 0
  const statuses = Object.fromEntries((await api.statuses()).map((s) => [s.accountId, s]))
  set((s) => ({ accounts, statuses, ...(current === s.accountId ? {} : { accountId: current, ...fresh, view: 'inbox', search: '' }) }))
  await reload()
}

export async function init(): Promise<void> {
  window.hue.on(onEvent)
  useStore.subscribe((state, prev) => {
    if (prev.modal?.kind === 'research' && state.modal?.kind !== 'research')
      run(() => api.researchWindow({ kind: 'hide' }))
  })
  set({ settings: await api.settings() })
  await loadAccounts()
  set({ ready: true })
}

function onEvent(e: AppEvent): void {
  switch (e.type) {
    case 'research-mode':
      if (e.mode === 'docked') {
        if (get().modal?.kind !== 'research') set({ modal: { kind: 'research' } })
      } else if (get().modal?.kind === 'research') closeModal()
      break
    case 'research-return': {
      const action = e.action
      const picker = get().modal
      if (e.accountId !== get().accountId) switchAccount(e.accountId)
      if (action.kind === 'star') {
        act([action.threadId], { type: action.starred ? 'star' : 'unstar' })
        break
      }
      if (picker?.kind === 'research') closeModal()
      if (action.kind === 'thread') openThread(action.threadId)
      if (action.kind === 'move') openModal({kind:'move', threadIds: action.threadIds})
      if (action.kind === 'compose') run(() => compose({subject: action.subject}, action.body))
      if (action.kind === 'revision-draft') run(async () => {
        const draft = await api.getDraft(action.draftId)
        if (draft.accountId !== e.accountId || draft.accountId !== get().accountId) throw Error('请切回原邮箱，在草稿箱查看返修回复。')
        openComposer(draft)
        toast('已生成返修回复草稿。请核对收件人、回复内容和附件后再发送。')
      })
      if (action.kind === 'papers') run(async () => {
        const {project, names, bundle} = action
        if (picker?.kind === 'research' && picker.draftId) {
          if (bundle) picker.onBundle?.(await api.bundlePapers(picker.draftId, project, names))
          else picker.onFiles?.(await api.attachPapers(picker.draftId, project, names))
        } else {
          const files = {project, names}
          await compose({}, '', bundle ? undefined : files, bundle ? files : undefined)
        }
      })
      break
    }
    case 'changed':
      if (e.accountId === get().accountId) reloadSoon()
      break
    case 'accounts': run(loadAccounts); break
    case 'status': set((s) => ({ statuses: { ...s.statuses, [e.status.accountId]: e.status } })); break
    case 'sent': toast(tr('邮件已发送'), { ms: 3000 }); break
    case 'send-failed':
      toast(e.error, { tone: 'error', action: { label: tr('查看发件箱'), run: () => go('outbox') } })
      break
    case 'open-site':
      if (get().modal) run(() => api.openExternal(e.url))
      else openModal({ kind: 'research', tab: 'sites', site: e.url })
      break
    case 'open-thread':
      if (e.accountId !== get().accountId) switchAccount(e.accountId)
      go('inbox')
      openThread(e.threadId)
      break
    case 'compose': run(() => compose({ to: parseAddresses(e.to), cc: parseAddresses(e.cc), subject: e.subject }, e.body)); break
  }
}

// —— 导航 ——

const fresh = { items: [], limit: PAGE, loading: true, hasMore: false, openId: null, messages: [], selected: new Set<number>() }

export function go(view: View): void {
  if (get().modal?.kind === 'research') closeModal()
  set({ ...fresh, view, search: '', filter: 'all' })
  run(reload)
}
export function setSearch(search: string): void {
  set({ ...fresh, search })
  run(reload)
}
export function setFilter(filter: ListFilter): void {
  set({ ...fresh, filter })
  run(reload)
}
export function loadMore(): void {
  if (!get().hasMore || get().loading) return
  set((s) => ({ limit: s.limit + PAGE, loading: true }))
  run(reload)
}
export function switchAccount(accountId: number): void {
  if (get().modal?.kind === 'research') closeModal()
  set({ ...fresh, accountId, view: 'inbox', search: '', filter: 'all' })
  run(reload)
}

let openSeq = 0
export function openThread(threadId: number): void {
  const seq = ++openSeq
  const item = get().items.find((t) => t.threadId === threadId)
  run(async () => {
    const messages = await api.thread(threadId)
    if (seq !== openSeq) return
    set({ openId: threadId, messages })
    if (item?.unread ?? messages.some((m) => !m.seen)) await api.act([threadId], { type: 'read' }, get().view)
  })
}
export function closeThread(): void {
  openSeq++
  set({ openId: null, messages: [] })
}

export function openItem(item: ThreadItem): void {
  if (item.kind === 'thread') openThread(item.threadId)
  else run(async () => openComposer(item.draftId ? await api.getDraft(item.draftId) : await api.importDraft(item.draftMessageId!)))
}

export function step(delta: number): void {
  const { items, openId } = get()
  const threads = items.filter((t) => t.kind === 'thread')
  const i = threads.findIndex((t) => t.threadId === openId)
  const next = i < 0 ? threads[0] : threads[i + delta]
  if (next) openThread(next.threadId)
  if (threads.length - i < 10) loadMore()
}

export function toggleSelect(threadId: number): void {
  set((s) => {
    const selected = new Set(s.selected)
    if (!selected.delete(threadId)) selected.add(threadId)
    return { selected }
  })
}
export function selectRange(threadId: number): void {
  const { items, selected, openId } = get()
  const ids = items.filter((t) => t.kind === 'thread').map((t) => t.threadId)
  const anchor = [...selected].at(-1) ?? openId ?? threadId
  const [a, b] = [ids.indexOf(anchor), ids.indexOf(threadId)].sort((x, y) => x - y)
  set({ selected: new Set([...selected, ...ids.slice(Math.max(0, a), b + 1)]) })
}
export function selectAll(): void {
  set((s) => ({ selected: new Set(s.items.filter((t) => t.kind === 'thread').map((t) => t.threadId)) }))
}
export const clearSelection = () => set({ selected: new Set() })

// —— 邮件操作 ——

const doneText: Partial<Record<Action['type'], string>> = {
  archive: '已归档', trash: '已移到“已删除”', junk: '已标记为垃圾邮件', inbox: '已移到收件箱', move: '已移动', snooze: '已设为稍后处理',
  unsnooze: '已取消稍后处理', delete: '已永久删除',
}

/** 当前操作对象：优先多选，其次打开的会话 */
export function targetIds(): number[] {
  const { selected, openId } = get()
  return selected.size ? [...selected] : openId === null ? [] : [openId]
}

export function act(threadIds: number[], action: Action): void {
  if (!threadIds.length) return
  const { view, items, openId } = get()
  run(async () => {
    const leaves = !['read', 'unread', 'star', 'unstar'].includes(action.type)
    const result = await api.act(threadIds, action, view)
    if (!result.count) {
      if (leaves) toast(action.type === 'archive' ? tr('这些邮件不需要归档') : tr('没有可以执行此操作的邮件'))
      return
    }
    if (action.type === 'unread' && openId !== null && threadIds.includes(openId)) closeThread()
    if (leaves) {
      const moved = new Set(threadIds)
      const stays = view === 'all' || view === 'starred' || view === 'sent' || !!get().search
      if (openId !== null && moved.has(openId) && !stays) {
        const i = items.findIndex((t) => t.threadId === openId)
        const next = [...items.slice(i + 1), ...items.slice(0, i).reverse()].find((t) => t.kind === 'thread' && !moved.has(t.threadId))
        if (next && threadIds.length === 1) openThread(next.threadId)
        else closeThread()
      }
      const text = `${threadIds.length > 1 ? `${threadIds.length} ${tr('个会话')} ` : ''}${tr(doneText[action.type] ?? "")}`
      const { undo } = result
      const id = toast(text, undo === null ? {} : { action: { label: tr('撤销'), run: () => undoAct(undo) } })
      lastUndo = undo === null ? null : { token: undo, toast: id }
    }
    clearSelection()
    await reload()
  })
}

let lastUndo: { token: number; toast: number } | null = null
function undoAct(token: number): void {
  lastUndo = null
  run(async () => {
    await api.undo(token)
    toast(tr('已撤销'), { ms: 2000 })
  })
}
export function undoLast(): void {
  if (!lastUndo) return
  dismiss(lastUndo.toast)
  undoAct(lastUndo.token)
}

/** 在“已删除/垃圾邮件”里再次删除即为永久删除，需要确认 */
export function trashOrDelete(threadIds: number[]): void {
  if (!threadIds.length) return
  if (get().view !== 'trash') return act(threadIds, { type: 'trash' })
  set({
    modal: {
      kind: 'confirm', title: `${tr('永久删除')} ${threadIds.length > 1 ? `${threadIds.length} ${tr('个会话')}` : tr('这个会话')}?`,
      body: tr('服务器上的邮件会一并删除。'), submit: tr('永久删除'), run: () => act(threadIds, { type: 'delete' }),
    },
  })
}

export function toggleStar(item: { threadId: number; starred: boolean }): void {
  act([item.threadId], { type: item.starred ? 'unstar' : 'star' })
}

// —— 写信 ——

const signatureOf = (accountId: number) => get().accounts.find((a) => a.id === accountId)?.signature ?? ''
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

export function openComposer(draft: Draft): void {
  set((s) => {
    const others = s.composers.filter((c) => c.draft.id !== draft.id)
      .map((c, i, all) => (i >= all.length - 1 ? c : { ...c, mode: 'minimized' as const }))
    return { composers: [...others, { draft, mode: 'normal' }] }
  })
}
export function setComposerMode(id: string, mode: ComposerState['mode']): void {
  set((s) => ({ composers: s.composers.map((c) => (c.draft.id === id ? { ...c, mode } : c)) }))
}
export function closeComposer(id: string): void {
  set((s) => ({ composers: s.composers.filter((c) => c.draft.id !== id) }))
}

export async function compose(
  seed: Partial<Draft> = {},
  body = '',
  papers?: { project: string; names: string[] },
  bundle?: { project: string; names: string[] },
): Promise<void> {
  const { accountId } = get()
  if (!accountId) return
  if (get().modal?.kind === 'research') closeModal()
  const sig = signatureOf(accountId)
  const text = body ? body.split(/\r?\n/).map((l) => `<p>${escape(l)}</p>`).join('') : '<p></p>'
  const draft = await api.newDraft(accountId)
  const message = { ...draft, html: text + (sig ? `<p></p>${sig}` : ''), ...seed }
  if (bundle) {
    const res = await api.bundlePapers(draft.id, bundle.project, bundle.names)
    message.attachments = [res.attachment]
    message.html = res.manifestHtml + (body ? text : '') + (sig ? `<p></p>${sig}` : '')
    if (!message.subject) message.subject = `${bundle.project} · 课题资料汇总`
    await api.saveDraft(message)
  } else if (papers) {
    message.attachments = await api.attachPapers(draft.id, papers.project, papers.names)
    await api.saveDraft(message)
  }
  openComposer(message)
}

const prefixed = (prefix: string, subject: string) =>
  new RegExp(`^\\s*(${prefix === '回复' ? 're|回复|答复' : 'fw|fwd|转发'})\\s*[:：]`, 'i').test(subject) ? subject : `${prefix}：${subject}`

export async function respond(message: Message, kind: 'reply' | 'replyAll' | 'forward'): Promise<void> {
  const m = await api.loadBody(message.id)
  const me = get().accounts.find((a) => a.id === m.accountId)!.email.toLowerCase()
  const mine = m.from.addr.toLowerCase() === me
  const seed: Partial<Draft> = {
    quote: buildQuote(m, kind === 'forward' ? 'forward' : 'reply'),
    subject: prefixed(kind === 'forward' ? '转发' : '回复', m.subject),
  }
  if (kind !== 'forward') {
    seed.to = mine ? m.to : m.replyTo.length ? m.replyTo : [m.from]
    seed.inReplyTo = m.msgid
    seed.references = [...m.references, m.msgid]
    seed.replyToMessageId = m.id
    if (kind === 'replyAll') {
      const used = new Set([me, ...seed.to.map((a) => a.addr.toLowerCase())])
      const rest = (list: Message['to']) => list.filter((a) => {
        const k = a.addr.toLowerCase()
        return !used.has(k) && !!used.add(k)
      })
      seed.cc = [...(mine ? [] : rest(m.to)), ...rest(m.cc)]
    }
  }
  const sig = signatureOf(m.accountId)
  const draft: Draft = { ...await api.newDraft(m.accountId), html: `<p></p>${sig ? `<p></p>${sig}` : ''}`, ...seed }
  if (kind === 'forward') draft.attachments = await api.attachFromMessage(draft.id, m.id)
  openComposer(draft)
}

export async function send(draft: Draft, sendAt: number | null): Promise<void> {
  const item = await api.send(draft, sendAt)
  closeComposer(draft.id)
  const seconds = get().settings.undoSeconds
  if (sendAt === null && seconds === 0) return
  toast(sendAt === null ? locale === 'zh' ? `${seconds} 秒后发出` : `${tr('发送倒计时')} ${seconds} s` : tr('已安排定时发送'), {
    ms: sendAt === null ? seconds * 1000 - 300 : 6000,
    action: { label: tr('撤销'), run: () => cancelSend(item.id) },
  })
}
export function cancelSend(outboxId: number): void {
  run(async () => openComposer(await api.cancelSend(outboxId)))
}

// —— 其他 ——

export function openModal(modal: Modal) {
  if (modal.kind !== 'research' || !modal.dragged) set({ modal })
  if (modal.kind !== 'research') return
  const { accountId, items, openId, selected, settings, view } = get()
  void api.researchWindow({ kind: 'open', dragged: modal.dragged, context: {
    accountId, items, openId, selected: [...selected], accent: settings.accent, view,
    draftId: modal.draftId, tab: modal.tab, site: modal.site, revision: modal.revision,
  } }).catch(e => { if (get().modal === modal) closeModal(); fail(e) })
}
export const closeModal = () => set({ modal: null })
export function patchSettings(patch: Partial<Settings>): void {
  run(async () => set({ settings: await api.setSettings(patch) }))
}
export const senderLabel = (m: Message) => (get().accounts.some((a) => a.email === m.from.addr) ? tr('我') : displayName(m.from))

export const viewNames: Record<string, string> = {
  inbox: '收件箱', starred: '星标', snoozed: '稍后处理', sent: '已发送', drafts: '草稿', outbox: '发件箱',
  archive: '归档', all: '所有邮件', junk: '垃圾邮件', trash: '已删除',
}
export const viewName = (view: View, folders: Folder[]) =>
  viewNames[view] ? tr(viewNames[view]) : folders.find((f) => `folder:${f.id}` === view)?.name ?? tr('文件夹')
