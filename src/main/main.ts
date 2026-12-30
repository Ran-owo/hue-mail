import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { release } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, protocol, safeStorage, screen, shell, Tray,
} from 'electron'
import { Engine, type ShellMethod } from '../core/engine.ts'
import type { Api, AppEvent, Settings } from '../shared/types.ts'
import { openAttachment, printHtml, saveAll, saveAttachment, saveSource } from './files.ts'
import { PaperLibrary } from './paper-library.ts'
import { researchApi } from './research.ts'
import { ResearchWorkspace } from './research-workspace.ts'
import { parseMailto, passwordProtection } from './windows.ts'

const ui = join(__dirname, 'ui')
const appId = 'cn.edu.hue.mail'
const portable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE)
const asset = (name: string) => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'build', name)
// Mica 材质需要 Windows 11 22H2
const material = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621

let win: BrowserWindow | null = null
let tray: Tray | null = null
let engine: Engine
let quitting = false
let ready = false
let accountReady = false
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
    try {
      const url = new URL(req.url)
      const file = normalize(join(ui, decodeURIComponent(url.pathname)))
      if (url.host === 'hue' && file.startsWith(ui + sep) && mime[extname(file)]) {
        return new Response(readFileSync(file), { headers: { 'content-type': mime[extname(file)] } })
      }
    } catch { /* 路径格式不正确或资源不存在 */ }
    return new Response(null, { status: 404 })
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
  if ((event.type === 'open-thread' || event.type === 'compose') && !accountReady) {
    // 未登录时也保留 mailto，待账户真正加载后再打开写信窗口。
    if (queued.length < 10) queued.push(event)
  } else if (win && !win.isDestroyed() && (ready || accountReady)) win.webContents.send('event', event)
}

function onEvent(event: AppEvent): void {
  if (event.type === 'new-mail' && engine.settings().notifications && !win?.isFocused() && Notification.isSupported()) {
    const n = new Notification({ title: event.from, body: `${event.subject || '（无主题）'}\n${event.snippet}`, icon: asset('icon.png') })
    // 不保留引用会被回收，点击事件就不会触发
    notifications.add(n)
    n.on('click', () => {
      show()
      send({ type: 'open-thread', accountId: event.accountId, threadId: event.threadId })
      notifications.delete(n)
    })
    n.on('close', () => notifications.delete(n))
    n.on('failed', () => notifications.delete(n))
    n.show()
  }
  if (event.type === 'accounts') workspace.close()
  if (event.type === 'changed' || event.type === 'accounts') {
    for (const reader of readers.values()) reader.webContents.send('event', event)
  }
  send(event)
}

const boundsFile = () => join(app.getPath('userData'), 'window.json')

function restoreBounds() {
  const work = screen.getPrimaryDisplay().workArea
  const fallback = { width: Math.min(1320, work.width), height: Math.min(840, work.height), maximized: false }
  if (!existsSync(boundsFile())) return fallback
  try {
    const { x, y, width, height, maximized } = JSON.parse(readFileSync(boundsFile(), 'utf8'))
    if (![x, y, width, height].every(Number.isSafeInteger) || width <= 0 || height <= 0) return fallback
    const area = screen.getDisplayMatching({ x, y, width, height }).workArea
    if (x + width < area.x + 100 || x >= area.x + area.width - 100 || y < area.y - 10 || y >= area.y + area.height - 60) return fallback
    return { x, y, width: Math.min(width, area.width), height: Math.min(height, area.height), maximized: maximized === true }
  } catch {
    return fallback
  }
}

const overlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#d7e6ff' : '#304368', height: 46 })

