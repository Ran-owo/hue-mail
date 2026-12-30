import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react'
import {
  DISCIPLINE_OPTIONS,
  FALLBACK_PUBLISHERS,
  applyMetricsToPublishers,
  exportMetricsTemplateCsv,
  loadImportedMetrics,
  mergePublishers,
  parseMetricsFile,
  saveImportedMetrics,
  type IfPoint,
  type JournalDiscipline,
  type JournalNode,
  type JournalPublisher,
} from '../data/journalCatalog.ts'

export type { IfPoint, JournalDiscipline, JournalNode, JournalPublisher }
export { FALLBACK_PUBLISHERS }

export interface JournalAtlasProps {
  loadPublishers?: () => Promise<JournalPublisher[]>
  onSearchJournal: (journal: JournalNode) => void
  onOpenSubmissionSite: (url: string, title: string) => void
  onPinTargetJournal?: (journal: JournalNode) => void
}

const OA_LABEL: Record<JournalNode['oaType'], string> = {
  hybrid: '混合 OA',
  gold_oa: '完全 OA',
  diamond_oa: '钻石 OA',
  subscription: '订阅制',
}

function IfSparkline({
  history,
  source,
  onRequestImport,
}: {
  history: IfPoint[]
  source?: string
  onRequestImport: () => void
}) {
  if (!history.length) {
    return (
      <div className="ja-if-empty">
        <div className="ja-if-empty-head">
          <TrendingUp size={14} />
          <span>近几年影响因子（IF）走势</span>
        </div>
        <p>为避免误导投稿，暂不写死猜测的历年 IF。可导入官方 JCR / 中科院分区表（CSV/JSON），或等待后端同步 OpenAlex 年度引用指标。</p>
        <button type="button" className="ja-btn" onClick={onRequestImport}>
          <Upload size={13} />
          <span>导入分区 / IF 表</span>
        </button>
      </div>
    )
  }

  const sorted = [...history].sort((a, b) => a.year - b.year)
  const latest = sorted[sorted.length - 1]
  const prev = sorted.length >= 2 ? sorted[sorted.length - 2] : null
  const delta = prev ? latest.value - prev.value : null

  const w = 260
  const h = 84
  const padX = 24
  const padY = 18
  const vals = sorted.map((p) => p.value)
  const minV = Math.min(...vals)
  const maxV = Math.max(...vals)
  const span = Math.max(maxV - minV, 0.5)

  const coords = sorted.map((p, idx) => {
    const x =
      sorted.length === 1
        ? w / 2
        : padX + (idx / (sorted.length - 1)) * (w - padX * 2)
    const y = h - padY - ((p.value - minV) / span) * (h - padY * 2)
    return { ...p, x, y }
  })

  const poly = coords.map((c) => `${c.x},${c.y}`).join(' ')
  const area = `${coords[0].x},${h - padY} ${poly} ${coords[coords.length - 1].x},${h - padY}`

  return (
    <div className="ja-if-box">
      <div className="ja-if-head">
        <div>
          <span className="ja-if-label">最新 IF ({latest.year})</span>
          <strong className="ja-if-val">{latest.value.toFixed(1)}</strong>
          {delta !== null && (
            <span className={`ja-if-delta ${delta >= 0 ? 'up' : 'down'}`}>
              {delta >= 0 ? `▲ +${delta.toFixed(1)}` : `▼ ${delta.toFixed(1)}`}
            </span>
          )}
        </div>
        {source && <span className="ja-if-src">{source}</span>}
      </div>

      <svg className="ja-if-chart" viewBox={`0 0 ${w} ${h}`} aria-label="近几年 IF 变化折线图">
        <polygon points={area} className="ja-if-area" />
        <polyline points={poly} className="ja-if-line" />
        {coords.map((c) => (
          <g key={c.year}>
            <circle cx={c.x} cy={c.y} r={3.5} className="ja-if-dot" />
            <text x={c.x} y={c.y - 7} textAnchor="middle" className="ja-if-num">
              {c.value.toFixed(1)}
            </text>
            <text x={c.x} y={h - 3} textAnchor="middle" className="ja-if-yr">
              {c.year}
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}

export function JournalAtlas({
  loadPublishers,
  onSearchJournal,
  onOpenSubmissionSite,
  onPinTargetJournal,
}: JournalAtlasProps) {
  const [basePublishers, setBasePublishers] = useState<JournalPublisher[]>(FALLBACK_PUBLISHERS)
  const [metricPatches, setMetricPatches] = useState(() => loadImportedMetrics())
  const [selectedPubId, setSelectedPubId] = useState<string>(FALLBACK_PUBLISHERS[0].id)
  const [discipline, setDiscipline] = useState<'all' | JournalDiscipline>('all')
  const [keyword, setKeyword] = useState('')
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [activeJournalId, setActiveJournalId] = useState<string | null>(
    FALLBACK_PUBLISHERS[0].journals[0]?.id ?? null
  )
  const [pinnedIds, setPinnedIds] = useState<Record<string, boolean>>({})
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!loadPublishers) return
    let cancelled = false
    loadPublishers()
      .then((list) => {
        if (!cancelled && Array.isArray(list) && list.length > 0) {
          const merged = mergePublishers(FALLBACK_PUBLISHERS, list)
          setBasePublishers(merged)
          setSelectedPubId((prev) => (merged.some((p) => p.id === prev) ? prev : merged[0].id))
        }
      })
      .catch(() => {
        // 后端尚未接入或加载异常时静默保留前端内置目录
      })
    return () => {
      cancelled = true
    }
  }, [loadPublishers])

  const publishers = useMemo(
    () => applyMetricsToPublishers(basePublishers, metricPatches),
    [basePublishers, metricPatches]
  )

  const currentPublisher = useMemo(
    () => publishers.find((p) => p.id === selectedPubId) ?? publishers[0],
    [publishers, selectedPubId]
  )

  const filteredJournals = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return (currentPublisher?.journals ?? []).filter((j) => {
      if (discipline !== 'all' && j.discipline !== discipline) return false
      if (!q) return true
      return (
        j.name.toLowerCase().includes(q) ||
        (j.cnName ?? '').toLowerCase().includes(q) ||
        j.abbr.toLowerCase().includes(q) ||
        j.issn.toLowerCase().includes(q) ||
        (j.casCategory ?? '').toLowerCase().includes(q) ||
        j.scopeTags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [currentPublisher, discipline, keyword])

  const activeJournal = useMemo(() => {
    const all = currentPublisher?.journals ?? []
    return all.find((j) => j.id === activeJournalId) ?? filteredJournals[0] ?? all[0] ?? null
  }, [currentPublisher, activeJournalId, filteredJournals])

  const totalJournalCount = useMemo(
    () => publishers.reduce((sum, p) => sum + p.journals.length, 0),
    [publishers]
  )

  const branchLayout = useMemo(() => {
    const count = Math.max(filteredJournals.length, 1)
    const rowH = 92
    const padY = 24
    const height = Math.max(300, count * rowH + padY * 2)
    const startX = 10
    const startY = height / 2
    const endX = 136
    const paths = filteredJournals.map((j, idx) => {
      const targetY =
        filteredJournals.length === 1
          ? height / 2
          : padY + rowH / 2 + idx * rowH
      const c1x = startX + 64
      const c2x = endX - 54
      return {
        id: j.id,
        d: `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${targetY}, ${endX} ${targetY}`,
        targetY,
      }
    })
    return { height, startX, startY, endX, paths }
  }, [filteredJournals])

  const handlePin = (journal: JournalNode) => {
    setPinnedIds((prev) => ({ ...prev, [journal.id]: true }))
    onPinTargetJournal?.(journal)
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const patches = parseMetricsFile(text)
      if (!patches.length) {
        setImportNotice('未解析到有效的 ISSN 分区或 IF 记录，请确认文件为 JSON 或含 issn 列的 CSV。')
        return
      }
      const merged = saveImportedMetrics(patches)
      setMetricPatches(merged)
      setImportNotice(`已导入 ${patches.length} 条期刊分区 / 历年 IF 记录并保存在本机。`)
    } catch {
      setImportNotice('导入失败：请检查 JSON/CSV 文件编码与格式。')
    }
  }

  return (
    <div className="lab-panel ja-root">
      <div className="ja-toolbar">
        <div className="ja-pills" role="tablist" aria-label="按学科筛选期刊">
          {DISCIPLINE_OPTIONS.map((d) => (
            <button
              key={d.id}
              type="button"
              className={`ja-pill ${discipline === d.id ? 'active' : ''}`}
              onClick={() => setDiscipline(d.id)}
            >
              {d.label}
            </button>
          ))}
        </div>

        <label className="ja-search">
          <Search size={14} />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={`在 ${totalJournalCount} 本期刊中筛刊名 / ISSN / 学科…`}
          />
          {keyword && (
            <button type="button" className="ja-clear" onClick={() => setKeyword('')} aria-label="清空">
              <X size={13} />
            </button>
          )}
        </label>

        <button
          type="button"
          className="ja-btn"
          onClick={() => {
            const csv = exportMetricsTemplateCsv(publishers)
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = 'hue-journal-metrics-template.csv'
            a.click()
            URL.revokeObjectURL(url)
            setImportNotice(`已导出 ${totalJournalCount} 本期刊的分区 / IF 模板 CSV，填入官方数据后可一键导回。`)
          }}
          title="导出当前全库期刊的 ISSN 模板表，填入官方 JCR/中科院分区与历年 IF 后再导入"
        >
          <Download size={13} />
          <span>导出模板 CSV</span>
        </button>

        <button
          type="button"
          className="ja-btn"
          onClick={() => fileInputRef.current?.click()}
          title="支持导入官方 JCR/中科院分区 CSV 或 JSON，自动按 ISSN 匹配并点亮历年 IF 曲线"
        >
          <Upload size={13} />
          <span>导入分区 / IF 表</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.csv,text/csv,application/json"
          style={{ display: 'none' }}
          onChange={(e) => { void handleImportFile(e) }}
        />
      </div>

      {importNotice && (
        <div className="ps-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{importNotice}</span>
          <button type="button" className="ja-clear" onClick={() => setImportNotice(null)} aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      <div className="ja-pub-strip">
        {publishers.map((pub) => {
          const active = pub.id === currentPublisher?.id
          return (
            <button
              key={pub.id}
              type="button"
              className={`ja-pub-chip ${active ? 'active' : ''}`}
              style={{ ['--pub-accent' as string]: pub.accentColor }}
              onClick={() => {
                setSelectedPubId(pub.id)
                setActiveJournalId(pub.journals[0]?.id ?? null)
              }}
            >
              <span className="ja-pub-dot" />
              <span className="ja-pub-name">{pub.name}</span>
              <span className="ja-pub-count">{pub.journals.length}</span>
            </button>
          )
        })}
      </div>

      <div className="ja-stage">
        <div
          className="ja-tree-pane"
          style={{ ['--pub-accent' as string]: currentPublisher?.accentColor ?? '#2563eb' }}
        >
          {currentPublisher && (
            <div className="ja-flagship-col">
              <div className="ja-flagship-card">
                <div className="ja-avatar">
                  <span>{currentPublisher.name.slice(0, 2).toUpperCase()}</span>
                </div>
                <div className="ja-flagship-badge">旗舰主刊 / 出版集群</div>
                <h3 className="ja-flagship-title">{currentPublisher.flagshipName}</h3>
                <p className="ja-flagship-cn">{currentPublisher.cnName}</p>
                <p className="ja-flagship-desc">{currentPublisher.flagshipSummary}</p>
                <div className="ja-flagship-meta">
                  <span>本集群 {currentPublisher.journals.length} 本 · 全库 {totalJournalCount} 本</span>
                </div>
              </div>
            </div>
          )}

          <div className="ja-svg-col" aria-hidden="true">
            <svg
              viewBox={`0 0 146 ${branchLayout.height}`}
              style={{ height: branchLayout.height }}
              preserveAspectRatio="none"
            >
              <circle
                cx={branchLayout.startX}
                cy={branchLayout.startY}
                r={5}
                className="ja-svg-origin"
              />
              {branchLayout.paths.map((p) => {
                const isFocus =
                  hoveredId === p.id || (!hoveredId && activeJournal?.id === p.id)
                const isDim = hoveredId !== null && hoveredId !== p.id
                return (
                  <g key={p.id}>
                    <path
                      d={p.d}
                      className={`ja-svg-branch ${isFocus ? 'focus' : ''} ${isDim ? 'dim' : ''}`}
                    />
                    <circle
                      cx={branchLayout.endX}
                      cy={p.targetY}
                      r={isFocus ? 4.5 : 3}
                      className={`ja-svg-dot ${isFocus ? 'focus' : ''}`}
                    />
                  </g>
                )
              })}
            </svg>
          </div>

          <div className="ja-nodes-col">
            {filteredJournals.length === 0 ? (
              <div className="ja-empty">当前筛选条件下暂无匹配子刊，可切换学科或清空关键词。</div>
            ) : (
              filteredJournals.map((j) => {
                const selected = activeJournal?.id === j.id
                const dim = hoveredId !== null && hoveredId !== j.id
                const history = j.ifHistory ?? []
                const latestIf = history.length ? history[history.length - 1].value : null
                const jcrLabel = j.jcrQuartile ?? '待核验'
                const casLabel = j.casDivision ?? '待同步'
                return (
                  <button
                    key={j.id}
                    type="button"
                    className={`ja-node-card ${selected ? 'selected' : ''} ${dim ? 'dim' : ''}`}
                    onMouseEnter={() => setHoveredId(j.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => setActiveJournalId(j.id)}
                  >
                    <div className="ja-node-top">
                      <span className="ja-node-abbr">{j.abbr}</span>
                      <div className="ja-node-badges">
                        <span className="ja-badge-jcr">SCI {jcrLabel}</span>
                        <span className={`ja-badge-cas ${casLabel.includes('1区') ? 'top' : ''}`}>
                          {casLabel}
                        </span>
                        {latestIf !== null && (
                          <span className="ja-badge-if">IF {latestIf.toFixed(1)}</span>
                        )}
                      </div>
                    </div>
                    <div className="ja-node-title" title={j.name}>
                      {j.cnName || j.name}
                    </div>
                    <div className="ja-node-sub">
                      <span>ISSN {j.issn}</span>
                      <span className="ja-node-oa">{OA_LABEL[j.oaType]}</span>
                      {j.scopeTags.slice(0, 2).map((tag) => (
                        <span key={tag} className="ja-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        {activeJournal && (
          <aside className="ja-detail">
            <div className="ja-detail-head">
              <div>
                <span className="ja-detail-abbr">{activeJournal.abbr}</span>
                <h4>{activeJournal.name}</h4>
                {activeJournal.cnName && <p className="ja-detail-cn">{activeJournal.cnName}</p>}
              </div>
            </div>

            {/* SCI/JCR 分区 + 中科院分区 双分区卡片 */}
            <div className="ja-detail-meta">
              <div>
                <span className="ja-k">SCI / JCR 分区</span>
                <span className="ja-v">{activeJournal.jcrQuartile ?? '待核验'}</span>
              </div>
              <div>
                <span className="ja-k">中科院分区（{activeJournal.casCategory ?? '综合'}）</span>
                <span className="ja-v">{activeJournal.casDivision ?? '待同步官方表'}</span>
              </div>
              <div>
                <span className="ja-k">ISSN</span>
                <span className="ja-v">{activeJournal.issn}</span>
              </div>
              <div>
                <span className="ja-k">出版模式</span>
                <span className="ja-v">{OA_LABEL[activeJournal.oaType]}</span>
              </div>
            </div>

            {/* 近几年 IF 变化折线图 */}
            <IfSparkline
              history={activeJournal.ifHistory ?? []}
              source={activeJournal.metricsSource}
              onRequestImport={() => fileInputRef.current?.click()}
            />

            <div className="ja-tier-note">{activeJournal.tierHint}</div>

            <div className="ja-section">
              <div className="ja-section-title">常见收稿方向</div>
              <div className="ja-tags-wrap">
                {activeJournal.scopeTags.map((t) => (
                  <span key={t} className="ja-tag">
                    {t}
                  </span>
                ))}
              </div>
            </div>

            <div className="ja-section">
              <div className="ja-section-title">
                <Sparkles size={13} />
                <span>投稿必备材料核查清单（已为后续 AI 体检预留）</span>
              </div>
              <ul className="ja-checklist">
                {activeJournal.checklistTemplate.map((item) => (
                  <li key={item}>
                    <CheckCircle2 size={14} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="ja-actions">
              <button
                type="button"
                className="ja-btn primary"
                onClick={() => onSearchJournal(activeJournal)}
              >
                <BookOpen size={14} />
                <span>查本刊论文</span>
              </button>
              <button
                type="button"
                className="ja-btn"
                onClick={() => {
                  const target =
                    activeJournal.submissionUrl ||
                    `https://scholar.google.com/scholar?q=${encodeURIComponent(`source:"${activeJournal.scholarQuery}"`)}`
                  onOpenSubmissionSite(target, activeJournal.abbr)
                }}
              >
                <ExternalLink size={14} />
                <span>{activeJournal.submissionUrl ? '内置打开投稿页' : '内置查看本刊学术页'}</span>
              </button>
              {onPinTargetJournal && (
                <button
                  type="button"
                  className="ja-btn"
                  onClick={() => handlePin(activeJournal)}
                >
                  <Target size={14} />
                  <span>{pinnedIds[activeJournal.id] ? '已设为目标刊' : '设为课题目标刊'}</span>
                </button>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
