import test from 'node:test'
import assert from 'node:assert/strict'
import { Db } from '../src/core/db.ts'
import { ResearchStore } from '../src/core/research-store.ts'
import {
  decodeMessage, eventFor, stableId, MAX_CAPTURE, validEvent,
  messageId,
  newer,
  decodeEvent,
  encodeEvent,
  type HueEvent,
  type SyncTransport,
} from '../src/core/hue-sync.ts'
import { archivePath, reserved, school } from '../src/core/folder-policy.ts'
import { parseDeadline } from '../src/core/deadline.ts'
import { ImapSyncTransport } from '../src/core/imap-sync-transport.ts'
import type { ImapFlow } from 'imapflow'
import { targetJournal } from '../src/main/journal-catalog.ts'

const address = 'student@hue.edu.cn'
function device() {
  const db = new Db(':memory:')
  db.run(
    "INSERT INTO accounts(id,email,name,config,secret) VALUES (1,?,'A','{}',''),(2,'next@hue.edu.cn','B','{}','')",
    address,
  )
  return { db, store: new ResearchStore(db) }
}
function transport(log: HueEvent[]): SyncTransport {
  return {
    account: address,
    pull: async (cursor) => ({ events: log.slice(Number(cursor)), cursor: String(log.length), more: false }),
    append: async (e) => {
      log.push(decodeEvent(encodeEvent(e), address)!)
    },
  }
}

