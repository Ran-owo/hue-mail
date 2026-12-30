import type { ImapFlow } from 'imapflow'
import { school, SYNC_FOLDER, reserved } from './folder-policy.ts'
import {
  decodeMessage,
  encodeSnapshot,
  MAX_SNAPSHOT,
  MAX_CAPTURE_WIRE,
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

  // Re-read the exact candidate UIDs. Never expunge by sequence number or an open range.
  async compact(generation: string, uids: number[], device: string) {
    const path = await this.folder()
    const lock = await this.client.getMailboxLock(path,{readOnly:false})
    try {
      const box=this.client.mailbox
      if (!box || String(box.uidValidity)!==generation || box.readOnly) throw Error('同步目录状态已变更。')
      const batch=await this.client.fetchAll(uids.join(','),{uid:true,source:{start:0,maxLength:MAX_WIRE+1}},{uid:true})
      const entries = new Map<number,HueEvent>()
      for (const r of batch) {
        if (!uids.includes(r.uid)) continue
        if (!r.source) throw Error('同步数据读取不完整。')
        const m=decodeMessage(r.source,this.account)
        if(m?.type==='ops') entries.set(r.uid,m.events[0])
      }
      if (!entries.size) return
      const snapshot=encodeSnapshot([...entries.values()],this.account,device)
      const reply=await this.client.append(path,snapshot,['\\Seen'])
      if (!reply) throw Error('科研快照写入失败。')
      // Without UIDPLUS, plain EXPUNGE could delete unrelated mail. Keep old ops.
      if (!this.client.capabilities.has('UIDPLUS') || !reply.uid || String(reply.uidValidity)!==generation) return
      const copy=await this.client.fetchOne(String(reply.uid),{uid:true,source:{start:0,maxLength:MAX_SNAPSHOT+1}},{uid:true})
      const verified=copy && copy.uid===reply.uid && copy.source && decodeMessage(copy.source,this.account)
      const original=decodeMessage(snapshot,this.account)!
      if (!verified || verified.type!=='snapshot' || JSON.stringify(verified.events)!==JSON.stringify(original.events))
        throw Error('科研快照校验失败，原记录保留。')
      if (!this.client.mailbox || String(this.client.mailbox.uidValidity)!==generation ||
          !this.client.capabilities.has('UIDPLUS') ||
          !(await this.client.messageDelete([...entries.keys()].join(','),{uid:true})))
        throw Error('旧操作未能按 UID 清理。')
    } finally { lock.release() }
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
      const ops:number[]=[]
      let through=high
      if (high > last && m.exists) {
        const batch = await this.client.fetchAll(
          last + 1 + ':' + high,
          { uid: true, source: { start: 0, maxLength: MAX_WIRE + 1 } },
          { uid: true },
        )
        for (const row of batch.sort((a,b)=>a.uid-b.uid)) {
          if (row.uid <= last || row.uid > high) continue
          if (!row.source) throw Error('同步数据读取不完整。')
          let raw=row.source
          if (raw.length > MAX_WIRE) {
            const head=raw.subarray(0,4096).toString('ascii').split(/\r?\n\r?\n/)[0]
            const type=/^X-Hue-Sync-Type:\s*(capture|snapshot)\s*$/im.exec(head)?.[1]?.toLowerCase()
            if (!type) continue
            const max=type==='snapshot'?MAX_SNAPSHOT:MAX_CAPTURE_WIRE
            const full=await this.client.fetchOne(String(row.uid),{uid:true,source:{start:0,maxLength:max+1}},{uid:true})
            if (!full || full.uid!==row.uid || !full.source) throw Error('大文件读取中断。')
            raw=full.source
          }
          const message=decodeMessage(raw,this.account)
          if (!message) continue
          events.push(...message.events)
          if (message.type==='ops') ops.push(row.uid)
          if (message.type==='capture' || raw.length>MAX_WIRE) { through=row.uid; break }
        }
      }
      return { events, ops, cursor: generation + ':' + through, more: through < end }
    } finally {
      lock.release()
    }
  }
}
