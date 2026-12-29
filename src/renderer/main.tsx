import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/noto-sans-sc/wght.css'
import './styles/base.css'
import './styles/app.css'
import './styles/intro.css'
import './styles/overlays.css'
import './styles/glass.css'
import './styles/research.css'
import './feedback.ts'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useLanguage } from './i18n.ts'
import { api } from './api.ts'
import { init, run, useStore } from './store.ts'
import { Composer } from './ui/Composer.tsx'
import { Toasts } from './ui/controls.tsx'
import { Login } from './ui/Login.tsx'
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
  const composers = useStore((s) => s.composers)
  const unread = useStore((s) => s.counts.inbox)
  useShortcuts()
  useEffect(() => { document.documentElement.dataset.accent = accent }, [accent])
  useEffect(() => { run(() => api.setBadge(unread ? badge(unread) : null, unread ? `${unread} 封未读` : '')) }, [unread])
  if (!ready) return null
  return (
    <>
      {signedIn ? <div className={hidden ? 'app sidebar-hidden' : 'app'}>
        <Sidebar hidden={hidden} />
        <ThreadList key={accountId} hidden={hidden} toggleSidebar={toggleSidebar} />
        <Reader />
      </div> : <Login />}
      <div className={`composers${composers.some((c) => c.mode === 'full') ? ' has-full' : ''}`}>
        {composers.map((c) => <Composer key={c.draft.id} state={c} />)}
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
if (threadId) {
  dismissIntro()
  root.render(<><DetachedReader threadId={threadId} /><Modals /><Toasts /></>)
} else {
  run(init)
  root.render(<App />)
}
