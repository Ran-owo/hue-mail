import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { AttachmentCache } from '../src/core/attachment-cache.ts'
import { Db } from '../src/core/db.ts'
import { ingest, purgeMessage } from '../src/core/ingest.ts'

function fixture(t: TestContext, persistent = false) {
  const root = mkdtempSync(join(tmpdir(), 'hue-附件-'))
  const dir = join(root, 'attachment-cache')
  const file = persistent ? join(root, 'mail.db') : ':memory:'
  let db = new Db(file)
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  function reopen() {
    db.close()
    db = new Db(file)
    return db
  }
  function insert(account = 1) {
    db.run("INSERT OR IGNORE INTO accounts (id, email, name, config, secret) VALUES (?, ?, '', '{}', '')", account, `${account}@example.org`)
    db.run("INSERT OR IGNORE INTO folders (id, account_id, path, name) VALUES (?, ?, 'INBOX', '收件箱')", account, account)
    return ingest(db, account, { id: account, role: 'inbox' }, {
      uid: 10, msgid: '<same@example.org>', refs: [], subject: '通知', from: { name: '', addr: 'test@example.org' },
      to: [], cc: [], bcc: [], replyTo: [], date: 100, seen: false, flagged: false, bodies: [], unsubscribe: null,
      attachments: [{ part: '2', name: '通知.pdf', type: 'application/pdf', size: 3, cid: null, inline: false, encoding: 'base64' }],
    })!
  }
  const files = () => readdirSync(dir).map((name) => join(dir, name))
  return { root, dir, db, id: insert(), files, insert, reopen }
}

const from = (text: string) => async () => Buffer.from(text)
const offline = async (): Promise<Buffer> => { throw new Error('离线') }

test('附件跨重启复用，命中刷新时间并优先保留最近使用的文件', async (t) => {
  const { db, root, files, id, reopen } = fixture(t, true)
  const cache = new AttachmentCache(db, root)
  await cache.load(id, '1.2.3', from('aaa'))
  const [first] = files()
  await cache.load(id, '2', from('bbb'))
  const second = files().find((file) => file !== first)!
  const now = Date.now()
  utimesSync(first, new Date(now - 40_000), new Date(now - 40_000))
  utimesSync(second, new Date(now - 20_000), new Date(now - 20_000))
  const reopened = new AttachmentCache(reopen(), root, { maxBytes: 6 })
  assert.equal((await reopened.load(id, '1.2.3', offline)).toString(), 'aaa')
  assert.ok(statSync(first).mtimeMs > statSync(second).mtimeMs)
  await reopened.load(id, '3', from('ccc'))
  assert.ok(existsSync(first))
  assert.ok(!existsSync(second))
  assert.equal(files().reduce((total, path) => total + statSync(path).size, 0), 6)
})

test('超限附件直接返回，不挤占已有缓存；小文件也有数量上限', async (t) => {
  const { db, root, files, id } = fixture(t)
  const cache = new AttachmentCache(db, root, { maxBytes: 3, maxFiles: 2 })
  await cache.load(id, '1', from('a'))
  assert.equal((await cache.load(id, '2', from('1234'))).toString(), '1234')
  await assert.rejects(cache.load(id, '2', offline), /离线/)
  assert.equal((await cache.load(id, '1', offline)).toString(), 'a')
  await cache.load(id, '3', from(''))
  await cache.load(id, '4', from('b'))
  assert.equal(files().length, 2)
  await assert.rejects(cache.load(id, '1', offline), /离线/)
  assert.equal((await cache.load(id, '3', offline)).length, 0)
})

test('启动清除逾期及超限文件，运行中遇到失效、损坏或丢失会重新下载', async (t) => {
  const { db, root, files, id } = fixture(t)
  const cache = new AttachmentCache(db, root)
  await cache.load(id, '1', from('a'))
  const [first] = files()
  utimesSync(first, new Date(0), new Date(0))
  cache.prune()
  assert.ok(!existsSync(first))
  assert.equal(db.get('SELECT 1 FROM attachment_cache_keys'), undefined)
  await cache.load(id, '2', from('bb'))
  await cache.load(id, '3', from('cc'))
  const reopened = new AttachmentCache(db, root, { maxBytes: 3 })
  assert.equal(files().length, 1)
  await reopened.load(id, '4', from('abc'))
  writeFileSync(files()[0], 'xxx')
  assert.equal((await reopened.load(id, '4', from('abc'))).toString(), 'abc')
  rmSync(files()[0])
  assert.equal((await reopened.load(id, '4', from('def'))).toString(), 'def')
  const expiry = new AttachmentCache(db, root, { maxAgeMs: 0 })
  await expiry.load(id, '4', from('ghi'))
  await assert.rejects(expiry.load(id, '4', offline), /离线/)
})