function createWindow(hidden: boolean): void {
  const { maximized, ...bounds } = restoreBounds()
  win = new BrowserWindow({
    ...bounds, minWidth: 900, minHeight: 560, show: false, title: 'Hue Mail', icon: asset('icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: overlay(), autoHideMenuBar: true,
    ...(material ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1425' : '#edf4ff' }),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  })
  const w = win
  w.once('ready-to-show', () => {
    if (hidden) return
    if (maximized) w.maximize()
    w.show()
  })
  w.on('close', (e) => {
    try {
      writeFileSync(boundsFile(), JSON.stringify({ ...w.getNormalBounds(), maximized: w.isMaximized() }))
    } catch { /* 无法保存窗口位置不应阻止退出 */ }
    if (!quitting && tray && engine.settings().closeToTray) {
      e.preventDefault()
      w.hide()
    }
  })
  w.on('closed', () => {
    workspace.close()
    win = null
    ready = false
    accountReady = false
    for (const reader of readers.values()) reader.close()
  })
  w.webContents.on('did-start-loading', () => { workspace.close(); ready = false; accountReady = false })
  w.webContents.on('did-finish-load', () => { ready = true })
  w.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && !input.alt && !input.shift && input.key.toLowerCase() === 'q') {
      event.preventDefault()
      app.quit()
    }
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    void openExternal(url).catch(() => {})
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
  if (p === 'mailto:') { show(); compose(url) }
  else if (p === 'http:' || p === 'https:') await shell.openExternal(url)
  else throw new Error('不支持打开这种链接')
}

function compose(url: string): void {
  const event = parseMailto(url)
  if (event) send(event)
}

function applySettings(s: Settings): void {
  nativeTheme.themeSource = s.theme
}

const readers = new Map<number, BrowserWindow>()

function openReader(threadId: number, dragged = false) {
  if (!win || !Number.isSafeInteger(threadId)) throw new Error('无法打开这封邮件。')
  const point = screen.getCursorScreenPoint()
  const existing = readers.get(threadId)
  if (existing) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return
  }
  const messages = engine.thread(threadId)
  if (!messages.length) throw new Error('这封邮件已不在本机。')
  const area = screen.getDisplayNearestPoint(point).workArea
  const width = Math.min(850, area.width)
  const height = Math.min(780, area.height)
  const reader = new BrowserWindow({
    width, height, minWidth: 460, minHeight: 360, show: false, autoHideMenuBar: true,
    x: Math.round(Math.max(area.x, Math.min(point.x - width / 2, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(point.y - (dragged ? 40 : height / 2), area.y + area.height - height))),
    title: 'Hue Mail', icon: asset('icon.png'), backgroundColor: nativeTheme.shouldUseDarkColors ? '#14223b' : '#ffffff',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
  })
  readers.set(threadId, reader)
  reader.on('closed', () => readers.delete(threadId))
  reader.webContents.on('will-frame-navigate', (event) => { if (event.url !== 'about:srcdoc') event.preventDefault() })
  reader.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  reader.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && input.key.toLowerCase() === 'w') {
      event.preventDefault()
      reader.close()
    }
  })
  reader.once('ready-to-show', () => reader.show())
  return reader.loadURL(`app://hue/index.html?reader=${threadId}`).catch(() => {
    if (!reader.isDestroyed()) reader.destroy()
    throw new Error('无法加载独立阅读窗口。')
  })
}

function readerCall(reader: BrowserWindow, threadId: number, method: string, args: unknown[]) {
  if (method === 'settings') return engine.settings()
  if (method === 'openExternal') {
    const url = String(args[0])
    if (/^https:\/\//i.test(url) && url.length <= 2048) {
      show()
      send({ type: 'open-site', url })
      return
    }
    return openExternal(url)
  }
  const messages = engine.thread(threadId)
  if (method === 'thread' && args[0] === threadId) return messages
  const message = messages.find((m) => m.id === args[0])
  if (!message) throw new Error('邮件已不在当前会话中。')
  const part = String(args[1])
  switch (method) {
    case 'loadBody': return engine.loadBody(message.id)
    case 'openAttachment': return openAttachment(engine, message.id, part)
    case 'translateText': return shellApi.translateText(message.id, args[1] as Parameters<Api['translateText']>[1], args[2] as string)
    case 'savePaper': return shellApi.savePaper(message.id, part)
    case 'saveAttachment': return saveAttachment(reader, engine, message.id, part)
    case 'saveAllAttachments': return saveAll(reader, engine, message.id)
    default: throw new Error('独立窗口仅供阅读。')
  }
}

const workspace = new ResearchWorkspace(() => win!, asset('icon.ico'), send)
const shellApi: Pick<Api, ShellMethod> = {
  ...researchApi(workspace, () => engine),
  openReader,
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
    if (!app.isPackaged || portable) throw new Error('要设置默认邮件程序，请先运行 Hue Mail 安装版，再在 Windows 设置中选择 MAILTO。')
    // 仅引导用户选择，不覆盖 Windows 当前的 MAILTO 关联。
    await shell.openExternal('ms-settings:defaultapps?registeredAppUser=Hue%20Mail')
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
  'sendNow', 'outbox', 'rules', 'saveRule', 'deleteRule', 'templates', 'saveTemplate', 'deleteTemplate',
  'listBookmarks', 'saveBookmark', 'deleteBookmark',
  'syncStatus', 'syncNow', 'favoriteSenders', 'setFavoriteSender', 'deleteResearchProject',
  'hueSyncStatus', 'setHueSyncEnabled', 'syncResearch', 'researchProjects', 'createResearchProject',
  'researchTodos', 'saveResearchTodo', 'toggleResearchTodo', 'deleteResearchTodo', 'projectThreads', 'linkProjectThread', 'unlinkProjectThread',
  'settings', 'setSettings',
])

