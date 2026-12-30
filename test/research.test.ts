import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { translations } from '../src/renderer/translations.ts'
import { detectLanguage, languages } from '../src/shared/languages.ts'
import { Db } from '../src/core/db.ts'
import { ResearchStore } from '../src/core/research-store.ts'
import { PaperLibrary } from '../src/main/paper-library.ts'
import { researchProxy, secureUrl } from '../src/main/research-proxy.ts'

function tmp(t: import('node:test').TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hue-research-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

test('所有界面词条覆盖六种语言，翻译提示使用目标语言', () => {
  for (const [key, row] of translations) {
    assert.deepEqual(Object.keys(row), Object.keys(languages))
    assert(Object.values(row).every(Boolean), key)
  }
  assert.match(translations.get('是否翻译成中文？')!.fr, /français/)
  assert.equal(translations.get('显示原文')!.en, 'Show original')
})

test('本地识别六种语言，忽略网址、邮箱地址和空白', () => {
  const samples = ['您好，附件是本周的论文。', 'Dear editor, thank you for the review.', '論文を受け取りました。', 'Bonjour, votre article est arrivé.', 'Vielen Dank für Ihre Nachricht.', '안녕하세요. 메일 감사합니다.']
  assert.deepEqual(samples.map(detectLanguage), Object.keys(languages))
  assert.equal(detectLanguage(' 123 https://example.com hello@test.example '), null)
  assert.equal(detectLanguage('Привет мир'), 'other')
})

test('翻译仅转发本次正文，校验目标语言、长度及代理返回类型', async t => {
  let calls = 0
  const proxy = researchProxy(tmp(t), protect, async (_, init) => {
    calls++
    const { messages } = JSON.parse(init!.body as string)
    assert.match(messages[0].content, /français/i)
    assert.deepEqual(messages[1], { role: 'user', content: 'Hello' })
    return Response.json({ choices: [{ message: { content: calls === 1 ? 'Bonjour' : [] } }] })
  })
  await assert.rejects(proxy.translateText(1, 'fr', 'Hello'), /配置代理/)
  proxy.configureResearch(endpoint, 'sample', '')
  await assert.rejects(proxy.translateText(1, 'constructor' as 'fr', 'Hello'))
  await assert.rejects(proxy.translateText(1, 'fr', 'x'.repeat(6001)))
  assert.equal(calls, 0)
  assert.equal(await proxy.translateText(1, 'fr', 'Hello'), 'Bonjour')
  await assert.rejects(proxy.translateText(1, 'fr', 'Hello'))
})

test('科研箱独立保存各项目副本，同名文件不覆盖，拒绝跨目录读写', async t => {
  const dir = tmp(t)
  const lib = new PaperLibrary(dir)
  const src = join(dir, 'paper.pdf')
  writeFileSync(src, 'draft')
  await lib.add('论文 A', 'paper.pdf', src)
  writeFileSync(src, 'final')
  await lib.add('论文 A', 'paper.pdf', src)
  await lib.add('邮件附件', 'paper.pdf', Buffer.from('attachment'))
  assert.equal((await lib.list('论文 A')).files.length, 2)
  for (const [proj, name, value] of [['论文 A', 'paper.pdf', 'draft'], ['论文 A', 'paper (2).pdf', 'final'], ['邮件附件', 'paper.pdf', 'attachment']]) {
    assert.equal(readFileSync(await lib.path(proj, name), 'utf8'), value)
  }
  for (const bad of ['..', '../test', 'x\\y', 'C:abc', '.', 'CON.txt', 'paper.pdf:secret', 'a.']) {
    await assert.rejects(lib.folder(bad, true))
    await assert.rejects(lib.path('论文 A', bad))
  }
})

test('网站与模型仅使用 HTTPS，拒绝网址中的明文凭据', () => {
  assert.equal(secureUrl('https://orcid.org/').host, 'orcid.org')
  for (const s of ['javascript:alert(1)', 'http://example.org', 'file:///C:/test.txt', 'https://a:b@example.org/']) {
    assert.throws(() => secureUrl(s))
  }
})

const protect = { encrypt: (s: string) => Buffer.from(s).toString('base64'), decrypt: (s: string) => Buffer.from(s, 'base64').toString() }
const endpoint = 'https://worker.example.invalid/v1/chat/completions'

test('代理仅发送主题和截断摘要，不返回令牌，不跟随重定向，按邮件编号重排', async t => {
  const dir = tmp(t)
  let posted: RequestInit | undefined
  const sample = { category: '投稿进度', summary: '初审', next: '等待', deadline: '' }
  const proxy = researchProxy(dir, protect, async (_url, init) => {
    posted = init
    return Response.json({ choices: [{ message: { content: JSON.stringify([{ ...sample, id: 2 }, { ...sample, id: 1, summary: '已提交' }]) } }] })
  })
  const config = proxy.configureResearch(endpoint, 'test', 'fake-token')
  assert.deepEqual(config, { endpoint, model: 'test', hasToken: true })
  assert(!readFileSync(join(dir, 'research-proxy.json'), 'utf8').includes('fake-token'))
  const mail = { subject: 'a'.repeat(200), snippet: 'b'.repeat(400), attachments: ['private.doc'], from: 'private@example.org' }
  const result = await proxy.organizeResearch(config, [mail, mail])
  assert.equal(result[0].summary, '已提交')
  assert.equal(posted!.redirect, 'error')
  assert.equal(new Headers(posted!.headers).get('authorization'), 'Bearer fake-token')
  const data = JSON.parse(posted!.body as string)
  assert.deepEqual(JSON.parse(data.messages[1].content)[0], { id: 1, subject: 'a'.repeat(180), snippet: 'b'.repeat(300) })
  assert(!JSON.stringify(data).includes('private'))
  assert.equal(proxy.configureResearch(endpoint + '/other', 'test', '').hasToken, false)
  assert.throws(() => proxy.configureResearch(endpoint + '?secret=1', 'test', 'token'))
  assert.throws(() => proxy.configureResearch('http://example.org', 'test', 'token'))
  await assert.rejects(proxy.organizeResearch(config, Array(13).fill(mail)))
  proxy.configureResearch('', '', '')
  assert.equal(proxy.researchConfig().hasToken, false)
  await assert.rejects(proxy.organizeResearch(config, [mail]))
})

test('代理根地址允许留空令牌，仅 POST JSON，不带认证头或追加路径', async t => {
  const dir = tmp(t)
  const noSecrets = { encrypt: () => assert.fail(), decrypt: () => assert.fail() }
  const proxy = researchProxy(dir, noSecrets, async (url, init) => {
    assert.equal(String(url), 'https://worker.example.invalid/')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).has('authorization'), false)
    assert.equal(new Headers(init?.headers).get('content-type'), 'application/json')
    assert.equal(JSON.parse(init?.body as string).model, 'demo')
    const row = { id: 1, category: '投稿进度', summary: '已收到', next: '等待初审', deadline: '' }
    return Response.json({ choices: [{ message: { content: JSON.stringify([row]) } }] })
  })
  const config = proxy.configureResearch('https://worker.example.invalid', 'demo', '')
  assert.equal(config.hasToken, false)
  assert.deepEqual(researchProxy(dir, noSecrets).researchConfig(), config)
  const [result] = await proxy.organizeResearch(config, [{ subject: '示例', snippet: '收到稿件' }])
  assert.equal(result.category, '投稿进度')
  proxy.configureResearch('', '', '')
  await assert.rejects(proxy.organizeResearch(config, [{ subject: '示例', snippet: '测试' }]))
})

