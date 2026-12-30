import { randomUUID } from 'node:crypto'
import type { Db } from './db.ts'
import { school } from './folder-policy.ts'
import { deadlineFor } from './deadline.ts'
import {
  eventFor,
  messageId,
  newer,
  stableId,
  validEvent,
  type Data,
  type HueEvent,
  type Kind,
  type SyncTransport,
} from './hue-sync.ts'
import type {
  Bookmark,
  TargetJournal,
  JournalNode,
  PaperSearchItem,
  ResearchTodo,
  ResearchTodoInput,
  ResearchProject,
  HueSyncStatus,
} from '../shared/research.ts'

interface Row {
  id: number
  account_id: number | null
  thread_id: number | null
  project: string
  title: string
  note: string
  due_at: number | null
  done: number
  created_at: number
  updated_at: number
  uuid: string
  message_id: string | null
  time_zone: string | null
  deadline_text: string
  date_only: number
}
interface EventRow {
  event: string
  dirty: number
}
const key = 'hue.device.v1'

export class ResearchStore {
  readonly device: string
  private readonly db: Db
  constructor(db: Db) {
    this.db = db
    db.run('INSERT OR IGNORE INTO kv(key,value) VALUES (?,?)', key, randomUUID())
    this.device = db.get<{ value: string }>('SELECT value FROM kv WHERE key=?', key)!.value
    db.tx(() => {
      for (const r of db.all<Row>('SELECT * FROM research_todos WHERE uuid IS NULL')) {
        const mid = this.anchor(r.account_id, r.thread_id)
        const d = deadlineFor({ note: r.note, dueAt: r.due_at })
        db.run(
          'UPDATE research_todos SET uuid=?,message_id=?,deadline_text=?,due_at=?,time_zone=?,date_only=? WHERE id=?',
          randomUUID(),
          mid,
          d.raw,
          d.dueAt,
          d.timeZone,
          Number(d.dateOnly),
          r.id,
        )
        this.record(r.id, r.updated_at)
      }
      this.reconcile()
    })
  }

  private email(id: number) {
    const r = this.db.get<{ email: string }>('SELECT email FROM accounts WHERE id=?', id)
    if (!r) throw Error('邮箱账号不存在。')
    return r.email.toLowerCase()
  }

  private anchor(account: number | null, thread: number | null) {
    if (!account || !thread) return null
    const rows = this.db.all<{ msgid: string }>(
      'SELECT msgid FROM messages WHERE account_id=? AND thread_id=? AND deleted=0 ORDER BY date,id',
      account,
      thread,
    )
    return rows.map((r) => messageId(r.msgid)).find(Boolean) ?? null
  }

  // The raw Message-ID is scoped to an account. Resolve late mail without trusting a peer's thread number.
  private resolve(account: number, mid: string | null) {
    if (!mid) return null
    const rows = this.db.all<{ thread_id: number; msgid: string }>(
      'SELECT thread_id,msgid FROM thread_ids WHERE account_id=? AND msgid=? COLLATE NOCASE',
      account,
      mid,
    )
    const ids = new Set(rows.filter((r) => messageId(r.msgid) === mid).map((r) => r.thread_id))
    return ids.size === 1 ? [...ids][0] : null
  }

  private previous(a: number, kind: Kind, id: string): HueEvent | undefined {
    const r = this.db.get<EventRow>(
      'SELECT event FROM hue_events WHERE account_id=? AND kind=? AND uuid=?',
      a,
      kind,
      id,
    )
    return r && JSON.parse(r.event)
  }

  private put(a: number, e: HueEvent, local: boolean) {
    this.db.run('INSERT OR REPLACE INTO hue_events VALUES (?,?,?,?,?)', a, e.kind, e.id, JSON.stringify(e), +local)
  }

  private local(a: number, kind: Kind, id: string, data: Data | null, time = Date.now()) {
    const old = this.previous(a, kind, id)
    const e = eventFor(this.email(a), this.device, kind, id, data, Math.max(time, (old?.updatedAt ?? 0) + 1))
    if (school(e.account) && !validEvent(e, e.account)) throw Error('请检查科研记录、时间和邮件标识。')
    this.put(a, e, true)
  }

  project(a: number, raw: string): ResearchProject {
    const name = raw.trim().normalize('NFC')
    if (!name || name.length > 60 || name.includes('\0')) throw Error('课题名需为 1 至 60 个字符。')
    const uuid = stableId(this.email(a), 'project', name)
    if (!this.previous(a, 'project', uuid)) this.local(a, 'project', uuid, { project: name })
    return { uuid, name, accountId: a }
  }