const researchMethods = new Set([
  'researchWindow', 'papers', 'importPapers', 'setPapersHidden', 'showPapers', 'projectThreads',
  'linkProjectThread', 'unlinkProjectThread', 'researchTodos', 'saveResearchTodo', 'toggleResearchTodo',
  'deleteResearchTodo', 'syncStatus', 'setHueSyncEnabled', 'listJournals', 'searchPapers', 'savePaperPdf',
  'saveBookmark', 'pinTargetJournal', 'researchConfig', 'configureResearch', 'organizeResearch',
  'researchWeb', 'siteText', 'openExternal', 'translateText',
  'revisionSource', 'revisionList', 'saveRevision', 'revisionAttachment', 'revisionReply', 'extractRevisionAI',
  'parseDeadline', 'researchProjects', 'listBookmarks', 'syncNow',
])

ipcMain.handle('api', async (e, method: string, args: unknown[]) => {
  if (e.senderFrame !== e.sender.mainFrame) return { error: '拒绝访问' }
  try {
    const research = workspace.owns(e.sender)
    if (research) {
      if (!researchMethods.has(method) || (method === 'researchWindow' && (args[0] as {kind:string}).kind === 'open'))
        return { error: '科研箱不支持此操作。' }
      const accountId = workspace.current()?.accountId
      if (['revisionList', 'researchProjects', 'listBookmarks', 'syncNow', 'syncStatus', 'setHueSyncEnabled'].includes(method) && args[0] !== accountId)
        return { error: '请先切换到对应邮箱。' }
    } else if (e.sender !== win?.webContents) {
      for (const [id, reader] of readers) {
        if (reader.webContents === e.sender) return { value: await readerCall(reader, id, method, args) }
      }
      return { error: '拒绝访问' }
    }
    const target = Object.hasOwn(shellApi, method) ? shellApi : engineMethods.has(method) ? engine : null
    if (!target) throw new Error(`未知操作：${method}`)
    if (method === 'setSettings' && app.isPackaged) {
      const { openAtLogin } = args[0] as Partial<Settings>
      if (openAtLogin !== undefined) {
        if (portable) throw new Error('便携版不能设置开机启动，请使用安装版。')
        app.setLoginItemSettings({ name: appId, openAtLogin, args: ['--hidden'] })
      }
    }
    const value = await (target as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args)
    if (method === 'setSettings') applySettings(value as Settings)
    if (method === 'accounts' && Array.isArray(value) && !value.length) accountReady = false
    // 界面仅在已订阅事件并选中有效账户后才请求邮件列表，避免固定延时丢失启动事件。
    if (method === 'threads' && !accountReady) {
      accountReady = true
      queued.splice(0).forEach(send)
    }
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
  app.setAppUserModelId(appId)
  Menu.setApplicationMenu(null)
  app.on('second-instance', (_e, argv) => {
    show()
    const url = mailtoArg(argv)
    if (url) compose(url)
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (e) => {
    if (quitting || !engine) return
    e.preventDefault()
    quitting = true
    workspace.close()
    win?.hide()
    void engine.shutdown().catch(() => {}).finally(() => app.quit())
  })
  void app.whenReady().then(() => {
    const library = new PaperLibrary(app.getPath('userData'))
    engine = new Engine({
      capture: e => library.capture(e),
      dir: app.getPath('userData'), emit: onEvent,
      ...passwordProtection(safeStorage), openAuthorization: (url) => shell.openExternal(url),
    })
    applySettings(engine.settings())
    serve()
    createTray()
    createWindow(process.argv.includes('--hidden') && !mailtoArg(process.argv) && engine.accounts().length > 0)
    engine.start()
    nativeTheme.on('updated', () => win?.setTitleBarOverlay(overlay()))
    powerMonitor.on('resume', () => engine.reconnect())
    const url = mailtoArg(process.argv)
    if (url) compose(url)
  }).catch(() => {
    dialog.showErrorBox('Hue Mail 启动失败', '请检查本机可用磁盘空间，以及当前 Windows 用户是否能读写应用数据目录。请勿删除本地邮件数据。')
    app.quit()
  })
}
