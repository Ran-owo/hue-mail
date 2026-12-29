import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import type { Engine } from '../core/engine.ts'

export const risky = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|cpl|js|jse|vbs|vbe|wsf|wsh|hta|ps1|psm1|reg|lnk|url|jar|iso|img|vhd|vhdx|dll|chm|scf|library-ms|settingcontent-ms|html?|xhtml|svg)$/i

export const safeName = (name: string) =>
  name.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '').slice(-150) || '附件'

/** 写入“来自互联网”标记，Office 会据此以受保护视图打开。 */
function write(path: string, data: Buffer): void {
  writeFileSync(path, data)
  if (process.platform === 'win32') writeFileSync(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
}

export async function openAttachment(engine: Engine, messageId: number, part: string): Promise<void> {
  const { data, meta } = await engine.attachment(messageId, part)
  const name = safeName(meta.name)
  if (risky.test(name)) throw new Error('这类文件可能包含恶意程序，不能直接打开。确认来源可信后，可以先保存再打开。')
  const dir = join(app.getPath('temp'), 'Hue Mail', `${messageId}-${part}`)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  write(path, data)
  const error = await shell.openPath(path)
  if (error) throw new Error(`没有可以打开“${name}”的程序`)
}

async function save(win: BrowserWindow, name: string, load: () => Promise<Buffer>): Promise<string | null> {
  const r = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), safeName(name)) })
  if (r.canceled) return null
  write(r.filePath, await load())
  return r.filePath
}

export function saveAttachment(win: BrowserWindow, engine: Engine, messageId: number, part: string): Promise<string | null> {
  const meta = engine.attachmentMeta(messageId, part)
  return save(win, meta.name, async () => (await engine.attachment(messageId, part)).data)
}

export function saveSource(win: BrowserWindow, engine: Engine, messageId: number, subject: string): Promise<string | null> {
  return save(win, `${subject || '邮件'}.eml`, () => engine.sourceData(messageId))
}

export async function saveAll(win: BrowserWindow, engine: Engine, messageId: number): Promise<string | null> {
  const r = await dialog.showOpenDialog(win, { defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'], buttonLabel: '保存到这里' })
  if (r.canceled) return null
  const used = new Set<string>()
  for (const a of engine.attachmentList(messageId)) {
    let name = safeName(a.name)
    for (let i = 2; used.has(name.toLowerCase()); i++) name = safeName(a.name).replace(/(\.[^.]*)?$/, ` (${i})$1`)
    used.add(name.toLowerCase())
    write(join(r.filePaths[0], name), (await engine.attachment(messageId, a.part)).data)
  }
  return r.filePaths[0]
}

export async function printHtml(html: string): Promise<void> {
  const file = join(app.getPath('temp'), `hue-print-${Date.now()}.html`)
  writeFileSync(file, html)
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
  try {
    await win.loadFile(file)
    await new Promise<void>((resolve, reject) => {
      win.webContents.print({ printBackground: true }, (ok, reason) => {
        if (ok || /cancel/i.test(reason)) resolve()
        else reject(new Error(`打印失败：${reason}`))
      })
    })
  } finally {
    win.destroy()
    writeFileSync(file, '')
  }
}
