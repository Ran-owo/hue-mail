import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { release } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, protocol, safeStorage, screen, shell, Tray,
} from 'electron'
import { Engine, type ShellMethod } from '../core/engine.ts'
import type { Api, AppEvent, Settings } from '../shared/types.ts'
import { openAttachment, printHtml, saveAll, saveAttachment, saveSource } from './files.ts'

const ui = join(__dirname, 'ui')
const asset = (name: string) => join(__dirname, '..', 'build', name)
// Mica 材质需要 Windows 11 22H2
const material = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621

let win: BrowserWindow | null = null
let tray: Tray | null = null
let engine: Engine
let quitting = false
let ready = false
const queued: AppEvent[] = []
const notifications = new Set<Notification>()

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'hue-part', privileges: { standard: true, secure: true } },
])

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png',
}

function serve(): void {
  protocol.handle('app', (req) => {
    const file = normalize(join(ui, decodeURIComponent(new URL(req.url).pathname)))
    if (!file.startsWith(ui + sep) || !existsSync(file)) return new Response(null, { status: 404 })
    return new Response(readFileSync(file), { headers: { 'content-type': mime[extname(file)] ?? 'application/octet-stream' } })
  })
  protocol.handle('hue-part', async (req) => {
    const [, id, part] = new URL(req.url).pathname.split('/')
    try {
      const { data, meta } = await engine.attachment(Number(id), part)
      if (!meta.type.startsWith('image/')) return new Response(null, { status: 403 })
      return new Response(new Uint8Array(data), { headers: { 'content-type': meta.type } })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}

function send(event: AppEvent): void {
  if (win && ready) win.webContents.send('event', event)
  else if (event.type === 'open-thread' || event.type === 'compose') queued.push(event)
}

function onEvent(event: AppEvent): void {
  if (event.type === 'new-mail' && engine.settings().notifications && !win?.isFocused()) {
    const n = new Notification({ title: event.from, body: `${event.subject || '（无主题）'}\n${event.snippet}`, icon: asset('icon.png') })
    // 不保留引用会被回收，点击事件就不会触发
    notifications.add(n)
    n.on('click', () => {
      show()
      send({ type: 'open-thread', accountId: event.accountId, threadId: event.threadId })
      notifications.delete(n)
    })
    n.on('close', () => notifications.delete(n))
    n.show()
  }
  send(event)
}

const boundsFile = () => join(app.getPath('userData'), 'window.json')

function restoreBounds(): Electron.Rectangle & { maximized: boolean } {
  const fallback = { width: 1320, height: 840, maximized: false } as Electron.Rectangle & { maximized: boolean }
  if (!existsSync(boundsFile())) return fallback
  const saved = JSON.parse(readFileSync(boundsFile(), 'utf8')) as typeof fallback
  const area = screen.getDisplayMatching(saved).workArea
  const visible = saved.x < area.x + area.width - 100 && saved.x + saved.width > area.x + 100 && saved.y >= area.y - 10 && saved.y < area.y + area.height - 60
  return visible ? saved : fallback
}

const overlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#c9d1cc' : '#48524d', height: 46 })

function createWindow(hidden: boolean): void {
  const { maximized, ...bounds } = restoreBounds()
  win = new BrowserWindow({
    ...bounds, minWidth: 900, minHeight: 560, show: false, title: 'Hue Mail', icon: asset('icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: overlay(), autoHideMenuBar: true,
    ...(material ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d1c' : '#eceeec' }),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  })
  const w = win
  w.once('ready-to-show', () => {
    if (hidden) return
    if (maximized) w.maximize()
    w.show()
  })
  w.on('close', (e) => {
    writeFileSync(boundsFile(), JSON.stringify({ ...w.getNormalBounds(), maximized: w.isMaximized() }))
    if (!quitting && engine.settings().closeToTray) {
      e.preventDefault()
      w.hide()
    }
  })
  w.on('closed', () => { win = null; ready = false })
  w.webContents.on('did-finish-load', () => {
    ready = true
    // 等界面挂好监听再投递启动参数带来的事件
    setTimeout(() => queued.splice(0).forEach(send), 400)
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-frame-navigate', (e) => { if (e.url !== 'about:srcdoc') e.preventDefault() })
  w.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'))
  void w.loadURL(`app://hue/index.html${material ? '?material=1' : ''}`)
}

function show(): void {
  if (!win) createWindow(false)
  else {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}

async function openExternal(url: string): Promise<void> {
  const { protocol: p } = new URL(url)
  if (p === 'mailto:') compose(url)
  else if (p === 'http:' || p === 'https:') await shell.openExternal(url)
  else throw new Error('不支持打开这种链接')
}

function compose(url: string): void {
  const u = new URL(url)
  send({
    type: 'compose', to: decodeURIComponent(u.pathname), subject: u.searchParams.get('subject') ?? '',
    body: u.searchParams.get('body') ?? '', cc: u.searchParams.get('cc') ?? '',
  })
}

function applySettings(s: Settings): void {
  nativeTheme.themeSource = s.theme
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: s.openAtLogin, args: ['--hidden'] })
}

const shellApi: Pick<Api, ShellMethod> = {
  async pickFiles(draftId) {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'] })
    return r.canceled ? [] : engine.attachPaths(draftId, r.filePaths)
  },
  openAttachment: (id, part) => openAttachment(engine, id, part),
  saveAttachment: (id, part) => saveAttachment(win!, engine, id, part),
  saveAllAttachments: (id) => saveAll(win!, engine, id),
  saveSource: (id) => saveSource(win!, engine, id, engine.subjectOf(id)),
  print: printHtml,
  openExternal,
  version: () => app.getVersion(),
  async setDefaultMail() {
    app.setAsDefaultProtocolClient('mailto')
    await shell.openExternal('ms-settings:defaultapps')
  },
  setBadge(image, label) {
    win?.setOverlayIcon(image ? nativeImage.createFromDataURL(image) : null, label)
    tray?.setToolTip(label ? `Hue Mail · ${label}` : 'Hue Mail')
  },
}

const engineMethods = new Set([
  'accounts', 'statuses', 'addAccount', 'updateAccount', 'updatePassword', 'removeAccount', 'folders', 'createFolder', 'renameFolder',
  'deleteFolder', 'counts', 'threads', 'thread', 'loadBody', 'act', 'markMessageUnread', 'undo', 'emptyFolder', 'source', 'sync', 'contacts',
  'newDraft', 'getDraft', 'importDraft', 'saveDraft', 'deleteDraft', 'attachPaths', 'attachData', 'attachFromMessage', 'send', 'cancelSend',
  'sendNow', 'outbox', 'rules', 'saveRule', 'deleteRule', 'templates', 'saveTemplate', 'deleteTemplate', 'settings', 'setSettings',
])

ipcMain.handle('api', async (e, method: string, args: unknown[]) => {
  if (e.senderFrame !== win?.webContents.mainFrame) return { error: '拒绝访问' }
  try {
    const target = Object.hasOwn(shellApi, method) ? shellApi : engineMethods.has(method) ? engine : null
    if (!target) throw new Error(`未知操作：${method}`)
    const value = await (target as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args)
    if (method === 'setSettings') applySettings(value as Settings)
    return { value }
  } catch (err) {
    return { error: (err as Error).message }
  }
})

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(asset(process.platform === 'win32' ? 'icon.ico' : 'icon.png')))
  tray.setToolTip('Hue Mail')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 Hue Mail', click: show },
    { label: '写邮件', click: () => { show(); send({ type: 'compose', to: '', subject: '', body: '', cc: '' }) } },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]))
  tray.on('click', show)
}

const mailtoArg = (argv: string[]) => argv.find((a) => a.toLowerCase().startsWith('mailto:'))

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('cn.edu.hue.mail')
  Menu.setApplicationMenu(null)
  app.on('second-instance', (_e, argv) => {
    show()
    const url = mailtoArg(argv)
    if (url) compose(url)
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    quitting = true
    win?.hide()
    void engine.shutdown().finally(() => app.quit())
  })
  void app.whenReady().then(() => {
    engine = new Engine({
      dir: app.getPath('userData'), emit: onEvent,
      encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
      decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')),
    })
    applySettings(engine.settings())
    serve()
    createTray()
    createWindow(process.argv.includes('--hidden'))
    engine.start()
    nativeTheme.on('updated', () => win?.setTitleBarOverlay(overlay()))
    powerMonitor.on('resume', () => engine.reconnect())
    const url = mailtoArg(process.argv)
    if (url) compose(url)
  })
}
