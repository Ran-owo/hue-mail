import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Engine } from '../src/core/engine.ts'
import type { AppEvent } from '../src/shared/types.ts'
import { startLocalMail, type CopyMode } from './local-mail.ts'

async function setup(t: TestContext, mode?: CopyMode) {
  const dir = mkdtempSync(join(tmpdir(), 'hue-local-mail-'))
  const events: AppEvent[] = []
  let engine: Engine | undefined
  let server: Awaited<ReturnType<typeof startLocalMail>> | undefined
  t.after(async () => {
    try { await engine?.shutdown(500) } finally {
      try { await server?.close() } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) }
    }
  })
  server = await startLocalMail(mode)
  const { password } = server.account
  engine = new Engine({ dir, emit: (e) => events.push(e), encrypt: () => 'test', decrypt: () => password })
  engine.setSettings({ undoSeconds: 0 })
  engine.start()
  return { engine, server, events }
}

test('本机收信：登录校验、首次同步静默、IDLE 新信通知和二进制附件', async (t) => {
  const { engine, server, events } = await setup(t)
  server.receive('课表', '本周安排')
  await assert.rejects(engine.addAccount({ ...server.account, password: 'wrong' }), /客户端专用密码/)
  assert.equal(engine.accounts().length, 0)
  const { id: accountId } = await engine.addAccount(server.account)
  const inbox = () => engine.threads({ accountId, view: 'inbox', limit: 10 }).items
  const notifications = () => events.filter((e) => e.type === 'new-mail')
  await t.waitFor(() => assert.ok(server.watching && engine.statuses()[0]?.state === 'idle'), { timeout: 8_000 })
  assert.deepEqual(inbox().map((m) => [m.subject, m.snippet]), [['课表', '本周安排']])
  assert.equal(notifications().length, 0)

  const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 13, 10])
  server.receive('会议通知', '请查看附件', bytes)
  await t.waitFor(() => assert.equal(notifications().length, 1), { timeout: 8_000 })
  const [notice] = notifications()
  assert.equal(notice.subject, '会议通知')
  assert.equal(notice.snippet, '请查看附件')
  assert.equal(inbox().length, 2)
  assert.equal(engine.counts(accountId).inbox, 2)
  const [message] = engine.thread(notice.threadId)
  assert.equal(message.text, '请查看附件')
  const [file] = engine.attachmentList(message.id)
  assert.equal(file.name, 'notice.pdf')
  assert.deepEqual((await engine.attachment(message.id, file.part)).data, bytes)
})

for (const [mode, label] of [['none', '不代存时补存'], ['original', '代存原编号'], ['rewrite', '代存并改写编号']] as const) {
  test(`本机发信：${label}，已发送只有一份`, async (t) => {
    const { engine, server, events } = await setup(t, mode)
    const { id: accountId } = await engine.addAccount(server.account)
    await t.waitFor(() => assert.equal(engine.statuses()[0]?.state, 'idle'), { timeout: 8_000 })
    const draft = engine.newDraft(accountId)
    const data = Buffer.from('中文附件')
    draft.subject = 'Schedule'
    draft.html = '<p>See attachment</p>'
    draft.to = [{ name: '', addr: 'student@example.invalid' }]
    draft.bcc = [{ name: '', addr: 'hidden@example.invalid' }]
    draft.attachments = [engine.attachData(draft.id, 'note.txt', 'text/plain', data)]
    const queued = engine.send(draft, null)

    // sent 事件早于查重和补存；等引擎从 IMAP 同步副本，再分别核对服务端和本地数量。
    const sent = () => engine.threads({ accountId, view: 'sent', limit: 10 }).items
    await t.waitFor(() => assert.ok(sent().length > 0), { timeout: 10_000 })
    assert.ok(events.some((e) => e.type === 'sent' && e.outboxId === queued.id))
    assert.ok(!events.some((e) => e.type === 'send-failed'))
    assert.equal(engine.outbox(accountId).length, 0)
    assert.equal(server.delivered.length, 1)
    const [{ to, raw }] = server.delivered
    assert.equal(to.length, 2)
    assert.ok([...draft.to, ...draft.bcc].every((a) => to.includes(a.addr)))
    assert.ok(!/^Bcc:|hidden@/im.test(raw))
    assert.ok(raw.includes('note.txt') && raw.includes(data.toString('base64')))
    assert.equal(server.appended.length, mode === 'none' ? 1 : 0)
    if (mode === 'none') assert.ok(/^Bcc: hidden@example\.invalid/im.test(server.appended[0]))
    assert.equal(server.sent.length, 1)
    assert.deepEqual(sent().map((m) => [m.subject, m.count]), [[draft.subject, 1]])
    const [copy] = engine.thread(sent()[0].threadId)
    assert.equal(copy.msgid, server.sent[0].id)
    assert.equal(raw.includes(copy.msgid), mode !== 'rewrite')
  })
}
