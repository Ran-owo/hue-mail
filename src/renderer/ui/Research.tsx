import { tr } from '../i18n.ts'
import { BookOpen, CalendarClock, CheckSquare, FilePlus2, FileText, FolderOpen, FolderPlus, Globe2, Link2, Mail, MailPlus, Package, Paperclip, Plus, RefreshCw, Settings2, Sparkles, Trash2, Unlink, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Library, ProjectLink, ResearchTodo } from '../../shared/research.ts'
import { api } from '../api.ts'
import { fileSize, shortDate } from '../format.ts'
import { closeModal, compose, openThread, toast, useStore, type Modal } from '../store.ts'
import { Dialog, IconButton } from './controls.tsx'
import { ResearchSites } from './ResearchSites.tsx'
import { ResearchMail, ModelSettings } from './ResearchMail.tsx'

type ResearchModal = Extract<Modal, { kind: 'research' }>
const tabs = [
  ['files', '课题空间', FileText], ['todos', '科研待办', CheckSquare], ['mail', '邮件整理', Sparkles], ['sites', '科研网站', Globe2], ['model', '模型设置', Settings2],
] as const
type Panel = typeof tabs[number][0]

export function Research({ modal }: { modal: ResearchModal }) {
  const [panel, setPanel] = useState<Panel>(modal.tab ?? 'files')
  return (
    <Dialog title={tr('科研箱')} bare width={990} onClose={closeModal}>
      <div className="lab">
        <header className="lab-header">
          <h2><BookOpen size={21} />{tr('科研箱')}</h2>
          <nav>{tabs.map(([id, name, Icon]) =>
            <button type="button" key={id} aria-pressed={panel === id} onClick={() => setPanel(id)}><Icon size={16} />{tr(name)}</button>)}</nav>
          <IconButton icon={X} label={tr('关闭科研箱')} onClick={closeModal} />
        </header>
        {panel === 'files' && <Papers modal={modal} />}
        {panel === 'todos' && <ResearchTodos />}
        {panel === 'sites' && <ResearchSites initial={modal.site} />}
        {panel === 'mail' && <ResearchMail settings={() => setPanel('model')} onTodoSaved={() => setPanel('todos')} />}
        {panel === 'model' && <ModelSettings />}
      </div>
    </Dialog>
  )
}

