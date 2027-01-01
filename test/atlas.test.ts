import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { listJournals } from '../src/main/journal-catalog.ts'
import { paperSearch, httpsUrl } from '../src/main/paper-search.ts'
import { pdfSaver, publicAddress } from '../src/main/paper-pdf.ts'
import { PaperLibrary } from '../src/main/paper-library.ts'

const w = {
  id: 'https://openalex.org/W123',
  title: 'PV & BESS',
  publication_year: 2025,
  cited_by_count: 17,
  doi: 'https://doi.org/10.1234/PV',
  primary_location: { source: { display_name: 'Applied Energy', issn_l: '0306-2619' } },
  abstract_inverted_index: { power: [1], Solar: [0] },
  authorships: [{ author: { display_name: 'Yi' } }],
}
const xml =
  '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">' +
  '<entry><id>http://arxiv.org/abs/2501.01234v2</id><title>PV &amp; BESS</title><author><name>Yi</name></author><arxiv:doi>10.1234/pv</arxiv:doi><published>2025-09-13</published></entry></feed>'
test('前端目录可独立使用，6 组 15 本，ISSN 和入口完整，返回副本', async () => {
  const a = await listJournals()
  assert.equal(a.length, 6)
  const catalog = readFileSync(new URL('../android/app/src/main/res/raw/journal_catalog.json',import.meta.url),'utf8')
  assert.deepEqual(JSON.parse(catalog),a)
  const entries = a.flatMap((p) => p.journals)
  assert.equal(new Set(entries.map((e) => e.issn)).size, 15)
  const mobile = readFileSync(new URL('../android/app/src/main/res/raw/journals.tsv',import.meta.url),'utf8')
  assert.equal(mobile.trim().replaceAll('\r\n','\n'), entries.map(j => [j.id,j.name,j.issn].join('\t')).join('\n'))
  for (const j of entries) {
    assert(httpsUrl(j.submissionUrl) && j.checklistTemplate.length && j.scopeTags.length)
    const digits = [...j.issn.replace('-', '')].map(c => c === 'X' ? 10 : Number(c))
    assert.equal(digits.length, 8)
    assert.equal(digits.reduce((v, d, i) => v + d * (8 - i), 0) % 11, 0, j.name)
  }
  a[0].journals.length = 0
  assert((await listJournals())[0].journals.length)
})
test('仅期刊搜索、年份、排序与限流降级', async () => {
  let n = 0
  const query = paperSearch(async (input) => {
    const p = new URL(String(input)).searchParams
    assert.equal(p.get('filter'), 'primary_location.source.issn:0306-2619,from_publication_date:2022-01-01')
    assert.equal(p.get('sort'), 'cited_by_count:desc')
    n++
    return Response.json({ results: [w] })
  }, '')
  const r = await query({ query: '', journalName: 'Applied Energy', yearFrom: 2022, sortBy: 'cited' })
  assert.equal(n, 1)
  assert.equal(r.items[0].venue, 'Applied Energy')
  assert.equal(r.items[0].abstract, 'Solar power')
  assert.match(r.items[0].bibtex, /PV \\& BESS/)
  assert.equal(r.items[0].doi, '10.1234/pv')
  assert.match(r.warnings[0], /arXiv/)
  const fail = await paperSearch(
    async () => new Response(null, { status: 429 }),
    '',
  )({ source: 'openalex', query: '光伏' })
  assert.match(fail.warnings[0], /限流/)
  assert(fail.scholarUrl.startsWith('https://scholar.google.com/'))
  await assert.rejects(() => query({ query: '', limit: -1 }))
  await assert.rejects(() => query({ query: 'abc', issn: 'x:1' }))
})
test('OpenAlex 与 arXiv DOI 去重，保留 OA PDF，缓存不重复发请求', async () => {
  let n = 0
  const lookup = paperSearch(async (input) => {
    n++
    const u = new URL(String(input))
    if (u.hostname === 'api.openalex.org') {
      assert.equal(u.searchParams.get('api_key'), 'local-test')
      return Response.json({ results: [w] })
    }
    assert(!u.searchParams.has('api_key'))
    return new Response(xml)
  }, 'local-test')
  const r = await lookup({ query: 'PV BESS', source: 'all' })
  assert.deepEqual(r.warnings, [])
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].citedByCount, 17)
  assert.equal(r.items[0].pdfUrl, 'https://arxiv.org/pdf/2501.01234v2')
  await lookup({ query: 'PV BESS' })
  assert.equal(n, 2)
})
test('只允许公开 HTTPS 来源，拒绝伪 PDF、路径穿越和覆盖', async (t) => {
  for (const ip of ['::1', '127.0.0.1', '10.3.4.5', '::ffff:192.168.0.1', '169.254.169.254', 'fd00::1'])
    assert(!publicAddress(ip))
  const dir = mkdtempSync(join(tmpdir(), 'atlas-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const lib = new PaperLibrary(dir)
  const input = { project: '光储', pdfUrl: 'https://example.org/a.pdf', title: 'A:研究/1' }
  const save = pdfSaver(lib, async () => Buffer.from('%PDF-1.4\nsome data\n%%EOF'))
  assert.equal((await save(input)).fileName, 'A_研究_1.pdf')
  assert.equal((await save(input)).fileName, 'A_研究_1 (2).pdf')
  await assert.rejects(() => save({ ...input, project: '../bad' }))
  await assert.rejects(() => pdfSaver(lib, async () => Buffer.from('<html>'))(input))
  await assert.rejects(() => pdfSaver(lib)({ ...input, pdfUrl: 'https://127.0.0.1/x' }))
})
