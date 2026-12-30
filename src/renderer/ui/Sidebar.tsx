import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { tr } from '../i18n.ts'
import {
  Archive, BookOpen, ChevronsUpDown, Clock, File, Folder as FolderIcon, Inbox, Mails, Pencil, Plus, RefreshCw, Send, SendHorizontal, Settings, ShieldAlert,
  SquarePen, Star, Trash2, type LucideIcon,
} from 'lucide-react'
import { dropAction } from './threadDrag.ts'
import type { Folder, View } from '../../shared/types.ts'
import { api } from '../api.ts'
import { compose, go, openModal, run, switchAccount, useStore, viewNames } from '../store.ts'
import { Avatar, IconButton, useMenu } from './controls.tsx'

export const viewIcons: Record<string, LucideIcon> = {
  inbox: Inbox, starred: Star, snoozed: Clock, sent: Send, drafts: File, outbox: SendHorizontal, archive: Archive, all: Mails,
  junk: ShieldAlert, trash: Trash2,
}

export const askNewFolder = (accountId: number, then?: (name: string) => void) => openModal({
  kind: 'prompt', title: tr('新建文件夹'), value: '', submit: tr('新建'),
  run: async (name) => { await api.createFolder(accountId, name); then?.(name) },
})

function Item({ view, label, icon: Icon, count, quiet, onContextMenu }: {
  view: View; label: string; icon: LucideIcon; count: number; quiet?: boolean; onContextMenu?: (e: React.MouseEvent) => void
}) {
  const active = useStore((s) => s.modal?.kind !== 'research' && s.view === view && !s.search)
  return (
    <button type="button" className={active ? 'nav-item active' : 'nav-item'} aria-current={active ? 'page' : undefined} title={label}
      data-drop-view={dropAction(view) ? view : undefined} onClick={() => go(view)} onContextMenu={onContextMenu}>
      <Icon size={17} strokeWidth={1.7} />
      <span className="nav-label">{label}</span>
      {count > 0 && <span className={`nav-count${quiet ? ' quiet' : ''}`}>{count > 999 ? '999+' : count}</span>}
    </button>
  )
}

function ResearchEntry() {
  const active = useStore(s => s.modal?.kind === 'research')
  const suppressClick = useRef(false)
  const preview = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ id: number; x: number; y: number; start: number; frame: number; timer: number } | null>(null)

  function finish() {
    const g = gesture.current
    if (!g) return
    clearTimeout(g.timer)
    cancelAnimationFrame(g.frame)
    gesture.current = null
    if (preview.current) preview.current.hidden = true
  }

  function cancel() {
    if (!gesture.current) return
    suppressClick.current = true
    finish()
  }

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (!gesture.current || event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      finish()
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [])

  function startDrag(e: React.PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0) return
    const { pointerId, clientX, clientY } = e
    suppressClick.current = false
    gesture.current = { id: pointerId, x: clientX, y: clientY, start: performance.now(), frame: 0, timer: 0 }
    e.currentTarget.setPointerCapture(pointerId)
  }

  function move(e: React.PointerEvent<HTMLButtonElement>) {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    if (!suppressClick.current && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 8) return
    suppressClick.current = true
    g.x = e.clientX
    g.y = e.clientY
    if (g.frame || g.timer) return
    const draw = () => {
      g.timer = 0
      g.frame = requestAnimationFrame(() => {
        g.frame = 0
        const el = preview.current
        if (!el || gesture.current !== g) return
        const x = Math.min(innerWidth - 120, Math.max(4, g.x + 12))
        const y = Math.min(innerHeight - 48, Math.max(4, g.y + 12))
        el.style.transform = `translate3d(${x}px,${y}px,0)`
        el.hidden = false
      })
    }
    const delay = 160 - (performance.now() - g.start)
    if (delay > 0) g.timer = window.setTimeout(draw, delay)
    else draw()
  }

  return <>
    <button type="button" className={'nav-item lab-entry' + (active ? ' active' : '')} aria-current={active ? 'page' : undefined}
      title="单击切换到科研箱，长按拖出可独立显示" aria-label={tr('科研箱')}
      onPointerDown={startDrag} onPointerMove={move}
      onPointerUp={e => {
        const g = gesture.current
        if (!g || g.id !== e.pointerId) return
        move(e)
        const detach = suppressClick.current && performance.now() - g.start >= 160
        finish()
        if (detach) openModal({ kind: 'research', dragged: true })
      }}
      onLostPointerCapture={cancel} onPointerCancel={cancel}
      onClick={e => {
        if (e.detail === 0 || !suppressClick.current) openModal({ kind: 'research' })
      }}>
      <BookOpen size={17} strokeWidth={1.7} /><span className="nav-label">{tr('科研箱')}</span>
    </button>
    {createPortal(<div ref={preview} hidden className="research-drag" aria-hidden="true">
      <BookOpen size={17} />{tr('科研箱')}
    </div>, document.body)}
  </>
}

