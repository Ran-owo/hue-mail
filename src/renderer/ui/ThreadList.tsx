import {
  Archive, ArchiveRestore, Clock, FolderInput, Inbox, ListFilter as FilterIcon, MailOpen, Mail, Paperclip, Search, ShieldAlert, SquareCheckBig, Star, Trash2, X,
} from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import type { ListFilter, OutboxItem, ThreadItem, View } from '../../shared/types.ts'
import { api } from '../api.ts'
import { dateGroup, futureDate, laterPresets, shortDate } from '../format.ts'
import {
  act, cancelSend, clearSelection, loadMore, openItem, openModal, run, selectAll, selectRange, setFilter, setSearch, toast, toggleSelect,
  toggleStar, trashOrDelete, useStore, viewName,
} from '../store.ts'
import { Avatar, IconButton, useMenu, type MenuItem } from './controls.tsx'
import { DateTimeForm } from './DateTimeForm.tsx'

const filters: { value: ListFilter; label: string }[] = [
  { value: 'all', label: '全部' }, { value: 'unread', label: '未读' }, { value: 'starred', label: '有星标' }, { value: 'attachment', label: '有附件' },
]

export const snoozeMenu = (ids: number[]) => ({
  title: '稍后处理',
  items: laterPresets('snooze').map((p): MenuItem => ({ label: p.label, hint: futureDate(p.at).replace(/^(今天|明天) /, ''), run: () => act(ids, { type: 'snooze', until: p.at }) })),
  footer: <DateTimeForm submit="设定" onPick={(until) => act(ids, { type: 'snooze', until })} />,
})

const Row = memo(function Row({ item, active, selected, selecting, onMenu }: {
  item: ThreadItem; active: boolean; selected: boolean; selecting: boolean; onMenu: (e: React.MouseEvent, item: ThreadItem) => void
}) {
  const draft = item.kind === 'draft'
  const [first] = item.people
  const names = item.people.length === 0 ? (draft ? '未填写收件人' : '未知发件人') : null
  return (
    <div role="option" aria-selected={active || selected} id={item.key} draggable={!draft}
      className={`row${active ? ' active' : ''}${selected ? ' selected' : ''}${item.unread ? ' unread' : ''}${selecting ? ' selecting' : ''}`}
      onClick={(e) => {
        if (draft) openItem(item)
        else if (e.shiftKey) selectRange(item.threadId)
        else if (e.ctrlKey || e.metaKey) toggleSelect(item.threadId)
        else openItem(item)
      }}
      onContextMenu={(e) => onMenu(e, item)}
      onDragStart={(e) => {
        const { selected: s } = useStore.getState()
        e.dataTransfer.setData('application/x-hue-threads', JSON.stringify(s.has(item.threadId) ? [...s] : [item.threadId]))
        e.dataTransfer.effectAllowed = 'move'
      }}>
      <span className="row-lead">
        <Avatar name={first?.name ?? ''} addr={first?.addr ?? ''} />
        {!draft && (
          <button type="button" className="row-check" role="checkbox" aria-checked={selected} aria-label="选择会话"
            onClick={(e) => { e.stopPropagation(); toggleSelect(item.threadId) }}><i /></button>
        )}
      </span>
      <div className="row-main">
        <div className="row-top">
          <span className="row-people">
            {draft && <em>草稿</em>}
            {names ?? item.people.slice(0, 3).map((p, i) => <span key={p.addr} className={p.unread ? 'new' : ''}>{i > 0 && '、'}{p.name}</span>)}
          </span>
          {item.count > 1 && <span className="row-count">{item.count}</span>}
          <time>{item.snoozeUntil ? futureDate(item.snoozeUntil) : shortDate(item.date)}</time>
        </div>
        <div className="row-subject">{item.subject || '（无主题）'}</div>
        <div className="row-snippet">
          <span>{item.snippet || '（无正文）'}</span>
          {item.folderName && <small className="tag">{item.folderName}</small>}
        </div>
        {item.attachments.length > 0 && (
          <div className="row-files">
            <span className="chip"><Paperclip size={11} /><span>{item.attachments[0]}</span></span>
            {item.attachments.length > 1 && <span className="chip">+{item.attachments.length - 1}</span>}
          </div>
        )}
      </div>
      {!draft && (
        <button type="button" className={`row-star${item.starred ? ' on' : ''}`} aria-label={item.starred ? '取消星标' : '加星标'}
          onClick={(e) => { e.stopPropagation(); toggleStar(item) }}>
          <Star size={15} strokeWidth={1.7} fill={item.starred ? 'currentColor' : 'none'} />
        </button>
      )}
      {!draft && !selecting && (
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
          <IconButton icon={Archive} size={15} label="归档" onClick={() => act([item.threadId], { type: 'archive' })} />
          <IconButton icon={Trash2} size={15} label="删除" onClick={() => trashOrDelete([item.threadId])} />
          <IconButton icon={item.unread ? MailOpen : Mail} size={15} label={item.unread ? '标为已读' : '标为未读'}
            onClick={() => act([item.threadId], { type: item.unread ? 'read' : 'unread' })} />
        </div>
      )}
    </div>
  )
})

