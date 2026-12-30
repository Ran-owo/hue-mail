import type { ImapFlow } from 'imapflow'
import { school, SYNC_FOLDER, reserved } from './folder-policy.ts'
import {
  decodeEvent,
  encodeEvent,
  MAX_WIRE,
  type HueEvent,
  type SyncPage,
  type SyncTransport,
} from './hue-sync.ts'

export class ImapSyncTransport implements SyncTransport {
  readonly account: string
  private readonly client: ImapFlow
  private path = ''
  constructor(account: string, client: ImapFlow) {
    if (!school(account)) throw Error('科研同步仅支持 @hue.edu.cn。')
    this.account = account.toLowerCase()
    this.client = client
  }

  private async folder() {
    if (this.path) return this.path
    const list = await this.client.list()
    const candidates = list
      .filter((f) => reserved(f.name))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    const existing = candidates.find((f) => f.path === SYNC_FOLDER) ?? candidates[0]
    if (existing) return (this.path = existing.path)
    const parent = list.find((f) => f.name === '其他文件夹')
    const made = await this.client.mailboxCreate(parent ? [parent.path, SYNC_FOLDER] : [SYNC_FOLDER])
    return (this.path = made.path)
  }

  async append(e: HueEvent) {
    if (e.account !== this.account) throw Error('同步账号不一致。')
    if (!(await this.client.append(await this.folder(), encodeEvent(e), ['\\Seen'])))
      throw Error('同步记录未写入，稍后重试。')
  }

  async pull(cursor: string): Promise<SyncPage> {
    const path = await this.folder()
    const selected = this.client.mailbox
    const lock = await this.client.getMailboxLock(path, { readOnly: true })
    try {
      // An existing ImapFlow lock can reuse a stale UIDNEXT between polling rounds.
      if (selected && selected.path === path && selected === this.client.mailbox) {
        await this.client.mailboxOpen(path, { readOnly: true })
      }
      const m = this.client.mailbox
      if (!m || !m.uidValidity || !m.uidNext) throw Error('同步目录未就绪。')
      const generation = String(m.uidValidity)
      const [g, s] = cursor.split(':')
      const last = g === generation && /^\d+$/.test(s) ? Number(s) : 0
      const end = m.uidNext - 1
      const high = Math.min(end, last + 64)
      const events: HueEvent[] = []
      if (high > last && m.exists) {
        const batch = await this.client.fetchAll(
          last + 1 + ':' + high,
          { uid: true, source: { start: 0, maxLength: MAX_WIRE + 1 } },
          { uid: true },
        )
        for (const row of batch) {
          if (row.uid <= last || row.uid > high) continue
          if (!row.source) throw Error('同步数据读取不完整。')
          const event = decodeEvent(row.source, this.account)
          if (event) events.push(event)
        }
      }
      return { events, cursor: generation + ':' + high, more: high < end }
    } finally {
      lock.release()
    }
  }
}
