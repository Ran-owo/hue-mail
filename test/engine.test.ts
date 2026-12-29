import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { ImapFlow } from 'imapflow'
import { Engine } from '../src/core/engine.ts'
import type { Account, AppEvent, ThreadItem, View } from '../src/shared/types.ts'
import { PASSWORD, startMailServer, type MailServer } from './mailserver.ts'

const ME = 'me@example.com'
let server: MailServer
let other: ImapFlow
let engine: Engine
let account: Account
const dir = mkdtempSync(join(tmpdir(), 'hue-engine-'))
const events: AppEvent[] = []

const make = () => new Engine({
  dir, emit: (e) => events.push(e),
  encrypt: (s) => Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s, 'base64').toString(),
})

async function until<T>(fn: () => T | Promise<T>, what: string, ms = 20_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`等待超时：${what}`)
    await new Promise((r) => setTimeout(r, 60))
  }
}

const mail = (o: { id: string; subject: string; body: string; from?: string; to?: string; refs?: string; type?: string; date?: Date }) => [
  `Message-ID: <${o.id}@x>`, `From: ${o.from ?? '"=?utf-8?B?5byg6ICB5biI?=" <zhang@example.com>'}`, `To: ${o.to ?? ME}`,
  `Subject: =?utf-8?B?${Buffer.from(o.subject).toString('base64')}?=`, `Date: ${(o.date ?? new Date()).toUTCString()}`,
  ...(o.refs ? [`In-Reply-To: <${o.refs}@x>`, `References: <${o.refs}@x>`] : []),
  'MIME-Version: 1.0', `Content-Type: ${o.type ?? 'text/plain; charset=utf-8'}`, 'Content-Transfer-Encoding: 8bit', '', o.body,
].join('\r\n')

const list = (view: View, search?: string) => engine.threads({ accountId: account.id, view, search, limit: 50 }).items
const find = (view: View, subject: string): ThreadItem | undefined => list(view).find((t) => t.subject === subject)
const remote = async (path: string) => {
  const lock = await other.getMailboxLock(path)
  try {
    await other.noop()
    const all = await other.fetchAll('1:*', { envelope: true, flags: true }).catch(() => [])
    return all.map((m) => ({ subject: m.envelope?.subject ?? '', id: m.envelope?.messageId ?? '', flags: m.flags! }))
  } finally { lock.release() }
}

