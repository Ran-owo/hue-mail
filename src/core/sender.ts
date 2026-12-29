import nodemailer from 'nodemailer'
import type { Account, AppEvent, Draft, OutboxItem } from '../shared/types.ts'
import { listOutbox, type Drafts } from './compose.ts'
import type { Db } from './db.ts'
import { explain, mustEncrypt, type Credentials } from './imap.ts'
import type { AccountSync, FolderRow } from './sync.ts'

export function createTransport(c: Credentials) {
  return nodemailer.createTransport({
    host: c.smtpHost, port: c.smtpPort, secure: c.smtpSecure,
    requireTLS: !c.smtpSecure && mustEncrypt(c.smtpHost),
    auth: c.accessToken ? { type: 'OAuth2', user: c.email, accessToken: c.accessToken } : { user: c.email, pass: c.password },
    connectionTimeout: 15_000, greetingTimeout: 15_000,
  })
}

export interface SenderDeps {
  db: Db
  drafts: Drafts
  account(id: number): Account
  credentials(id: number): Promise<Credentials>
  sync(id: number): AccountSync | undefined
  emit(e: AppEvent): void
  delay(ms: number): Promise<void>
}

const DRAFT_IDLE_MS = 4000
const MAX_TIMER = 2_000_000_000

export class Sender {
  private readonly d: SenderDeps
  private timer: NodeJS.Timeout | null = null
  private busy: Promise<void> = Promise.resolve()
  private stopped = false

  constructor(deps: SenderDeps) {
    this.d = deps
  }

  start(): void {
    this.stopped = false
    // 上次退出时正在发送：无法确定服务器是否已收下，交给用户决定，避免重复发信
    this.d.db.run("UPDATE outbox SET state = 'failed', error = '上次发送过程被中断，不确定是否已经发出。请先查看“已发送”，再决定是否重发。' WHERE state = 'sending'")
    this.schedule()
  }

  stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    return this.busy
  }

  queue(draft: Draft, sendAt: number | null, undoSeconds: number): OutboxItem {
    if (!draft.to.length && !draft.cc.length && !draft.bcc.length) throw new Error('请至少填写一位收件人')
    const { db, drafts } = this.d
    const id = db.tx(() => {
      drafts.save(draft)
      db.run('UPDATE drafts SET queued = 1 WHERE id = ?', draft.id)
      db.run('DELETE FROM outbox WHERE draft_id = ?', draft.id)
      return db.run("INSERT INTO outbox (account_id, draft_id, send_at, scheduled, state) VALUES (?, ?, ?, ?, 'pending')",
        draft.accountId, draft.id, sendAt ?? Date.now() + undoSeconds * 1000, Number(sendAt !== null)).id
    })
    this.schedule()
    this.d.emit({ type: 'changed', accountId: draft.accountId })
    return this.item(id)
  }

  private item(id: number): OutboxItem {
    const [item] = listOutbox(this.d.db, 'o.id = ?', id)
    if (!item) throw new Error('这封邮件已经发出')
    return item
  }

  cancel(id: number): Draft {
    const item = this.item(id)
    if (item.state === 'sending') throw new Error('邮件正在发出，来不及撤销了')
    this.d.db.tx(() => {
      this.d.db.run('DELETE FROM outbox WHERE id = ?', id)
      this.d.db.run('UPDATE drafts SET queued = 0 WHERE id = ?', item.draft.id)
    })
    this.d.emit({ type: 'changed', accountId: item.accountId })
    return item.draft
  }

  sendNow(id: number): void {
    const item = this.item(id)
    if (item.state === 'sending') return
    this.d.db.run("UPDATE outbox SET send_at = 0, state = 'pending', error = NULL WHERE id = ?", id)
    this.schedule()
    this.d.emit({ type: 'changed', accountId: item.accountId })
  }

  schedule(): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    const next = this.d.db.get<{ t: number | null }>("SELECT MIN(send_at) AS t FROM outbox WHERE state = 'pending'")!.t
    if (next === null) return
    this.timer = setTimeout(() => {
      this.busy = this.busy.then(() => this.flush()).then(() => this.schedule())
    }, Math.min(MAX_TIMER, Math.max(0, next - Date.now())))
  }

  private async flush(): Promise<void> {
    for (const item of listOutbox(this.d.db, "o.state = 'pending' AND o.send_at <= ?", Date.now())) await this.deliver(item)
  }

  private async deliver(item: OutboxItem): Promise<void> {
    const { db, drafts, emit } = this.d
    // 与撤销竞争：只有仍在排队的才能进入发送
    if (!db.run("UPDATE outbox SET state = 'sending' WHERE id = ? AND state = 'pending'", item.id).changes) return
    emit({ type: 'changed', accountId: item.accountId })
    const account = this.d.account(item.accountId)
    const { draft } = item
    const messageId = `<${draft.id}.${Date.now()}@${account.email.split('@')[1]}>`
    const startedAt = Date.now()
    let rejected: string[]
    let copy: Buffer
    try {
      const raw = await drafts.build(draft, account, messageId, false)
      // SMTP 接受后绝不能因再次读取附件失败而把任务遗留在“发送中”。
      copy = draft.bcc.length ? await drafts.build(draft, account, messageId, true) : raw
      const transport = createTransport(await this.d.credentials(item.accountId))
      const info = await transport.sendMail({
        envelope: { from: account.email, to: [...draft.to, ...draft.cc, ...draft.bcc].map((a) => a.addr) }, raw,
      }).finally(() => transport.close())
      rejected = info.rejected.map(String)
    } catch (e) {
      const error = explain(e)
      db.run("UPDATE outbox SET state = 'failed', error = ? WHERE id = ?", error, item.id)
      emit({ type: 'send-failed', outboxId: item.id, error })
      emit({ type: 'changed', accountId: item.accountId })
      return
    }
    this.discard(draft.id, item.accountId)
    emit({ type: 'sent', outboxId: item.id })
    if (rejected.length) emit({ type: 'send-failed', outboxId: item.id, error: `邮件已发出，但这些地址被拒收：${rejected.join('、')}` })
    emit({ type: 'changed', accountId: item.accountId })
    await this.fileSent(item.accountId, messageId, draft, copy, startedAt).catch((e) =>
      emit({ type: 'send-failed', outboxId: item.id, error: `邮件已发出，但没能存入“已发送”：${explain(e)}` }))
  }

  /** 服务器可能会自动保存已发送邮件（取决于网页端设置），先查再补，避免出现两份。 */
  private async fileSent(accountId: number, messageId: string, draft: Draft, raw: Buffer, startedAt: number): Promise<void> {
    const sync = this.d.sync(accountId)
    const folder = sync?.folders().find((f) => f.role === 'sent')
    if (!sync || !folder) throw new Error('未找到“已发送”文件夹，请检查邮箱的同步设置。')
    await this.d.delay(2500)
    const client = await sync.connection()
    const lock = await client.getMailboxLock(folder.path)
    let saved = false
    try {
      // 复用已选中的邮箱时，服务端代存的邮件可能尚未推送 EXISTS，不能信任旧计数。
      const status = await client.status(folder.path, { messages: true })
      if (!status || status.messages === undefined) throw new Error('暂时无法核对服务器是否已保存副本，请稍后同步查看。')
      const total = status.messages
      if (total) {
        for await (const m of client.fetch(`${Math.max(1, total - 9)}:*`, { envelope: true, internalDate: true })) {
          const env = m.envelope
          if (!env) continue
          const recipients = (env.to ?? []).map((t) => t.address?.toLowerCase()).sort().join()
          // 服务器代存时可能改写 Message-ID；带本机编号格式的是另一封信，不能算
          const serverCopy = !/^<[0-9a-f-]{36}\.\d+@/.test(env.messageId ?? '')
            && new Date(m.internalDate ?? 0).getTime() >= startedAt - 5000
            && (env.subject ?? '') === draft.subject
            && recipients === draft.to.map((t) => t.addr.toLowerCase()).sort().join()
          if (env.messageId === messageId || serverCopy) saved = true
        }
      }
    } finally {
      lock.release()
    }
    if (!saved && !await client.append(folder.path, raw, ['\\Seen'])) throw new Error('服务器拒绝保存副本。')
    sync.request()
  }

  /** 删除草稿，并记下它的编号，以便清理服务器上的副本。 */
  discard(id: string, accountId: number): void {
    this.d.db.tx(() => {
      this.d.db.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', `gone:${id}`, String(accountId))
      this.d.db.run('UPDATE messages SET deleted = 1 WHERE account_id = ? AND msgid LIKE ?', accountId, `<hue-draft-${id}.%`)
      this.d.drafts.remove(id)
    })
  }

  draftDue(accountId: number): number | null {
    const t = this.d.db.get<{ t: number | null }>(
      'SELECT MIN(updated_at) AS t FROM drafts WHERE account_id = ? AND queued = 0 AND updated_at > uploaded_at', accountId)!.t
    return t === null ? null : t + DRAFT_IDLE_MS
  }

  async uploadDrafts(sync: AccountSync): Promise<void> {
    const { db, drafts } = this.d
    const folder: FolderRow | undefined = sync.folders().find((f) => f.role === 'drafts')
    if (!folder) {
      db.run('UPDATE drafts SET uploaded_at = updated_at WHERE account_id = ?', sync.accountId)
      return
    }
    const rows = db.all<{ id: string; updated_at: number }>(
      'SELECT id, updated_at FROM drafts WHERE account_id = ? AND queued = 0 AND updated_at > uploaded_at AND updated_at < ?',
      sync.accountId, Date.now() - DRAFT_IDLE_MS)
    for (const r of rows) {
      const raw = await drafts.build(drafts.get(r.id), this.d.account(sync.accountId), `<hue-draft-${r.id}.${r.updated_at}@huemail>`, true)
      const client = await sync.connection()
      if (await client.append(folder.path, raw, ['\\Draft', '\\Seen'])) {
        db.run('UPDATE drafts SET uploaded_at = ? WHERE id = ?', r.updated_at, r.id)
      }
    }
    // 清理旧版本，以及已发送或已丢弃草稿的副本
    db.run(
      `UPDATE messages SET deleted = 1 WHERE folder_id = ? AND EXISTS (
         SELECT 1 FROM drafts d WHERE msgid LIKE '<hue-draft-' || d.id || '.%'
           AND d.uploaded_at > 0 AND msgid <> '<hue-draft-' || d.id || '.' || d.uploaded_at || '@huemail>')`, folder.id)
    for (const g of db.all<{ key: string }>("SELECT key FROM kv WHERE key LIKE 'gone:%' AND value = ?", String(sync.accountId))) {
      db.run('UPDATE messages SET deleted = 1 WHERE folder_id = ? AND msgid LIKE ?', folder.id, `<hue-draft-${g.key.slice(5)}.%`)
    }
  }
}