test('归档优先 SPECIAL-USE，其次同一名称顺序，避免误选同步目录', () => {
  const entry = (path: string, special = false) => ({
    path,
    name: path.split('/').pop()!,
    flags: new Set(special ? ['\\Archive'] : []),
  })
  const choices = [entry('归档'), entry('其他文件夹/Archive'), entry('旧信件', true)]
  assert.equal(archivePath(choices), '旧信件')
  assert.equal(archivePath(choices.reverse()), '旧信件')
  assert.equal(archivePath(choices.slice(1)), '其他文件夹/Archive')
  assert.ok(reserved('HueMail-Sync'))
  assert.ok(!school('user@it.hue.edu.cn') && !school('user@hue.edu.cn.invalid'))
  assert.throws(() => new ImapSyncTransport('user@gmail.com', {} as ImapFlow))
})
test('DDL 保留具体时分秒、时区、AoE 和日期精度，拒绝夏令时缺失/重叠与无效日期', () => {
  assert.equal(parseDeadline('2027-05-01 17:00 America/New_York').dueAt, Date.parse('2027-05-01T21:00Z'))
  assert.equal(parseDeadline('2027年5月1日 17:05:06 北京时间').dueAt, Date.parse('2027-05-01T09:05:06Z'))
  assert.equal(parseDeadline('2027-05-01 AoE').dueAt, Date.parse('2027-05-02T11:59:59Z'))
  assert.equal(parseDeadline('2027-05-01T17:00+08:00').timeZone, '+08:00')
  for (const v of [
    '2027-02-30',
    '2027-03-14 02:30 America/New_York',
    '2027-11-07 01:30 America/New_York',
    '2027-01-01 17:00 CST',
  ])
    assert.throws(() => parseDeadline(v))
})
test('Windows 旧接口从截止原文恢复时区，不把未确认时间强制设为午夜', () => {
  const { store, db } = device()
  const t = store.save({
    accountId: 1,
    title: '校样',
    note: '修订 · 原文截止：2027-05-01 17:00 America/New_York',
    dueAt: 5,
  })
  assert.equal(t.dueAt, Date.parse('2027-05-01T21:00Z'))
  assert.equal(store.save({ id: t.id, title: '重命名' }).timeZone, 'America/New_York')
  assert.equal(store.save({ accountId: 1, title: '未知', note: '原文截止：下周二', dueAt: 7 }).dueAt, null)
  assert.throws(() => store.save({ accountId: 2, id: t.id, title: '异账号' }))
  db.close()
})
test('两端离线、重放、删除、并发排序及项目和收藏身份', async () => {
  const a = device(),
    b = device(),
    log: HueEvent[] = [],
    tx = transport(log)
  const t = a.store.save({
    accountId: 1,
    project: '储能',
    title: '回复',
    messageId: '<Paper@ABC.Org>',
    deadlineText: '2027-05-01 AoE',
  })
  a.store.target(1, '储能', targetJournal('ieee-tii'))
  a.store.bookmark(1, '储能', {
    id: 'W2',
    source: 'openalex',
    title: 'Paper',
    authors: [],
    venue: 'IEEE',
    year: 2026,
    landingUrl: 'https://example.org',
    bibtex: '',
  })
  await a.store.exchange(1, tx)
  assert.equal(log.length, 0)
  a.store.enable(1, true)
  b.store.enable(1, true)
  await a.store.exchange(1, tx)
  assert.equal(log.length, 4)
  const e = log.find((e) => e.kind === 'todo')!
  assert.equal(decodeEvent(encodeEvent(e), 'next@hue.edu.cn'), null)
  assert.equal(decodeEvent(Buffer.from('unrelated'), address), null)
  assert(!newer(e, e))
  assert(newer({ ...e, deviceId: 'ffffffff-ffff-4fff-bfff-ffffffffffff' }, e))
  await b.store.exchange(1, tx)
  const r = b.store.todos()[0]
  assert.equal(r.uuid, t.uuid)
  assert.equal(t.projectUuid, b.store.projects(1)[0].uuid)
  assert.equal(r.messageId, '<Paper@abc.org>')
  assert.equal(r.threadId, null)
  assert.equal(b.store.bookmarks(1)[0].title, 'Paper')
  assert.equal(b.store.targets(1)[0].journalId, 'ieee-tii')
  b.db.run("INSERT INTO thread_ids VALUES (2,'<Paper@abc.org>',74)")
  b.store.reconcile(1)
  assert.equal(b.store.todos()[0].threadId, null)
  b.db.run("INSERT INTO thread_ids VALUES (1,'<Paper@ABC.org>',57)")
  b.store.reconcile(1)
  assert.equal(b.store.todos()[0].threadId, 57)
  b.store.change(r.id, true)
  await b.store.exchange(1, tx)
  await a.store.exchange(1, tx)
  assert.equal(a.store.todos()[0].done, true)
  a.store.change(t.id, null)
  await a.store.exchange(1, tx)
  log.push(e, e)
  await b.store.exchange(1, tx)
  assert.equal(b.store.todos().length, 0)
  assert.equal(b.store.status(1).pending, 0)
  assert.equal(messageId('<123@no-id>'), null)
  a.db.close()
  b.db.close()
})
test('断线保留待同步事件，上传期间的新修改不会被旧回执清除', async () => {
  const { db, store } = device()
  const todo = store.save({ title: '离线', accountId: 1 })
  store.enable(1, true)
  const log: HueEvent[] = [],
    tx = transport(log)
  await store.exchange(1, {
    ...tx,
    append: async () => {
      throw Error('offline')
    },
  })
  assert(store.status(1).error)
  assert.equal(store.status(1).pending, 1)
  await store.exchange(1, {
    ...tx,
    append: async (e) => {
      store.change(todo.id, true)
      await tx.append(e)
    },
  })
  assert.equal(store.status(1).pending, 1)
  await store.exchange(1, tx)
  assert.equal(log.length, 2)
  assert.equal(log[1].data?.done, true)
  assert.equal(store.status(1).pending, 0)
  db.close()
})
test('UIDVALIDITY 改变从头拉取，单页最多 64，读取期间持有只读锁', async () => {
  const { db, store } = device()
  store.project(1, '项目')
  store.enable(1, true)
  const log: HueEvent[] = []
  await store.exchange(1, transport(log))
  let released = false
  const tx = new ImapSyncTransport(address, {
    list: async () => [{ name: 'HueMail-Sync', path: '其他文件夹/HueMail-Sync' }],
    getMailboxLock: async (p: string, opt: { readOnly: boolean }) => {
      assert.equal(p, '其他文件夹/HueMail-Sync')
      assert(opt.readOnly)
      return {
        release: () => {
          released = true
        },
      }
    },
    mailbox: { uidValidity: 9n, uidNext: 106, exists: 1 },
    fetchAll: async (range: string) => {
      assert.equal(range, '1:64')
      return [
        { uid: 2, source: encodeEvent(log[0]) },
        { uid: 3, source: Buffer.from('other') },
      ]
    },
  } as unknown as ImapFlow)
  const page = await tx.pull('8:99')
  assert(released && page.more)
  assert.equal(page.cursor, '9:64')
  assert.deepEqual(page.events, log)
  db.close()
})

