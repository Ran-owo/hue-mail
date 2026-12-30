import { tr } from '../i18n.ts'
import { BookOpen, CalendarClock, CheckSquare, FilePlus2, FileText, FolderOpen, FolderPlus, GitBranch, Globe2, Link2, Mail, MailPlus, Package, Paperclip, Plus, RefreshCw, Search, Settings2, Sparkles, Trash2, ListMinus, Undo2, Unlink, ExternalLink, Maximize, Minimize, PanelTopOpen, X, Minus, Square } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Library, ProjectLink, ResearchTodo, ResearchContext, ResearchReturn, Paper, RevisionRef } from '../../shared/research.ts'
import { api } from '../api.ts'
import { fileSize, shortDate } from '../format.ts'
import { run, toast, useStore } from '../store.ts'
import { IconButton, useMenu } from './controls.tsx'
import { JournalAtlas, type JournalNode } from './JournalAtlas.tsx'
import { PaperSearch, type PaperSearchItem } from './PaperSearch.tsx'
import { ResearchSites } from './ResearchSites.tsx'
import { ResearchMail, ModelSettings } from './ResearchMail.tsx'
import { Revision } from './Revision.tsx'

function sendMail(action: ResearchReturn) {
  run(() => api.researchWindow({ kind: 'mail', action }))
}

function command(kind: 'dock' | 'detach' | 'close' | 'fullscreen' | 'minimize' | 'maximize') {
  run(() => api.researchWindow({ kind }))
}

const tabs = [
  ['files', '课题空间', FileText],
  ['todos', '科研待办', CheckSquare],
  ['revision', '返修', CalendarClock],
  ['atlas', '期刊图谱', GitBranch],
  ['search', '论文检索', Search],
  ['mail', '邮件整理', Sparkles],
  ['sites', '科研网站', Globe2],
  ['model', '模型设置', Settings2],
] as const
type Panel = typeof tabs[number][0]

function ResearchTabs({ panel, select }: { panel: Panel; select: (p: Panel) => void }) {
  const track = useRef<HTMLElement>(null)
  const lens = useRef<HTMLSpanElement>(null)
  const previous = useRef(panel)

  useLayoutEffect(() => {
    const nav = track.current!
    const glass = lens.current!
    const active = nav.querySelector<HTMLButtonElement>('[aria-pressed=true]')!
    // 从上一帧实际显示的位置接续，连点或中途反向时也不会跳回上个标签。
    const current = new DOMMatrixReadOnly(getComputedStyle(glass).transform === 'none'
      ? undefined : getComputedStyle(glass).transform)
    const start = glass.offsetLeft + current.m41
    const width = glass.offsetWidth * current.a
    const end = active.offsetLeft
    const target = active.offsetWidth
    const delta = end - start
    const motion = previous.current !== panel && !matchMedia('(prefers-reduced-motion: reduce)').matches
    previous.current = panel
    function align() {
      glass.getAnimations().forEach(a => a.cancel())
      glass.style.left = active.offsetLeft + 'px'
      glass.style.width = active.offsetWidth + 'px'
    }
    align()
    if (motion && delta) {
      const spread = Math.min(target * .4, Math.abs(delta) * .24)
      const duration = Math.min(475, 300 + Math.abs(delta) * .26)
      const glide = (x: number, w: number, offset: number, scale: number) => ({
        offset, transform: `translate3d(${x - end}px, 0, 0) scale(${w / target}, ${scale})`,
      })
      glass.animate([
        glide(start, width, 0, 1),
        glide(start + delta * .44 - spread / 2, target + spread, .42, .92),
        glide(end + Math.sign(delta) * 2, target - 3, .82, 1.035),
        glide(end, target, 1, 1),
      ], { duration, easing: 'cubic-bezier(.22,.6,.24,1)' })
      const content = nav.parentElement?.nextElementSibling
      if (content && !content.querySelector('.site-host')) {
        content.animate([
          { opacity: .48, transform: 'translateX(' + Math.sign(delta) * 18 + 'px)' },
          { opacity: 1, transform: 'translateX(0)' },
        ], { duration: 245, easing: 'cubic-bezier(.18,.72,.29,1)' })
      }
    }
    const observer = new ResizeObserver(() => {
      if (active.offsetLeft + 'px' !== glass.style.left || active.offsetWidth + 'px' !== glass.style.width) align()
    })
    observer.observe(nav)
    return () => observer.disconnect()
  }, [panel])

  return <nav ref={track} aria-label="科研工具">
    <span ref={lens} className="lab-lens" aria-hidden="true" />
    {tabs.map(([id, name, Icon]) =>
      <button type="button" key={id} aria-pressed={panel === id} onClick={() => select(id)}>
        <Icon size={16} />{tr(name)}
      </button>)}
  </nav>
}

