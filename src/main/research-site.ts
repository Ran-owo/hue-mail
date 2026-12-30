import { WebContentsView } from 'electron'
import type { ResearchApi } from '../shared/research.ts'
import { secureUrl } from './research-proxy.ts'

let page: WebContentsView | undefined
let revision = 0

// 只读取页面可见文字，隔离站点脚本，跳过表单和可编辑区域。
export async function siteText(expected: number): Promise<string> {
  const wc = page?.webContents
  if (!wc || revision !== expected || wc.isLoadingMainFrame() || !wc.getURL().startsWith('https://')) throw new Error('请等待网页加载完成。')
  const text = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code: `(() => {
    const root = document.querySelector('main, [role="main"], article') || document.body
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let text = ''
    for (let n; (n = walker.nextNode()) && text.length < 120000;) {
      const p = n.parentElement
      if (!p || !n.data.trim() || p.closest('script,style,noscript,form,input,textarea,select,[contenteditable],[role="textbox"],[hidden],[aria-hidden="true"]')) continue
      if (!p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      text += n.data.trim() + (getComputedStyle(p).display === 'inline' ? ' ' : '\\n')
    }
    return text.trim().slice(0, 120000)
  })()` }])
  if (wc !== page?.webContents || expected !== revision || typeof text !== 'string' || !text) throw new Error('没有可翻译的网页文字。')
  return text
}

export function closeSite(win: WebContentsView) {
  if (!page) return
  const old = page
  page = undefined
  if (!win.webContents.isDestroyed()) win.removeChildView(old)
  if (!old.webContents.isDestroyed()) old.webContents.close()
}

export function siteControl(win: WebContentsView, bindKeys: (wc: Electron.WebContents) => void, ...[action, box, url]: Parameters<ResearchApi['researchWeb']>) {
  if (action === 'close') return closeSite(win)
  if (action === 'back') return page?.webContents.navigationHistory.goBack()
  if (action === 'reload') return page?.webContents.reload()
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isSafeInteger) ||
    box.x < 0 || box.y < 72 || box.width < 1 || box.height < 1) throw new Error('页面位置无效，请重新打开。')
  if (action === 'open') {
    const address = secureUrl(url || '')
    closeSite(win)
    const view = new WebContentsView({ webPreferences: {
      partition: 'research-sites', sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, disableDialogs: true, navigateOnDragDrop: false,
    } })
    page = view
    const wc = view.webContents
    bindKeys(wc)
    const status = (host: string, warning = '') => {
      if (page === view && !win.webContents.isDestroyed()) win.webContents.send('event', { type: 'research-site', host, warning, revision })
    }
    wc.session.setPermissionCheckHandler(() => false)
    wc.session.setPermissionRequestHandler((_wc, _p, callback) => callback(false))
    const download = (event: Electron.Event) => {
      event.preventDefault()
      status(new URL(wc.getURL()).host, '下载文件请使用系统浏览器。')
    }
    wc.session.on('will-download', download)
    const session = wc.session
    wc.once('destroyed', () => {
      session.off('will-download', download)
      if (page === view) closeSite(win)
    })
    wc.on('will-navigate', e => { if (!e.url.startsWith('https://')) e.preventDefault() })
    wc.on('will-redirect', e => { if (e.isMainFrame && !e.url.startsWith('https://')) e.preventDefault() })
    wc.on('did-start-navigation', e => {
      if (e.isMainFrame) {
        revision++
        status(new URL(e.url).host)
      }
    })
    wc.on('did-navigate', (_e, address) => status(new URL(address).host))
    wc.on('page-title-updated', (_e, title) => {
      if (/just a moment|请稍候|安全验证/i.test(title)) status(address.host, '站点验证中，如无法继续请使用浏览器。')
    })
    wc.on('did-fail-load', (_e, code, _desc, _url, main) => {
      if (main && code !== -3) status(address.host, '未能加载，请尝试系统浏览器。')
    })
    wc.on('render-process-gone', () => status(address.host, '页面已停止响应，请关闭后再试。'))
    const visit = (href: string) => {
      void wc.loadURL(href).catch(() => status(address.host, '未能加载，请尝试系统浏览器。'))
    }
    wc.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) visit(url)
      return { action: 'deny' }
    })
    win.addChildView(view)
    visit(address.href)
  }
  page?.setVisible(box.height > 1)
  page?.setBounds(box)
}
