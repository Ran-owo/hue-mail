import {
  Archive, ChevronsUpDown, Clock, File, Folder as FolderIcon, Inbox, Mails, Pencil, Plus, RefreshCw, Send, SendHorizontal, Settings, ShieldAlert,
  SquarePen, Star, Trash2, type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import type { Action, Folder, View } from '../../shared/types.ts'
import { api } from '../api.ts'
import { act, compose, go, openModal, run, switchAccount, trashOrDelete, useStore, viewNames } from '../store.ts'
import { Avatar, IconButton, useMenu } from './controls.tsx'

export const viewIcons: Record<string, LucideIcon> = {
  inbox: Inbox, starred: Star, snoozed: Clock, sent: Send, drafts: File, outbox: SendHorizontal, archive: Archive, all: Mails,
  junk: ShieldAlert, trash: Trash2,
}

const dropAction: Partial<Record<View, Action>> = {
  inbox: { type: 'inbox' }, archive: { type: 'archive' }, trash: { type: 'trash' }, junk: { type: 'junk' }, starred: { type: 'star' },
}

export const askNewFolder = (accountId: number, then?: (name: string) => void) => openModal({
  kind: 'prompt', title: '新建文件夹', value: '', submit: '新建',
  run: async (name) => { await api.createFolder(accountId, name); then?.(name) },
})

function Item({ view, label, icon: Icon, count, quiet, onContextMenu }: {
  view: View; label: string; icon: LucideIcon; count: number; quiet?: boolean; onContextMenu?: (e: React.MouseEvent) => void
}) {
  const active = useStore((s) => s.view === view && !s.search)
  const [over, setOver] = useState(false)
  const action: Action | undefined = view.startsWith('folder:') ? { type: 'move', folderId: Number(view.slice(7)) } : dropAction[view]
  return (
    <button type="button" className={`nav-item${active ? ' active' : ''}${over ? ' over' : ''}`} aria-current={active ? 'page' : undefined} title={label}
      onClick={() => go(view)} onContextMenu={onContextMenu}
      onDragOver={(e) => { if (action && e.dataTransfer.types.includes('application/x-hue-threads')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const ids = JSON.parse(e.dataTransfer.getData('application/x-hue-threads')) as number[]
        if (view === 'trash') trashOrDelete(ids)
        else act(ids, action!)
      }}>
      <Icon size={17} strokeWidth={1.7} />
      <span className="nav-label">{label}</span>
      {count > 0 && <span className={`nav-count${quiet ? ' quiet' : ''}`}>{count > 999 ? '999+' : count}</span>}
    </button>
  )
}

export function Sidebar() {
  const { accounts, accountId, counts, folders, statuses } = useStore()
  const [menu, openMenu] = useMenu()
  const account = accounts.find((a) => a.id === accountId)!
  const status = statuses[accountId]
  const custom = folders.filter((f) => f.role === null)

  const folderMenu = (e: React.MouseEvent, f: Folder) => openMenu(e, {
    items: [
      { label: '重命名', icon: Pencil, run: () => openModal({ kind: 'prompt', title: '重命名文件夹', value: f.name, submit: '保存', run: (name) => api.renameFolder(f.id, name) }) },
      {
        label: '删除文件夹', icon: Trash2, danger: true, divider: true,
        run: () => openModal({
          kind: 'confirm', title: `删除“${f.name}”？`, body: '里面的邮件会移到“已删除”。', submit: '删除',
          run: async () => { await api.deleteFolder(f.id); go('inbox') },
        }),
      },
    ],
  })

  const accountMenu = (e: React.MouseEvent) => openMenu(e, {
    items: [
      ...accounts.map((a) => ({ label: a.email, checked: a.id === accountId, run: () => switchAccount(a.id) })),
      { label: '添加账户', icon: Plus, divider: true, run: () => openModal({ kind: 'addAccount' }) },
      { label: '账户设置', icon: Settings, run: () => openModal({ kind: 'settings', tab: 'account' }) },
    ],
  })

  const nav = (view: View, count = 0, quiet = false) => <Item key={view} view={view} label={viewNames[view]} icon={viewIcons[view]} count={count} quiet={quiet} />
  const statusText = { connecting: '正在连接', syncing: status?.detail, idle: '已同步', offline: '离线，修改会稍后同步', auth: '需要重新登录' }[status?.state ?? 'connecting']

  return (
    <aside className="sidebar">
      <div className="drag brand" />
      <button type="button" className="account" onClick={accountMenu} aria-label="切换账户">
        <Avatar name={account.name} addr={account.email} size={34} />
        <span className="account-text"><b>{account.name}</b><small>{account.email}</small></span>
        <ChevronsUpDown size={14} />
      </button>
      <button type="button" className="compose-btn" aria-label="写邮件" onClick={() => run(() => compose())}><SquarePen size={16} strokeWidth={1.8} /><span>写邮件</span></button>
      <nav aria-label="邮箱">
        {nav('inbox', counts.inbox)}
        {nav('starred')}
        {nav('snoozed', counts.snoozed, true)}
        {nav('sent')}
        {nav('drafts', counts.drafts, true)}
        {counts.outbox > 0 && nav('outbox', counts.outbox, true)}
        {nav('archive')}
        {nav('all')}
        {nav('junk', counts.junk, true)}
        {nav('trash')}
        <div className="nav-head"><span>文件夹</span><IconButton icon={Plus} size={14} label="新建文件夹" onClick={() => askNewFolder(accountId)} /></div>
        {custom.map((f) => <Item key={f.id} view={`folder:${f.id}`} label={f.name} icon={FolderIcon} count={f.unread} onContextMenu={(e) => folderMenu(e, f)} />)}
        {!custom.length && <p className="nav-empty">把同类邮件放进文件夹，也可以用规则自动归类。</p>}
      </nav>
      <footer>
        <button type="button" className={`status ${status?.state ?? 'connecting'}`} title={status?.detail}
          onClick={() => (status?.state === 'auth' ? openModal({ kind: 'settings', tab: 'account' }) : run(() => api.sync(accountId)))}>
          <RefreshCw size={13} strokeWidth={1.8} /><span>{statusText}</span>
        </button>
        <IconButton icon={Settings} label="设置" keys="Ctrl ," onClick={() => openModal({ kind: 'settings', tab: 'general' })} />
      </footer>
      {menu}
    </aside>
  )
}
