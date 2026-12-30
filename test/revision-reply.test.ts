import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Db } from '../src/core/db.ts'
import { Engine } from '../src/core/engine.ts'
import { ingest, storeBody } from '../src/core/ingest.ts'
import { extractRevision } from '../src/shared/revision-extract.ts'
import { revisionWorkflow } from '../src/main/revision-workflow.ts'
import { PaperLibrary } from '../src/main/paper-library.ts'
import { paperSearch } from '../src/main/paper-search.ts'
import { pdfSaver } from '../src/main/paper-pdf.ts'
import type { ResearchContext, RevisionReply } from '../src/shared/research.ts'

test('返修流程：同会话两轮意见、待办恢复、文献入库、仅打包所选文件并回复指定来信', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'hue-revision-'))
  let engine: Engine | undefined
  t.after(async () => {
    if (engine) await engine.shutdown(50)
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const db = new Db(join(dir, 'mail.db'))
  const accountId = 1
  const msgid = '<revision@example.org>'
  const text = 'Dear Author,\n1. Please clarify the sampling method.\n2. Add a comparison with recent work.\nPlease submit your revision by 2027-05-01 17:00 AoE.'
  const editor = { name: 'Editor', addr: 'editor@example.org' }
  const source = { accountId, messageRowId: 1, msgid, threadId: 1 }
  try {
    db.run("INSERT INTO accounts VALUES(1,'author@hue.edu.cn','Author','<p>Author</p>','{}','')")
    db.run("INSERT INTO folders(id,account_id,path,name,role) VALUES(1,1,'INBOX','收件箱','inbox')")
    for (const uid of [1, 2]) {
      const id = ingest(db, 1, { id: 1, role: 'inbox' }, {
        uid, msgid: uid === 1 ? msgid : '<second@example.org>', refs: uid === 1 ? ['<initial@example.org>'] : [msgid],
        subject: 'Re: Paper A', from: { name: 'System', addr: 'no-reply@example.org' }, to: [], cc: [editor], bcc: [editor],
        replyTo: uid === 1 ? [editor] : [{ name: 'Other', addr: 'other@example.org' }], date: Date.now() + uid,
        seen: true, flagged: false, attachments: [], bodies: [], unsubscribe: null,
      })!
      storeBody(db, id, null, uid === 1 ? text : 'New round')
    }
  } finally { db.close() }
  const open = () => new Engine({ dir, emit: () => {}, encrypt: () => '', decrypt: () => '' })
  engine = open()
  const library = new PaperLibrary(dir, () => engine!.research)
  const context: ResearchContext = { accountId, view: 'inbox', accent: 'jade', items: [], selected: [], openId: 1, revision: source }
  const work = revisionWorkflow(() => engine!, library, () => context)
  const mail = await work.revisionSource(source)
  assert.equal(mail.text, text)
  assert.deepEqual(mail.recipients, [editor.addr])
  await assert.rejects(work.revisionSource({ ...source, accountId: 2 }))
  await assert.rejects(work.revisionSource({ ...source, messageRowId: 2, msgid: '<second@example.org>' }))
  const { requirements, deadlineText } = extractRevision(mail.text)
  const project = '课题 A'
  const record = await work.saveRevision({ ...source, title: '返修 · A', project, deadlineText, keywords: 'sampling',
    items: requirements.map(text => ({ text, done: false, response: 'Section 2' })) })
  assert.equal(record.todo.dueAt, Date.parse('2027-05-02T05:00:00Z'))
  assert.equal(engine.projectThreads(project, 1)[0].threadId, 1)
  await engine.shutdown(50)
  engine = open()
  delete context.revision
  assert.equal((await work.revisionSource(source)).saved?.items[0].response, 'Section 2')
  const search = paperSearch(async () => Response.json({ results: [{ id: 'W765', title: 'Prior work', publication_year: 2024,
    best_oa_location: { is_oa: true, pdf_url: 'https://example.org/ref.pdf' }, doi: 'https://doi.org/10.1234/example' }] }), '')
  const [result] = (await search({ query: record.keywords, source: 'openalex' })).items
  engine.research.bookmark(accountId, project, result)
  assert.equal((await engine.listBookmarks(1, project))[0].doi, result.doi)
  await pdfSaver(library, async () => Buffer.from('%PDF-1.4\n%%EOF'))({ project, title: result.title, pdfUrl: result.pdfUrl! })
  await library.add(project, '修订稿.docx', Buffer.from('change'))
  const { files } = await library.list(project)
  assert.equal(files.length, 2)
  const input: RevisionReply = { source, project, todoId: record.todoId, files: files.filter(f => f.name.endsWith('.docx')),
    body: 'Dear Editor,\nA < B & C', language: 'en' }
  await assert.rejects(work.revisionReply({ ...input, project: '其他' }))
  await assert.rejects(work.revisionReply({ ...input, files: [] }))
  await assert.rejects(work.revisionReply({ ...input, todoId: 999 }))
  const draft = engine.getDraft(await work.revisionReply(input))
  assert.equal(draft.subject, 'Re: Paper A')
  assert.deepEqual(draft.to, [editor])
  assert.deepEqual([...draft.cc, ...draft.bcc], [])
  assert.equal(draft.inReplyTo, msgid)
  assert.deepEqual(draft.references, ['<initial@example.org>', msgid])
  assert.equal(draft.replyToMessageId, 1)
  assert.match(draft.html, /A &lt; B &amp; C/)
  assert.ok(!draft.html.includes('Prior work') && draft.html.includes('修订稿.docx'))
  const zip = readFileSync(join(dir, 'drafts', draft.id, draft.attachments[0].id))
  assert.equal(zip.readUInt32LE(), 0x04034b50)
  assert.ok(zip.includes('修订稿.docx') && !zip.includes('Prior work.pdf'))
  writeFileSync(await library.path(project, '修订稿.docx'), 'changed since selection')
  await assert.rejects(work.revisionReply(input), /已更改/)
  assert.equal(engine.threads({ accountId, view: 'drafts', limit: 5 }).items.length, 1)
  assert.equal(engine.outbox(accountId).length, 0)
  assert.equal(engine.researchTodos()[0].done, false)
})