  projects(a: number): ResearchProject[] {
    return this.events(a, 'project')
      .filter((e) => e.data)
      .map((e) => ({ uuid: e.id, name: e.data!.project, accountId: a }))
  }

  bookmark(a: number, project: string, item: PaperSearchItem): Bookmark {
    const url = new URL(item.landingUrl)
    if (url.protocol !== 'https:' || url.username || url.password || !item.id || !item.title)
      throw Error('论文链接或标识无效。')
    const name = this.project(a, project).name
    const data = {
      project: name,
      title: item.title.slice(0, 1000),
      paperId: item.id.slice(0, 200),
      doi: (item.doi || '').toLowerCase().slice(0, 300),
      landingUrl: url.href,
    }
    const uuid = stableId(this.email(a), 'bookmark', name, data.doi || data.paperId)
    this.local(a, 'bookmark', uuid, data)
    return { uuid, ...data }
  }
  target(a: number, project: string, item: JournalNode): TargetJournal {
    const name = this.project(a, project).name
    const data = { project: name, journalId: item.id, name: item.name, issn: item.issn }
    const uuid = stableId(this.email(a), 'target', name, item.id)
    this.local(a, 'target', uuid, data)
    return { uuid, ...data }
  }
  bookmarks(a: number, p?: string): Bookmark[] {
    return this.events(a, 'bookmark')
      .filter((e) => e.data && (!p || e.data.project === p))
      .map((e) => {
        const d = e.data!
        return {
          uuid: e.id,
          project: d.project,
          title: d.title!,
          paperId: d.paperId!,
          doi: d.doi!,
          landingUrl: d.landingUrl!,
        }
      })
  }
  targets(a: number, p?: string): TargetJournal[] {
    return this.events(a, 'target')
      .filter((e) => e.data && (!p || e.data.project === p))
      .map((e) => {
        const d = e.data!
        return { uuid: e.id, project: d.project, journalId: d.journalId!, name: d.name!, issn: d.issn! }
      })
  }
  private events(a: number, k: Kind): HueEvent[] {
    return this.db
      .all<EventRow>('SELECT event FROM hue_events WHERE account_id=? AND kind=?', a, k)
      .map((r) => JSON.parse(r.event))
  }