export function Research({ context, detached, full }: { context: ResearchContext; detached: boolean; full: boolean }) {
  useEffect(() => {
    if (context.tab === 'revision' && context.revision) setRevision(context.revision)
    if (context.draftId) setRevision(undefined)
    if (context.draftId) setPanel('files')
    else if (context.tab) setPanel(context.tab)
    if (context.site) setSiteUrl(context.site)
  }, [context])
  const [panel, setPanel] = useState<Panel>(context.tab ?? 'files')
  const [revision, setRevision] = useState(context.revision)
  const [searchJournal, setSearchJournal] = useState<JournalNode | null>(null)
  const [siteUrl, setSiteUrl] = useState<string | undefined>(context.site)
  const [activeProject, setActiveProject] = useState('投稿资料')
  const backend = window.hueResearch
  const { accountId } = useStore()

  function openBuiltInSite(url: string) {
    setSiteUrl(url)
    setPanel('sites')
  }

  function requestPaperCode(paper: PaperSearchItem) {
    const subject = `Request for Code / Data: ${paper.title}`
    const body = `Dear Authors,\n\nI recently read your paper ${paper.title}${paper.venue ? ` (${paper.venue}${paper.year ? `, ${paper.year}` : ''})` : ''} and found it highly relevant to my research.\n\nWould it be possible to share the implementation code or benchmark dataset for academic reference and reproducibility?${paper.doi ? ` (DOI: ${paper.doi})` : ''}\n\nThank you very much for your time and kind assistance.\n\nBest regards,`
    sendMail({ kind: 'compose', subject, body })
  }

  const [syncing, setSyncing] = useState(false)
  const [syncInfo, setSyncInfo] = useState<string>('')

  async function triggerSync() {
    if (!accountId || syncing) return
    setSyncing(true)
    try {
      await backend.syncNow(accountId)
      setSyncInfo('已请求同步')
      toast('已请求同步，可在科研待办查看上次同步时间。')
    } catch (e) {
      setSyncInfo('同步失败')
      toast((e as Error).message, { tone: 'error' })
    } finally {
      setSyncing(false)
    }
  }

  return (
      <main className={'lab lab-page' + (detached ? ' floating' : '') + (full ? ' fullscreen' : '')}>
        <header className="lab-header">
          {(detached || full) && <div className="lab-heading">
            <h2><BookOpen size={20} />{tr('科研箱')}</h2>
            <div className="lab-right" />
            {accountId > 0 && (
              <button
                type="button"
                className="btn"
                disabled={syncing}
                onClick={() => { void triggerSync() }}
                title="通过当前校园邮箱 HueMail-Sync 与支持科研功能的手机端同步"
              >
                <RefreshCw size={14} />
                <span>{syncing ? '同步中…' : (syncInfo || '双端同步')}</span>
              </button>
            )}
            {!context.draftId && <button className="btn" onClick={() => command(detached ? 'dock' : 'detach')}>
              {detached ? <><PanelTopOpen size={16} />放回主窗口</> : <><ExternalLink size={16} />独立窗口</>}
            </button>}
            <IconButton icon={full ? Minimize : Maximize} label={full ? '退出全屏' : '全屏'} onClick={() => command('fullscreen')} />
            {detached && !full && <>
              <IconButton icon={Minus} label="最小化" onClick={() => command('minimize')} />
              <IconButton icon={Square} label="最大化或还原" onClick={() => command('maximize')} />
            </>}
            <IconButton icon={X} label={context.draftId ? '返回草稿' : '关闭科研箱'} onClick={() => command('close')} />
          </div>}
          <ResearchTabs panel={panel} select={setPanel} />
        </header>
        {panel === 'files' && <Papers modal={context} initial={activeProject} onProject={setActiveProject} />}
        {panel === 'todos' && <ResearchTodos resume={context.draftId ? undefined : ref => { setRevision(ref); setPanel('revision') }}
          onDelete={id => { if (id === revision?.messageRowId) setRevision(undefined) }} />}
        {revision && !context.draftId ? <Revision key={`${revision.accountId}:${revision.messageRowId}:${revision.msgid}`}
          source={revision} active={panel === 'revision'} initialProject={activeProject} onProject={setActiveProject}
          onSettings={() => setPanel('model')} onTodos={() => setPanel('todos')} onSite={openBuiltInSite} />
          : panel === 'revision' && <div className="lab-panel"><div className="lab-empty"><Mail size={34} />
            <b>从期刊来信开始返修</b><p>在邮箱中展开具体一封来信，点击发件人旁的「处理返修」。</p>
            {!context.draftId && <button className="btn" onClick={() => setPanel('todos')}>从科研待办继续</button>}
          </div></div>}
        {panel === 'atlas' && (
          <JournalAtlas
            loadPublishers={backend.listJournals}
            onSearchJournal={(journal) => {
              setSearchJournal(journal)
              setPanel('search')
            }}
            onOpenSubmissionSite={(url) => openBuiltInSite(url)}
            onPinTargetJournal={async journal => {
              if (!accountId) throw Error('请先选择邮箱。')
              await backend.pinTargetJournal(accountId, activeProject, journal)
              toast(`已将「${journal.abbr}」标记为目标期刊`)
            }}
          />
        )}
        {panel === 'search' && (
          <PaperSearch
            activeProject={activeProject}
            initialJournal={searchJournal}
            onClearInitialJournal={() => setSearchJournal(null)}
            searchPapers={backend.searchPapers}
            savePaperPdf={backend.savePaperPdf}
            onOpenBuiltInWeb={(url) => openBuiltInSite(url)}
            onComposeRequestCode={(paper) => { void requestPaperCode(paper) }}
            onBookmarkPaper={async (paper) => {
              if (!accountId) throw Error('请先选择邮箱。')
              await backend.saveBookmark({ accountId, kind:'paper', project:activeProject, paperId:paper.id,
                title:paper.title, doi:paper.doi, url:paper.landingUrl, venue:paper.venue })
              toast('已保存到本机收藏')
            }}
          />
        )}
        {panel === 'sites' && <ResearchSites key={siteUrl ?? 'default'} initial={siteUrl} />}
        {panel === 'mail' && <ResearchMail settings={() => setPanel('model')} onTodoSaved={() => setPanel('todos')} />}
        {panel === 'model' && <ModelSettings />}
      </main>
  )
}