test('不采纳异常模型回复，不把代理响应中的错误详情显示给用户', async t => {
  for (const code of [200, 401]) {
    const proxy = researchProxy(tmp(t), protect, async () => new Response('sensitive', { status: code }))
    const config = proxy.configureResearch(endpoint, 'test', 'token')
    await assert.rejects(proxy.organizeResearch(config, [{ subject: 'hello', snippet: '' }]), code === 401 ? /401/ : /未按约定/)
  }
})

test('科研箱一键打包 ZIP 支持 UTF-8 中文名与转义附件清单', async t => {
  const dir = tmp(t)
  const lib = new PaperLibrary(dir)
  await lib.add('论文A', '实验数据.csv', Buffer.from('a,b\n1,2\n'))
  await lib.add('论文A', '图1&说明.txt', Buffer.from('x'.repeat(2048)))
  const fixed = new Date(2026, 11, 30, 10, 0, 0)
  const res = await lib.bundle('论文A', ['实验数据.csv', '图1&说明.txt'], fixed)
  assert.equal(res.archiveName, '论文A_20261230.zip')
  assert.equal(res.data.readUInt32LE(0), 0x04034b50) // PKZIP local file header
  assert.equal(res.data.readUInt16LE(6), 0x0800) // UTF-8 flag
  assert.match(res.manifestHtml, /论文A_20261230\.zip/)
  assert.match(res.manifestHtml, /图1&amp;说明\.txt/)
  await assert.rejects(lib.bundle('论文A', []), /请先选择/)
})

