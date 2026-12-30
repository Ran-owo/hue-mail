import { useEffect, useState } from 'react'
import {
  BookmarkPlus,
  Copy,
  Download,
  ExternalLink,
  Mail,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import type { JournalNode } from './JournalAtlas.tsx'

export interface PaperSearchQuery {
  query: string
  issn?: string
  journalName?: string
  source?: 'all' | 'openalex' | 'arxiv'
  yearFrom?: number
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

export interface PaperSearchProps {
  initialQuery?: string
  initialJournal?: JournalNode | null
  onClearInitialJournal?: () => void
  activeProject?: string
  searchPapers?: (q: PaperSearchQuery) => Promise<PaperSearchResponse>
  savePaperPdf?: (input: {
    project: string
    title: string
    pdfUrl: string
    doi?: string
  }) => Promise<{ savedPath: string; fileName: string; size: number }>
  onOpenBuiltInWeb: (url: string, title: string) => void
  onComposeRequestCode?: (paper: PaperSearchItem) => void
  onBookmarkPaper?: (paper: PaperSearchItem) => Promise<void> | void
}

function buildLocalScholarUrl(query: string, journalName?: string): string {
  const parts: string[] = []
  if (journalName?.trim()) parts.push(`source:"${journalName.trim()}"`)
  if (query.trim()) parts.push(query.trim())
  const q = parts.join(' ').trim() || 'academic research'
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(q)}`
}

export function PaperSearch({
  initialQuery = '',
  initialJournal,
  onClearInitialJournal,
  activeProject = '投稿资料',
  searchPapers,
  savePaperPdf,
  onOpenBuiltInWeb,
  onComposeRequestCode,
  onBookmarkPaper,
}: PaperSearchProps) {
  const [query, setQuery] = useState(initialQuery)
  const [journalFilter, setJournalFilter] = useState<JournalNode | null>(initialJournal ?? null)
  const [source, setSource] = useState<'all' | 'openalex' | 'arxiv'>('all')
  const [yearFrom, setYearFrom] = useState<string>('')
  const [sortBy, setSortBy] = useState<'relevance' | 'cited' | 'date'>('relevance')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [items, setItems] = useState<PaperSearchItem[]>([])
  const [scholarUrl, setScholarUrl] = useState<string>(() =>
    buildLocalScholarUrl('', initialJournal?.scholarQuery)
  )
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savedIds, setSavedIds] = useState<Record<string, string>>({})
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>({})
  const [expandedAbs, setExpandedAbs] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setJournalFilter(initialJournal ?? null)
    setScholarUrl(buildLocalScholarUrl(query, initialJournal?.scholarQuery))
    if (initialJournal && searchPapers) {
      void runSearch(query, initialJournal)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJournal?.id])

  const runSearch = async (customQuery?: string, customJournal?: JournalNode | null) => {
    const qText = (customQuery ?? query).trim()
    const jNode = customJournal !== undefined ? customJournal : journalFilter
    const nextScholar = buildLocalScholarUrl(qText, jNode?.scholarQuery)
    setScholarUrl(nextScholar)

    if (!qText && !jNode) {
      setError('请输入研究方向关键词，或从「期刊图谱」选择一本目标期刊。')
      return
    }

    if (!searchPapers) {
      setError(null)
      setWarnings([
        '论文检索暂不可用。当前可直接点击右上角「内置谷歌学术直达」查看检索结果。',
      ])
      setItems([])
      return
    }

    setLoading(true)
    setError(null)
    setWarnings([])
    try {
      const res = await searchPapers({
        query: qText,
        issn: jNode?.issn,
        journalName: jNode?.name,
        source,
        yearFrom: yearFrom ? Number(yearFrom) : undefined,
        sortBy,
        limit: 20,
      })
      setItems(res.items ?? [])
      setWarnings(res.warnings ?? [])
      if (res.scholarUrl) setScholarUrl(res.scholarUrl)
    } catch (e) {
      setError(e instanceof Error ? e.message : '检索失败，请稍后重试或切换内置谷歌学术。')
    } finally {
      setLoading(false)
    }
  }

  const handleCopyBibtex = async (paper: PaperSearchItem) => {
    try {
      await navigator.clipboard.writeText(paper.bibtex)
      setCopiedId(paper.id)
      window.setTimeout(() => setCopiedId((id) => (id === paper.id ? null : id)), 1800)
    } catch {
      setError('复制 BibTeX 失败，请检查系统剪贴板权限。')
    }
  }

  const handleSavePdf = async (paper: PaperSearchItem) => {
    if (!paper.pdfUrl) return
    if (!savePaperPdf) {
      onOpenBuiltInWeb(paper.pdfUrl, paper.title)
      return
    }
    setSavingId(paper.id)
    try {
      const res = await savePaperPdf({
        project: activeProject,
        title: paper.title,
        pdfUrl: paper.pdfUrl,
        doi: paper.doi,
      })
      setSavedIds((prev) => ({ ...prev, [paper.id]: res.fileName }))
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存 PDF 失败，该链接可能需要机构权限。')
    } finally {
      setSavingId(null)
    }
  }

  const handleBookmark = async (paper: PaperSearchItem) => {
    try { await onBookmarkPaper?.(paper) }
    catch { setError('论文未收藏，请确认已登录并检查论文链接。'); return }
    setBookmarkedIds((prev) => ({ ...prev, [paper.id]: true }))
  }

  return (
    <div className="lab-panel ps-root">
      <form
        className="ps-bar"
        onSubmit={(e) => {
          e.preventDefault()
          void runSearch()
        }}
      >
        <div className="ps-input-wrap">
          <Search size={15} />
          {journalFilter && (
            <span className="ps-journal-chip">
              <span>{journalFilter.abbr}</span>
              <button
                type="button"
                onClick={() => {
                  setJournalFilter(null)
                  onClearInitialJournal?.()
                }}
                aria-label="移除限定期刊"
              >
                <X size={12} />
              </button>
            </span>
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setScholarUrl(buildLocalScholarUrl(e.target.value, journalFilter?.scholarQuery))
            }}
            placeholder={
              journalFilter
                ? `在 ${journalFilter.abbr} 中检索主题，例如 PV-BESS forecasting…`
                : '输入研究方向、关键词或 DOI，例如 battery SOC conformal prediction…'
            }
          />
        </div>

        <button type="submit" className="ja-btn primary" disabled={loading}>
          {loading ? '检索中…' : '一键检索'}
        </button>

        <button
          type="button"
          className="ja-btn"
          onClick={() =>
            onOpenBuiltInWeb(
              scholarUrl,
              journalFilter ? `Google Scholar · ${journalFilter.abbr}` : 'Google Scholar'
            )
          }
          title="在安全隔离的内置视图打开谷歌学术检索页"
        >
          <ExternalLink size={14} />
          <span>内置谷歌学术直达</span>
        </button>
      </form>

      <div className="ps-filters">
        <label>
          <span>数据源</span>
          <select value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
            <option value="all">OpenAlex + arXiv</option>
            <option value="openalex">仅 OpenAlex（期刊精准）</option>
            <option value="arxiv">仅 arXiv（预印本）</option>
          </select>
        </label>
        <label>
          <span>起始年份</span>
          <select value={yearFrom} onChange={(e) => setYearFrom(e.target.value)}>
            <option value="">不限年份</option>
            <option value="2025">2025 年至今</option>
            <option value="2023">2023 年至今</option>
            <option value="2020">2020 年至今</option>
          </select>
        </label>
        <label>
          <span>排序</span>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
            <option value="relevance">按相关性</option>
            <option value="cited">按被引数</option>
            <option value="date">按最新发表</option>
          </select>
        </label>
        <span className="ps-hint">
          <Sparkles size={13} />
          开放 PDF 将一键归入课题「{activeProject}」
        </span>
      </div>

      {error && <div className="ps-alert error">{error}</div>}
      {warnings.map((w, idx) => (
        <div key={idx} className="ps-alert warn">
          {w}
        </div>
      ))}

      <div className="ps-list">
        {!loading && items.length === 0 && !error && (
          <div className="ps-empty">
            输入研究方向后点击「一键检索」拉取 OpenAlex / arXiv 结构化文献卡片，或直接点击右上角「内置谷歌学术直达」。
          </div>
        )}

        {items.map((paper) => {
          const absOpen = Boolean(expandedAbs[paper.id])
          return (
            <article key={paper.id} className="ps-card">
              <div className="ps-card-head">
                <span className={`ps-src ${paper.source}`}>
                  {paper.source === 'openalex' ? 'OpenAlex' : 'arXiv'}
                </span>
                <span className="ps-venue">{paper.venue || '未标明期刊'}</span>
                {paper.year && <span className="ps-year">{paper.year}</span>}
                {typeof paper.citedByCount === 'number' && (
                  <span className="ps-cited">被引 {paper.citedByCount}</span>
                )}
              </div>

              <h4 className="ps-title">
                <button
                  type="button"
                  className="ps-title-link"
                  onClick={() => onOpenBuiltInWeb(paper.landingUrl, paper.title)}
                >
                  {paper.title}
                </button>
              </h4>

              <div className="ps-authors">
                {paper.authors.slice(0, 6).join(', ')}
                {paper.authors.length > 6 ? ' 等' : ''}
                {paper.doi && <span className="ps-doi"> · DOI: {paper.doi}</span>}
              </div>

              {paper.abstract && (
                <div className="ps-abs">
                  <p className={absOpen ? 'open' : ''}>{paper.abstract}</p>
                  {paper.abstract.length > 220 && (
                    <button
                      type="button"
                      className="ps-more"
                      onClick={() =>
                        setExpandedAbs((prev) => ({ ...prev, [paper.id]: !prev[paper.id] }))
                      }
                    >
                      {absOpen ? '收起摘要' : '展开摘要'}
                    </button>
                  )}
                </div>
              )}

              <div className="ps-card-actions">
                {paper.pdfUrl && (
                  <button
                    type="button"
                    className="ja-btn primary"
                    disabled={savingId === paper.id}
                    onClick={() => void handleSavePdf(paper)}
                  >
                    <Download size={13} />
                    <span>
                      {savedIds[paper.id]
                        ? `已存：${savedIds[paper.id]}`
                        : savingId === paper.id
                          ? '下载中…'
                          : '存 PDF 到课题'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="ja-btn"
                  onClick={() => void handleCopyBibtex(paper)}
                >
                  <Copy size={13} />
                  <span>{copiedId === paper.id ? '已复制 BibTeX' : '复制 BibTeX'}</span>
                </button>

                {onComposeRequestCode && (
                  <button
                    type="button"
                    className="ja-btn"
                    onClick={() => onComposeRequestCode(paper)}
                  >
                    <Mail size={13} />
                    <span>问作者要代码</span>
                  </button>
                )}

                {onBookmarkPaper && (
                  <button
                    type="button"
                    className="ja-btn"
                    onClick={() => void handleBookmark(paper)}
                  >
                    <BookmarkPlus size={13} />
                    <span>{bookmarkedIds[paper.id] ? '已收藏' : '收藏论文'}</span>
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