export function Sidebar({ hidden }: { hidden: boolean }) {
  const { accounts, accountId, counts, folders, statuses } = useStore()
  const [menu, openMenu] = useMenu()
  const account = accounts.find((a) => a.id === accountId)!
  const status = statuses[accountId]
  const custom = folders.filter((f) => f.role === null)

  const folderMenu = (e: React.MouseEvent, f: Folder) => openMenu(e, {
    items: [
      { label: tr('重命名'), icon: Pencil, run: () => openModal({ kind: 'prompt', title: tr('重命名文件夹'), value: f.name, submit: tr('保存'), run: (name) => api.renameFolder(f.id, name) }) },
      {
        label: tr('删除文件夹'), icon: Trash2, danger: true, divider: true,
        run: () => openModal({
          kind: 'confirm', title: `${tr('删除')} “${f.name}”?`, body: tr('里面的邮件会移到“已删除”。'), submit: tr('删除'),
          run: async () => { await api.deleteFolder(f.id); go('inbox') },
        }),
      },
    ],
  })

  const accountMenu = (e: React.MouseEvent) => openMenu(e, {
    items: [
      ...accounts.map((a) => ({ label: a.email, checked: a.id === accountId, run: () => switchAccount(a.id) })),
      { label: tr('添加账户'), icon: Plus, divider: true, run: () => openModal({ kind: 'addAccount' }) },
      { label: tr('账户设置'), icon: Settings, run: () => openModal({ kind: 'settings', tab: 'account' }) },
    ],
  })

  const nav = (view: View, count = 0, quiet = false) => <Item key={view} view={view} label={tr(viewNames[view])} icon={viewIcons[view]} count={count} quiet={quiet} />
  const statusText = { connecting: tr('正在连接'), syncing: status?.detail, idle: tr('已同步'), offline: tr('离线，修改会稍后同步'), auth: tr('需要重新登录') }[status?.state ?? 'connecting']

  return (
    <aside className="sidebar" inert={hidden}>
      <div className="drag brand">
        <img src="./icon.png" alt="" /><span>Hue Mail</span>
        <span className="sakura" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      </div>
      <button type="button" className="account" onClick={accountMenu} aria-label={tr('切换账户')}>
        <Avatar name={account.name} addr={account.email} size={34} />
        <span className="account-text"><b>{account.name}</b><small>{account.email}</small></span>
        <ChevronsUpDown size={14} />
      </button>
      <button type="button" className="compose-btn" aria-label={tr('写邮件')} onClick={() => run(() => compose())}><SquarePen size={16} strokeWidth={1.8} /><span>{tr('写邮件')}</span></button>
      <nav aria-label={tr('邮箱')}>
        {nav('inbox', counts.inbox)}
        <ResearchEntry />
        {nav('starred')}
        {nav('snoozed', counts.snoozed, true)}
        {nav('sent')}
        {nav('drafts', counts.drafts, true)}
        {counts.outbox > 0 && nav('outbox', counts.outbox, true)}
        {nav('archive')}
        {nav('all')}
        {nav('junk', counts.junk, true)}
        {nav('trash')}
        <div className="nav-head"><span>{tr('文件夹')}</span><IconButton icon={Plus} size={14} label={tr('新建文件夹')} onClick={() => askNewFolder(accountId)} /></div>
        {custom.map((f) => <Item key={f.id} view={`folder:${f.id}`} label={f.name} icon={FolderIcon} count={f.unread} onContextMenu={(e) => folderMenu(e, f)} />)}
        {!custom.length && <p className="nav-empty">{tr('把同类邮件放进文件夹，也可以用规则自动归类。')}</p>}
      </nav>
      <footer>
        <button type="button" className={`status ${status?.state ?? 'connecting'}`} title={status?.detail}
          onClick={() => (status?.state === 'auth' ? openModal({ kind: 'settings', tab: 'account' }) : run(() => api.sync(accountId)))}>
          <RefreshCw size={13} strokeWidth={1.8} /><span>{statusText}</span>
        </button>
        <IconButton icon={Settings} label={tr('设置')} keys="Ctrl ," onClick={() => openModal({ kind: 'settings', tab: 'general' })} />
      </footer>
      {menu}
    </aside>
  )
}
