import type { Action, ThreadItem, View } from '../../shared/types.ts'
import { api } from '../api.ts'
import { act, run, trashOrDelete, useStore } from '../store.ts'

const targets: Partial<Record<View, Action>> = {
  inbox: { type: 'inbox' }, archive: { type: 'archive' }, trash: { type: 'trash' }, junk: { type: 'junk' }, starred: { type: 'star' },
}

export function dropAction(view: View): Action | undefined {
  return view.startsWith('folder:') ? { type: 'move', folderId: Number(view.slice(7)) } : targets[view]
}

// 捕获指针，经过正文 iframe 或离开窗口后仍能收到松手事件。
export function startThreadDrag(start: React.PointerEvent, item: ThreadItem, dragged: React.RefObject<boolean>) {
  dragged.current = false
  const target = start.target as Element
  if (item.kind === 'draft' || !start.isPrimary || start.button !== 0 || start.pointerType === 'touch' ||
    target.closest('.row-star, .row-actions')) return

  const { pointerId, clientX, clientY } = start
  const source = target.closest<HTMLElement>('.row-check') ?? start.currentTarget as HTMLElement
  source.setPointerCapture(pointerId)
  const controller = new AbortController()
  const { signal } = controller
  const { selected } = useStore.getState()
  const ids = selected.has(item.threadId) ? [...selected] : [item.threadId]
  let hint: HTMLDivElement | undefined
  let folder: HTMLElement | null = null

  function cancel() {
    controller.abort()
    folder?.classList.remove('over')
    hint?.remove()
  }

  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return
    const { clientX: x, clientY: y } = e
    const dx = x - clientX, dy = y - clientY
    if (!hint && Math.hypot(dx, dy) < 8) return
    if (!hint) {
      dragged.current = true
      hint = document.createElement('div')
      hint.className = 'thread-drag'
      hint.setAttribute('aria-hidden', 'true')
      document.body.append(hint)
    }
    const hit = document.elementFromPoint(x, y)
    const next = hit?.closest<HTMLElement>('[data-drop-view]') ?? null
    if (folder !== next) {
      folder?.classList.remove('over')
      folder = next
      folder?.classList.add('over')
    }
    const outside = x < 0 || x >= innerWidth || y < 0 || y >= innerHeight
    const detach = ids.length === 1 && (outside || hit?.closest('.reader') ||
      (hit?.closest('.list') && dx >= 36 && dx > Math.abs(dy)))
    if (e.type === 'pointerup') {
      const action = folder && dropAction(folder.dataset.dropView as View)
      if (action?.type === 'trash') trashOrDelete(ids)
      else if (action) act(ids, action)
      else if (detach) run(() => api.openReader(item.threadId, true))
      return
    }
    const label = folder ? '松开放到「' + folder.title + '」' : detach ? '松开在新窗口打开'
      : ids.length === 1 ? '向右拖出邮件' : ids.length + ' 个会话'
    if (hint.textContent !== label) hint.textContent = label
    hint.style.transform = `translate3d(${Math.max(6, Math.min(x + 14, innerWidth - 208))}px, ${Math.max(6, Math.min(y + 16, innerHeight - 52))}px, 0)`
  }

  source.addEventListener('pointermove', move, { signal })
  source.addEventListener('pointerup', (event) => {
    if (event.pointerId !== pointerId) return
    move(event)
    cancel()
  }, { signal })
  document.addEventListener('lostpointercapture', (e) => { if (e.pointerId === pointerId) cancel() }, { capture: true, signal })
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    cancel()
  }, { capture: true, signal })
}