  private todo(r: Row): ResearchTodo {
    return {
      id: r.id,
      uuid: r.uuid,
      projectUuid: r.project && r.account_id ? stableId(this.email(r.account_id), 'project', r.project) : null,
      accountId: r.account_id,
      threadId: r.thread_id,
      project: r.project,
      title: r.title,
      note: r.note,
      dueAt: r.due_at,
      messageId: r.message_id,
      timeZone: r.time_zone,
      deadlineText: r.deadline_text,
      dateOnly: !!r.date_only,
      done: !!r.done,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  todos(project?: string) {
    const sql =
      'SELECT * FROM research_todos' +
      (project ? ' WHERE project=?' : '') +
      ' ORDER BY done,due_at IS NULL,due_at,updated_at DESC'
    return this.db.all<Row>(sql, ...(project ? [project] : [])).map((r) => this.todo(r))
  }

  private row(id: number) {
    const r = this.db.get<Row>('SELECT * FROM research_todos WHERE id=?', id)
    if (!r) throw Error('待办事项不存在。')
    return r
  }

  private record(id: number, time = Date.now()) {
    const r = this.row(id)
    if (r.account_id) {
      if (r.project) this.project(r.account_id, r.project)
      this.local(
        r.account_id,
        'todo',
        r.uuid,
        {
          project: r.project,
          title: r.title,
          note: r.note,
          messageId: r.message_id,
          done: !!r.done,
          createdAt: r.created_at,
          dueAt: r.due_at,
          timeZone: r.time_zone,
          deadlineText: r.deadline_text,
          dateOnly: !!r.date_only,
        },
        time,
      )
    }
    return this.todo(r)
  }

  save(input: ResearchTodoInput) {
    return this.db.tx(() => {
      const old = input.id ? this.row(input.id) : undefined
      if (old && input.accountId !== undefined && input.accountId !== old.account_id)
        throw Error('不支持跨账号修改待办。')
      const a = old ? old.account_id : (input.accountId ?? null)
      const title = input.title.trim().slice(0, 200)
      if (!title) throw Error('请填写待办标题。')
      const note = (input.note ?? old?.note ?? '').trim().slice(0, 500)
      const project = (input.project ?? old?.project ?? '').trim().normalize('NFC').slice(0, 60)
      const d =
        old && input.deadlineText === undefined && input.dueAt === undefined && input.timeZone === undefined
          ? { raw: old.deadline_text, dueAt: old.due_at, timeZone: old.time_zone, dateOnly: !!old.date_only }
          : deadlineFor(input)
      const now = Date.now()
      let thread = input.threadId !== undefined ? input.threadId : (old?.thread_id ?? null)
      if (
        thread !== null &&
        (!a || !this.db.get('SELECT 1 FROM messages WHERE account_id=? AND thread_id=?', a, thread))
      ) {
        throw Error('找不到所属邮箱中的会话。')
      }
      const mid =
        input.messageId !== undefined
          ? messageId(input.messageId)
          : input.threadId === undefined && old?.message_id
            ? old.message_id
            : this.anchor(a, thread)
      if (input.messageId && !mid) throw Error('邮件标识无效。')
      if (mid && a) {
        const found = this.resolve(a, mid)
        if (thread && found && thread !== found) throw Error('邮件会话不一致。')
        thread = found ?? thread
      }
      const args = [thread, project, title, note, d.dueAt, d.timeZone, d.raw, +d.dateOnly, mid, now]
      if (old) {
        this.db.run(
          'UPDATE research_todos SET thread_id=?,project=?,title=?,note=?,due_at=?,time_zone=?,deadline_text=?,date_only=?,message_id=?,updated_at=? WHERE id=?',
          ...args,
          old.id,
        )
        return this.record(old.id)
      }
      const result = this.db.run(
        'INSERT INTO research_todos(thread_id,project,title,note,due_at,time_zone,deadline_text,date_only,message_id,updated_at,account_id,uuid,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ...args,
        a,
        randomUUID(),
        now,
      )
      return this.record(result.id)
    })
  }

  change(id: number, done: boolean | null) {
    this.db.tx(() => {
      const row = this.row(id)
      if (done === null) {
        if (row.account_id) this.local(row.account_id, 'todo', row.uuid, null)
        this.db.run('DELETE FROM research_todos WHERE id=?', id)
      } else {
        this.db.run('UPDATE research_todos SET done=?,updated_at=? WHERE id=?', +done, Date.now(), id)
        this.record(id)
      }
    })
  }

  linkInfo(a: number, project: string, thread: number) {
    const account = this.email(a)
    const e = this.events(a, 'link').find(
      (e) => e.data?.project === project && this.resolve(a, e.data.messageId!) === thread,
    )
    const mid = e?.data?.messageId ?? this.anchor(a, thread)
    return {
      projectUuid: stableId(account, 'project', project),
      messageId: mid,
      uuid: e?.id ?? stableId(account, 'link', project, mid ?? 'local:' + thread),
    }
  }

  link(a: number, project: string, thread: number, remove = false) {
    this.db.tx(() => {
      const name = project.trim().normalize('NFC')
      if (remove) {
        this.db.run(
          'DELETE FROM research_project_threads WHERE account_id=? AND project=? AND thread_id=?',
          a,
          name,
          thread,
        )
        for (const e of this.events(a, 'link'))
          if (e.data?.project === name && this.resolve(a, e.data.messageId!) === thread)
            this.local(a, 'link', e.id, null)
        return
      }
      if (!this.db.get('SELECT 1 FROM messages WHERE account_id=? AND thread_id=? AND deleted=0', a, thread))
        throw Error('请先选择本邮箱的会话。')
      this.project(a, name)
      const info = this.linkInfo(a, name, thread)
      this.db.run('INSERT OR REPLACE INTO research_project_threads VALUES(?,?,?,?)', name, a, thread, Date.now())
      if (info.messageId) this.local(a, 'link', info.uuid, { project: name, messageId: info.messageId })
    })
  }

  private receive(a: number, e: HueEvent) {
    if (!validEvent(e, this.email(a))) return
    const old = this.previous(a, e.kind, e.id)
    if (!newer(e, old)) return
    if (e.kind === 'link' && old?.data) {
      const thread = this.resolve(a, old.data.messageId!)
      if (thread)
        this.db.run(
          'DELETE FROM research_project_threads WHERE account_id=? AND project=? AND thread_id=?',
          a,
          old.data.project,
          thread,
        )
    }
    this.put(a, e, false)
    if (e.kind !== 'todo') return
    const d = e.data
    if (!d) {
      this.db.run('DELETE FROM research_todos WHERE account_id=? AND uuid=?', a, e.id)
      return
    }
    this.db.run(
      `INSERT INTO research_todos(account_id,uuid,thread_id,project,title,note,due_at,time_zone,deadline_text,date_only,message_id,done,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,uuid) DO UPDATE SET
      thread_id=excluded.thread_id,project=excluded.project,title=excluded.title,note=excluded.note,due_at=excluded.due_at,
      time_zone=excluded.time_zone,deadline_text=excluded.deadline_text,date_only=excluded.date_only,
      message_id=excluded.message_id,done=excluded.done,created_at=excluded.created_at,updated_at=excluded.updated_at`,
      a,
      e.id,
      this.resolve(a, d.messageId!),
      d.project,
      d.title!,
      d.note!,
      d.dueAt!,
      d.timeZone!,
      d.deadlineText!,
      +d.dateOnly!,
      d.messageId!,
      +d.done!,
      d.createdAt!,
      e.updatedAt,
    )
  }

  reconcile(only?: number) {
    for (const { id: a } of this.db.all<{ id: number }>(
      'SELECT id FROM accounts WHERE id=coalesce(?,id)',
      only ?? null,
    )) {
      const resolved = new Set<string>()
      for (const e of this.events(a, 'link')) {
        if (!e.data) continue
        const thread = this.resolve(a, e.data.messageId!)
        if (thread) {
          resolved.add(thread + '\0' + e.data.project)
          this.db.run(
            'INSERT OR IGNORE INTO research_project_threads VALUES (?,?,?,?)',
            e.data.project,
            a,
            thread,
            e.updatedAt,
          )
        }
      }
      for (const r of this.db.all<{ project: string; thread_id: number; linked_at: number }>(
        'SELECT * FROM research_project_threads WHERE account_id=?',
        a,
      )) {
        this.project(a, r.project)
        if (resolved.has(r.thread_id + '\0' + r.project)) continue
        const mid = this.anchor(a, r.thread_id)
        if (!mid) continue
        const id = stableId(this.email(a), 'link', r.project, mid)
        if (!this.previous(a, 'link', id))
          this.local(a, 'link', id, { project: r.project, messageId: mid }, r.linked_at)
      }
      for (const r of this.db.all<Row>(
        'SELECT * FROM research_todos WHERE account_id=? AND message_id IS NOT NULL AND thread_id IS NULL',
        a,
      )) {
        const t = this.resolve(a, r.message_id)
        if (t) this.db.run('UPDATE research_todos SET thread_id=? WHERE id=?', t, r.id)
      }
    }
  }

  status(a: number): HueSyncStatus {
    const r = this.db.get<{ enabled: number; synced: number | null; error: string | null }>(
      'SELECT * FROM hue_meta WHERE account_id=?',
      a,
    )
    return {
      enabled: !!r?.enabled,
      pending: this.db.get<{ n: number }>(
        'SELECT count(*) AS n FROM hue_events WHERE account_id=? AND dirty=1',
        a,
      )!.n,
      lastSync: r?.synced ?? null,
      error: r?.error ?? null,
    }
  }
  enable(a: number, on: boolean) {
    if (!school(this.email(a)) || typeof on !== 'boolean') throw Error('科研同步仅支持学校主域邮箱。')
    this.db.run(
      'INSERT INTO hue_meta(account_id,enabled) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET enabled=excluded.enabled,error=NULL',
      a,
      +on,
    )
    return this.status(a)
  }

  // Acknowledge only the exact revision that was appended. Edits made during network IO stay pending.
  async exchange(a: number, transport: SyncTransport) {
    const r = this.db.get<{ cursor: string }>('SELECT cursor FROM hue_meta WHERE account_id=? AND enabled=1', a)
    if (!r) return
    if (this.email(a) !== transport.account || !school(transport.account)) throw Error('科研同步账号不一致。')
    try {
      for (let i = 0; i < 8; i++) {
        const page = await transport.pull(r.cursor)
        if (!this.status(a).enabled) return
        this.db.tx(() => {
          for (const e of page.events) this.receive(a, e)
          this.db.run('UPDATE hue_meta SET cursor=? WHERE account_id=?', page.cursor, a)
          r.cursor = page.cursor
        })
        if (!page.more) break
      }
      this.db.tx(() => this.reconcile(a))
      for (const row of this.db.all<EventRow>(
        'SELECT event FROM hue_events WHERE account_id=? AND dirty=1 LIMIT 64',
        a,
      )) {
        if (!this.status(a).enabled) return
        await transport.append(JSON.parse(row.event))
        this.db.run('UPDATE hue_events SET dirty=0 WHERE account_id=? AND event=?', a, row.event)
      }
      this.db.run('UPDATE hue_meta SET error=NULL,synced=? WHERE account_id=?', Date.now(), a)
    } catch {
      this.db.run("UPDATE hue_meta SET error='科研同步中断，已保留本地进度，下次自动重试。' WHERE account_id=?", a)
    }
  }
}
