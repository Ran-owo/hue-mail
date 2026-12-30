import { useEffect, useState } from 'react'
import { Check, ChevronRight, ClipboardList, FilePlus2, FolderOpen, Mail, Package, Plus, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import type { Bookmark, Paper, ProxyConfig, RevisionRef, RevisionSource } from '../../shared/research.ts'
import type { RevisionInput, RevisionItem, RevisionRecord } from '../../shared/revision.ts'
import { extractRevision, type RevisionExtraction } from '../../shared/revision-extract.ts'
import { detectLanguage } from '../../shared/languages.ts'
import { api } from '../api.ts'
import { fileSize, shortDate } from '../format.ts'
import { run, toast } from '../store.ts'
import { IconButton } from './controls.tsx'
import { PaperSearch } from './PaperSearch.tsx'
import { Translation } from './Translation.tsx'
import '../styles/revision.css'

interface Props {
  source: RevisionRef
  active: boolean
  initialProject: string
  onProject: (project: string) => void
  onSettings: () => void
  onTodos: () => void
  onSite: (url: string) => void
}
const newItem = (text = ''): RevisionItem => ({ text, done: false, response: '' })
const steps = ['核对返修', '参考文献', '材料与回复']

export function Revision(props: Props) {
  const [data, setData] = useState<{ mail: RevisionSource; projects: string[] }>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let cancelled = false
    setError('')
    void Promise.all([api.revisionSource(props.source), api.researchProjects(props.source.accountId), api.papers()])
      .then(([mail, projects, lib]) => {
        if (!cancelled) setData({ mail, projects: [...new Set([...projects.map(p => p.name), ...lib.projects])] })
      }, e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [retry])
  return <section className="rev-shell" hidden={!props.active} aria-label="返修工作台">
    {data ? <Editor {...props} {...data} /> : <div className="lab-empty">
      {error ? <><p role="alert">{error}</p><button className="btn" onClick={() => setRetry(n => n + 1)}>重试</button></> : '正在读取返修来信…'}
    </div>}
  </section>
}

function Editor({ mail, projects, active, initialProject, onProject, onSettings, onSite, onTodos }: Props & { mail: RevisionSource; projects: string[] }) {
  const { ref, saved } = mail
  const [suggestion] = useState(() => extractRevision(mail.text))
  const [form, setForm] = useState<RevisionInput>(() => saved ?? {
    ...ref, project: initialProject, title: ('返修 · ' + (mail.subject || '回复期刊编辑')).slice(0, 200),
    deadlineText: suggestion.deadlineText, keywords: suggestion.keywords,
    items: suggestion.requirements.length ? suggestion.requirements.map(newItem) : [newItem()],
  })
  const [record, setRecord] = useState(saved)
  const [dirty, setDirty] = useState(!saved)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [config, setConfig] = useState<ProxyConfig>()
  const [sync, setSync] = useState(false)
  const [due, setDue] = useState('')
  const [ai, setAI] = useState<RevisionExtraction>()
  const [excerpt, setExcerpt] = useState(() => mail.text.slice(0, 6000).replace(/[\uD800-\uDBFF]$/, ''))
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [lookup, setLookup] = useState<string>()
  const [reload, setReload] = useState(0)
  const { items, project, title, deadlineText, keywords } = form
  const completed = items.filter(i => i.done).length
  useEffect(() => {
    if (!active) return
    void api.researchConfig().then(setConfig, e => setError(e.message))
    void api.syncStatus(ref.accountId).then(s => setSync(s.enabled), e => setError(e.message))
  }, [active, ref.accountId])
  useEffect(() => {
    if (!record || !active || step !== 1) return
    let cancelled = false
    void api.listBookmarks(ref.accountId, record.project).then(rows => {
      if (!cancelled) setBookmarks(rows)
    }, e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [record, active, step, reload])
  useEffect(() => {
    let cancelled = false
    setDue('')
    if (!deadlineText.trim()) return
    const timer = setTimeout(() => {
      void api.parseDeadline(deadlineText).then(d => {
        const local = new Date(d.dueAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
        const zone = d.timeZone === '-12:00' ? 'AoE (UTC−12)' : d.timeZone
        if (!cancelled) setDue(`${zone} · 北京时间 ${local}`)
      }, () => { if (!cancelled) setDue('请核对日期、时间和时区') })
    }, 180)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [deadlineText])

  function update(patch: Partial<RevisionInput>) {
    setForm(f => ({ ...f, ...patch }))
    setDirty(true)
    setError('')
  }
  function change(index: number, patch: Partial<RevisionItem>) {
    update({ items: items.map((i, n) => n === index ? { ...i, ...patch } : i) })
  }
  async function work(task: () => Promise<void>) {
    setBusy(true); setError('')
    try { await task() } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  function save() {
    void work(async () => {
      if (!project.trim() || !title.trim() || !items.length || items.some(i => !i.text.trim())) throw Error('请填写课题名、待办标题和每条返修要求。')
      if (deadlineText.trim()) await api.parseDeadline(deadlineText)
      const result = await api.saveRevision(form)
      if (record?.project !== result.project) setBookmarks([])
      setForm(result); setRecord(result); setDirty(false); setLookup(undefined)
      onProject(result.project)
      toast(record ? '已更新返修清单和待办' : '已建立返修待办，并关联原信和课题')
    })
  }
  function applySuggestions() {
    if (!ai) return
    const existing = items.filter(i => i.text.trim() || i.response.trim())
    const extra = ai.requirements.filter(text => !existing.some(i => i.text.trim() === text))
    if (existing.length + extra.length > 30) return setError('合并后超过 30 条，请精简清单后再添加。')
    update({ items: [...existing, ...extra.map(newItem)], keywords: keywords || ai.keywords, deadlineText: deadlineText || ai.deadlineText })
    setAI(undefined)
  }
  const locked = dirty || !record
  return <div className="rev-editor">
    <div className="rev-header">
      <div className="rev-id"><ClipboardList size={18} /><b title={mail.subject}>{mail.subject || '返修来信'}</b></div>
      <div className="rev-steps" aria-label="返修步骤">{steps.map((name, i) =>
        <button key={name} type="button" disabled={busy || (i > 0 && locked)} aria-current={step === i ? 'step' : undefined}
          title={i && locked ? '先核对清单并保存待办' : name} onClick={() => { setStep(i); setError('') }}><span>{i + 1}</span>{name}</button>)}</div>
    </div>
    {error && <p className="rev-error" role="alert">{error}</p>}
    <div className="rev-review" hidden={step !== 0}>
      <section className="rev-card rev-letter">
        <div className="rev-row"><Mail size={16} /><b>编辑来信</b><span className="rev-muted selectable">{mail.from}</span></div>
        <div className="rev-scroll">
          {mail.text && <Translation toChinese messageId={ref.messageRowId} text={mail.text} />}
          <div className="rev-plain selectable">{mail.text || '这封信没有文字正文，请查看原信附件，手动录入要求。'}</div>
          {mail.attachments.length > 0 && <p>另有 {mail.attachments.length} 个附件，未自动读取。保存后可在「材料与回复」中导入。</p>}
        </div>
        <details className="rev-ai"><summary><Sparkles size={15} /> 用模型补充提取</summary>
          {config?.endpoint ? <>
            <p>仅将下方文字发给 {new URL(config.endpoint).host}，不含附件。可先删去敏感信息。</p>
            <textarea aria-label="发送到模型的返修片段" maxLength={6000} rows={5} value={excerpt} onChange={e => { setExcerpt(e.target.value); setAI(undefined) }} disabled={busy} />
            <div className="rev-row"><small>{excerpt.length}/6000{mail.text.length > 6000 && ' · 初始仅取前 6000 字'}</small>
              <button className="btn small" disabled={busy || !excerpt.trim()} onClick={() => void work(async () => setAI(await api.extractRevisionAI(config, excerpt)))}>发送片段并提取</button></div>
            {ai && <div className="rev-suggestions"><b>模型建议 · 请核对</b>
              {ai.requirements.map((t, i) => <p key={i}>{i + 1}. {t}</p>)}
              {ai.keywords && <p>检索词：{ai.keywords}</p>}{ai.deadlineText && <p>截止：{ai.deadlineText}</p>}
              <button className="btn small" onClick={applySuggestions}>添加建议，不覆盖已填内容</button></div>}
          </> : <p>翻译和模型提取需要 <button className="link" onClick={onSettings}>配置模型代理</button>，本地提取无需联网。</p>}
        </details>
      </section>
      <section className="rev-card rev-plan">
        <div className="rev-row"><b>返修清单</b><span className="lab-tag">已处理 {completed}/{items.length}</span>
          <button className="link lab-right" disabled={busy || items.length >= 30} onClick={() => update({ items: [...items, newItem()] })}><Plus size={15} />添加要求</button></div>
        <fieldset className="rev-scroll" disabled={busy}>
          <div className="rev-fields">
            <label>课题<input value={project} list="rev-projects" maxLength={60} placeholder="输入或选择课题" onChange={e => update({ project: e.target.value })} /></label>
            <datalist id="rev-projects">{projects.map(p => <option key={p} value={p} />)}</datalist>
            <label>截止时间<input value={deadlineText} maxLength={160} placeholder="2027-05-01 17:00 AoE" onChange={e => update({ deadlineText: e.target.value })} /></label>
          </div>
          <p>{deadlineText.trim() ? due || '正在核对时间…' : '未设截止时间。可只填日期，默认北京时间当天 23:59:59。'}</p>
          {suggestion.evidence && <p className="rev-evidence selectable">原文：{suggestion.evidence}</p>}
          <label>待办标题<input maxLength={200} value={title} onChange={e => update({ title: e.target.value })} /></label>
          <p>{record ? '清单和逐条回复保存在本机。' : suggestion.requirements.length ? '已在本机提取候选要求，请对照原信删改。' : '没有提取到明确要求，请手动填写。'}勾选表示已处理，不会自动完成待办。</p>
          {items.map((item, index) => <div className="rev-item" key={index}>
            <input type="checkbox" aria-label={`已处理第 ${index + 1} 条`} checked={item.done} onChange={e => change(index, { done: e.target.checked })} />
            <textarea aria-label={`返修要求 ${index + 1}`} rows={2} maxLength={500} placeholder="填写编辑或审稿人的要求" value={item.text} onChange={e => change(index, { text: e.target.value })} />
            <IconButton icon={X} label={`删除第 ${index + 1} 条`} onClick={() => update({ items: items.filter((_, i) => i !== index) })} />
            <textarea aria-label={`逐条回复 ${index + 1}`} rows={1} maxLength={2000} placeholder="填写修改说明，生成草稿时会列入回复" value={item.response} onChange={e => change(index, { response: e.target.value })} />
          </div>)}
          <label>参考文献检索词<input value={keywords} maxLength={200} placeholder="关键词或 DOI，确认检索后才会发送" onChange={e => update({ keywords: e.target.value })} /></label>
        </fieldset>
        <p className="rev-privacy">{sync ? '科研同步已开，标题、精简要求、截止时间和原信标识会写入学校邮箱，未端到端加密。' : '仅存本机。如需手机查看，请在两端开启科研同步。'} <button className="link" onClick={onTodos}>科研待办</button></p>
        <div className="rev-row rev-actions">
          <button className={'btn' + (locked ? ' primary' : '')} disabled={busy || !dirty} onClick={save}>{!dirty ? <><Check size={15} />已保存</> : record ? '保存更改' : '确认并创建待办'}</button>
          {!locked && <><button className="btn" onClick={() => setStep(1)}><Search size={15} />检索文献</button>
            <button className="btn primary" onClick={() => setStep(2)}>整理材料<ChevronRight size={15} /></button></>}
        </div>
      </section>
    </div>
    {record && <>
      <div className="rev-literature" hidden={step !== 1}>
        <div className="rev-row"><b>课题收藏 · {bookmarks.length}</b>
          <select aria-label="课题论文收藏" value="" onChange={e => { if (e.target.value) setLookup(e.target.value) }}>
            <option value="">从电脑或手机收藏中选取检索词</option>
            {bookmarks.map(b => <option key={b.uuid} value={b.doi || b.title}>{b.title || b.doi}</option>)}
          </select><IconButton icon={RefreshCw} label="刷新收藏" onClick={() => setReload(n => n + 1)} />
          <button className="btn lab-right" onClick={() => setStep(2)}>整理返修材料<ChevronRight size={15} /></button></div>
        <PaperSearch key={JSON.stringify([record.project, lookup ?? record.keywords])} initialQuery={lookup ?? record.keywords} activeProject={record.project}
          searchPapers={window.hueResearch.searchPapers} savePaperPdf={window.hueResearch.savePaperPdf} onOpenBuiltInWeb={onSite}
          onBookmarkPaper={async paper => {
            await api.saveBookmark({ accountId: ref.accountId, kind: 'paper', project: record.project, paperId: paper.id,
              title: paper.title, doi: paper.doi, url: paper.landingUrl, venue: paper.venue })
            setReload(n => n + 1)
          }} />
      </div>
      <Materials mail={mail} record={record} active={active && step === 2} sync={sync} onTodos={onTodos} />
    </>}
  </div>
}

function replyText(items: RevisionItem[], language: 'zh' | 'en') {
  const zh = language === 'zh'
  const answers = items.flatMap((item, i) => item.response.trim() ? [
    `${zh ? '意见' : 'Comment'} ${i + 1}: ${item.text}\n${zh ? '回复' : 'Response'}: ${item.response}`,
  ] : [])
  return [zh ? '尊敬的编辑：' : 'Dear Editor,',
    zh ? '感谢您和审稿人对稿件的审阅。随信附上本轮返修材料，敬请查收。' : 'Thank you for reviewing our manuscript. Please find the materials for this revision attached.',
    ...answers, zh ? '此致\n敬礼' : 'Best regards,'].join('\n\n')
}

function Materials({ mail, record, active, sync, onTodos }: {
  mail: RevisionSource; record: RevisionRecord; active: boolean; sync: boolean; onTodos: () => void
}) {
  const { project, items, todoId } = record
  const [files, setFiles] = useState<Paper[]>([])
  const [selection, setSelection] = useState<Paper[]>([])
  const [language, setLanguage] = useState<'zh' | 'en'>(() => detectLanguage(mail.text) === 'zh' ? 'zh' : 'en')
  const template = replyText(items, language)
  // 未手动编辑时始终使用最新清单；修改过的正文须由作者决定是否重新生成。
  const [edit, setEdit] = useState<{ body: string; template: string }>()
  const body = edit?.body ?? template
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [refresh, setRefresh] = useState(0)
  const total = selection.reduce((n, f) => n + f.size, 0)
  useEffect(() => {
    setFiles([]); setSelection([]); setError(''); setDraft('')
  }, [project])
  useEffect(() => {
    if (!active) return
    let cancelled = false
    void api.papers(project).then(lib => {
      if (cancelled) return
      setFiles(lib.files)
      setSelection(old => old.filter(f => lib.files.some(x => x.fileId === f.fileId && x.size === f.size && x.modified === f.modified)))
    }, e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [active, project, refresh])
  async function add(task: () => Promise<unknown>) {
    setBusy(true); setError('')
    try { await task(); setRefresh(n => n + 1) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function reply() {
    setBusy(true); setError('')
    try {
      const draftId = draft || await api.revisionReply({ source: mail.ref, todoId, project, files: selection, body, language })
      setDraft(draftId)
      await api.researchWindow({ kind: 'mail', action: { kind: 'revision-draft', draftId } })
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="rev-materials" hidden={!active}>
    <section className="rev-card" onDragOver={e => e.preventDefault()} onDrop={e => {
      e.preventDefault()
      const paths = Array.from(e.dataTransfer.files, file => window.hue.pathForFile(file))
      if (paths.length && !busy && !draft) void add(() => api.importPapers(project, paths))
    }}>
      <div className="rev-row"><b>课题 · {project}</b>
        <IconButton icon={FolderOpen} label="打开课题目录" onClick={() => run(() => api.showPapers(project))} />
        <IconButton icon={RefreshCw} label="刷新返修材料" onClick={() => setRefresh(n => n + 1)} />
        <button className="btn small lab-right" disabled={busy || !!draft} onClick={() => void add(() => api.importPapers(project))}><FilePlus2 size={15} />导入材料</button></div>
      <p>拖入修改稿或回复信。本机各邮箱共用课题文件夹，仅勾选要交给编辑的文件。</p>
      {mail.attachments.length > 0 && <details><summary>从原信导入附件（{mail.attachments.length}）</summary>
        {mail.attachments.map(f => <button key={f.part} className="link" disabled={busy || !!draft} onClick={() => void add(async () => {
          const name = await api.revisionAttachment(mail.ref, project, f.part); toast(`已导入 ${name}`)
        })}>＋ {f.name}</button>)}
      </details>}
      <div className="rev-scroll rev-files">
        {!files.length && <div className="lab-empty"><FolderOpen size={30} />暂无材料</div>}
        {files.map(f => <label key={f.fileId}><input type="checkbox" disabled={busy || !!draft} checked={selection.some(x => x.fileId === f.fileId)}
          onChange={e => setSelection(e.target.checked ? [...selection, f] : selection.filter(x => x.fileId !== f.fileId))} />
          <span>{f.name}<small>{shortDate(f.modified)} · {fileSize(f.size)}</small></span></label>)}
      </div>
      <p>{sync ? '手机「科研 → 速传到电脑」选择同名课题，同步后刷新列表。' : '手机速传需在两端分别开启科研同步。'} <button className="link" onClick={onTodos}>同步设置</button></p>
      <div className="rev-row"><b>已选 {selection.length} 项 · {fileSize(total)}</b><small>ZIP 上限 50 MB</small></div>
    </section>
    <section className="rev-card rev-reply">
      <div className="rev-row"><b>回复原信</b>
        <select aria-label="回复模板语言" className="lab-right" value={language} disabled={busy || !!draft} onChange={e => {
          const next = e.target.value as 'zh' | 'en'
          if (edit && !window.confirm('切换模板会替换下方正文，确定继续？')) return
          setLanguage(next); setEdit(undefined)
        }}><option value="en">英文模板</option><option value="zh">中文模板</option></select></div>
      <p className="selectable">收件人：{mail.recipients.join('、')}{mail.recipients.some(addr => addr !== mail.from) && '（使用原信指定的回复地址，请核对）'}</p>
      {edit && edit.template !== template && !draft && <p>清单已更新，保留了你编辑的正文。<button className="link" onClick={() => {
        if (window.confirm('用最新清单替换手写正文？')) setEdit(undefined)
      }}>按最新清单重写</button></p>}
      <textarea aria-label="返修回复正文" disabled={busy || !!draft} maxLength={100000} value={body} onChange={e => setEdit({ body: e.target.value, template })} />
      <p>模板仅列出已填的逐条回复。生成草稿后，正文、文件清单和 ZIP 可同步到邮箱草稿箱，不会自动发送或完成待办。</p>
      {error && <p role="alert">{error}</p>}
      <button className="btn primary" disabled={busy || (!draft && (!selection.length || !body.trim() || total > 50 * 1024 * 1024))}
        onClick={() => void reply()}><Package size={16} />{draft ? '查看已生成的草稿' : '打包并生成回复草稿'}</button>
    </section>
  </div>
}