test('邮件行号、Message-ID 和附件信息全部复用也不串信；删账户只清对应缓存', async (t) => {
  const { db, root, id, files, insert } = fixture(t)
  const cache = new AttachmentCache(db, root)
  await cache.load(id, '2', from('old'))
  purgeMessage(db, id)
  assert.equal(insert(), id)
  assert.equal((await cache.load(id, '2', from('new'))).toString(), 'new')
  const other = insert(2)
  await cache.load(other, '2', from('keep'))
  db.run('DELETE FROM accounts WHERE id = 1')
  cache.prune()
  assert.equal(files().length, 1)
  assert.equal((await cache.load(other, '2', offline)).toString(), 'keep')
})

test('下载途中删除邮件后复用行号，旧请求不得回填；并发下载不会重复占用', async (t) => {
  const { db, root, id, files, insert } = fixture(t)
  const cache = new AttachmentCache(db, root)
  const old = cache.load(id, '2', from('old'))
  purgeMessage(db, id)
  assert.equal(insert(), id)
  await old
  assert.equal(files().length, 0)
  await Promise.all([cache.load(id, '2', from('new')), cache.load(id, '2', from('new'))])
  assert.equal(files().length, 1)
  assert.equal((await cache.load(id, '2', offline)).toString(), 'new')
})

test('旧 cache 仅清除旧附件；Chromium 数据、目录和无关文件原样保留', async (t) => {
  const { db, root, dir, id } = fixture(t)
  const legacy = join(root, process.platform === 'win32' ? 'Cache' : 'cache')
  mkdirSync(join(legacy, 'Cache_Data'), { recursive: true })
  mkdirSync(join(legacy, '5-1'))
  for (const name of ['1-2', '2-1.2', '1-2.tmp', '1-..2', 'index', 'Cache_Data/1-2', '5-1/child']) writeFileSync(join(legacy, name), 'old')
  const cache = new AttachmentCache(db, root)
  assert.equal((await cache.load(id, '2', from('new'))).toString(), 'new')
  writeFileSync(join(dir, 'other.bin'), 'keep')
  await cache.load(id, '../index', from('ignored'))
  cache.prune()
  assert.deepEqual(readdirSync(legacy).sort(), ['1-..2', '1-2.tmp', '5-1', 'Cache_Data', 'index'])
  assert.equal(readFileSync(join(legacy, 'Cache_Data', '1-2'), 'utf8'), 'old')
  assert.equal(readFileSync(join(dir, 'other.bin'), 'utf8'), 'keep')
  assert.equal(readdirSync(dir).length, 2)
})

test('缓存路径不可用时仍返回下载结果，下载异常不被吞掉', async (t) => {
  const { db, root, dir, id } = fixture(t)
  writeFileSync(dir, 'keep')
  const cache = new AttachmentCache(db, root)
  assert.equal((await cache.load(id, '2', from('online'))).toString(), 'online')
  await assert.rejects(cache.load(id, '2', offline), /离线/)
  assert.equal(readFileSync(dir, 'utf8'), 'keep')
})

test('旧目录和新目录若为目录联接，既不写入也不清除指向的内容', async (t) => {
  const { db, root, dir, id } = fixture(t)
  const other = join(root, 'other')
  mkdirSync(other)
  writeFileSync(join(other, '1-2'), 'keep')
  symlinkSync(other, join(root, 'cache'), 'junction')
  symlinkSync(other, dir, 'junction')
  const cache = new AttachmentCache(db, root)
  assert.equal((await cache.load(id, '2', from('new'))).toString(), 'new')
  assert.deepEqual(readdirSync(other), ['1-2'])
})
