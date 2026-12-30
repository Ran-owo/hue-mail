import sax from 'sax'
import { createHash } from 'node:crypto'
import { journalIssn } from './journal-catalog.ts'
import type { PaperSearchItem as Paper, PaperSearchQuery, PaperSearchResponse } from '../shared/research.ts'

type Raw = Record<string, unknown>
const record = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const array = (v: unknown) => (Array.isArray(v) ? v : [])
const str = (s: unknown, n = 500) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const doiPattern = /^10\.\d{4,9}\/[^\s,<>"{}]+$/i
function doiOf(value: unknown) {
  const s = str(value, 300).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
  return doiPattern.test(s) ? s.toLowerCase() : undefined
}
export function httpsUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href
  } catch {
    /* ignore malformed links */
  }
}
function bibtex(item: Omit<Paper, 'bibtex'>) {
  const key =
    'hue' +
    (item.year ?? '') +
    createHash('sha256')
      .update(item.doi || item.id)
      .digest('hex')
      .slice(0, 10)
  const clean = (s: string) =>
    s
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\\/g, ' ')
      .replace(/[{}]/g, '')
      .replace(/[$#%&_]/g, '\\$&')
  const fields = {
    title: item.title,
    author: item.authors.join(' and '),
    journal: item.venue,
    year: item.year,
    doi: item.doi,
    url: item.landingUrl,
  }
  return (
    '@article{' +
    key +
    ',\n' +
    Object.entries(fields)
      .filter(([, v]) => !!v)
      .map(([k, v]) => '  ' + k + ' = {' + clean(String(v)) + '}')
      .join(',\n') +
    '\n}'
  )
}
function paper(item: Omit<Paper, 'bibtex'>): Paper {
  return { ...item, bibtex: bibtex(item) }
}
function abstractOf(input: unknown) {
  const words: string[] = []
  for (const [word, offsets] of Object.entries(record(input))) {
    for (const i of array(offsets)) if (Number.isInteger(i) && i >= 0 && i < 2500) words[i] = word.slice(0, 200)
  }
  return str(words.join(' '), 15000) || undefined
}
function openalex(input: string): Paper[] {
  const results = JSON.parse(input)?.results
  if (!Array.isArray(results)) throw Error('结果格式错误')
  const items: Paper[] = []
  for (const value of results) {
    const w = record(value),
      loc = record(w.primary_location),
      src = record(loc.source)
    const id = str(w.id).split('/').pop()
    const title = str(w.title || w.display_name, 1000)
    if (!id || !/^W\d+$/i.test(id) || !title) continue
    const doi = doiOf(w.doi)
    const locations = [w.best_oa_location, loc, ...array(w.locations)].map(record)
    const pdfUrl = locations
      .filter((l) => l.is_oa === true)
      .map((l) => httpsUrl(l.pdf_url))
      .find(Boolean)
    const landingUrl =
      httpsUrl(loc.landing_page_url) ?? (doi ? 'https://doi.org/' + doi : 'https://openalex.org/' + id)
    const authors = array(w.authorships)
      .slice(0, 150)
      .map((a) => str(record(record(a).author).display_name, 180))
      .filter(Boolean)
    items.push(
      paper({
        id,
        source: 'openalex',
        title,
        authors,
        doi,
        landingUrl,
        pdfUrl,
        year: typeof w.publication_year === 'number' ? w.publication_year : null,
        venue: str(src.display_name) || 'OpenAlex',
        issn: str(src.issn_l || array(src.issn)[0]) || undefined,
        abstract: abstractOf(w.abstract_inverted_index),
        citedByCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : undefined,
      }),
    )
  }
  return items
}
function arxiv(xml: string): Paper[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('不支持的 XML 声明')
  const parser = sax.parser(true)
  const items: Paper[] = []
  const stack: string[] = []
  let fields: Record<string, string> | null = null,
    names: string[] = [],
    buf = '',
    feed = false
  parser.onopentag = (t) => {
    const name = t.name.split(':').pop()!
    stack.push(name)
    if (stack.length > 32) throw Error('XML 嵌套过深')
    if (stack.length === 1) feed = name === 'feed'
    if (name === 'entry') {
      fields = Object.create(null)
      names = []
    }
    buf = ''
  }
  parser.ontext = parser.oncdata = (s) => {
    buf += s
  }
  parser.onclosetag = () => {
    const key = stack.pop()!
    if (!fields) return
    if (key === 'name' && stack.at(-1) === 'author') names.push(str(buf, 180))
    if (['title', 'summary', 'published', 'id', 'doi', 'journal_ref'].includes(key))
      fields[key] = str(buf, key === 'summary' ? 15000 : 1000)
    if (key === 'entry') {
      const f = fields
      fields = null
      if (f.title === 'Error') throw Error('检索请求被拒绝')
      const id = f.id?.match(
        /^https?:\/\/(?:www\.)?arxiv\.org\/abs\/((?:[a-z-]+\/)?\d{4}(?:\.\d{4,5}|\d{3})(?:v\d+)?)$/i,
      )?.[1]
      if (!id || !f.title) return
      items.push(
        paper({
          id: 'arxiv:' + id,
          source: 'arxiv',
          title: f.title,
          authors: names.filter(Boolean).slice(0, 150),
          year: Number(f.published?.slice(0, 4)) || null,
          venue: f.journal_ref || 'arXiv',
          doi: doiOf(f.doi),
          abstract: f.summary,
          landingUrl: 'https://arxiv.org/abs/' + id,
          pdfUrl: 'https://arxiv.org/pdf/' + id,
        }),
      )
    }
    buf = ''
  }
  parser.write(xml).close()
  if (!feed) throw Error('返回内容不是 arXiv 记录')
  return items
}
async function read(res: Response) {
  if (res.status === 429) throw Error('请求额度已用完或访问过快，请稍后重试。')
  if (!res.ok || !res.body) throw Error('数据源暂时不可用。')
  const chunks: Buffer[] = []
  let n = 0
  for await (const b of res.body) {
    if ((n += b.length) > 8 * 1024 * 1024) throw Error('响应过大。')
    chunks.push(Buffer.from(b))
  }
  return Buffer.concat(chunks).toString('utf8')
}

let arxivQueue = Promise.resolve(),
  nextArxiv = 0
async function spaced<T>(request: () => Promise<T>, signal: AbortSignal) {
  const before = arxivQueue
  let release!: () => void
  arxivQueue = new Promise<void>((r) => {
    release = r
  })
  await before
  let started = false
  try {
    signal.throwIfAborted()
    if (nextArxiv > Date.now()) await new Promise((r) => setTimeout(r, nextArxiv - Date.now()))
    signal.throwIfAborted()
    started = true
    return await request()
  } finally {
    if (started) nextArxiv = Date.now() + 3050
    release()
  }
}

function merge(sets: Paper[][], sort: string, limit: number) {
  const items: Paper[] = []
  const titleKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
  for (let i = 0; i < limit; i++)
    for (const set of sets) {
      const p = set[i]
      if (!p) continue
      const title = titleKey(p.title)
      const index = items.findIndex(old => old.doi && p.doi
        ? old.doi === p.doi
        : !!title && titleKey(old.title) === title)
      if (index < 0) items.push(p)
      else {
        const old = items[index]
        const base = p.source === 'openalex' ? p : old
        items[index] = paper({ ...base, doi: old.doi || p.doi, pdfUrl: old.pdfUrl || p.pdfUrl, abstract: old.abstract || p.abstract })
      }
    }
  if (sort === 'date') items.sort((a, b) => (b.year ?? 0) - (a.year ?? 0))
  if (sort === 'cited') items.sort((a, b) => (b.citedByCount ?? -1) - (a.citedByCount ?? -1))
  return items.slice(0, limit)
}

export function paperSearch(request = fetch, key = process.env.OPENALEX_API_KEY ?? '', timeoutMs = 9000) {
  const cache = new Map<string, { expires: number; promise: Promise<Paper[]> }>()
  const get = (url: URL, src: Paper['source']) => {
    const id = url.href
    const hit = cache.get(id)
    if (hit && hit.expires > Date.now()) return hit.promise
    if (cache.size >= 40) cache.delete(cache.keys().next().value!)
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('检索超时')
        reject(error)
        controller.abort(error)
      }, timeoutMs)
    })
    const load = async () => {
      signal.throwIfAborted()
      if (src === 'openalex' && key) url.searchParams.set('api_key', key)
      const body = await read(await request(url, { redirect: 'error', signal }))
      return src === 'arxiv' ? arxiv(body) : openalex(body)
    }
    // The time budget includes arXiv queueing, response headers and body.
    const task = src === 'arxiv' ? spaced(() => Promise.race([load(), deadline]), signal) : load()
    const promise = Promise.race([task, deadline]).finally(() => clearTimeout(timer)).catch((err) => {
      cache.delete(id)
      throw err
    })
    cache.set(id, { promise, expires: Date.now() + 300000 })
    return promise
  }
  return async (q: PaperSearchQuery): Promise<PaperSearchResponse> => {
    const query = str(q.query, 401),
      name = str(q.journalName, 301),
      src = q.source ?? 'all',
      sort = q.sortBy ?? 'relevance'
    const issn = str(q.issn).toUpperCase() || journalIssn(name)
    const year = q.yearFrom, end = q.yearTo, minimum = q.minCitations ?? 0,
      limit = q.limit ?? 20
    if (!query && !name && !issn) throw Error('请输入关键词、DOI 或选择期刊。')
    if (
      query.length > 400 ||
      name.length > 300 ||
      !['all', 'openalex', 'arxiv'].includes(src) ||
      !['date', 'cited', 'relevance'].includes(sort) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50 ||
      (year !== undefined && (!Number.isInteger(year) || year < 1600 || year > 2100)) ||
      (end !== undefined && (!Number.isInteger(end) || end < (year ?? 1600) || end > 2100)) ||
      (!Number.isSafeInteger(minimum) || minimum < 0) ||
      (issn && !/^\d{4}-\d{3}[\dX]$/.test(issn))
    )
      throw Error('请检查检索条件、年份与数量。')
    const warnings: string[] = [],
      searches: { source: string; task: Promise<Paper[]> }[] = []
    const doi = doiOf(query)
    const scholarUrl =
      'https://scholar.google.com/scholar?q=' +
      encodeURIComponent(
        [name ? 'source:"' + name + '"' : '', query || (!name ? issn : '')].filter(Boolean).join(' '),
      )
      + (year ? '&as_ylo=' + year : '') + (end ? '&as_yhi=' + end : '')
    if (src !== 'arxiv') {
      const url = new URL('https://api.openalex.org/works'),
        params = url.searchParams
      const filters: string[] = []
      if (issn) filters.push('primary_location.source.issn:' + issn)
      if (year) filters.push('from_publication_date:' + year + '-01-01')
      if (end) filters.push('to_publication_date:' + end + '-12-31')
      if (minimum) filters.push('cited_by_count:>' + (minimum - 1))
      if (doi) filters.push('doi:' + doi)
      else if (query) params.set('search', query)
      if (filters.length) params.set('filter', filters.join(','))
      if (sort !== 'relevance')
        params.set('sort', sort === 'date' ? 'publication_date:desc' : 'cited_by_count:desc')
      params.set('per_page', String(limit))
      if (name && !issn) warnings.push('目录中没有该刊 ISSN，已用刊名精确筛选返回结果。')
      if (name && !issn && !query) params.set('search', name)
      searches.push({
        source: 'OpenAlex',
        task: get(url, 'openalex').then((items) =>
          items.filter((i) => !name || !!issn || i.venue.toLowerCase() === name.toLowerCase()),
        ),
      })
    }
    if (src !== 'openalex') {
      if (minimum) warnings.push('arXiv 不提供被引次数，已跳过该来源。')
      else if (issn || name) warnings.push('arXiv 无法准确限定期刊。请清除期刊筛选后检索预印本。')
      else {
        const url = new URL('https://export.arxiv.org/api/query'),
          p = url.searchParams
        const terms = query
          .replace(/[":()\\[\]{}]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
        if (!terms.length) throw Error('请输入有效关键词。')
        let clause = doi ? 'doi:"' + doi + '"' : terms.map((t) => 'all:"' + t + '"').join(' AND ')
        if (year || end) clause += ' AND submittedDate:[' + (year ?? 1991) + '01010000 TO ' + (end ?? 2100) + '12312359]'
        p.set('search_query', clause)
        p.set('start', '0')
        p.set('max_results', String(limit))
        p.set('sortBy', sort === 'date' ? 'submittedDate' : 'relevance')
        p.set('sortOrder', 'descending')
        if (sort === 'cited') warnings.push('arXiv 未提供引用次数，无引用数据的记录排在最后。')
        searches.push({ source: 'arXiv', task: get(url, 'arxiv') })
      }
    }
    const data = await Promise.allSettled(searches.map((t) => t.task))
    const sets = data.map((r, i) => {
      if (r.status === 'fulfilled')
        return r.value.filter((p) => (year === undefined || (p.year ?? 0) >= year) &&
          (end === undefined || (p.year ?? Infinity) <= end) && (p.citedByCount ?? 0) >= minimum && (!doi || p.doi === doi))
      const limitHit = r.reason instanceof Error && r.reason.message.startsWith('请求额度')
      warnings.push(searches[i].source + (r.reason?.message === '检索超时' ? ' 检索超时，请稍后重试。' : limitHit ? ' 已限流，请稍后重试。' : ' 检索暂不可用，请稍后重试。'))
      return []
    })
    return { items: merge(sets, sort, limit), warnings, scholarUrl }
  }
}
