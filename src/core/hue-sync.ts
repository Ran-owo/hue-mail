import { createHash, randomUUID } from 'node:crypto'
import { school } from './folder-policy.ts'
import { zoneId } from './deadline.ts'

export type Kind = 'todo' | 'link' | 'project' | 'bookmark' | 'target' | 'favorite_sender' | 'capture'
export interface Data {
  project: string
  sender?: string
  content?: string
  url?: string
  doi?: string
  landingUrl?: string
  paperId?: string
  journalId?: string
  issn?: string
  name?: string
  messageId?: string | null
  title?: string
  note?: string
  dueAt?: number | null
  timeZone?: string | null
  deadlineText?: string
  dateOnly?: boolean
  done?: boolean
  createdAt?: number
}
export interface HueEvent {
  v: 1
  account: string
  deviceId: string
  eventId: string
  kind: Kind
  id: string
  updatedAt: number
  data: Data | null // Tombstone
}
export interface SyncPage {
  cursor: string
  events: HueEvent[]
  more: boolean
  ops?: number[]
}
export interface SyncTransport {
  readonly account: string
  pull(cursor: string): Promise<SyncPage>
  append(event: HueEvent): Promise<void>
  compact?(generation: string, uids: number[], device: string): Promise<void>
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export function stableId(...parts: string[]): string {
  const b = createHash('sha256')
    .update(parts.map((s) => s.normalize('NFC')).join('\0'))
    .digest()
  b[6] = 0x80 | (b[6] & 15)
  b[8] = 0x80 | (b[8] & 63)
  return [b.subarray(0, 4), b.subarray(4, 6), b.subarray(6, 8), b.subarray(8, 10), b.subarray(10, 16)]
    .map((x) => x.toString('hex'))
    .join('-')
}
export function messageId(raw?: string | null): string | null {
  if (!raw || raw.length > 998) return null
  const m = /^<([^<>\s@]+)@([^<>\s@]+)>$/.exec(raw.trim())
  if (!m || /^(no-id|huemail)$/i.test(m[2])) return null
  return '<' + m[1] + '@' + m[2].toLowerCase() + '>'
}
export function newer(a: HueEvent, b?: HueEvent): boolean {
  if (!b) return true
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt
  if (a.deviceId !== b.deviceId) return a.deviceId > b.deviceId
  return a.eventId > b.eventId
}
export function eventFor(
  account: string,
  deviceId: string,
  kind: Kind,
  id: string,
  data: Data | null,
  updatedAt: number,
): HueEvent {
  return { v: 1, account, deviceId, kind, id, data, updatedAt, eventId: randomUUID() }
}
export function validEvent(e: HueEvent, account: string): boolean {
  if (
    !e ||
    e.v !== 1 ||
    !school(account) ||
    e.account !== account ||
    ![e.id, e.eventId, e.deviceId].every((x) => typeof x === 'string' && UUID.test(x)) ||
    !['todo', 'link', 'project', 'bookmark', 'target', 'favorite_sender', 'capture'].includes(e.kind) ||
    !Number.isSafeInteger(e.updatedAt) ||
    e.updatedAt <= 0 ||
    e.updatedAt > Date.now() + 86400000
  )
    return false
  const d = e.data
  if (d === null) return e.kind !== 'capture'
  if (
    !d ||
    typeof d.project !== 'string' ||
    d.project.length > 60 ||
    d.project !== d.project.trim() ||
    d.project.includes('\0')
  )
    return false
  if (e.kind === 'favorite_sender')
    return typeof d.sender === 'string' && d.sender.length <= 254 && /^[^\s@<>]+@[^\s@<>]+$/.test(d.sender)
      && d.sender === d.sender.toLowerCase() && stableId(account,e.kind,d.sender) === e.id
  if (e.kind === 'capture') {
    if (!d.project || !safePart(d.project)) return false
    if (d.url !== undefined) {
      if (typeof d.url !== 'string' || d.url.length > 4096 || !/^https:\/\/\S+$/i.test(d.url) || d.content !== undefined) return false
      try { const u = new URL(d.url); return !u.username && !u.password } catch { return false }
    }
    return typeof d.name === 'string' && safePart(d.name) && typeof d.content === 'string'
      && d.content.length <= Math.ceil(MAX_CAPTURE/3)*4 && /^[A-Za-z0-9+/_-]*={0,2}$/.test(d.content)
      && d.content.length % 4 === 0 && Buffer.byteLength(d.content,'base64') <= MAX_CAPTURE
  }
  if (e.kind === 'project') return !!d.project && e.id === stableId(account, 'project', d.project)
  if (e.kind === 'target')
    return (
      !!d.project &&
      typeof d.journalId === 'string' &&
      /^[a-zA-Z0-9_-]{1,120}$/.test(d.journalId) &&
      typeof d.name === 'string' &&
      !!d.name &&
      d.name.length <= 300 &&
      typeof d.issn === 'string' &&
      /^\d{4}-\d{3}[\dX]$/.test(d.issn) &&
      e.id === stableId(account, 'target', d.project, d.journalId)
    )
  if (e.kind === 'bookmark')
    return (
      !!d.project &&
      typeof d.paperId === 'string' &&
      !!d.paperId &&
      d.paperId.length <= 200 &&
      typeof d.title === 'string' &&
      !!d.title &&
      d.title.length <= 1000 &&
      typeof d.doi === 'string' &&
      d.doi.length <= 300 &&
      typeof d.landingUrl === 'string' &&
      /^https:\/\/[^\s]+$/i.test(d.landingUrl) &&
      d.landingUrl.length <= 2048 &&
      e.id === stableId(account, 'bookmark', d.project, d.doi || d.paperId)
    )
  if (d.messageId !== null && (typeof d.messageId !== 'string' || messageId(d.messageId) !== d.messageId))
    return false
  if (e.kind === 'link')
    return !!d.project && !!d.messageId && e.id === stableId(account, 'link', d.project, d.messageId)
  if (d.timeZone !== null) {
    try {
      if (!d.timeZone || zoneId(d.timeZone) !== d.timeZone) return false
    } catch {
      return false
    }
  }
  return (
    typeof d.title === 'string' &&
    !!d.title.trim() &&
    d.title.length <= 200 &&
    typeof d.note === 'string' &&
    d.note.length <= 500 &&
    typeof d.done === 'boolean' &&
    typeof d.dateOnly === 'boolean' &&
    typeof d.deadlineText === 'string' &&
    d.deadlineText.length <= 160 &&
    Number.isSafeInteger(d.createdAt) &&
    d.createdAt! > 0 &&
    (d.dueAt === null || (Number.isSafeInteger(d.dueAt) && Math.abs(d.dueAt!) <= 8640000000000000))
  )
}

export const MAX_WIRE = 32768
export const MAX_CAPTURE = 10 * 1024 * 1024
export const MAX_CAPTURE_WIRE = 20 * 1024 * 1024
export const MAX_SNAPSHOT = 3 * 1024 * 1024

function safePart(s: string) {
  return !!s && s.length<=140 && !/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)
}