function OutboxList({ items }: { items: OutboxItem[] }) {
  return items.map((o) => (
    <div key={o.id} className="row outbox-row">
      <div className="row-main">
        <div className="row-top">
          <span className="row-people">{o.draft.to.map((a) => a.name || a.addr).join('、')}</span>
          <time>{o.state === 'failed' ? '未发出' : o.state === 'sending' ? '正在发送' : o.scheduled ? futureDate(o.sendAt) : '即将发送'}</time>
        </div>
        <div className="row-subject">{o.draft.subject || '（无主题）'}</div>
        {o.error && <p className="error-text">{o.error}</p>}
        <div className="outbox-actions">
          <button type="button" className="btn small" disabled={o.state === 'sending'} onClick={() => run(() => api.sendNow(o.id))}>{o.state === 'failed' ? '重新发送' : '立即发送'}</button>
          <button type="button" className="btn small" disabled={o.state === 'sending'} onClick={() => cancelSend(o.id)}>编辑</button>
        </div>
      </div>
    </div>
  ))
}

const empty: Partial<Record<View, [string, string]>> = {
  inbox: ['收件箱已清空', '新邮件到达后会显示在这里。'],
  starred: ['还没有星标邮件', '给重要的邮件加上星标，方便以后查找。'],
  snoozed: ['没有稍后处理的邮件', '暂时不想处理的邮件，可以让它到时间再出现。'],
  drafts: ['没有草稿', '没写完的邮件会自动保存在这里。'],
  outbox: ['发件箱是空的', '定时发送和未发出的邮件会显示在这里。'],
}