function Papers({ modal, initial, onProject }: { modal: ResearchContext; initial: string; onProject: (name: string) => void }) {
  const { accountId, openId, selected } = useStore()
  const [lib, setLib] = useState<Library>({ project: '投稿资料', projects: ['投稿资料'], files: [], hiddenFiles: [] })
  const [links, setLinks] = useState<ProjectLink[]>([])
  const [chosen, choose] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const [menu, openMenu] = useMenu()
  const [showRemoved, setShowRemoved] = useState(false)
  const { project, projects, hiddenFiles } = lib
  const files = showRemoved ? hiddenFiles : lib.files

  function fileMenu(event: React.MouseEvent, file: Paper) {
    event.preventDefault()
    if (busy) return
    const targets = chosen.includes(file.name) && chosen.length > 1
      ? files.filter(f => chosen.includes(f.name)) : [file]
    const action = showRemoved ? '恢复到列表' : '从列表中删除'
    openMenu(event, {
      items: [
        { label: tr('在文件夹中显示'), icon: FolderOpen, run: () => void show(file.name) },
        {
          label: targets.length > 1 ? `${action}（${targets.length} 项）` : action,
          icon: showRemoved ? Undo2 : ListMinus,
          run: () => void changeVisibility(targets),
        },
      ],
      footer: !showRemoved && <p className="menu-note">仅更改列表，文件保留在原位置。</p>,
    })
  }

  function toggleRemoved() {
    choose([])
    setError('')
    setShowRemoved(!showRemoved)
  }

  async function loadLinks(targetProject: string) {
    if (!accountId) return setLinks([])
    try { setLinks(await api.projectThreads(targetProject, accountId)) }
    catch { setLinks([]) }
  }

  async function refresh(load: () => Promise<Library>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const data = await load()
      setLib(data)
      setShowRemoved(false)
      onProject(data.project)
      choose([])
      setFolder('')
      setAdding(false)
      await loadLinks(data.project)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void refresh(() => api.papers(initial)) }, [])

  function attach(bundle = false) {
    sendMail({ kind: 'papers', project, names: chosen, bundle })
  }

  async function changeVisibility(targets: Paper[]) {
    if (busy || !targets.length) return
    setBusy(true)
    setError('')
    try {
      const data = await api.setPapersHidden(project, targets.map(f => f.fileId), !showRemoved)
      setLib(data)
      const remaining = showRemoved ? data.hiddenFiles : data.files
      choose(names => names.filter(name => remaining.some(file => file.name === name)))
      if (!data.hiddenFiles.length) setShowRemoved(false)
      toast(showRemoved
        ? `已将 ${targets.length} 个文件恢复到列表`
        : `已从列表移除 ${targets.length} 个文件，文件仍在原文件夹`)
    } catch {
      setError('无法更新文件列表，请刷新后重试。')
    } finally { setBusy(false) }
  }

  const linkTargets = selected.size ? [...selected] : openId ? [openId] : []
  async function linkCurrent() {
    if (!accountId || !linkTargets.length) return
    setBusy(true)
    setError('')
    try {
      for (const tid of linkTargets) await api.linkProjectThread(project, accountId, tid)
      await loadLinks(project)
      toast(`已关联 ${linkTargets.length} 封邮件到「${project}」`)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function unlink(threadId: number) {
    if (!accountId) return
    try {
      await api.unlinkProjectThread(project, accountId, threadId)
      await loadLinks(project)
    } catch (e) { setError((e as Error).message) }
  }

  const show = (name?: string) => api.showPapers(project, name).catch(e => setError(e.message))

  return <div className="lab-panel">
    <div className="lab-tools">
      <select className="field-input" aria-label={tr('项目')} disabled={busy} value={project} onChange={e => void refresh(() => api.papers(e.target.value))}>
        {projects.map(p => <option key={p} value={p}>{p === '投稿资料' || p === '邮件附件' ? tr(p) : p}</option>)}
      </select>
      <button className="btn" onClick={() => setAdding(!adding)}><FolderPlus size={16} />{tr('新建项目')}</button>
      <IconButton icon={FolderOpen} label={tr('打开项目文件夹')} onClick={() => void show()} />
      <IconButton icon={RefreshCw} label={tr('刷新文件')} onClick={() => void refresh(() => api.papers(project))} />
      {linkTargets.length > 0 && (
        <button className="btn" disabled={busy} onClick={() => void linkCurrent()}>
          <Link2 size={15} />关联当前邮件（{linkTargets.length}）
        </button>
      )}
      <button className="btn primary lab-right" disabled={busy} onClick={() => void refresh(() => api.importPapers(project))}><FilePlus2 size={16} />{tr('导入文件')}</button>
    </div>
    {adding && <form className="lab-tools" onSubmit={e => { e.preventDefault(); void refresh(() => api.papers(folder.trim(), true)) }}>
      <input required className="field-input" aria-label={tr('项目名称')} autoFocus placeholder={tr('项目名称')} maxLength={60} value={folder} onChange={e => setFolder(e.target.value)} />
      <button className="btn primary" disabled={busy || !folder.trim()}>{tr('创建')}</button>
      <button type="button" className="btn" onClick={() => setAdding(false)}>{tr('取消')}</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {links.length > 0 && (
      <div className="review-list" style={{ maxHeight: 132, overflowY: 'auto', flex: '0 0 auto', paddingBottom: 6 }}>
        {links.map(l => (
          <div key={l.threadId} className="lab-line">
            <button type="button" className="link" style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1, textAlign: 'left' }}
              onClick={() => sendMail({ kind: 'thread', threadId: l.threadId })}>
              <Mail size={15} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.subject || tr('（无主题）')}</span>
            </button>
            <small>{shortDate(l.date)}</small>
            <IconButton icon={Unlink} label="取消关联" onClick={() => void unlink(l.threadId)} />
          </div>
        ))}
      </div>
    )}
    {showRemoved && <small>已从列表移除的文件仍保存在课题文件夹中，可随时恢复显示。</small>}
    <div className={'lab-scroll paper-list' + (over ? ' is-over' : '')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={e => {
        e.preventDefault()
        setOver(false)
        const paths = Array.from(e.dataTransfer.files, f => window.hue.pathForFile(f))
        if (paths.length) void refresh(() => api.importPapers(project, paths))
      }}>
      {files.map(f => <div key={f.fileId} className="lab-line" onContextMenu={event => fileMenu(event, f)}>
        <label><input type="checkbox" disabled={busy} checked={chosen.includes(f.name)} onChange={e => choose(e.target.checked ? [...chosen, f.name] : chosen.filter(n => n !== f.name))} />
          <FileText size={18} /><span title={f.name}>{f.name}</span></label>
        <small>{fileSize(f.size)}</small><small>{shortDate(f.modified)}</small>
        <IconButton icon={FolderOpen} label={tr('在文件夹中显示')} onClick={() => void show(f.name)} />
      </div>)}
      {!files.length && <div className="lab-empty"><FolderOpen size={38} strokeWidth={1.4} /><b>{busy ? tr('正在读取文件…') : tr('拖入论文、图表或投稿信')}</b>
        <p>{tr('这里保存独立副本。同名文件按序号保留。')}</p></div>}
    </div>
    {menu}
    <footer className="lab-tools">
      <small>{chosen.length ? tr('已选 ') + chosen.length + tr(' 个文件') : files.length + tr(' 个文件')} · {links.length} 封关联邮件 · {tr('仅存本机，本机各邮箱共用')}</small>
      {hiddenFiles.length > 0 && <button className="link" disabled={busy} onClick={toggleRemoved}>
        {showRemoved ? '返回文件列表' : `已移除 (${hiddenFiles.length})`}
      </button>}
      {(chosen.length > 1 || (showRemoved && chosen.length === 1)) && <button className="btn" disabled={busy}
        title={showRemoved ? '恢复到列表' : '仅更改列表，文件保留在原位置'}
        onClick={() => void changeVisibility(files.filter(f => chosen.includes(f.name)))}>
        {showRemoved ? <><Undo2 size={16} />恢复所选</> : <><ListMinus size={16} />从列表中删除</>} ({chosen.length})
      </button>}
      {!showRemoved && <button className="btn lab-right" disabled={!chosen.length || busy} onClick={() => attach(true)}>
        <Package size={16} />{modal.draftId ? '打包 ZIP 并插入清单' : '一键打包 ZIP 并写信'}
      </button>}
      {!showRemoved && <button className="btn primary" disabled={!chosen.length || busy} onClick={() => void attach()}>
        {modal.draftId ? <><Paperclip size={16} />{tr('添加到草稿')}</> : <><MailPlus size={16} />{tr('作为附件写信')}</>}
      </button>}
    </footer>
  </div>
}

