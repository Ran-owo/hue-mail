import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { Db } from '../src/core/db.ts'
import { decodeEvent, encodeEvent, type HueEvent, type SyncTransport } from '../src/core/hue-sync.ts'
import { ingest, purgeMessage } from '../src/core/ingest.ts'
import { ResearchStore } from '../src/core/research-store.ts'
import type { RevisionInput } from '../src/shared/revision.ts'

const account = 'student@hue.edu.cn'

function transport(log: HueEvent[]): SyncTransport {
  return {
    account,
    pull: async (cursor) => ({ cursor: String(log.length), more: false, events: log.slice(Number(cursor)) }),
    append: async (event) => { log.push(decodeEvent(encodeEvent(event), account)!) },
  }
}

function fixture(t: TestContext, file = ':memory:') {
  const db = new Db(file)
  t.after(() => { if (db.raw.isOpen) db.close() })
  db.run(`INSERT INTO accounts(id,email,name,config,secret) VALUES
    (1,?,'甲','{}',''),(2,'next@hue.edu.cn','乙','{}','')`, account)
  return { db, store: new ResearchStore(db) }
}

function incoming(db: Db, msgid = '<Round1@EXAMPLE.org>', refs: string[] = [], accountId = 1): RevisionInput {
  const messageRowId = ingest(db, accountId, { id: accountId, role: 'inbox' }, {
    uid: 7, msgid, refs, subject: '请返修', from: { name: '期刊', addr: 'editor@example.org' },
    to: [], cc: [], bcc: [], replyTo: [], date: 1700000000000, seen: false, flagged: false,
    attachments: [], bodies: [], unsubscribe: null,
  })!
  const { thread_id } = db.get<{ thread_id: number }>('SELECT thread_id FROM messages WHERE id=?', messageRowId)!
  return {
    accountId, messageRowId, msgid, threadId: thread_id, project: '储能', title: '返修：论文',
    deadlineText: '2027-05-01 17:00 America/New_York', keywords: '仅本机检索词',
    items: [
      { text: '请补充对照组', done: true, response: '私有答复\n见附表。' },
      { text: '请报告误差', done: false, response: '' },
    ],
  }
}