export function ThreadList() {
  const s = useStore()
  const { view, items, openId, selected, search, filter, settings, folders, outbox } = s
  const [menu, openMenu] = useMenu()
  const [query, setQuery] = useState(search)
  const list = useRef<HTMLDivElement>(null)
  const typing = useRef(0)
  useEffect(() => { setQuery(search) }, [search, view])
  useEffect(() => { list.current?.scrollTo(0, 0) }, [view, search, filter, s.accountId])
  useEffect(() => { if (openId !== null) document.getElementById(`t${openId}`)?.scrollIntoView({ block: 'nearest' }) }, [openId])

  const type = (value: string) => {
    setQuery(value)
    window.clearTimeout(typing.current)
    typing.current = window.setTimeout(() => setSearch(value), 220)
  }
  const ids = [...selected]
  const selectedItems = items.filter((t) => selected.has(t.threadId))
  const anyUnread = selectedItems.some((t) => t.unread)
  const restore = view === 'archive' || view === 'junk' || view === 'trash'

  const rowMenu = (e: React.MouseEvent, item: ThreadItem) => {
    e.preventDefault()
    if (item.kind === 'draft') {
      if (item.draftId) openMenu(e, { items: [{ label: '丢弃草稿', icon: Trash2, danger: true, run: () => run(() => api.deleteDraft(item.draftId!)) }] })
      return
    }
    const target = selected.has(item.threadId) ? ids : [item.threadId]
    const at = { x: e.clientX, y: e.clientY }
    openMenu(e, {
      items: [
        { label: item.unread ? '标为已读' : '标为未读', icon: item.unread ? MailOpen : Mail, run: () => act(target, { type: item.unread ? 'read' : 'unread' }) },
        { label: item.starred ? '取消星标' : '加星标', icon: Star, run: () => act(target, { type: item.starred ? 'unstar' : 'star' }) },
        ...(restore ? [{ label: view === 'junk' ? '不是垃圾邮件' : '移到收件箱', icon: Inbox, divider: true, run: () => act(target, { type: 'inbox' as const }) }]
          : [{ label: '归档', icon: Archive, divider: true, run: () => act(target, { type: 'archive' as const }) }]),
        { label: '移动到…', icon: FolderInput, run: () => openModal({ kind: 'move', threadIds: target }) },
        item.snoozeUntil ? { label: '取消稍后处理', icon: Clock, run: () => act(target, { type: 'unsnooze' }) }
          : { label: '稍后处理…', icon: Clock, run: () => openMenu(at, snoozeMenu(target)) },
        ...(view === 'junk' ? [] : [{ label: '标记为垃圾邮件', icon: ShieldAlert, run: () => act(target, { type: 'junk' as const }) }]),
        { label: view === 'trash' ? '永久删除' : '删除', icon: Trash2, danger: true, divider: true, run: () => trashOrDelete(target) },
      ],
    })
  }

  const emptyRole = view === 'trash' || view === 'junk' ? view : null
  const status = s.statuses[s.accountId]
  const firstSync = !items.length && (status?.state === 'connecting' || status?.state === 'syncing')
  const [title, hint] = search ? ['没有找到邮件', '换个关键词，或减少筛选条件再试。']
    : filter !== 'all' ? ['没有符合筛选条件的邮件', '切换到“全部”可以查看其他邮件。']
      : empty[view] ?? ['这里没有邮件', '']
  let group = ''

  return (
    <section className={`list ${settings.density}`} aria-label="邮件列表">
      <header className="drag list-head">
        <label className="search">
          <Search size={15} strokeWidth={1.8} />
          <input id="search" value={query} placeholder="搜索邮件" spellCheck={false} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { type(''); e.currentTarget.blur() } }} />
          {query && <button type="button" aria-label="清除搜索" onClick={() => type('')}><X size={14} /></button>}
        </label>
      </header>
      {selected.size > 0 ? (
        <div className="list-bar selection">
          <IconButton icon={X} label="取消选择" keys="Esc" onClick={clearSelection} />
          <b>已选 {selected.size} 个</b>
          <IconButton icon={SquareCheckBig} label="全选" keys="Ctrl A" onClick={selectAll} />
          <span className="spacer" />
          {restore ? <IconButton icon={ArchiveRestore} label="移到收件箱" onClick={() => act(ids, { type: 'inbox' })} />
            : <IconButton icon={Archive} label="归档" keys="E" onClick={() => act(ids, { type: 'archive' })} />}
          <IconButton icon={Trash2} label={view === 'trash' ? '永久删除' : '删除'} keys="#" onClick={() => trashOrDelete(ids)} />
          <IconButton icon={anyUnread ? MailOpen : Mail} label={anyUnread ? '标为已读' : '标为未读'} onClick={() => act(ids, { type: anyUnread ? 'read' : 'unread' })} />
          <IconButton icon={FolderInput} label="移动到" keys="V" onClick={() => openModal({ kind: 'move', threadIds: ids })} />
          <IconButton icon={Clock} label="稍后处理" keys="B" onClick={(e) => openMenu(e, snoozeMenu(ids))} />
        </div>
      ) : (
        <div className="list-bar">
          <h1>{search ? '搜索结果' : viewName(view, folders)}</h1>
          <span className="spacer" />
          {emptyRole && items.length > 0 && !search && (
            <button type="button" className="btn small" onClick={() => openModal({
              kind: 'confirm', title: `清空“${viewName(view, folders)}”？`, body: '其中的邮件会从服务器永久删除，无法恢复。', submit: '清空',
              run: async () => { toast(`已永久删除 ${await api.emptyFolder(s.accountId, emptyRole)} 封邮件`) },
            })}>清空</button>
          )}
          {view !== 'outbox' && view !== 'drafts' && (
            <button type="button" className={`filter-btn${filter !== 'all' ? ' on' : ''}`} aria-label="筛选"
              onClick={(e) => openMenu(e, { items: filters.map((f) => ({ label: f.label, checked: f.value === filter, run: () => setFilter(f.value) })) })}>
              <FilterIcon size={15} strokeWidth={1.8} />{filter !== 'all' && filters.find((f) => f.value === filter)!.label}
            </button>
          )}
        </div>
      )}
      <div ref={list} className="rows" role="listbox" aria-label={viewName(view, folders)} aria-multiselectable
        onScroll={(e) => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 700) loadMore() }}>
        {view === 'outbox' && !search ? <OutboxList items={outbox} /> : items.map((t) => {
          const g = view === 'snoozed' ? '' : dateGroup(t.date)
          const head = g !== group
          group = g
          return (
            <div key={t.key} role="presentation">
              {head && g && <div className="group" role="presentation">{g}</div>}
              <Row item={t} active={t.kind === 'thread' && t.threadId === openId} selected={selected.has(t.threadId) && t.kind === 'thread'} selecting={selected.size > 0} onMenu={rowMenu} />
            </div>
          )
        })}
        {!s.loading && (view === 'outbox' && !search ? !outbox.length : !items.length) && (
          <div className="empty">
            <b>{firstSync ? '正在取回邮件' : title}</b>
            <p>{firstSync ? '第一次同步需要一点时间，邮件会陆续出现。' : hint}</p>
          </div>
        )}
      </div>
      {menu}
    </section>
  )
}
