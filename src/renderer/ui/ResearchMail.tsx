import { tr, locale } from '../i18n.ts'
import { FolderInput, Settings2, Sparkles, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { groups, type Finding, type ProxyConfig } from '../../shared/research.ts'
import { api } from '../api.ts'
import { act, openModal, useStore } from '../store.ts'
import { IconButton } from './controls.tsx'

const blank: ProxyConfig = { endpoint: '', model: '', hasToken: false }

export function ModelSettings() {
  const [saved, setSaved] = useState(blank)
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  function load(config: ProxyConfig) {
    setSaved(config)
    setUrl(config.endpoint)
    setModel(config.model)
    setToken('')
  }
  useEffect(() => { void api.researchConfig().then(load).catch(e => setError(e.message)) }, [])
  async function change(action: 'save' | 'test' | 'clear') {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      if (action === 'test') {
        const [result] = await api.organizeResearch(saved, [{ subject: '示例稿件已收到', snippet: '编辑部已收到您的论文，正在初审。' }])
        setStatus(tr('连接成功，示例分类为「') + tr(result.category) + (locale === 'zh' ? '」。' : ''))
      } else {
        load(action === 'save' ? await api.configureResearch(url.trim(), model.trim(), token.trim()) : await api.configureResearch('', '', ''))
        setStatus(action === 'save' ? tr('已保存。可前往「邮件整理」选择会话。') : tr('已清除本机代理设置。'))
      }
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="lab-panel"><form className="lab-scroll proxy-form" onSubmit={e => { e.preventDefault(); void change('save') }}>
    <h3>{tr('Cloudflare 模型代理')}</h3>
    <p>{tr('模型 API Key 只放在云端。这里填写你自己的代理信息，本机各邮箱共用。')}</p>
    <label>{tr('完整的 Chat Completions 地址')}
      <input required type="url" placeholder="https://your-worker.workers.dev/v1/chat/completions" value={url} onChange={e => setUrl(e.target.value)} /></label>
    <label>{tr('模型名称')}<input required placeholder={tr('与代理中的 MODEL 一致')} value={model} onChange={e => setModel(e.target.value)} /></label>
    <label>{tr('代理访问令牌（可选）')}<input type="password" autoComplete="new-password" value={token} onChange={e => setToken(e.target.value)}
      placeholder={saved.hasToken && saved.endpoint === url ? tr('已加密保存，留空沿用') : tr('代理无需鉴权时留空，勿填模型密钥')} /></label>
    <small>{tr('地址按原样使用，支持代理根地址。超时 25 秒。测试仅发送虚构样例，可能产生调用费用。')}</small>
    <div className="lab-tools">
      <button disabled={busy} className="btn primary">{tr('保存设置')}</button>
      <button disabled={busy || !saved.endpoint || !!token || saved.endpoint !== url || saved.model !== model} type="button" className="btn" onClick={() => void change('test')}>{tr('测试连接')}</button>
      {saved.endpoint && <button disabled={busy} type="button" className="btn danger lab-right" onClick={() => void change('clear')}>{tr('清除配置')}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <p role="status">{busy ? tr('处理中…') : status}</p>
  </form></div>
}

// 只在本次运行中保留建议，按账户和会话最近更新时间区分。
const suggestions = new Map<string, Finding>()

function parseDeadline(raw: string): number | null {
  const m = raw.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59)
  return Number.isFinite(d.getTime()) ? d.getTime() : null
}

export function ResearchMail({ settings, onTodoSaved }: { settings: () => void; onTodoSaved?: () => void }) {
  const { accountId, items, selected, openId } = useStore()
  const [config, setConfig] = useState(blank)
  const [chosen, choose] = useState(() => new Set(selected.size ? selected : openId ? [openId] : []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [group, setGroup] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => { void api.researchConfig().then(setConfig).catch(e => setError(e.message)) }, [])
  const list = items.filter(t => t.kind === 'thread').map(t => {
    const key = [accountId, t.threadId, t.date].join('/')
    return { ...t, key, finding: suggestions.get(key), subject: t.subject.slice(0, 180), snippet: t.snippet.slice(0, 300) }
  })
  const visible = list.filter(t => (!group || group === t.finding?.category) && (t.subject + t.snippet).toLowerCase().includes(query.trim().toLowerCase()))
  const batch = visible.filter(t => chosen.has(t.threadId))
  const allowed = batch.length > 0 && batch.length <= 12
  async function analyze() {
    setBusy(true)
    setError('')
    try {
      const results = await api.organizeResearch(config, batch.map(({ subject, snippet }) => ({ subject, snippet })))
      results.forEach((result, i) => suggestions.set(batch[i].key, result))
      setGroup('')
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function toTodo(threadId: number, subject: string, finding: Finding) {
    try {
      await api.saveResearchTodo({
        accountId: accountId || null,
        threadId,
        project: finding.category,
        title: finding.summary || subject,
        note: [finding.next, finding.deadline ? `原文截止：${finding.deadline}` : ''].filter(Boolean).join(' · '),
        dueAt: parseDeadline(finding.deadline),
      })
      onTodoSaved?.()
    } catch (e) { setError((e as Error).message) }
  }
  return <div className="lab-panel">
    <div className="lab-tools">
      <input className="field-input" aria-label={tr('筛选会话')} placeholder={tr('筛选当前列表中的邮件')} value={query} onChange={e => setQuery(e.target.value)} disabled={busy} />
      <select className="field-input" aria-label={tr('分类')} value={group} onChange={e => setGroup(e.target.value)} disabled={busy}>
        <option value="">{tr('全部分类')}</option>{groups.map(g => <option key={g} value={g}>{tr(g)}</option>)}
      </select>
      <button className="btn" disabled={busy} onClick={() => choose(new Set(visible.slice(0, 12).map(t => t.threadId)))}>{tr('选前 12 封')}</button>
      <button className="btn" disabled={busy} onClick={() => choose(new Set())}>{tr('清空选择')}</button>
      <button className="btn lab-right" disabled={busy || !batch.length} onClick={() => openModal({ kind: 'move', threadIds: batch.map(t => t.threadId) })}><FolderInput size={16} />{tr('移动到…')}</button>
    </div>
    <small>{config.endpoint ? tr('点击整理后，将所选主题和摘要发送至 ') + new URL(config.endpoint).host + tr('，不含附件。') : tr('尚未配置代理。请先在模型设置中保存并测试连接。')} {tr('建议仅保留到退出，请核对原文。')}</small>
    {error && <p role="alert">{error}</p>}
    <div className="lab-scroll review-list">
      {!visible.length && <div className="lab-empty">{tr('当前列表没有符合条件的会话')}</div>}
      {visible.map(({ threadId, subject, snippet, starred, finding }) => <div className="review-item" key={threadId}>
        <div className="lab-line">
          <label><input type="checkbox" checked={chosen.has(threadId)} disabled={busy} onChange={e => {
            const next = new Set(chosen)
            if (e.target.checked) next.add(threadId)
            else next.delete(threadId)
            choose(next)
          }} /><span>{subject || tr('（无主题）')}</span></label>
          {finding && <b className="lab-tag">{tr(finding.category)}</b>}
          <IconButton icon={Star} label={starred ? tr('取消星标') : tr('加星标')} active={starred} onClick={() => act([threadId], { type: starred ? 'unstar' : 'star' })} />
        </div>
        <p className="selectable">{snippet || tr('（无摘要）')}</p>
        {finding && <div className="review-note selectable">
          <b>{finding.summary}</b>
          {finding.next && <p>{finding.next}</p>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
            {finding.deadline && <span>{tr('截止时间 ·')} {finding.deadline}</span>}
            <button type="button" className="link" onClick={() => void toTodo(threadId, subject, finding)}>转为科研待办</button>
          </div>
        </div>}
      </div>)}
    </div>
    <footer className="lab-tools">
      <small>{tr('当前筛选已选')} {batch.length} {tr('封 · 每次最多 12 封')}</small>
      {config.endpoint ? <button className="btn primary lab-right" disabled={busy || !allowed} onClick={() => void analyze()}>
        <Sparkles size={16} />{busy ? tr('正在整理…') : tr('发送所选摘要并整理')}</button>
        : <button className="btn primary lab-right" onClick={settings}><Settings2 size={16} />{tr('配置代理')}</button>}
    </footer>
  </div>
}
