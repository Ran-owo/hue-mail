import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import type { Db } from './db.ts'

const defaults = { maxBytes: 256 * 1024 * 1024, maxFiles: 2048, maxAgeMs: 30 * 86_400_000 }
const partNumber = /^[1-9]\d*(?:\.[1-9]\d*)*$/
const legacyName = /^[1-9]\d*-[1-9]\d*(?:\.[1-9]\d*)*$/
const cacheName = /^(([0-9a-f]{32})-[1-9]\d*(?:\.[1-9]\d*)*)-[0-9a-f]{64}\.bin$/
const fileName = (key: string, data: Buffer) => `${key}-${createHash('sha256').update(key).update(data).digest('hex')}.bin`

interface Entry { file: string; size: number; used: number }

function isLocalDir(dir: string): boolean {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false
  // Windows 有些目录联接也会报告为目录，按平台路径规则核对实际位置。
  return relative(join(realpathSync.native(dirname(dir)), basename(dir)), realpathSync.native(dir)) === ''
}

/** 旧文件只有本地行号，无法验证归属。Windows 上 cache 也是 Chromium 的 Cache，不能递归清空。 */
function cleanLegacy(dir: string): void {
  try {
    if (!isLocalDir(dir)) return
    for (const name of readdirSync(dir)) {
      if (!legacyName.test(name)) continue
      const file = join(dir, name)
      try {
        if (lstatSync(file).isFile()) unlinkSync(file)
      } catch { /* 占用中的文件下次启动再试 */ }
    }
  } catch { /* 旧目录不可读不影响新缓存 */ }
}

/** 主进程单实例；启动时按 mtime 恢复 LRU，运行中按 Map 插入顺序淘汰。 */
export class AttachmentCache {
  private readonly db: Db
  private readonly dir: string
  private readonly limits: typeof defaults
  private readonly entries = new Map<string, Entry>()
  private ready = false

  constructor(db: Db, root: string, limits: Partial<typeof defaults> = {}) {
    this.db = db
    this.dir = join(root, 'attachment-cache')
    this.limits = { ...defaults, ...limits }
    cleanLegacy(join(root, 'cache'))
    try {
      // 删除邮件（包括删除账户级联删除）时自动废弃代号；移动仍是同一行，可继续离线读取。
      db.raw.exec(`CREATE TABLE IF NOT EXISTS attachment_cache_keys (
        message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE
      )`)
      mkdirSync(this.dir, { recursive: true })
      this.prune()
    } catch { /* 缓存不可用时照常下载 */ }
  }

  /** 启动及移除账户后回收孤儿文件；只管理自己的普通文件，不跟随链接或目录联接。 */
  prune(): void {
    this.ready = false
    try {
      if (!isLocalDir(this.dir)) return
      const live = new Set(this.db.all<{ token: string }>('SELECT token FROM attachment_cache_keys').map((r) => r.token))
      const files: [string, Entry][] = []
      const now = Date.now()
      for (const name of readdirSync(this.dir)) {
        const match = cacheName.exec(name)
        if (!match) continue
        const stat = lstatSync(join(this.dir, name))
        if (!stat.isFile()) continue
        files.push([match[1], { file: name, size: stat.size, used: live.has(match[2]) ? Math.min(stat.mtimeMs, now) : 0 }])
      }
      this.entries.clear()
      for (const [key, entry] of files.sort((a, b) => a[1].used - b[1].used)) {
        if (this.entries.has(key)) this.remove(key)
        this.entries.set(key, entry)
      }
      this.makeRoom(0, 0)
      // 已淘汰、下载失败或超限跳过的附件不需要长期保留代号。
      for (const key of this.entries.keys()) live.delete(key.split('-')[0])
      if (live.size) this.db.tx(() => {
        for (const token of live) this.db.run('DELETE FROM attachment_cache_keys WHERE token = ?', token)
      })
      this.ready = true
    } catch { /* 无法核实占用量时不再写入 */ }
  }

  private remove(key: string): void {
    const path = join(this.dir, this.entries.get(key)!.file)
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) unlinkSync(path)
    this.entries.delete(key)
  }

  private makeRoom(bytes: number, count: number): boolean {
    const { maxBytes, maxFiles, maxAgeMs } = this.limits
    const cutoff = Date.now() - maxAgeMs
    let total = bytes
    for (const entry of this.entries.values()) total += entry.size
    for (const [key, entry] of this.entries) {
      if (entry.used > cutoff && total <= maxBytes && this.entries.size + count <= maxFiles) continue
      try {
        this.remove(key)
        total -= entry.size
      } catch { /* 被锁定的文件仍占配额，尝试淘汰下一项 */ }
    }
    return total <= maxBytes && this.entries.size + count <= maxFiles
  }

  private read(key: string): Buffer | undefined {
    const entry = this.entries.get(key)
    if (!entry) return
    const path = join(this.dir, entry.file)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (stat?.isFile() && stat.size === entry.size && stat.size <= this.limits.maxBytes && Date.now() - entry.used < this.limits.maxAgeMs) {
      const data = readFileSync(path)
      // 校验实际字节，不能用 IMAP 的估算解码长度；进程中断留下的半个文件也不会命中。
      if (entry.file === fileName(key, data)) {
        entry.used = Date.now()
        this.entries.delete(key)
        this.entries.set(key, entry)
        const now = new Date(entry.used)
        try { utimesSync(path, now, now) } catch { /* 本次运行的顺序仍有效 */ }
        return data
      }
    }
    this.remove(key)
  }

  async load(messageId: number, part: string, download: () => Promise<Buffer>): Promise<Buffer> {
    if (!this.ready || part.length > 128 || !partNumber.test(part)) return download()
    let token: string
    try {
      if (!isLocalDir(this.dir)) return download()
      const row = this.db.get<{ token: string }>('SELECT token FROM attachment_cache_keys WHERE message_id = ?', messageId)
      token = row?.token ?? randomBytes(16).toString('hex')
      if (!row) this.db.run('INSERT INTO attachment_cache_keys VALUES (?, ?)', messageId, token)
      if (!/^[0-9a-f]{32}$/.test(token)) return download()
      const hit = this.read(`${token}-${part}`)
      if (hit) return hit
    } catch { return download() }

    const data = await download()
    const key = `${token}-${part}`
    if (data.length > this.limits.maxBytes || this.entries.has(key)) return data
    try {
      // 下载期间可能已删信、重用行号或移除账户。先确认还是原来的邮件，再为它腾空间。
      if (!this.ready || !isLocalDir(this.dir)) return data
      if (!this.db.get('SELECT 1 FROM attachment_cache_keys WHERE message_id = ? AND token = ?', messageId, token)) return data
      if (!this.makeRoom(data.length, 1)) return data
      const file = fileName(key, data)
      writeFileSync(join(this.dir, file), data, { flag: 'wx', mode: 0o600 })
      this.entries.set(key, { file, size: data.length, used: Date.now() })
    } catch { this.prune() } // 写入失败可能已占用部分空间，重新计量。
    return data
  }
}
