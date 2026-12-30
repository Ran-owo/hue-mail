import { BaseWindow, WebContentsView, app, screen, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import type { AppEvent } from '../shared/types.ts'
import type { ResearchContext, WorkspaceCommand } from '../shared/research.ts'
import { closeSite } from './research-site.ts'

// One live renderer moves between the two native windows. It keeps unfinished forms,
// selections, search results and the isolated site view during a move.
export class ResearchWorkspace {
  private page?: WebContentsView
  private separate?: BaseWindow
  private context?: ResearchContext
  private main: () => BrowserWindow
  private icon: string
  private send: (event: AppEvent) => void
  private loaded = false
  private enteredFull = false
  private left = 232
  private hidden = false

  constructor(main: () => BrowserWindow, icon: string, send: (event: AppEvent) => void) {
    this.main = main
    this.icon = icon
    this.send = send
  }

  owns(sender: Electron.WebContents) { return sender === this.page?.webContents }
  current = () => this.context
  owner = (): BaseWindow => this.separate ?? this.main()
  view = () => {
    if (!this.page) throw Error('请重新打开科研箱。')
    return this.page
  }

  private fit = () => {
    if (!this.page || this.owner().isDestroyed()) return
    const [width, height] = this.owner().getContentSize()
    const full = this.owner().isFullScreen()
    const docked = !this.separate && !full
    const x = docked ? Math.min(this.left, Math.max(0, width - 640)) : 0
    const y = docked ? 46 : 0
    this.page.setBorderRadius(this.separate && !full && !this.separate.isMaximized() ? 24 : 0)
    this.page.setBounds({ x, y, width: Math.max(1, width - x), height: Math.max(1, height - y) })
  }

  private status = () => {
    this.fit()
    const event: AppEvent = {
      type: 'research-mode', mode: !this.page || this.hidden ? 'closed' : this.separate ? 'detached' : 'docked',
      fullscreen: !!this.page && this.owner().isFullScreen(),
    }
    if (this.loaded) this.page?.webContents.send('event', event)
    this.send(event)
  }

  private attach() {
    const host = this.owner()
    const page = this.view()
    this.hidden = false
    host.contentView.addChildView(page)
    page.setVisible(this.loaded)
    host.on('resize', this.fit)
    host.on('enter-full-screen', this.status)
    host.on('leave-full-screen', this.status)
    this.status()
    if (this.separate && !this.loaded) return
    if (host.isMinimized()) host.restore()
    host.show()
    host.focus()
    page.webContents.focus()
  }

  private release() {
    const host = this.owner()
    host.off('resize', this.fit)
    host.off('enter-full-screen', this.status)
    host.off('leave-full-screen', this.status)
    if (!host.isDestroyed()) {
      if (this.enteredFull) host.setFullScreen(false)
      host.contentView.removeChildView(this.view())
    }
    this.enteredFull = false
  }

  close = () => {
    const page = this.page
    if (!page) return
    const old = this.separate
    this.release()
    this.page = this.separate = this.context = undefined
    this.loaded = false
    closeSite(page)
    if (!page.webContents.isDestroyed()) page.webContents.close()
    if (old && !old.isDestroyed()) old.destroy()
    this.status()
    if (!old && this.main() && !this.main().isDestroyed()) this.main().webContents.focus()
  }

  bindKeys = (wc: WebContents) => {
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isAutoRepeat || !this.page) return
      if (input.key === 'F11' || (input.key === 'Escape' && this.owner().isFullScreen())) {
        event.preventDefault()
        this.command({ kind: 'fullscreen' })
      } else if (input.control && input.key.toLowerCase() === 'q') {
        event.preventDefault()
        app.quit()
      }
    })
  }

  private windowBounds() {
    const point = screen.getCursorScreenPoint()
    const area = screen.getDisplayNearestPoint(point).workArea
    const width = Math.min(980, area.width - 24)
    const height = Math.min(640, area.height - 24)
    return {
      width, height,
      x: Math.round(Math.max(area.x, Math.min(point.x - width / 2, area.x + area.width - width))),
      y: Math.round(Math.max(area.y, Math.min(point.y - 36, area.y + area.height - height))),
    }
  }

  private createSeparate() {
    const other = new BaseWindow({
      title: '科研箱 · Hue Mail', icon: this.icon, show: false,
      ...this.windowBounds(), minWidth: 720, minHeight: 480, autoHideMenuBar: true,
      frame: false, backgroundMaterial: 'acrylic', backgroundColor: '#00000000',
      resizable: true, roundedCorners: true, hasShadow: true,
    })
    other.on('closed', () => { if (this.separate === other) this.close() })
    return other
  }

  private open(context: ResearchContext, dragged = false) {
    if (this.page && this.context?.accountId !== context.accountId) this.close()
    if (!context.revision && !context.draftId && this.context?.revision) {
      // 从收件箱切回科研箱仍可保存尚未确认的原信，不能将授权移给新的会话。
      context = { ...context, revision: this.context.revision }
    }
    this.context = context
    if (this.page) {
      this.hidden = false
      this.page.setVisible(this.loaded)
      if (!dragged && this.separate) this.command({ kind: 'dock' })
      if (dragged && !this.separate) this.command({ kind: 'detach' })
      else if (dragged && this.separate) {
        if (this.separate.isMinimized()) this.separate.restore()
        if (!this.separate.isMaximized() && !this.separate.isFullScreen()) {
          const { x, y } = this.windowBounds()
          this.separate.setPosition(x, y)
        }
      }
      if (this.loaded) this.page.webContents.send('event', { type: 'research-init', context })
      if (this.owner().isMinimized()) this.owner().restore()
      this.owner().show()
      this.owner().focus()
      this.page.webContents.focus()
      this.status()
      return
    }
    const page = new WebContentsView({ webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, navigateOnDragDrop: false,
    } })
    page.setBackgroundColor('#00000000')
    // 拖出时直接挂到独立窗口，避免主窗口先闪过面板。
    if (dragged && !context.draftId) this.separate = this.createSeparate()
    this.page = page
    const wc = page.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-frame-navigate', e => e.preventDefault())
    this.bindKeys(wc)
    wc.on('render-process-gone', () => { if (this.page === page) this.close() })
    this.attach()
    return wc.loadURL('app://hue/index.html?research=1').then(() => {
      if (this.page !== page) return
      this.loaded = true
      wc.send('event', { type: 'research-init', context: this.context })
      if (this.hidden) return
      this.status()
      page.setVisible(true)
      this.separate?.show()
      wc.focus()
    }).catch(() => {
      if (this.page === page) this.close()
      throw Error('科研箱加载失败，请重新打开。')
    })
  }

  command = (cmd: WorkspaceCommand) => {
    if (cmd.kind === 'open') return this.open(cmd.context, cmd.dragged)
    if (cmd.kind === 'layout') {
      if (Number.isSafeInteger(cmd.left) && cmd.left >= 0 && cmd.left <= 300) {
        this.left = cmd.left
        this.fit()
      }
      return
    }
    if (!this.page || !this.context) return
    if (cmd.kind === 'hide') {
      if (this.separate) return
      if (this.context.draftId) return this.close()
      this.hidden = true
      this.page.setVisible(false)
      if (this.enteredFull) this.main().setFullScreen(false)
      this.enteredFull = false
      this.main().webContents.focus()
      return
    }
    if (cmd.kind === 'minimize') return this.separate?.minimize()
    if (cmd.kind === 'maximize') {
      if (this.separate?.isMaximized()) this.separate.unmaximize()
      else this.separate?.maximize()
      return
    }
    if (cmd.kind === 'close') return this.close()
    if (cmd.kind === 'mail') {
      const { accountId } = this.context
      this.send({ type: 'research-return', accountId, action: cmd.action })
      if (cmd.action.kind === 'star') return
      if (!this.separate) this.close()
      const mail = this.main()
      if (mail.isMinimized()) mail.restore()
      mail.show()
      mail.focus()
    } else if (cmd.kind === 'fullscreen') {
      this.enteredFull = !this.owner().isFullScreen()
      this.owner().setFullScreen(this.enteredFull)
    } else if (cmd.kind === 'detach' && !this.separate && !this.context.draftId) {
      const other = this.createSeparate()
      this.release()
      this.separate = other
      this.attach()
    } else if (cmd.kind === 'dock' && this.separate) {
      const old = this.separate
      this.release()
      this.separate = undefined
      this.attach()
      old.destroy()
    }
  }
}
