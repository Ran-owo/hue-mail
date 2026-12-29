import { useEffect } from 'react'
import {
  act, clearSelection, closeThread, compose, go, openItem, openModal, respond, run, selectAll, step, targetIds, toggleSelect, toggleStar, trashOrDelete,
  undoLast, useStore,
} from '../store.ts'

export const shortcutGroups: { title: string; keys: [string, string][] }[] = [
  { title: '常用', keys: [['C', '写邮件'], ['/', '搜索'], ['Ctrl K', '查找命令'], ['Z', '撤销上一步操作'], ['Ctrl ,', '设置'], ['?', '查看快捷键']] },
  { title: '浏览', keys: [['J', '下一封'], ['K', '上一封'], ['Esc', '返回或取消选择'], ['X', '选中会话'], ['Ctrl A', '全选'], ['G I', '前往收件箱'], ['G S', '前往星标'], ['G T', '前往已发送'], ['G D', '前往草稿'], ['G A', '前往所有邮件']] },
  { title: '处理', keys: [['E', '归档'], ['#', '删除'], ['!', '标记为垃圾邮件'], ['S', '加星标'], ['U', '标为未读'], ['B', '稍后处理'], ['V', '移动到文件夹'], ['R', '回复'], ['A', '全部回复'], ['F', '转发']] },
  { title: '写信', keys: [['Ctrl Enter', '发送'], ['Esc', '保存草稿并关闭']] },
]

const jump = { i: 'inbox', s: 'starred', t: 'sent', d: 'drafts', a: 'all' } as const

export function useShortcuts(): void {
  useEffect(() => {
    let waitingG = 0
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState()
      if (s.modal || !s.accounts.length) return
      const el = document.activeElement as HTMLElement | null
      const typing = !!el && (el.matches('input, textarea, select') || el.isContentEditable)
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (e.ctrlKey && key === 'k') { e.preventDefault(); return openModal({ kind: 'palette' }) }
      if (e.ctrlKey && key === ',') return openModal({ kind: 'settings', tab: 'general' })
      if (typing || e.altKey) return
      if (e.ctrlKey) {
        if (key === 'a') { e.preventDefault(); selectAll() }
        if (key === 'z') undoLast()
        return
      }
      if (key === 'Escape') return s.selected.size ? clearSelection() : closeThread()
      if (key === 'Delete') return trashOrDelete(targetIds())
      if (key === 'ArrowDown' || key === 'ArrowUp') { e.preventDefault(); return step(key === 'ArrowDown' ? 1 : -1) }
      if (!s.settings.shortcuts) return
      if (waitingG && Date.now() - waitingG < 1200 && key in jump) { waitingG = 0; return go(jump[key as keyof typeof jump]) }
      waitingG = 0
      const last = s.messages.at(-1)
      const ids = targetIds()
      const done = () => e.preventDefault()
      switch (key) {
        case 'g': waitingG = Date.now(); break
        case 'c': done(); run(() => compose()); break
        case '/': done(); document.getElementById('search')?.focus(); break
        case '?': openModal({ kind: 'settings', tab: 'shortcuts' }); break
        case 'z': undoLast(); break
        case 'j': step(1); break
        case 'k': step(-1); break
        case 'o': if (s.openId === null && s.items[0]) openItem(s.items[0]); break
        case 'x': if (s.openId !== null) toggleSelect(s.openId); break
        case 'e': act(ids, { type: 'archive' }); break
        case '#': trashOrDelete(ids); break
        case '!': act(ids, { type: 'junk' }); break
        case 'u': act(ids, { type: 'unread' }); break
        case 's': if (s.openId !== null) toggleStar({ threadId: s.openId, starred: s.messages.some((m) => m.flagged) }); break
        case 'b': done(); document.querySelector<HTMLButtonElement>('.selection [aria-label="稍后处理"], .reader-bar [aria-label="稍后处理"]')?.click(); break
        case 'v': done(); if (ids.length) openModal({ kind: 'move', threadIds: ids }); break
        case 'r': done(); if (last) run(() => respond(last, 'reply')); break
        case 'a': done(); if (last) run(() => respond(last, 'replyAll')); break
        case 'f': done(); if (last) run(() => respond(last, 'forward')); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
