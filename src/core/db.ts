import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

/*
 * messages 同时保存“用户想要的状态”和“服务器已知状态”：
 *   folder_id / seen / flagged / deleted      用户想要的状态，界面立即生效
 *   srv_folder / srv_uid / srv_seen / srv_flagged  服务器上的状态
 * 两者不同即为待回写，因此离线操作、撤销、重启恢复都不需要额外的操作日志。
 */
const schema = `
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  signature TEXT NOT NULL DEFAULT '', config TEXT NOT NULL, secret TEXT NOT NULL
);
CREATE TABLE folders (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, role TEXT, uidvalidity TEXT,
  status TEXT NOT NULL DEFAULT '', synced INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0,
  UNIQUE (account_id, path)
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  thread_id INTEGER NOT NULL, folder_id INTEGER NOT NULL,
  seen INTEGER NOT NULL, flagged INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  srv_folder INTEGER NOT NULL, srv_uid INTEGER, srv_seen INTEGER NOT NULL, srv_flagged INTEGER NOT NULL,
  hold_until INTEGER NOT NULL DEFAULT 0,
  msgid TEXT NOT NULL, refs TEXT NOT NULL, subject TEXT NOT NULL,
  from_name TEXT NOT NULL, from_addr TEXT NOT NULL,
  to_json TEXT NOT NULL, cc_json TEXT NOT NULL, bcc_json TEXT NOT NULL, reply_json TEXT NOT NULL,
  date INTEGER NOT NULL, sort_date INTEGER NOT NULL, snooze_until INTEGER,
  snippet TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL, has_att INTEGER NOT NULL,
  parts TEXT NOT NULL, html TEXT, plain TEXT NOT NULL DEFAULT '', body_state INTEGER NOT NULL DEFAULT 0,
  unsubscribe TEXT
);
CREATE INDEX messages_view ON messages (account_id, folder_id, deleted, sort_date);
CREATE INDEX messages_thread ON messages (thread_id);
CREATE INDEX messages_srv ON messages (srv_folder, srv_uid);
CREATE INDEX messages_msgid ON messages (account_id, msgid);
CREATE INDEX messages_snooze ON messages (snooze_until) WHERE snooze_until IS NOT NULL;
CREATE TABLE thread_ids (
  account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  msgid TEXT NOT NULL, thread_id INTEGER NOT NULL, PRIMARY KEY (account_id, msgid)
) WITHOUT ROWID;
CREATE INDEX thread_ids_thread ON thread_ids (thread_id);
CREATE VIRTUAL TABLE fts USING fts5(subject, people, body, content='', contentless_delete=1, tokenize='trigram');
CREATE TABLE contacts (
  account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  addr TEXT NOT NULL, name TEXT NOT NULL, weight INTEGER NOT NULL, PRIMARY KEY (account_id, addr)
) WITHOUT ROWID;
CREATE TABLE drafts (
  id TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  data TEXT NOT NULL, updated_at INTEGER NOT NULL, uploaded_at INTEGER NOT NULL DEFAULT 0,
  queued INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  draft_id TEXT NOT NULL REFERENCES drafts ON DELETE CASCADE,
  send_at INTEGER NOT NULL, scheduled INTEGER NOT NULL, state TEXT NOT NULL, error TEXT
);
CREATE TABLE rules (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE, data TEXT NOT NULL
);
CREATE TABLE templates (id INTEGER PRIMARY KEY, name TEXT NOT NULL, html TEXT NOT NULL);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
PRAGMA user_version = 1;
`

const migrationV2 = `
CREATE TABLE IF NOT EXISTS research_project_threads (
  project TEXT NOT NULL,
  account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  thread_id INTEGER NOT NULL,
  linked_at INTEGER NOT NULL,
  PRIMARY KEY (project, account_id, thread_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS rpt_thread ON research_project_threads (account_id, thread_id);
CREATE TABLE IF NOT EXISTS research_todos (
  id INTEGER PRIMARY KEY,
  account_id INTEGER REFERENCES accounts ON DELETE SET NULL,
  thread_id INTEGER,
  project TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  due_at INTEGER,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS research_todos_due ON research_todos (done, due_at);
PRAGMA user_version = 2;
`