type WireType = 'ops' | 'capture' | 'snapshot'
function wire(e: HueEvent) {
  return e.kind === 'link' ? {...e, kind:'project_thread'} : e
}
export function encodeEvent(e: HueEvent): Buffer {
  if (!validEvent(e, e.account)) throw Error('科研同步记录无效。')
  return envelope(e, e.kind === 'capture' ? 'capture' : 'ops', wire(e))
}

export function encodeSnapshot(events: HueEvent[], account: string, device: string) {
  const latest = new Map<string,HueEvent>()
  for (const e of events) {
    if (!validEvent(e,account) || e.kind==='capture') throw Error('快照内容无效。')
    const key=e.kind+':'+e.id
    if (newer(e,latest.get(key))) latest.set(key,e)
  }
  if (!latest.size || !UUID.test(device)) throw Error('快照缺少有效记录或设备标识。')
  const meta={account,deviceId:device,eventId:randomUUID(),updatedAt:Date.now()}
  return envelope(meta,'snapshot',{...meta,v:1,events:[...latest.values()].map(wire)})
}

function envelope(e: Pick<HueEvent,'account'|'deviceId'|'updatedAt'|'eventId'>, type: WireType, payload:unknown) {
  const body = Buffer.from(JSON.stringify(payload))
    .toString('base64')
    .match(/.{1,76}/g)!
    .join('\r\n')
  const raw = Buffer.from(
    [
      'From: ' + e.account,
      'To: ' + e.account,
      'Date: ' + new Date(e.updatedAt).toUTCString(),
      'Message-ID: <' + e.eventId + '@huesync.invalid>',
      'Subject: HueSync v1',
      'X-HueSync: 1',
      'X-Hue-Sync-Version: 1',
      'X-Hue-Sync-Type: '+type,
      'X-Hue-Device-Id: '+e.deviceId,
      'X-Hue-Updated-At: '+e.updatedAt,
      'MIME-Version: 1.0',
      'Content-Type: application/json; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      body,
      '',
    ].join('\r\n'),
  )
  if (raw.length > (type==='capture'?MAX_CAPTURE_WIRE:type==='snapshot'?MAX_SNAPSHOT:MAX_WIRE)) throw Error('同步记录过大。')
  return raw
}

export function decodeMessage(raw: Buffer, account: string): {type:WireType;events:HueEvent[]} | null {
  if (raw.length > MAX_CAPTURE_WIRE) return null
  try {
    const [headers, body] = raw.toString('ascii').split(/\r?\n\r?\n/, 2)
    if (
      !/^Content-Transfer-Encoding:\s*base64\s*$/im.test(headers) ||
      !body ||
      !/^[a-zA-Z0-9+/=\r\n]+$/.test(body)
    )
      return null
    const record = JSON.parse(Buffer.from(body,'base64').toString('utf8'))
    const header = (key:string) => headers.split(/\r?\n/).find(l=>l.toLowerCase().startsWith(key+':'))?.slice(key.length+1).trim()
    const version=header('x-hue-sync-version')
    if (version === undefined ? header('x-huesync')!=='1' : version!=='1') return null
    const type=version ? header('x-hue-sync-type') : 'ops'
    if (type!=='ops' && type!=='capture' && type!=='snapshot') return null
    if (version && (header('x-hue-device-id')!==record.deviceId || header('x-hue-updated-at')!==String(record.updatedAt))) return null
    if (raw.length > (type==='capture'?MAX_CAPTURE_WIRE:type==='snapshot'?MAX_SNAPSHOT:MAX_WIRE)) return null
    if (record.v!==1 || record.account!==account || !UUID.test(record.deviceId)) return null
    const events = type==='snapshot'?record.events:[record]
    if (!Array.isArray(events) || !events.length || events.length>64) return null
    for (const e of events) {
      if (e.kind==='project_thread') e.kind='link'
      if (!validEvent(e,account) || (e.kind==='capture')!==(type==='capture')) return null
    }
    return {type,events}
  } catch {
    return null
  }
}

export function decodeEvent(raw:Buffer, account:string) {
  const m=decodeMessage(raw,account)
  return m && m.type!=='snapshot' ? m.events[0] : null
}