test('校园账户隐藏专用目录，保留归档别名，首次归档前识别另一端新建的目录', async () => {
  const { AccountSync } = await import('../src/core/sync.ts')
  const { db } = device()
  const dir = (name: string, path = name) => ({ path, name, flags: new Set<string>() })
  const all = [dir('INBOX'), dir('HueMail-Sync', '其他文件夹/HueMail-Sync')]
  const imap = { list: async () => all } as unknown as ImapFlow
  const sync = new AccountSync(
    db,
    1,
    async () => {
      throw Error()
    },
    {
      status() {},
      changed() {},
      arrived() {},
      async beforePush() {},
      offlineDays: () => 0,
      draftDue: () => null,
      school: true,
    },
  )
  await sync.listFolders(imap)
  const pending = sync.folders().find((f) => f.pending)!
  assert.equal(pending.name, '归档')
  assert(!sync.folders().some((f) => reserved(f.name)))
  all.push(dir('归档'), dir('Archive', '其他文件夹/Archive'))
  await sync.listFolders(imap)
  const rows = sync.folders()
  assert.equal(rows.filter((f) => f.role === 'archive').length, 1)
  assert.equal(rows.find((f) => f.role === 'archive')?.path, '其他文件夹/Archive')
  assert.equal(rows.find((f) => f.role === 'archive')?.id, pending.id)
  assert.equal(rows.find((f) => f.name === '归档')?.role, null)
  await sync.stop()
  db.close()
})

test('旧库升级和二次启动保持待办 UUID、DDL 精度与未启用状态', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'hue-v2-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'old.db')
  const initial = new Db(file)
  initial.raw.exec('DROP TABLE hue_events; DROP TABLE hue_meta; DROP INDEX research_identity;')
  for (const col of ['uuid', 'message_id', 'time_zone', 'deadline_text', 'date_only'])
    initial.raw.exec('ALTER TABLE research_todos DROP COLUMN ' + col)
  initial.raw.exec(`
    DROP TABLE research_projects;
    DROP TABLE hue_ops;
    DROP TABLE hue_captures;
    ALTER TABLE research_todos DROP COLUMN deleted;
    ALTER TABLE research_project_threads DROP COLUMN uuid;
    ALTER TABLE research_project_threads DROP COLUMN message_id;
    PRAGMA user_version=2;`)
  initial.run("INSERT INTO accounts(id,email,name,config,secret) VALUES (1,?,'A','{}','')", address)
  initial.run(
    "INSERT INTO research_todos(account_id,project,title,note,due_at,created_at,updated_at) VALUES (1,'课题','校样','原文截止：2027-05-01 17:00 UTC',100,1,2)",
  )
  initial.close()
  let db = new Db(file)
  const first = new ResearchStore(db)
  const todo = first.todos()[0]
  assert.equal(todo.dueAt, Date.parse('2027-05-01T17:00Z'))
  assert.equal(first.status(1).enabled, false)
  assert.equal(first.status(1).pending, 2)
  // Reopen an early v3 database containing a real event log and pending changes.
  db.raw.exec(`
    DROP TABLE research_projects;
    DROP TABLE hue_ops;
    DROP TABLE hue_captures;
    ALTER TABLE research_todos DROP COLUMN deleted;
    ALTER TABLE research_project_threads DROP COLUMN uuid;
    ALTER TABLE research_project_threads DROP COLUMN message_id;
    PRAGMA user_version=3;`)
  db.close()
  db = new Db(file)
  const second = new ResearchStore(db)
  assert.deepEqual(second.todos(), [todo])
  assert.equal(second.projects(1)[0].uuid, todo.projectUuid)
  assert.equal(db.get<{user_version:number}>('PRAGMA user_version')?.user_version, 4)
  assert.equal(second.status(1).pending, 2)
  assert.equal(first.device, second.device)
  db.close()
})