function dueBadge(dueAt: number | null, done: boolean): { text: string; urgent: boolean } {
  if (!dueAt) return { text: '未设截止日', urgent: false }
  const diffHours = (dueAt - Date.now()) / 3_600_000
  if (done) return { text: `截止 ${shortDate(dueAt)}`, urgent: false }
  if (diffHours < 0) return { text: `已逾期 ${Math.ceil(Math.abs(diffHours) / 24)} 天`, urgent: true }
  if (diffHours <= 24) return { text: `24h 内截止（${Math.max(1, Math.ceil(diffHours))}h）`, urgent: true }
  const days = Math.ceil(diffHours / 24)
  return { text: `剩 ${days} 天 · ${shortDate(dueAt)}`, urgent: days <= 3 }
}

function ResearchTodos({ resume, onDelete }: { resume?: (ref: RevisionRef) => void; onDelete: (messageId: number) => void }) {
  const { accountId, openId } = useStore()
  const [revisions, setRevisions] = useState<Array<RevisionRef & { todoId: number }>>([])
  const [syncLabel, setSyncLabel] = useState('')
  const [todos, setTodos] = useState<ResearchTodo[]>([])
  const [title, setTitle] = useState('')
  const [project, setProject] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [syncOn, setSyncOn] = useState(false)
  async function load() {
    setBusy(true)
    setError('')
    try {
      const [all, links, status] = await Promise.all([api.researchTodos(), api.revisionList(accountId), api.syncStatus(accountId)])
      setTodos(all.filter(item => item.accountId === accountId || item.accountId === null))
      setRevisions(links)
      setSyncOn(status.enabled)
      setSyncLabel(status.enabled ? status.error || `待同步 ${status.pending} 项 · ${status.lastSync ? '上次同步 ' + new Date(status.lastSync).toLocaleString() : '等待首次同步'}` : '')
    }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [accountId])

  async function toggleSync() {
    if (!accountId) return
    if (!syncOn && !window.confirm('开启后会将已有和新增的课题、待办及返修要求摘要、邮件标识、收藏发件人、论文题录和目标期刊写入学校邮箱 HueMail-Sync 目录，并接收手机速传。服务器记录没有端到端加密，关闭后仍保留。是否继续？')) return
    try { await api.setHueSyncEnabled(accountId,!syncOn); await load() }
    catch (e) { setError((e as Error).message) }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setBusy(true)
    setError('')
    try {
      await api.saveResearchTodo({
        accountId: accountId || null,
        threadId: openId,
        project: project.trim(),
        title: title.trim(),
        note: note.trim(),
        deadlineText: dueDate.trim(),
      })
      setTitle('')
      setNote('')
      setDueDate('')
      setAdding(false)
      await load()
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  async function toggle(item: ResearchTodo) {
    try {
      await api.toggleResearchTodo(item.id, !item.done)
      await load()
    } catch (e) { setError((e as Error).message) }
  }

  async function remove(id: number) {
    const linked = revisions.find(r => r.todoId === id)
    if (linked && !window.confirm('删除待办后将无法继续本机的返修清单与逐条回复。确定删除？')) return
    try {
      await api.deleteResearchTodo(id)
      if (linked) onDelete(linked.messageRowId)
      await load()
    } catch (e) { setError((e as Error).message) }
  }

  const pending = todos.filter(t => !t.done).length

  return <div className="lab-panel">
    <div className="lab-tools">
      <b>科研待办与 DDL 追踪</b>
      {accountId && <button className="btn" disabled={busy} onClick={() => void toggleSync()}>{syncOn ? '关闭科研同步' : '开启科研同步'}</button>}
      {syncOn && <button className="btn" disabled={busy} onClick={() => run(async () => { await api.syncNow(accountId); toast('已请求同步，请稍后刷新') })}>立即同步</button>}
      <IconButton icon={RefreshCw} label="刷新待办与同步状态" disabled={busy} onClick={() => void load()} />
      <small>共 {todos.length} 项 · 待完成 {pending} 项 · 本地 SQLite 持久保存</small>
      <button className="btn primary lab-right" onClick={() => setAdding(!adding)}><Plus size={16} />新建待办</button>
    </div>
    {syncLabel && <small role="status">{syncLabel}</small>}
    {adding && (
      <form className="lab-tools" style={{ flexWrap: 'wrap' }} onSubmit={e => void create(e)}>
        <input required className="field-input" style={{ flex: '2 1 220px' }} placeholder="待办事项（如：回复审稿人意见 / 提交开题报告）" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} autoFocus />
        <input className="field-input" style={{ flex: '1 1 130px' }} placeholder="所属课题（可选）" maxLength={60} value={project} onChange={e => setProject(e.target.value)} />
        <input className="field-input" type="text" aria-label="截止时间和时区" placeholder="2027-05-01 17:00 AoE" value={dueDate} onChange={e => setDueDate(e.target.value)} />
        <input className="field-input" style={{ flex: '2 1 220px' }} placeholder="备注 / 下一步动作（可选）" maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
        <button className="btn primary" disabled={busy || !title.trim()}>{tr('保存')}</button>
        <button type="button" className="btn" onClick={() => setAdding(false)}>{tr('取消')}</button>
      </form>
    )}
    {error && <p role="alert">{error}</p>}
    <div className="lab-scroll review-list">
      {!todos.length && <div className="lab-empty"><CalendarClock size={38} strokeWidth={1.4} /><b>暂无科研待办</b><p>可点击右上角新建，或在「邮件整理」中将返修截稿与导师反馈一键转为待办。</p></div>}
      {todos.map(item => {
        const badge = dueBadge(item.dueAt, item.done)
        const revision = revisions.find(r => r.todoId === item.id)
        return (
          <div key={item.id} className="review-item" style={{ opacity: item.done ? 0.6 : 1 }}>
            <div className="lab-line">
              <label>
                <input type="checkbox" checked={item.done} onChange={() => void toggle(item)} />
                <span style={{ textDecoration: item.done ? 'line-through' : 'none', fontWeight: 600 }}>{item.title}</span>
              </label>
              {item.project && <b className="lab-tag">{item.project}</b>}
              {revision && resume && <button className="btn small" onClick={() => resume(revision)}>继续返修</button>}
              <small style={{ color: badge.urgent ? 'var(--danger, #c62828)' : undefined, fontWeight: badge.urgent ? 600 : 400 }}>{badge.text}</small>
              {item.threadId && (
                <IconButton icon={Mail} label="打开关联邮件" onClick={() => sendMail({ kind: 'thread', threadId: item.threadId! })} />
              )}
              <IconButton icon={Trash2} label="删除待办" onClick={() => void remove(item.id)} />
            </div>
            {item.deadlineText && !item.note.includes(item.deadlineText) && <p className="selectable">原文截止 · {item.deadlineText} {item.dueTimezone ?? '（时间待核对）'}</p>}
            {item.note && <p className="selectable" style={{ whiteSpace: 'pre-wrap' }}>{item.note}</p>}
          </div>
        )
      })}
    </div>
  </div>
}
