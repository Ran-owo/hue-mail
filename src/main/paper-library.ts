import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { escapeHtml } from '../core/mime.ts'
import type { Library } from '../shared/research.ts'
import { createZip } from './zip.ts'

const MAX_BUNDLE_BYTES = 50 * 1024 * 1024

function valid(name: string) {
  return typeof name === 'string' && !!name && name.length <= 180 && !/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function dateStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
}

export class PaperLibrary {
  readonly root: string
  constructor(dir: string) { this.root = join(dir, '科研箱') }

  async folder(project: string, create = false) {
    if (!valid(project) || project.length > 60) throw new Error('项目名无效，请使用 1 至 60 个字符，不含路径分隔符。')
    const dir = join(this.root, project)
    if (create) await mkdir(dir, { recursive: true })
    if (!(await lstat(dir)).isDirectory()) throw new Error('项目文件夹不可用。')
    return dir
  }

  async list(project = '投稿资料', create = false): Promise<Library> {
    const dir = await this.folder(project, create || project === '投稿资料')
    const projects = (await readdir(this.root, { withFileTypes: true }))
      .filter(d => d.isDirectory() && valid(d.name) && d.name.length <= 60).map(d => d.name)
    const files = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !valid(entry.name) || /^(~\$|desktop\.ini$)/i.test(entry.name)) continue
      const s = await lstat(join(dir, entry.name))
      files.push({ name: entry.name, size: s.size, modified: s.mtimeMs })
    }
    return { projects, project, files: files.sort((a, b) => b.modified - a.modified) }
  }

  async path(project: string, name: string) {
    if (!valid(name)) throw new Error('文件名无效。')
    const path = join(await this.folder(project), name)
    if (!(await lstat(path)).isFile()) throw new Error('请重新选择文件。')
    return path
  }

  async add(project: string, name: string, source: string | Buffer) {
    if (!valid(name)) throw new Error('请先将文件改为有效的 Windows 文件名。')
    const dir = await this.folder(project, true)
    const ext = extname(name)
    const stem = basename(name, ext)
    if (typeof source === 'string' && (!isAbsolute(source) || !(await lstat(source)).isFile())) {
      throw new Error('请选择普通文件，不支持文件夹或快捷链接。')
    }
    for (let n = 1; n <= 999; n++) {
      const label = n === 1 ? name : stem.slice(0, 170 - ext.length) + ' (' + n + ')' + ext
      const dest = join(dir, label)
      try {
        if (typeof source === 'string') await copyFile(source, dest, constants.COPYFILE_EXCL)
        else await writeFile(dest, source, { flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw e
      }
      if (typeof source !== 'string' && process.platform === 'win32') {
        await writeFile(dest + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n')
      }
      return label
    }
    throw new Error('同名文件过多，请另建项目。')
  }

  async bundle(project: string, names: string[], now = new Date()): Promise<{ archiveName: string; data: Buffer; manifestHtml: string }> {
    const unique = [...new Set(names)]
    if (!unique.length) throw new Error('请先选择要打包的文件。')
    await this.folder(project)
    const entries: { name: string; data: Buffer; mtime: Date }[] = []
    let total = 0
    for (const name of unique) {
      const filePath = await this.path(project, name)
      const stat = await lstat(filePath)
      total += stat.size
      if (total > MAX_BUNDLE_BYTES) throw new Error('所选文件总大小超过 50 MB，请分批打包或精简附件。')
      entries.push({ name, data: await readFile(filePath), mtime: stat.mtime })
    }
    const archiveName = `${project}_${dateStamp(now)}.zip`
    const data = createZip(entries)
    if (data.length > MAX_BUNDLE_BYTES) throw new Error('压缩包大小超过 50 MB，请减少打包文件数量。')
    const itemsHtml = entries.map(e => `<li>${escapeHtml(e.name)}（${formatBytes(e.data.length)}）</li>`).join('')
    const manifestHtml = `<p>附件压缩包：<strong>${escapeHtml(archiveName)}</strong>（共 ${entries.length} 个文件，压缩后 ${formatBytes(data.length)}）：</p><ul>${itemsHtml}</ul>`
    return { archiveName, data, manifestHtml }
  }
}