test('同一个 IMAP 连接连续拉取时重新获取 UIDNEXT', async () => {
  const path = 'HueMail-Sync'
  const mailbox = { path, uidValidity: 91n, uidNext: 4, exists: 3, readOnly: true }
  let fetched = false
  const tx = new ImapSyncTransport(address, {
    list: async () => [{ name: path, path }],
    mailbox,
    getMailboxLock: async () => ({ release() {} }),
    mailboxOpen: async (p: string, opts: { readOnly: boolean }) => {
      assert.equal(p, path)
      assert(opts.readOnly)
      mailbox.uidNext = 5
    },
    fetchAll: async (range: string) => {
      assert.equal(range, '4:4')
      fetched = true
      return [{ uid: 4, source: Buffer.from('not a HueSync event') }]
    },
  } as unknown as ImapFlow)
  const page = await tx.pull('91:3')
  assert(fetched)
  assert.equal(page.cursor, '91:4')
  assert.equal(page.events.length, 0)
})

test('V3 待办与课题保留删除标记、时区和原文，重启后不会复活', () => {
  const {db,store}=device()
  const t=store.save({accountId:1,title:'校样',project:'储能',deadlineText:'2027-05-01 15:20',dueTimezone:'America/New_York'})
  assert.equal(t.dueAt,Date.parse('2027-05-01T19:20:00Z'))
  assert.equal(t.dueTimezone,'America/New_York')
  store.deleteProject(1,t.projectUuid!)
  store.change(t.id,true)
  assert.deepEqual(store.projects(1),[])
  store.change(t.id,null)
  assert.equal(db.get<{deleted:number}>('SELECT deleted FROM research_todos WHERE uuid=?',t.uuid)?.deleted,1)
  assert.equal(db.get<{deleted:number}>('SELECT deleted FROM research_projects WHERE uuid=?',t.projectUuid!)?.deleted,1)
  const again = new ResearchStore(db)
  assert.deepEqual(again.projects(1),[])
  assert.deepEqual(again.todos(),[])
  db.close()
})

test('双端收藏发件人、删除、旧消息重放及账号隔离', async () => {
  const a=device(), b=device(), log:HueEvent[]=[]
  for(const d of [a,b]) d.store.enable(1,true)
  a.store.setFavoriteSender(1,'MAIL@example.org',true)
  await a.store.exchange(1,transport(log))
  await b.store.exchange(1,transport(log))
  assert.deepEqual(b.store.favoriteSenders(1),['mail@example.org'])
  assert.deepEqual(b.store.favoriteSenders(2),[])
  b.store.setFavoriteSender(1,'mail@example.org',false)
  await b.store.exchange(1,transport(log))
  log.push(log[0])
  await a.store.exchange(1,transport(log))
  assert.deepEqual(a.store.favoriteSenders(1),[])
  a.db.close(); b.db.close()
})

