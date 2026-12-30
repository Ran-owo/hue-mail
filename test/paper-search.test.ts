import test from 'node:test'
import assert from 'node:assert/strict'
import { paperSearch } from '../src/main/paper-search.ts'
import { pdfSaver } from '../src/main/paper-pdf.ts'
import type { PaperLibrary } from '../src/main/paper-library.ts'

const work = {
  id:'W888', title:'Study: 电网', publication_year:2025, cited_by_count:8,
  doi:'https://doi.org/10.1234/Grid',
  abstract_inverted_index:{Grid:[1],Smart:[0,2]},
  best_oa_location:{is_oa:true,pdf_url:'https://example.org/oa.pdf'}
}

test('期刊、年份区间、被引下限和开放全文，Scholar 只生成人工访问链接',async () => {
  const calls:URL[]=[]
  const search=paperSearch(async input=>{
    calls.push(new URL(String(input)))
    return Response.json({results:[work,{...work,id:'W889',title:'other',doi:null,cited_by_count:7}]})
  },'')
  const result=await search({query:'电网',journalName:'Applied Energy',yearFrom:2020,yearTo:2025,minCitations:8})
  assert.deepEqual(calls.map(u=>u.hostname),['api.openalex.org'])
  assert.equal(calls[0].searchParams.get('filter'),'primary_location.source.issn:0306-2619,from_publication_date:2020-01-01,to_publication_date:2025-12-31,cited_by_count:>7')
  assert.equal(result.items.length,1)
  assert.equal(result.items[0].abstract,'Smart Grid Smart')
  assert.equal(result.items[0].pdfUrl,work.best_oa_location.pdf_url)
  assert.match(result.items[0].bibtex,/10\.1234\/grid/)
  const url=new URL(result.scholarUrl)
  assert.equal(url.searchParams.get('q'),'source:"Applied Energy" 电网')
  assert.equal(url.searchParams.get('as_yhi'),'2025')
  await assert.rejects(()=>search({query:'x',minCitations:-1}))
  await assert.rejects(()=>search({query:'x',yearFrom:2025,yearTo:2020}))
})

test('预印本缺少 DOI 时按规范化标题去重，并保留正式版本',async () => {
  const search=paperSearch(async input=>String(input).includes('openalex.org')
    ? Response.json({results:[work]})
    : new Response('<feed><entry><title>STUDY 电网</title><id>http://arxiv.org/abs/2501.00001</id></entry></feed>'),'')
  const r=await search({query:'电网'})
  assert.deepEqual(r.warnings,[])
  assert.equal(r.items.length,1)
  assert.equal(r.items[0].doi,'10.1234/grid')
})

test('单源挂起按时取消并降级，重试不复用失败缓存',async () => {
  let count=0
  let signal:AbortSignal|null|undefined
  const search=paperSearch(async (_input,opts)=>{
    signal=opts?.signal
    if (++count===1) return new Promise<Response>(()=>{})
    return Response.json({results:[work]})
  },'',30)
  const q={query:'电网',source:'openalex' as const}
  const first=await search(q)
  assert(signal?.aborted)
  assert.match(first.warnings[0],/OpenAlex.*超时/)
  assert.equal((await search(q)).items.length,1)
})

test('PDF 接受有效魔数或 PDF 类型并检查文件尾，拒绝超限及伪装网页', async () => {
  const lib={add:async()=> '论文.pdf', path:async()=> 'x'} as unknown as PaperLibrary
  const input={project:'课题',title:'论文',pdfUrl:'https://example.org/paper'}
  const save=(bytes:Buffer,contentType='application/pdf')=>pdfSaver(lib,async()=>({bytes,contentType}))(input)
  await save(Buffer.from('%PDF-1.5\n%%EOF'),'application/octet-stream')
  await save(Buffer.from('\n%PDF-1.5\n%%EOF'))
  await assert.rejects(()=>save(Buffer.from('<html>%%EOF')))
  const data=Buffer.alloc(50*1024*1024+1)
  data.write('%PDF-1.4')
  data.write('%%EOF',data.length-6)
  await save(data.subarray(0,-1))
  await assert.rejects(()=>save(data))
})
