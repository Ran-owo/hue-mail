import { validEvent, type HueEvent } from '../core/hue-sync.ts'
import type { ResearchStore } from '../core/research-store.ts'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { escapeHtml } from '../core/mime.ts'
import type { Library, Paper } from '../shared/research.ts'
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
  private readonly preferences?: () => Pick<ResearchStore, 'hiddenPapers' | 'saveHiddenPapers'>

  constructor(dir: string, preferences?: PaperLibrary['preferences']) {
    this.root = join(dir, '科研箱')
    this.preferences = preferences
  }

  async folder(project: string, create = false) {
    if (!valid(project) || project.length > 60) throw new Error('项目名无效，请使用 1 至 60 个字符，不含路径分隔符。')
    const dir = join(this.root, project)
    if (create) await mkdir(this.root,{recursive:true})
    if (!(await lstat(this.root)).isDirectory()) throw Error('科研箱不能使用目录链接。')
    if (create) await mkdir(dir, { recursive: true })
    if (!(await lstat(dir)).isDirectory()) throw new Error('项目文件夹不可用。')
    return dir
  }

  private async scan(project: string, create: boolean) {
    const dir = await this.folder(project, create || project === '投稿资料')
    const projects = (await readdir(this.root, { withFileTypes: true }))
      .filter(d => d.isDirectory() && valid(d.name) && d.name.length <= 60).map(d => d.name)
    const files: Paper[] = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !valid(entry.name) || /^(~\$|desktop\.ini$)/i.test(entry.name)) continue
      const s = await lstat(join(dir, entry.name), { bigint: true })
      if (!s.isFile()) continue
      // 文件替换后，即使同名也应重新出现在列表里。原文件就地编辑不改变其身份。
      const fileId = JSON.stringify([entry.name, String(s.ino), String(s.birthtimeNs)])
      files.push({ fileId, name: entry.name, size: Number(s.size), modified: Number(s.mtimeMs) })
    }
    return { projects, project, files: files.sort((a, b) => b.modified - a.modified) }
  }

  private partition(data: Omit<Library, 'hiddenFiles'>, hidden: Set<string>): Library {
    return {
      ...data,
      files: data.files.filter(f => !hidden.has(f.fileId)),
      hiddenFiles: data.files.filter(f => hidden.has(f.fileId)),
    }
  }

  async list(project = '投稿资料', create = false): Promise<Library> {
    const data = await this.scan(project, create)
    return this.partition(data, this.preferences?.().hiddenPapers(project) ?? new Set())
  }

  async setHidden(project: string, fileIds: string[], hidden: boolean): Promise<Library> {
    if (!this.preferences || typeof hidden !== 'boolean' || !Array.isArray(fileIds) || !fileIds.length)
      throw Error('请选择课题文件。')
    const data = await this.scan(project, false)
    const current = new Set(data.files.map(f => f.fileId))
    if (!fileIds.every(id => current.has(id))) throw Error('文件列表已变更，请刷新后重新选择。')
    const store = this.preferences()
    const ids = store.hiddenPapers(project)
    for (const id of ids) if (!current.has(id)) ids.delete(id)
    for (const id of fileIds) {
      if (hidden) ids.add(id)
      else ids.delete(id)
    }
    store.saveHiddenPapers(project, ids)
    return this.partition(data, ids)
  }

  async path(project: string, name: string) {
    if (!valid(name)) throw new Error('文件名无效。')
    const path = join(await this.folder(project), name)
    if (!(await lstat(path)).isFile()) throw new Error('请重新选择文件。')
    return path
  }

  async capture(e:HueEvent) {
    if (e.kind !== 'capture' || !validEvent(e,e.account) || !e.data) throw Error('速传内容无效。')
    const {project,url,name,content}=e.data
    // Never download a supplied URL or trust the remote file extension to launch a program.
    const label=url ? '手机链接.txt' : name!
    const safe=/\.(?:pdf|txt|md|csv|png|jpe?g|webp|docx|xlsx|pptx|zip|bib|ris)$/i.test(label) ? label : label+'.bin'
    return this.add(project,safe,url ? Buffer.from(url+'\n') : Buffer.from(content!,'base64'))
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
