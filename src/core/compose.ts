import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { Account, Address, Draft, DraftAttachment, OutboxItem, OutboxState } from '../shared/types.ts'
import type { Db } from './db.ts'
import { htmlToText } from './mime.ts'

const types: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.txt': 'text/plain', '.csv': 'text/csv', '.zip': 'application/zip', '.eml': 'message/rfc822',
  '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel', '.ppt': 'application/vnd.ms-powerpoint',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export type InlineResolver = (messageId: number, part: string) => Promise<{ data: Buffer; type: string; name: string }>

export class Drafts {
  private readonly db: Db
  private readonly dir: string
  private readonly resolve: InlineResolver

  constructor(db: Db, dir: string, resolve: InlineResolver) {
    this.db = db
    this.dir = dir
    this.resolve = resolve
  }

  create(accountId: number, seed: Partial<Draft> = {}): Draft {
    const draft: Draft = {
      id: randomUUID(), accountId, to: [], cc: [], bcc: [], subject: '', html: '', quote: '', attachments: [],
      inReplyTo: null, references: [], replyToMessageId: null, receipt: false, updatedAt: Date.now(), ...seed,
    }
    return draft
  }

  get(id: string): Draft {
    const r = this.db.get<{ data: string }>('SELECT data FROM drafts WHERE id = ?', id)
    if (!r) throw new Error('草稿不存在')
    return JSON.parse(r.data)
  }

  save(draft: Draft): void {
    const now = Date.now()
    this.db.run(
      `INSERT INTO drafts (id, account_id, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, account_id = excluded.account_id`,
      draft.id, draft.accountId, JSON.stringify({ ...draft, updatedAt: now }), now)
  }

  remove(id: string): void {
    this.db.run('DELETE FROM drafts WHERE id = ?', id)
    rmSync(join(this.dir, id), { recursive: true, force: true })
  }

  list(accountId: number): Draft[] {
    return this.db.all<{ data: string }>(
      'SELECT data FROM drafts WHERE account_id = ? AND queued = 0 ORDER BY updated_at DESC', accountId).map((r) => JSON.parse(r.data))
  }

  filePath(draftId: string, attachmentId: string): string {
    return join(this.dir, draftId, attachmentId)
  }

  attachPath(draftId: string, source: string): DraftAttachment {
    if (!statSync(source).isFile()) throw new Error(`“${basename(source)}”是文件夹，请压缩后再添加`)
    const att = this.describe(basename(source), types[extname(source).toLowerCase()] ?? 'application/octet-stream')
    mkdirSync(join(this.dir, draftId), { recursive: true })
    copyFileSync(source, this.filePath(draftId, att.id))
    return { ...att, size: statSync(source).size }
  }

  attachData(draftId: string, name: string, type: string, data: Uint8Array): DraftAttachment {
    const att = this.describe(name, type)
    mkdirSync(join(this.dir, draftId), { recursive: true })
    writeFileSync(this.filePath(draftId, att.id), data)
    return { ...att, size: data.byteLength }
  }

  private describe(name: string, type: string): DraftAttachment {
    return { id: randomUUID(), name, type, size: 0 }
  }

  /** 生成完整的 MIME 原文。正文里的 data: 图片和引用原信的 hue-part: 图片都转成 cid 内嵌附件。 */
  async build(draft: Draft, account: Account, messageId: string, keepBcc: boolean): Promise<Buffer> {
    const inline: { cid: string; content: Buffer; contentType: string; filename: string }[] = []
    let html = draft.html + draft.quote
    for (const [src, id, part] of html.matchAll(/hue-part:\/\/m\/(\d+)\/([\d.]+)/g)) {
      if (!html.includes(src)) continue
      const { data, type, name } = await this.resolve(Number(id), part)
      const cid = `${randomUUID()}@huemail`
      inline.push({ cid, content: data, contentType: type, filename: name })
      html = html.replaceAll(`"${src}"`, `"cid:${cid}"`)
    }
    html = html.replace(/src="data:(image\/[a-z+.-]+);base64,([^"]+)"/gi, (_, type: string, data: string) => {
      const cid = `${randomUUID()}@huemail`
      inline.push({ cid, content: Buffer.from(data, 'base64'), contentType: type, filename: `image${inline.length + 1}.${type.split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg')}` })
      return `src="cid:${cid}"`
    })
    const addr = (a: Address) => ({ name: a.name, address: a.addr })
    const mail = new MailComposer({
      from: { name: account.name, address: account.email },
      to: draft.to.map(addr), cc: draft.cc.map(addr), bcc: draft.bcc.map(addr),
      subject: draft.subject, messageId, date: new Date(),
      inReplyTo: draft.inReplyTo ?? undefined, references: draft.references,
      html: `<div style="font-family:'Microsoft YaHei','PingFang SC',sans-serif;font-size:14px;line-height:1.7">${html}</div>`,
      text: htmlToText(html),
      headers: {
        'X-Hue-Draft': draft.id,
        ...(draft.receipt ? { 'Disposition-Notification-To': account.email } : {}),
      },
      attachments: [
        ...draft.attachments.map((a) => ({ filename: a.name, contentType: a.type, path: this.filePath(draft.id, a.id) })),
        ...inline.map((i) => ({ ...i, contentDisposition: 'inline' as const })),
      ],
    }).compile()
    mail.keepBcc = keepBcc
    return mail.build()
  }
}

interface OutboxRow { id: number; account_id: number; send_at: number; scheduled: number; state: OutboxState; error: string | null; data: string }

export function listOutbox(db: Db, where: string, ...args: (number | string)[]): OutboxItem[] {
  return db.all<OutboxRow>(
    `SELECT o.id, o.account_id, o.send_at, o.scheduled, o.state, o.error, d.data
     FROM outbox o JOIN drafts d ON d.id = o.draft_id WHERE ${where} ORDER BY o.send_at`, ...args,
  ).map((r) => ({
    id: r.id, accountId: r.account_id, sendAt: r.send_at, scheduled: !!r.scheduled, state: r.state, error: r.error, draft: JSON.parse(r.data),
  }))
}
