import { ArrowLeft, ArrowUpRight, ChevronLeft, ExternalLink, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tr, locale } from '../i18n.ts'
import { Translation } from './Translation.tsx'
import { api } from '../api.ts'
import { IconButton } from './controls.tsx'

const disciplines = ['全部', '通用学术', '计算机与AI', '教育与社科', '理工与生科'] as const
type Discipline = typeof disciplines[number]

const builtin: [string, string, string, string, string, Exclude<Discipline, '全部'>][] = [
  ['ORCID', 'https://orcid.org/', '研究者身份', 'iD', '#47751b', '通用学术'],
  ['Elsevier 投稿', 'https://www.elsevier.com/en-gb/researcher/author/login-to-editorial-manager', 'Editorial Manager', 'EM', '#a95618', '通用学术'],
  ['Web of Science', 'https://www.webofscience.com/', '引文检索', 'W', '#5a41ac', '通用学术'],
  ['Scopus', 'https://www.scopus.com/', '文献与作者检索', 'S', '#ab4f16', '通用学术'],
  ['Google 学术', 'https://scholar.google.com/', '学术搜索', 'G', '#245bc3', '通用学术'],
  ['Crossref', 'https://search.crossref.org/', 'DOI 查询', 'Cr', '#126e80', '通用学术'],
  ['arXiv', 'https://arxiv.org/', '预印本', 'ar', '#9b4251', '计算机与AI'],
  ['ScienceDirect', 'https://www.sciencedirect.com/', '期刊与图书', 'SD', '#b1591a', '理工与生科'],
  ['IEEE Xplore', 'https://ieeexplore.ieee.org/', '电子与计算机文献', 'IE', '#00629b', '计算机与AI'],
  ['ACM Digital Library', 'https://dl.acm.org/', '计算机学会文献库', 'AC', '#1b75bc', '计算机与AI'],
  ['中国知网 CNKI', 'https://www.cnki.net/', '中文期刊与学位论文', '知', '#1f6fb2', '教育与社科'],
  ['ERIC 教育文献', 'https://eric.ed.gov/', '教育学检索库', 'ER', '#2c6b4f', '教育与社科'],
  ['PubMed', 'https://pubmed.ncbi.nlm.nih.gov/', '生物医学文献', 'PM', '#20558a', '理工与生科'],
  ['SpringerLink', 'https://link.springer.com/', '综合科技期刊', 'Sp', '#1a5a8a', '理工与生科'],
]
const key = 'research.sites.v1'

export function ResearchSites({ initial = '' }: { initial?: string }) {
  const [links, setLinks] = useState<string[][]>(() => JSON.parse(localStorage.getItem(key) || 'null') ?? [])
  const [site, open] = useState(initial)
  const [discipline, setDiscipline] = useState<Discipline>('全部')
  const [error, setError] = useState('')
  const [adding, add] = useState(false)
  const save = (next: string[][]) => { localStorage.setItem(key, JSON.stringify(next)); setLinks(next) }
  if (site) return <Browser site={site} close={() => open('')} />
  const visibleBuiltin = discipline === '全部' ? builtin : builtin.filter(s => s[5] === discipline)
  return <div className="lab-panel">
    <div className="lab-tools"><b>{tr('常用网站')}</b>
      <select className="field-input" aria-label="学科分类" value={discipline} onChange={e => setDiscipline(e.target.value as Discipline)}>
        {disciplines.map(d => <option key={d} value={d}>{d}</option>)}
      </select>
      <small>{tr('点击站点在科研箱内查看，右侧箭头可在浏览器打开。')}</small>
      <button className="btn lab-right" onClick={() => add(!adding)}><Plus size={16} />{tr('添加网站')}</button>
    </div>
    {adding && <form className="lab-tools" onSubmit={e => {
      e.preventDefault()
      const fields = new FormData(e.currentTarget)
      const name = String(fields.get('name')).trim()
      try {
        const url = new URL(String(fields.get('url')).trim())
        if (!name || url.protocol !== 'https:' || url.username || url.password) throw Error()
        if ([...links, ...builtin].some(s => s[1] === url.href)) return setError(tr('该网址已在列表中。'))
        save([[name, url.href, url.host, name.slice(0, 1), '#4768ac'], ...links])
        add(false)
        setError('')
      } catch { setError(tr('请填写网站名称和不含账户密码的 HTTPS 网址。')) }
    }}>
      <input className="field-input" name="name" aria-label={tr('网站名称')} placeholder={tr('网站名称')} autoFocus required maxLength={32} />
      <input className="field-input" name="url" aria-label={tr('网址')} placeholder="https://" type="url" required maxLength={2048} />
      <button className="btn primary">{tr('保存')}</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    <div className="lab-scroll lab-sites">
      {[...links, ...visibleBuiltin].map(([name, url, tag, mark, color], i) => <div key={url} className="lab-site">
        <button className="site-link" title={url} onClick={() => open(url)}><span style={{ background: color }}>{mark}</span>
          <span><b>{i < links.length ? name : tr(name)}</b><small>{i < links.length ? tag : tr(tag)}</small></span></button>
        {i < links.length && <IconButton icon={Trash2} label={tr('移除网址')} onClick={() => save(links.filter(s => s[1] !== url))} />}
        <IconButton icon={ArrowUpRight} label={tr('在浏览器打开')} onClick={() => void api.openExternal(url).catch(e => setError(e.message))} />
      </div>)}
    </div>
    <small>{tr('网页与邮箱隔离。需要机构登录、上传稿件或下载文件时，建议使用系统浏览器。')}</small>
  </div>
}

function Browser({ site, close }: { site: string; close: () => void }) {
  const slot = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState(new URL(site).host)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    const node = slot.current!
    const off = window.hue.on(e => {
      if (e.type === 'research-site') {
        setRevision(e.revision)
        setHost(e.host)
        setNotice(e.warning)
      }
    })
    let opened = false
    function fit() {
      const r = node.getBoundingClientRect()
      const box = { x: Math.round(r.x), y: Math.round(r.y), width: Math.floor(r.width), height: Math.floor(r.height) }
      if (!box.width || !box.height) return
      void api.researchWeb(opened ? 'resize' : 'open', box, site).catch(e => setNotice(e.message))
      opened = true
    }
    const observer = new ResizeObserver(fit)
    observer.observe(node)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
      off()
      void api.researchWeb('close')
    }
  }, [site])
  return <div className="lab-panel">
    <div className="lab-tools">
      <button className="btn" onClick={close}><ArrowLeft size={16} />{tr('全部网站')}</button>
      <IconButton icon={ChevronLeft} label={tr('后退')} onClick={() => void api.researchWeb('back')} />
      <IconButton icon={RotateCw} label={tr('重新加载')} onClick={() => void api.researchWeb('reload')} />
      <small className="site-host selectable" title={host}>{host}</small>
      {notice && <small role="alert">{notice}</small>}
      <button className="btn lab-right" onClick={() => void api.openExternal(site).catch(e => setNotice(e.message))}><ExternalLink size={15} />{tr('浏览器打开站点')}</button>
    </div>
    <Translation key={locale + revision} revision={revision} />
    <div className="lab-scroll" ref={slot} />
  </div>
}