test('重启后从原信和待办找回清单；重复保存或只改本机内容不会新增同步操作', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hue-revision-'))
  const file = join(dir, 'mail.db')
  const { db, store } = fixture(t, file)
  let reopened: Db | undefined
  t.after(() => {
    if (reopened?.raw.isOpen) reopened.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const input = incoming(db)
  const first = store.saveRevision(input)
  assert.equal(first.todo.messageId, '<Round1@example.org>')
  assert.equal(first.todo.dueAt, Date.parse('2027-05-01T21:00Z'))
  assert.equal(first.todo.note, '返修进度：1/2\n☑ 请补充对照组\n☐ 请报告误差')
  assert.equal(first.todo.id, first.todoId)
  assert.deepEqual(store.saveRevision(input), first)
  assert.deepEqual(store.todos(), [first.todo])
  assert.deepEqual(store.revisions(1), [first])
  assert.ok(db.get('SELECT 1 FROM research_project_threads WHERE account_id=1 AND project=? AND thread_id=?',
    input.project, input.threadId))

  const log: HueEvent[] = []
  store.enable(1, true)
  await store.exchange(1, transport(log))
  assert.deepEqual(log.map((e) => e.kind).sort(), ['link', 'project', 'todo'])
  assert.doesNotMatch(JSON.stringify(log), /私有答复|本机检索词|response|keywords|items/)
  db.close()

  reopened = new Db(file)
  const next = new ResearchStore(reopened)
  assert.deepEqual(next.revision(1, input.messageRowId), first)
  const edits = first.items.map((item) => ({ ...item, response: '修改了私有答复' }))
  const edited = next.saveRevision({ ...first, items: edits, keywords: '新词' })
  assert.equal(next.status(1).pending, 0)
  assert.deepEqual(edited.todo, first.todo)
  assert.deepEqual(next.revisions(1), [edited])
  const finished = next.saveRevision({ ...edited, deadlineText: '', items: edits.map((i) => ({ ...i, done: true })) })
  assert.equal(finished.todo.dueAt, null)
  assert.equal(finished.todo.uuid, first.todo.uuid)
  assert.match(finished.todo.note, /2\/2/)
  assert.equal(next.status(1).pending, 1)
  assert.equal(next.todos().length, 1)
})

test('同一会话多轮返修、跨账号相同 Message-ID 和普通待办之间不能串用', (t) => {
  const { db, store } = fixture(t)
  const root = incoming(db, '<submission@example.org>')
  const a = incoming(db, '<a@example.org>', [root.msgid])
  const b = incoming(db, '<b@example.org>', [root.msgid])
  const peer = incoming(db, a.msgid, [], 2)
  assert.equal(a.threadId, b.threadId)
  const first = store.saveRevision(a)
  const second = store.saveRevision({ ...b, keywords: '第二轮' })
  const other = store.saveRevision(peer)
  const plain = store.save({ accountId: 1, threadId: a.threadId, title: '普通待办' })
  assert.equal(first.todo.messageId, a.msgid)
  assert.equal(second.todo.messageId, b.msgid)
  assert.equal(store.revision(1, root.messageRowId), null)
  assert.equal(store.revision(2, a.messageRowId), null)
  for (const change of [
    { accountId: 2 }, { threadId: a.threadId + 1 }, { msgid: b.msgid }, { messageRowId: b.messageRowId },
    { todoId: second.todoId }, { todoId: other.todoId }, { todoId: plain.id },
  ]) assert.throws(() => store.saveRevision({ ...first, ...change }), /原信|待办/)
  assert.equal(store.revisions(1).length, 2)
  assert.deepEqual(store.revisions(2), [other])
  assert.deepEqual(store.revision(1, a.messageRowId), first)
  assert.deepEqual(store.revision(1, b.messageRowId), second)
  db.run('DELETE FROM accounts WHERE id=2')
  assert.equal(db.get('SELECT 1 FROM research_revisions WHERE account_id=2'), undefined)
})

test('待办勾选由同步待办决定；删除隐藏清单，旧页面不得复活删除记录', (t) => {
  const { db, store } = fixture(t)
  const input = incoming(db)
  const first = store.saveRevision(input)
  store.change(first.todoId, true)
  assert.equal(store.revision(1, input.messageRowId)?.todo.done, true)
  assert.equal(store.saveRevision({ ...first, title: '调整标题' }).todo.done, true)
  store.change(first.todoId, null)
  assert.deepEqual(store.revisions(1), [])
  assert.equal(store.revision(1, input.messageRowId), null)
  assert.throws(() => store.saveRevision(first), /待办/)
  const fresh = store.saveRevision(input)
  assert.notEqual(fresh.todo.uuid, first.todo.uuid)
  assert.deepEqual(store.todos(), [fresh.todo])
})

test('另一端仅接收普通待办，可回传完成与删除；本机清单和检索词绝不外发', async (t) => {
  const a = fixture(t), b = fixture(t)
  const log: HueEvent[] = []
  const tx = transport(log)
  for (const device of [a, b]) device.store.enable(1, true)
  const input = incoming(a.db)
  incoming(b.db)
  const first = a.store.saveRevision(input)
  await a.store.exchange(1, tx)
  await b.store.exchange(1, tx)
  const peer = b.store.todos()[0]
  assert.equal(peer.uuid, first.todo.uuid)
  assert.equal(peer.note, first.todo.note)
  assert.deepEqual(b.store.revisions(1), [])
  b.store.change(peer.id, true)
  await b.store.exchange(1, tx)
  await a.store.exchange(1, tx)
  assert.equal(a.store.revision(1, input.messageRowId)?.todo.done, true)
  assert.deepEqual(a.store.revision(1, input.messageRowId)?.items, first.items)
  b.store.change(peer.id, null)
  await b.store.exchange(1, tx)
  await a.store.exchange(1, tx)
  assert.deepEqual(a.store.revisions(1), [])
  assert.throws(() => a.store.saveRevision(first), /待办/)
  assert.doesNotMatch(JSON.stringify(log), /私有答复|本机检索词|response|keywords|items/)
})

test('原信删除时不借同会话回信；重新收取同一原信可以恢复清单', (t) => {
  const { db, store } = fixture(t)
  const input = incoming(db)
  const first = store.saveRevision(input)
  const reply = incoming(db, '<reply@example.org>', [input.msgid])
  db.run('UPDATE messages SET deleted=1 WHERE id=?', input.messageRowId)
  assert.equal(store.revision(1, input.messageRowId), null)
  assert.equal(store.revision(1, reply.messageRowId), null)
  assert.deepEqual(store.revisions(1), [])
  assert.throws(() => store.saveRevision(first), /原信/)
  assert.deepEqual(store.todos(), [first.todo])
  purgeMessage(db, input.messageRowId)
  const copy = incoming(db, input.msgid)
  assert.notEqual(copy.messageRowId, input.messageRowId)
  assert.equal(store.revision(1, copy.messageRowId)?.todoId, first.todoId)
  assert.equal(store.saveRevision(copy).todoId, first.todoId)
  assert.equal(store.todos().length, 1)
})

test('相同 Message-ID 但发件人或回复地址不同，不可接管原信的清单', (t) => {
  const { db, store } = fixture(t)
  const input = incoming(db)
  const first = store.saveRevision(input)
  const other = incoming(db, input.msgid)
  db.run("UPDATE messages SET from_addr='other@example.org' WHERE id=?", other.messageRowId)
  assert.equal(store.revision(1, other.messageRowId), null)
  db.run("UPDATE messages SET from_addr='editor@example.org',reply_json=? WHERE id=?",
    JSON.stringify([{ name: '他人', addr: 'other@example.org' }]), other.messageRowId)
  purgeMessage(db, input.messageRowId)
  assert.equal(store.revision(1, other.messageRowId), null)
  assert.deepEqual(store.revisions(1), [])
  assert.throws(() => store.saveRevision({ ...first, messageRowId: other.messageRowId }), /待办/)
})

test('无有效 Message-ID 只认本机原始行，不使用同会话锚点或信任复用的行号', (t) => {
  const { db, store } = fixture(t)
  const root = incoming(db)
  for (const msgid of ['<INBOX.77.88@no-id>', '']) {
    const input = incoming(db, msgid, [root.msgid])
    const first = store.saveRevision(input)
    assert.equal(first.todo.messageId, null)
    assert.equal(first.todo.threadId, root.threadId)
    assert.deepEqual(new ResearchStore(db).revision(1, input.messageRowId), first)
    assert.equal(store.saveRevision(input).todoId, first.todoId)
    purgeMessage(db, input.messageRowId)
    const replacement = incoming(db, msgid, [root.msgid])
    assert.equal(replacement.messageRowId, input.messageRowId)
    assert.equal(store.revision(1, replacement.messageRowId), null)
    assert.throws(() => store.saveRevision(first), /待办/)
    assert.notEqual(store.saveRevision(replacement).todoId, first.todoId)
  }
})

test('清单和本机输入限定长度，摘要覆盖每条且不截断 Unicode 代理对', (t) => {
  const { db, store } = fixture(t)
  const input = incoming(db)
  const item = { done: false, text: '📝'.repeat(250), response: '答'.repeat(2000) }
  for (const patch of [
    { items: [] }, { items: Array(31).fill(item) }, { items: [{ ...item, text: ' ' }] },
    { items: [{ ...item, text: item.text + '字' }] }, { items: [{ ...item, response: item.response + '字' }] },
    { items: [{ ...item, done: 'false' }] }, { keywords: '词'.repeat(201) }, { title: '' }, { project: '' },
  ]) assert.throws(() => store.saveRevision({ ...input, ...patch } as RevisionInput))
  assert.equal(store.status(1).pending, 0)
  const full = store.saveRevision({ ...input, items: Array(30).fill(item), keywords: '词'.repeat(200) })
  assert.ok(full.todo.note.length <= 500)
  assert.equal(full.todo.note.split('\n').length, 31)
  assert.ok(full.todo.note.isWellFormed())
  assert.deepEqual(store.revision(1, input.messageRowId), full)
})

test('截止时间或本机入库失败，课题、关联、待办和待同步事件全部回滚', (t) => {
  const { db, store } = fixture(t)
  const input = incoming(db)
  assert.throws(() => store.saveRevision({ ...input, deadlineText: '2027-02-30' }), /截止/)
  db.raw.exec(`CREATE TRIGGER revision_fail BEFORE INSERT ON research_revisions
    BEGIN SELECT RAISE(ABORT, '模拟入库失败'); END;`)
  assert.throws(() => store.saveRevision(input), /模拟入库失败/)
  assert.equal(db.get('SELECT 1 FROM research_project_threads'), undefined)
  assert.deepEqual(store.projects(1), [])
  assert.deepEqual(store.todos(), [])
  assert.deepEqual(store.revisions(1), [])
  assert.equal(store.status(1).pending, 0)
})