test('引擎自动预置学术邮件模板，支持科研待办与课题会话持久化', async t => {
  const { Engine } = await import('../src/core/engine.ts')
  // Windows 删除临时目录前必须先关闭 SQLite，清理钩子按注册顺序执行。
  let engine: InstanceType<typeof Engine> | undefined
  t.after(() => engine?.shutdown(500))
  const dir = tmp(t)
  engine = new Engine({ dir, ...protect, emit: () => {} })

  const seeded = engine.templates()
  assert.equal(seeded.length, 4)
  assert(seeded.some(x => x.name.includes('套磁')))
  assert(seeded.some(x => x.name.includes('Manuscript Status Inquiry')))
  for (const item of seeded) engine.deleteTemplate(item.id)
  assert.equal(engine.templates().length, 0) // 不重复写回用户已删模板

  const due = Date.now() + 86_400_000
  const todo = engine.saveResearchTodo({ project: '毕业论文', title: '提交返修回复信', note: '附审稿人逐条回复', dueAt: due })
  assert.equal(todo.done, false)
  assert.equal(engine.researchTodos('毕业论文').length, 1)
  engine.toggleResearchTodo(todo.id, true)
  assert.equal(engine.researchTodos('毕业论文')[0].done, true)
  engine.deleteResearchTodo(todo.id)
  assert.equal(engine.researchTodos().length, 0)
})

test('移除仅影响本机课题列表，重启后保持，支持单个与批量恢复', async t => {
  // Windows 需要先关闭 SQLite，再执行 tmp 注册的目录清理。
  let db: Db
  t.after(() => db?.close())
  const dir = tmp(t)
  const dbFile = join(dir, 'test.db')
  db = new Db(dbFile)
  let store = new ResearchStore(db)
  let lib = new PaperLibrary(dir, () => store)
  const source = join(dir, '论文.pdf')
  writeFileSync(source, '原文件')
  for (const name of ['论文.pdf', '图表.pdf']) await lib.add('甲', name, source)
  await lib.add('乙', '论文.pdf', source)
  const files = (await lib.list('甲')).files
  const ids = files.map(f => f.fileId)
  const removed = await lib.setHidden('甲', ids, true)
  assert.equal(removed.files.length, 0)
  assert.deepEqual(removed.hiddenFiles, files)
  assert.equal(readFileSync(source, 'utf8'), '原文件')
  for (const f of files) assert.equal(readFileSync(await lib.path('甲', f.name), 'utf8'), '原文件')
  assert.equal((await lib.list('乙')).files.length, 1)
  db.close()
  db = new Db(dbFile)
  store = new ResearchStore(db)
  lib = new PaperLibrary(dir, () => store)
  assert.equal((await lib.list('甲')).files.length, 0)
  assert.equal((await lib.setHidden('甲', [ids[0]], false)).files.length, 1)
  await lib.setHidden('甲', [ids[0]], true)
  assert.deepEqual((await lib.setHidden('甲', ids, false)).files, files)
})

test('移除标记不会隐藏同名替换文件，也不能跨课题操作', async t => {
  const dir = tmp(t)
  const db = new Db(':memory:')
  t.after(() => db.close())
  const store = new ResearchStore(db)
  const lib = new PaperLibrary(dir, () => store)
  await lib.add('甲', '论文.pdf', Buffer.from('原文'))
  await lib.add('乙', '论文.pdf', Buffer.from('其他'))
  const id = (await lib.list('甲')).files[0].fileId
  await assert.rejects(lib.setHidden('乙', [id], true), /变更/)
  await assert.rejects(lib.setHidden('..', [id], true), /项目名无效/)
  await lib.setHidden('甲', [id], true)
  const file = await lib.path('甲', '论文.pdf')
  writeFileSync(file, '编辑内容')
  assert.equal((await lib.list('甲')).files.length, 0)
  renameSync(file, join(dir, '另存.pdf'))
  await lib.add('甲', '论文.pdf', Buffer.from('新文件'))
  assert.equal((await lib.list('甲')).files.length, 1)
  await assert.rejects(lib.setHidden('甲', [id], true), /变更/)
})