const researchEventSchema = `
ALTER TABLE research_todos ADD COLUMN uuid TEXT;
ALTER TABLE research_todos ADD COLUMN message_id TEXT;
ALTER TABLE research_todos ADD COLUMN time_zone TEXT;
ALTER TABLE research_todos ADD COLUMN deadline_text TEXT NOT NULL DEFAULT '';
ALTER TABLE research_todos ADD COLUMN date_only INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX research_identity ON research_todos(account_id, uuid);
CREATE INDEX IF NOT EXISTS thread_message_lookup ON thread_ids(account_id, msgid COLLATE NOCASE);
CREATE TABLE hue_meta(
  account_id INTEGER PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0, cursor TEXT NOT NULL DEFAULT '',
  synced INTEGER, error TEXT
);
CREATE TABLE hue_events(
  account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  kind TEXT NOT NULL, uuid TEXT NOT NULL, event TEXT NOT NULL, dirty INTEGER NOT NULL,
  PRIMARY KEY(account_id,kind,uuid)
) WITHOUT ROWID;
PRAGMA user_version = 3;
`

// Early v3 installations already have sync events. Upgrade them without recreating the log.
function migrationV3(db: Db, from: number) {
  if (from < 3) db.raw.exec(researchEventSchema)
  // Version 4 marks the completed schema so existing v3 installations also get the new columns.
  for (const [table, fields] of Object.entries({
    research_todos: ['deleted INTEGER NOT NULL DEFAULT 0'],
    research_project_threads: ['message_id TEXT', 'uuid TEXT'],
  })) {
    const columns = db.all<{name:string}>('PRAGMA table_info('+table+')')
    for (const field of fields) if (!columns.some(c => c.name === field.split(' ')[0]))
      db.raw.exec('ALTER TABLE '+table+' ADD COLUMN '+field)
  }
  db.raw.exec(`
CREATE TABLE IF NOT EXISTS research_projects (
  account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
  uuid TEXT NOT NULL, name TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(account_id,uuid)
) WITHOUT ROWID;
INSERT OR IGNORE INTO research_projects(account_id,uuid,name)
 SELECT account_id,uuid,json_extract(event,'$.data.project') FROM hue_events
 WHERE kind='project' AND json_type(event,'$.data')='object';
CREATE TABLE IF NOT EXISTS hue_ops(
 account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 generation TEXT NOT NULL, uid INTEGER NOT NULL, PRIMARY KEY(account_id,generation,uid)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS hue_captures(
 account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 uuid TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(account_id,uuid)
) WITHOUT ROWID;
UPDATE hue_meta SET cursor='';
PRAGMA user_version = 4;`)
}

export class Db {
  readonly raw: DatabaseSync
  private depth = 0

  constructor(file: string) {
    this.raw = new DatabaseSync(file)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;')
    const { user_version } = this.get<{ user_version: number }>('PRAGMA user_version')!
    if (user_version === 0) this.tx(() => { this.raw.exec(schema); this.raw.exec(migrationV2) })
    else if (user_version < 2) this.tx(() => this.raw.exec(migrationV2))
    if (user_version < 4) this.tx(() => migrationV3(this, user_version))
    // 独立的本机清单，不升级或重置 HueSync 事件库。清除原信时不能让复用的行号接管清单。
    this.raw.exec(`CREATE TABLE IF NOT EXISTS research_revisions (
      account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
      source_key TEXT NOT NULL,
      message_row_id INTEGER REFERENCES messages ON DELETE SET NULL,
      msgid TEXT NOT NULL,
      todo_id INTEGER NOT NULL UNIQUE REFERENCES research_todos ON DELETE CASCADE,
      items TEXT NOT NULL, keywords TEXT NOT NULL,
      PRIMARY KEY (account_id, source_key)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS revision_message ON research_revisions(message_row_id);`)
  }

  all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...args) as T[]
  }

  get<T>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...args) as T | undefined
  }

  run(sql: string, ...args: SQLInputValue[]): { changes: number; id: number } {
    const r = this.raw.prepare(sql).run(...args)
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn()
    this.raw.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const result = fn()
      this.raw.exec('COMMIT')
      return result
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    } finally {
      this.depth--
    }
  }

  close(): void {
    this.raw.close()
  }
}