function Papers({ modal }: { modal: ResearchModal }) {
  const { accountId, openId, selected } = useStore()
  const [lib, setLib] = useState<Library>({ project: '投稿资料', projects: ['投稿资料'], files: [] })
  const [links, setLinks] = useState<ProjectLink[]>([])
  const [chosen, choose] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const { project, projects, files } = lib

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
      choose([])
      setFolder('')
      setAdding(false)
      await loadLinks(data.project)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void refresh(() => api.papers()) }, [])

  async function attach() {
    setBusy(true)
    try {
      if (modal.draftId && modal.onFiles) modal.onFiles(await api.attachPapers(modal.draftId, project, chosen))
      else await compose({}, '', { project, names: chosen })
      closeModal()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function bundle() {
    setBusy(true)
    setError('')
    try {
      if (modal.draftId && modal.onBundle) {
        const res = await api.bundlePapers(modal.draftId, project, chosen)
        modal.onBundle(res)
        toast(`已打包 ${res.archiveName} 并插入附件清单`)
      } else {
        await compose({}, '', undefined, { project, names: chosen })
      }
      closeModal()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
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
              onClick={() => { openThread(l.threadId); closeModal() }}>
              <Mail size={15} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.subject || tr('（无主题）')}</span>
            </button>
            <small>{shortDate(l.date)}</small>
            <IconButton icon={Unlink} label="取消关联" onClick={() => void unlink(l.threadId)} />
          </div>
        ))}
      </div>
    )}
    <div className={'lab-scroll paper-list' + (over ? ' is-over' : '')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={e => {
        e.preventDefault()
        setOver(false)
        const paths = Array.from(e.dataTransfer.files, f => window.hue.pathForFile(f))
        if (paths.length) void refresh(() => api.importPapers(project, paths))
      }}>
      {files.map(f => <div key={f.name} className="lab-line">
        <label><input type="checkbox" checked={chosen.includes(f.name)} onChange={e => choose(e.target.checked ? [...chosen, f.name] : chosen.filter(n => n !== f.name))} />
          <FileText size={18} /><span title={f.name}>{f.name}</span></label>
        <small>{fileSize(f.size)}</small><small>{shortDate(f.modified)}</small>
        <IconButton icon={FolderOpen} label={tr('在文件夹中显示')} onClick={() => void show(f.name)} />
      </div>)}
      {!files.length && <div className="lab-empty"><FolderOpen size={38} strokeWidth={1.4} /><b>{busy ? tr('正在读取文件…') : tr('拖入论文、图表或投稿信')}</b>
        <p>{tr('这里保存独立副本。同名文件按序号保留。')}</p></div>}
    </div>
    <footer className="lab-tools">
      <small>{chosen.length ? tr('已选 ') + chosen.length + tr(' 个文件') : files.length + tr(' 个文件')} · {links.length} 封关联邮件 · {tr('仅存本机，本机各邮箱共用')}</small>
      <button className="btn lab-right" disabled={!chosen.length || busy} onClick={() => void bundle()}>
        <Package size={16} />{modal.draftId ? '打包 ZIP 并插入清单' : '一键打包 ZIP 并写信'}
      </button>
      <button className="btn primary" disabled={!chosen.length || busy} onClick={() => void attach()}>
        {modal.draftId ? <><Paperclip size={16} />{tr('添加到草稿')}</> : <><MailPlus size={16} />{tr('作为附件写信')}</>}
      </button>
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

function ResearchTodos() {
  const { accountId, openId } = useStore()
  const [todos, setTodos] = useState<ResearchTodo[]>([])
  const [title, setTitle] = useState('')
  const [project, setProject] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    setBusy(true)
    setError('')
    try { setTodos(await api.researchTodos()) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setBusy(true)
    setError('')
    try {
      const dueAt = dueDate ? new Date(dueDate + 'T23:59:59').getTime() : null
      await api.saveResearchTodo({
        accountId: accountId || null,
        threadId: openId,
        project: project.trim(),
        title: title.trim(),
        note: note.trim(),
        dueAt: dueAt && Number.isFinite(dueAt) ? dueAt : null,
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
    try {
      await api.deleteResearchTodo(id)
      await load()
    } catch (e) { setError((e as Error).message) }
  }

  const pending = todos.filter(t => !t.done).length

  return <div className="lab-panel">
    <div className="lab-tools">
      <b>科研待办与 DDL 追踪</b>
      <small>共 {todos.length} 项 · 待完成 {pending} 项 · 本地 SQLite 持久保存</small>
      <button className="btn primary lab-right" onClick={() => setAdding(!adding)}><Plus size={16} />新建待办</button>
    </div>
    {adding && (
      <form className="lab-tools" style={{ flexWrap: 'wrap' }} onSubmit={e => void create(e)}>
        <input required className="field-input" style={{ flex: '2 1 220px' }} placeholder="待办事项（如：回复审稿人意见 / 提交开题报告）" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} autoFocus />
        <input className="field-input" style={{ flex: '1 1 130px' }} placeholder="所属课题（可选）" maxLength={60} value={project} onChange={e => setProject(e.target.value)} />
        <input className="field-input" type="date" aria-label="截止日期" value={dueDate} onChange={e => setDueDate(e.target.value)} />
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
        return (
          <div key={item.id} className="review-item" style={{ opacity: item.done ? 0.6 : 1 }}>
            <div className="lab-line">
              <label>
                <input type="checkbox" checked={item.done} onChange={() => void toggle(item)} />
                <span style={{ textDecoration: item.done ? 'line-through' : 'none', fontWeight: 600 }}>{item.title}</span>
              </label>
              {item.project && <b className="lab-tag">{item.project}</b>}
              <small style={{ color: badge.urgent ? 'var(--danger, #c62828)' : undefined, fontWeight: badge.urgent ? 600 : 400 }}>{badge.text}</small>
              {item.threadId && (
                <IconButton icon={Mail} label="打开关联邮件" onClick={() => { openThread(item.threadId!); closeModal() }} />
              )}
              <IconButton icon={Trash2} label="删除待办" onClick={() => void remove(item.id)} />
            </div>
            {item.note && <p className="selectable">{item.note}</p>}
          </div>
        )
      })}
    </div>
  </div>
}
