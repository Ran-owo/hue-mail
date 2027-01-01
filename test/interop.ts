// Run via python3 test/interop.py. Never contacts a real mail account.
import assert from 'node:assert/strict'
import { ImapFlow } from 'imapflow'
import { PaperLibrary } from '../src/main/paper-library.ts'
import { encodeSnapshot } from '../src/core/hue-sync.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { Db } from '../src/core/db.ts'
import { ImapSyncTransport } from '../src/core/imap-sync-transport.ts'
import { ResearchStore } from '../src/core/research-store.ts'
import { targetJournal } from '../src/main/journal-catalog.ts'

const [, , phase, port, path] = process.argv
const account = 'student@hue.edu.cn'
const db = new Db(path)
const library = new PaperLibrary(process.cwd())
const store = new ResearchStore(db,undefined,e=>library.capture(e))
const client = new ImapFlow({
  host: '127.0.0.1',
  port: Number(port),
  secure: true,
  auth: { user: account, pass: 'test-only' },
  tls: { servername: 'localhost' },
  logger: false,
  disableAutoIdle: true,
  socketTimeout: 8000,
})
try {
  await client.connect()
  if (phase === 'seed') {
    db.run("INSERT INTO accounts(id,email,name,config,secret) VALUES (1,?,'A','{}','')", account)
    store.enable(1, true)
    store.save({
      accountId: 1,
      project: '储能',
      title: '返修',
      deadlineText: '2027-05-01 17:00 America/New_York',
      messageId: '<Paper@EXAMPLE.ORG>',
    })
    store.target(1, '储能', targetJournal('ieee-tii'))
    store.bookmark(1, '储能', {
      id: 'W2',
      source: 'openalex',
      title: 'Paper',
      authors: [],
      venue: 'IEEE',
      year: 2026,
      landingUrl: 'https://example.org',
      bibtex: '',
    })
  }
  const tx = new ImapSyncTransport(account, client)
  await store.exchange(1, tx)
  assert.equal(store.status(1).error, null)
  assert.equal(store.status(1).pending, 0)
  if (phase === 'receive') {
    db.run("INSERT INTO thread_ids VALUES (1,'<Follow@EXAMPLE.ORG>',57)")
    store.reconcile(1)
    assert.equal(
      db.get<{ thread_id: number }>('SELECT thread_id FROM research_project_threads WHERE account_id=1')
        ?.thread_id,
      57,
    )
    assert.equal(store.bookmarks(1, '储能').find(b => b.doi === '10.1234/pv')?.title, '手机收藏')
    const preprint = store.bookmarks(1, '储能').find(b => b.paperId === 'arxiv:2501.01234v2')
    assert.equal(preprint?.landingUrl, 'https://arxiv.org/abs/2501.01234v2')
    assert.equal(preprint?.title, '无 DOI 预印本')
    assert.equal(store.targets(1, '储能').find(j => j.journalId === 'els-jes')?.issn, '2352-152X')
    const list = store.todos()
    assert.equal(list.length, 2)
    assert.equal(list.find((t) => t.title === '返修')?.done, true)
    const t = list.find((t) => t.title === '整理数据')!
    assert.equal(t.dueAt, Date.parse('2027-05-02T11:59:59Z'))
    assert.equal(t.dateOnly, true)
    assert.equal(t.timeZone, '-12:00')
    assert.equal(t.threadId, 57)
    assert.equal(t.messageId, '<Follow@example.org>')
    assert.equal(t.projectUuid, store.projects(1)[0].uuid)
    assert.deepEqual(store.favoriteSenders(1),['lab@example.org'])
    const file = await readFile(await library.path('储能','实测.csv'))
    assert.equal(file.length,10 * 1024 * 1024)
    assert.equal(file[0],42)
    assert.equal(file.at(-1),99)
    assert.equal((await readFile(await library.path('储能','手机链接.txt'),'utf8')).trim(),'https://example.org/paper')
    store.setFavoriteSender(1,'lab@example.org',false)
    store.deleteBookmark(1,store.bookmarks(1).find(b=>b.paperId==='W2')!.uuid)
    store.change(t.id, null)
    const events = db.all<{ event: string }>('SELECT event FROM hue_events WHERE account_id=1').map(r=>JSON.parse(r.event))
    await writeFile('snapshot.eml', encodeSnapshot(events,account,events[0].deviceId))
    await store.exchange(1, tx)
    assert.equal(store.status(1).error, null)
    assert.equal(store.status(1).pending, 0)
  }
} finally {
  await client.logout()
  db.close()
}