before(async () => {
  server = await startMailServer()
  other = await server.other(ME)
  const pdf = [
    'Message-ID: <att@x>', 'From: office@example.com', `To: ${ME}`, 'Subject: attachment', `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/html; charset=utf-8', '', '<p>见附件</p>',
    '--b', "Content-Type: application/pdf; name*=utf-8''%E9%80%9A%E7%9F%A5.pdf", 'Content-Transfer-Encoding: base64',
    "Content-Disposition: attachment; filename*=utf-8''%E9%80%9A%E7%9F%A5.pdf", '', Buffer.from('PDF-DATA').toString('base64'), '--b--',
  ].join('\r\n')
  await other.append('INBOX', mail({ id: 'a1', subject: '教学安排', body: '请查收本学期教学安排' }))
  await other.append('INBOX', mail({ id: 'a2', subject: 'Re: 教学安排', body: '收到', refs: 'a1', from: 'li@example.com' }))
  await other.append('INBOX', pdf)
  const gbk = Buffer.concat([Buffer.from(mail({ id: 'gbk', subject: '老系统通知', body: '', type: 'text/plain' })), Buffer.from([0xb9, 0xd8, 0xd3, 0xda, 0xb7, 0xc5, 0xbc, 0xd9])])
  await other.append('INBOX', gbk)
  for (const s of ['归档我', '删除我', '撤销我', '稍后我', '移动我']) await other.append('INBOX', mail({ id: s.charCodeAt(0).toString(16), subject: s, body: s }))
  engine = make()
  engine.start()
})

after(async () => {
  await engine.shutdown()
  await other.logout()
  await server.close()
  rmSync(dir, { recursive: true, force: true })
})

const config = () => ({ imapHost: '127.0.0.1', imapPort: server.imapPort, imapSecure: false, smtpHost: '127.0.0.1', smtpPort: server.smtpPort, smtpSecure: false })
const idle = () => until(() => engine.statuses()[0]?.state === 'idle', '同步完成')

test('密码错误时给出可读的提示，且不保存账户', async () => {
  await assert.rejects(engine.addAccount({ ...config(), email: ME, name: '我', password: 'bad' }), /客户端专用密码/)
  assert.equal(engine.accounts().length, 0)
})

test('首次同步：会话聚合、中文解码、不弹通知', async () => {
  account = await engine.addAccount({ ...config(), email: ME, name: '我', password: PASSWORD })
  engine.setSettings({ undoSeconds: 0 })
  await idle()
  const t = find('inbox', '教学安排')!
  assert.equal(t.count, 2)
  assert.equal(engine.thread(t.threadId)[0].from.name, '张老师')
  assert.equal(engine.thread(find('inbox', '老系统通知')!.threadId)[0].text, '关于放假')
  assert.ok(!events.some((e) => e.type === 'new-mail'))
})

test('搜索：两字词、长词、附件名', () => {
  assert.equal(list('inbox', '放假').length, 1)
  assert.equal(list('inbox', '本学期教学').length, 1)
  assert.equal(list('inbox', 'filename:通知 has:attachment').length, 1)
  assert.equal(list('inbox', '不存在的内容').length, 0)
})

test('附件下载', async () => {
  const [m] = engine.thread(find('inbox', 'attachment')!.threadId)
  assert.equal(m.attachments[0].name, '通知.pdf')
  assert.equal((await engine.attachment(m.id, m.attachments[0].part)).data.toString(), 'PDF-DATA')
})

test('新邮件经 IDLE 推送，规则生效并通知', async () => {
  await engine.createFolder(account.id, '班级')
  const folder = engine.folders(account.id).find((f) => f.name === '班级')!
  engine.saveRule({ id: 0, accountId: account.id, from: 'class@', to: '', subject: '', hasAttachment: false, markRead: false, star: true, moveTo: folder.id })
  await idle()
  await other.append('INBOX', mail({ id: 'n1', subject: '新来的', body: '你好' }))
  await other.append('INBOX', mail({ id: 'n2', subject: '班会', body: '周三', from: 'class@example.com' }))
  await until(() => events.some((e) => e.type === 'new-mail' && e.subject === '新来的'), '新邮件通知')
  await until(() => find(`folder:${folder.id}`, '班会')?.starred, '规则移动')
  assert.ok(!events.some((e) => e.type === 'new-mail' && e.subject === '班会'))
  await until(async () => (await remote('班级')).some((m) => m.subject === '班会' && m.flags.has('\\Flagged')), '规则同步到服务器')
})

test('已读、星标、归档、删除、移动写回服务器；撤销不留痕迹', async () => {
  const folder = engine.folders(account.id).find((f) => f.name === '班级')!
  const id = (s: string) => find('inbox', s)!.threadId
  engine.act([id('教学安排')], { type: 'read' }, 'inbox')
  engine.act([id('教学安排')], { type: 'star' }, 'inbox')
  const undo = engine.act([id('撤销我')], { type: 'trash' }, 'inbox').undo!
  assert.equal(find('inbox', '撤销我'), undefined)
  engine.undo(undo)
  assert.ok(find('inbox', '撤销我'))
  engine.act([id('归档我')], { type: 'archive' }, 'inbox')
  engine.act([id('删除我')], { type: 'trash' }, 'inbox')
  engine.act([id('移动我')], { type: 'move', folderId: folder.id }, 'inbox')
  assert.ok(find('archive', '归档我'))
  await until(async () => (await other.list()).some((f) => f.name === '归档'), '创建归档文件夹')
  await until(async () => (await remote('归档')).some((m) => m.subject === '归档我'), '归档')
  await until(async () => (await remote('Deleted Messages')).some((m) => m.subject === '删除我'), '删除')
  await until(async () => (await remote('班级')).some((m) => m.subject === '移动我'), '移动')
  const inbox = await remote('INBOX')
  assert.ok(inbox.some((m) => m.subject === '撤销我'))
  assert.ok(inbox.filter((m) => m.subject.endsWith('教学安排')).every((m) => m.flags.has('\\Seen')))
  assert.equal(inbox.filter((m) => m.flags.has('\\Flagged')).length, 1)
})

test('其他客户端的改动会同步回来', async () => {
  const lock = await other.getMailboxLock('INBOX')
  const [uid] = await other.search({ header: { 'message-id': 'a1@x' } }, { uid: true }) as number[]
  await other.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
  lock.release()
  await until(() => find('inbox', '教学安排')!.unread, '未读状态')
})

test('稍后处理：到点回到收件箱顶部', async () => {
  const { threadId } = find('inbox', '稍后我')!
  engine.act([threadId], { type: 'snooze', until: Date.now() + 1500 }, 'inbox')
  assert.equal(find('inbox', '稍后我'), undefined)
  assert.ok(find('snoozed', '稍后我'))
  await until(() => list('inbox')[0].subject === '稍后我' && list('inbox')[0].unread, '唤醒', 25_000)
})

test('发送：附件、密送不外泄、已发送只有一份', async () => {
  const d = engine.newDraft(account.id)
  const file = join(dir, '成绩单.txt')
  writeFileSync(file, '满分')
  Object.assign(d, {
    to: [{ name: '李老师', addr: 'li@example.com' }], bcc: [{ name: '', addr: 'secret@example.com' }], subject: '成绩单',
    html: '<p>请查收</p><img src="data:image/png;base64,iVBORw0KGgo=">', attachments: engine.attachPaths(d.id, [file]),
  })
  engine.send(d, null)
  const m = await until(() => server.sent.find((x) => x.to.includes('secret@example.com')), '投递')
  assert.deepEqual(m.to, ['li@example.com', 'secret@example.com'])
  assert.ok(!/bcc|secret@/i.test(m.raw))
  assert.match(m.raw, /Content-Id: <.+@huemail>/i)
  await until(() => find('sent', '成绩单'), '已发送')
  assert.equal((await remote('Sent Messages')).length, 1)
  assert.equal(engine.outbox(account.id).length, 0)
  assert.deepEqual(engine.contacts(account.id, '李老师').map((c) => c.addr), ['li@example.com'])
})

test('撤销发送取回草稿；收件人被拒时保留在发件箱', async () => {
  const d = Object.assign(engine.newDraft(account.id), { to: [{ name: '', addr: 'nobody@example.com' }], subject: '会失败', html: '<p>x</p>' })
  const item = engine.send(d, Date.now() + 60_000)
  assert.equal(engine.cancelSend(item.id).subject, '会失败')
  assert.ok(find('drafts', '会失败'))
  engine.send(d, null)
  const failed = await until(() => engine.outbox(account.id).find((o) => o.state === 'failed'), '发送失败')
  assert.match(failed.error!, /mailbox not found/)
  engine.cancelSend(failed.id)
  engine.deleteDraft(d.id)
})

test('草稿上传到服务器，更新后只留最新版，丢弃后清除', async () => {
  const d = Object.assign(engine.newDraft(account.id), { subject: '草稿一', html: '<p>1</p>' })
  engine.saveDraft(d)
  await until(async () => (await remote('Drafts')).some((m) => m.subject === '草稿一'), '上传草稿')
  engine.saveDraft({ ...d, subject: '草稿二' })
  await until(async () => (await remote('Drafts')).map((m) => m.subject).join() === '草稿二', '替换旧版本')
  assert.equal(list('drafts').length, 1)
  engine.deleteDraft(d.id)
  await until(async () => (await remote('Drafts')).length === 0, '清除草稿')
})

test('断网时操作先存本地，恢复后补写；重启后数据仍在', async () => {
  await idle()
  await server.stopImap()
  await until(() => engine.statuses()[0].state === 'offline', '进入离线')
  engine.act([find('inbox', '新来的')!.threadId], { type: 'archive' }, 'inbox')
  assert.ok(find('archive', '新来的'))
  await engine.shutdown(500)
  await server.startImap()
  other = await server.other(ME)
  engine = make()
  engine.start()
  assert.ok(find('archive', '新来的'))
  await until(async () => (await remote('归档')).some((m) => m.subject === '新来的'), '恢复后写回')
})

test('删除文件夹时邮件进入已删除；清空后服务器也清空', async () => {
  const folder = engine.folders(account.id).find((f) => f.name === '班级')!
  await engine.deleteFolder(folder.id)
  assert.ok(!(await other.list()).some((f) => f.name === '班级'))
  await until(() => find('trash', '移动我'), '进入已删除')
  await idle()
  assert.ok(engine.emptyFolder(account.id, 'trash') >= 3)
  await until(async () => (await remote('Deleted Messages')).length === 0, '清空')
})
