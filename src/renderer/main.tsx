import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/noto-sans-sc/wght.css'
import './styles/base.css'
import './styles/app.css'
import './styles/intro.css'
import './styles/overlays.css'
import './styles/glass.css'
import './styles/research.css'
import './styles/journal-atlas.css'
import './feedback.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PanelLeftOpen, PanelLeftClose, ExternalLink, Maximize, X } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import { useLanguage } from './i18n.ts'
import { api } from './api.ts'
import { init, run, useStore } from './store.ts'
import { Composer } from './ui/Composer.tsx'
import { Toasts, IconButton } from './ui/controls.tsx'
import { Login } from './ui/Login.tsx'
import type { ResearchContext } from '../shared/research.ts'
import { Research } from './ui/Research.tsx'
import { Modals } from './ui/Modals.tsx'
import { DetachedReader, Reader } from './ui/Reader.tsx'
import { useShortcuts } from './ui/shortcuts.ts'
import { Sidebar } from './ui/Sidebar.tsx'
import { ThreadList } from './ui/ThreadList.tsx'

function badge(n: number): string {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = '#c8402f'
  g.beginPath()
  g.arc(16, 16, 16, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#fff'
  g.font = `600 ${n > 9 ? 17 : 21}px "Geist Variable", sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(n > 99 ? '99' : String(n), 16, 17)
  return c.toDataURL()
}

function ResearchBar({ hidden, toggle }: { hidden: boolean; toggle: () => void }) {
  const ref = useRef<HTMLElement>(null)
  const picking = useStore(s => s.modal?.kind === 'research' && !!s.modal.draftId)
  useLayoutEffect(() => {
    const bar = ref.current!
    const fit = () => run(() => api.researchWindow({ kind: 'layout', left: Math.round(bar.getBoundingClientRect().left) }))
    const observer = new ResizeObserver(fit)
    observer.observe(bar)
    fit()
    return () => observer.disconnect()
  }, [])
  return <header className="research-bar drag" ref={ref}>
    <IconButton icon={hidden ? PanelLeftOpen : PanelLeftClose} label={hidden ? '显示侧边栏' : '隐藏侧边栏'} onClick={toggle} />
    <strong>科研箱</strong>
    <div className="lab-right" />
    {!picking && <IconButton icon={ExternalLink} label="独立窗口" onClick={() => run(() => api.researchWindow({kind:'detach'}))} />}
    <IconButton icon={Maximize} label="全屏" onClick={() => run(() => api.researchWindow({kind:'fullscreen'}))} />
    {(picking || hidden) && <IconButton icon={X} label={picking ? '返回草稿' : '返回邮箱'} onClick={() => run(() => api.researchWindow({kind:'close'}))} />}
  </header>
}

function App() {
  useLanguage()
  const [hidden, setHidden] = useState(() => localStorage.getItem('sidebar') === 'hidden')
  function toggleSidebar() {
    localStorage.setItem('sidebar', hidden ? 'shown' : 'hidden')
    setHidden(!hidden)
  }
  const ready = useStore((s) => s.ready)
  const signedIn = useStore((s) => s.accounts.length > 0)
  const accountId = useStore((s) => s.accountId)
  const accent = useStore((s) => s.settings.accent)
  const inResearch = useStore(s => s.modal?.kind === 'research')
  const composers = useStore((s) => s.composers)
  const unread = useStore((s) => s.counts.inbox)
  useShortcuts()
  useEffect(() => { document.documentElement.dataset.accent = accent }, [accent])
  useEffect(() => { run(() => api.setBadge(unread ? badge(unread) : null, unread ? `${unread} 封未读` : '')) }, [unread])
  if (!ready) return null
  return (
    <>
      <div className="mail-pages">
      {signedIn ? <div className={'app' + (hidden ? ' sidebar-hidden' : '') + (inResearch ? ' research-active' : '')}>
        <Sidebar hidden={hidden} />
        {inResearch && <ResearchBar hidden={hidden} toggle={toggleSidebar} />}
        <ThreadList key={accountId} hidden={hidden} toggleSidebar={toggleSidebar} />
        <Reader />
      </div> : <Login />}
      <div hidden={inResearch} className={`composers${composers.some((c) => c.mode === 'full') ? ' has-full' : ''}`}>
        {composers.map((c) => <Composer key={c.draft.id} state={c} />)}
      </div>
      </div>
      <Modals />
      <Toasts />
    </>
  )
}

document.documentElement.classList.toggle('material', location.search.includes('material'))

const intro = document.querySelector('.intro')
function dismissIntro() {
  intro?.remove()
  document.removeEventListener('keydown', dismissIntro)
}
intro?.addEventListener('animationend', (event) => {
  if (event.target === intro) dismissIntro()
})
intro?.addEventListener('pointerdown', dismissIntro)
document.addEventListener('keydown', dismissIntro)
const root = createRoot(document.getElementById('root')!)
const threadId = Number(new URLSearchParams(location.search).get('reader'))
if (new URLSearchParams(location.search).has('research')) {
  dismissIntro()
  document.title = '科研箱 · Hue Mail'
  // 监听在首次渲染之前就绪，直接拖出时也能收到首个窗口状态。
  let context: ResearchContext | undefined
  let detached = false
  let full = false
  window.hue.on(event => {
    if (event.type === 'research-init') {
      context = event.context
      const { accountId, view, openId, items, selected, accent } = context
      document.documentElement.dataset.accent = accent
      useStore.setState({ accountId, view, openId, items, selected: new Set(selected) })
    } else if (event.type === 'research-mode') {
      detached = event.mode === 'detached'
      full = event.fullscreen
    } else return
    if (context) root.render(<><Research context={context} detached={detached} full={full} /><Toasts /></>)
  })
} else if (threadId) {
  dismissIntro()
  root.render(<><DetachedReader threadId={threadId} /><Modals /><Toasts /></>)
} else {
  run(init)
  root.render(<App />)
}