test('第 61 条操作触发快照，只在同代 UIDPLUS 回读一致后按 UID 清理', async () => {
  for (const mode of ['60','ok','noUidPlus','badCopy','newGeneration']) {
    const {db,store} = device()
    const id = stableId(address,'favorite_sender','lab@example.org')
    const deviceId = stableId('test')
    const count = mode === '60' ? 60 : 61
    const rows = Array.from({length: count}, (_,i) => ({
      uid:i+1,
      source:encodeEvent(eventFor(address,deviceId,'favorite_sender',id,
        i===60 ? null : {project:'',sender:'lab@example.org'},i+1))
    }))
    let snapshot: Buffer | undefined
    let removed = ''
    const client = {
      list: async () => [{name:'HueMail-Sync',path:'HueMail-Sync'}],
      mailbox: {uidValidity:9n,uidNext:count+1,exists:count},
      getMailboxLock: async () => ({ release() {} }),
      capabilities: new Map(mode === 'noUidPlus' ? [] : [['UIDPLUS',true]]),
      fetchAll: async () => rows,
      append: async (path:string, source:Buffer, flags:string[]) => {
        assert.equal(path,'HueMail-Sync')
        assert.deepEqual(flags,['\\Seen'])
        snapshot = source
        return {uid:62, uidValidity:mode === 'newGeneration'?10n:9n}
      },
      fetchOne: async () => ({uid:62,source:mode==='badCopy'?rows[0].source:snapshot}),
      messageDelete: async (range:string,options:unknown) => {
        assert.deepEqual(options,{uid:true})
        removed = range
        return true
      }
    }
    store.enable(1,true)
    await store.exchange(1,new ImapSyncTransport(address,client as unknown as ImapFlow))
    assert.equal(!!store.status(1).error,mode==='badCopy',mode)
    assert.equal(removed,mode==='ok'?rows.map(r=>r.uid).join(','):'')
    assert.equal(!!snapshot, count>60)
    if(snapshot) {
      const packet=decodeMessage(snapshot,address)!
      assert.equal(packet.type,'snapshot')
      assert.equal(packet.events.length,1)
      assert.equal(packet.events[0].data,null)
      assert.equal(decodeMessage(snapshot,'other@hue.edu.cn'),null)
    }
    db.close()
  }
})

test('手机速传拒绝越界目录、非 HTTPS 和超限文件，重放不重复落盘',async () => {
  const make=(data:HueEvent['data'])=> eventFor(address,stableId('mobile'),'capture',stableId('capture'),data,1)
  const file = (n:number) => make({ project:'课题',name:'数据.csv',content:Buffer.alloc(n).toString('base64') })
  assert(validEvent(file(MAX_CAPTURE),address))
  assert(!validEvent(file(MAX_CAPTURE+1),address))
  assert(!validEvent(make({project:'..',url:'https://example.org'}),address))
  assert(!validEvent(make({project:'课题',url:'http://example.org'}),address))
  assert(!validEvent(make({project:'课题',name:'../a.txt',content:'MQ=='}),address))
  const e = file(48000)
  const raw=encodeEvent(e)
  assert.equal(decodeEvent(raw,address)?.data?.name,'数据.csv')
  assert.equal(decodeMessage(Buffer.from(raw.toString().replace('X-Hue-Sync-Version: 1','X-Hue-Sync-Version: 2')),address),null)
  const {db} = device()
  let saves=0
  const store = new ResearchStore(db,undefined,async () => { saves++; return '数据.csv' })
  store.enable(1,true)
  await store.exchange(1,transport([e,e]))
  assert.equal(store.status(1).error,null)
  assert.equal(saves,1)
  db.close()
})

test('桌面引擎离线收藏与删除按账号隔离，未开启时不触发同步', async t => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { Engine } = await import('../src/core/engine.ts')
  const dir = mkdtempSync(join(tmpdir(), 'hue-bookmark-'))
  const db = new Db(join(dir, 'mail.db'))
  db.run("INSERT INTO accounts(id,email,name,config,secret) VALUES (1,?,'A','{}',''),(2,'peer@hue.edu.cn','B','{}','')",address)
  db.close()
  const engine = new Engine({
    dir, emit() {},
    encrypt() { throw Error('离线测试不应访问密钥') },
    decrypt() { throw Error('离线测试不应访问密钥') },
  })
  t.after(async () => {
    await engine.shutdown(10)
    rmSync(dir, { recursive:true, force:true })
  })
  const input = {kind:'paper' as const, project:'储能', paperId:'W1', title:'示例', url:'https://example.org/paper', venue:'Science'}
  await assert.rejects(engine.saveBookmark(input), /选择收藏所属邮箱/)
  await engine.saveBookmark({...input,accountId:1})
  const [entry] = await engine.listBookmarks(1,'储能')
  assert.equal(entry.title,'示例')
  assert.deepEqual(await engine.listBookmarks(2),[])
  await assert.rejects(engine.deleteBookmark(2,entry.uuid))
  await engine.deleteBookmark(1,entry.uuid)
  assert.deepEqual(await engine.listBookmarks(1),[])
  assert.equal(engine.syncStatus(1).enabled,false)
  assert.throws(()=>engine.syncNow(1),/开启科研同步/)
})
