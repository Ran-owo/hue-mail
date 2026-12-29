import { tr } from '../i18n.ts'
import { Check, X, type LucideIcon } from 'lucide-react'
import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { hue, initials } from '../format.ts'
import { dismiss, useStore } from '../store.ts'

export function IconButton({ icon: Icon, label, keys, onClick, active, disabled, size = 17 }: {
  icon: LucideIcon; label: string; keys?: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  active?: boolean; disabled?: boolean; size?: number
}) {
  return (
    <button type="button" className={`icon-btn${active ? ' active' : ''}`} aria-label={label} data-tip={keys ? `${label}  ${keys}` : label}
      disabled={disabled} onClick={onClick} onMouseDown={(e) => e.preventDefault()}>
      <Icon size={size} strokeWidth={1.7} fill={active && label.includes(tr('星标')) ? 'currentColor' : 'none'} />
    </button>
  )
}

export function Avatar({ name, addr, size = 36 }: { name: string; addr: string; size?: number }) {
  return (
    <span className="avatar" aria-hidden style={{ width: size, height: size, fontSize: size * 0.36, '--h': hue(addr || name) } as React.CSSProperties}>
      {initials(name || addr || '?')}
    </span>
  )
}

export interface MenuItem {
  label: string
  hint?: string
  icon?: LucideIcon
  checked?: boolean
  danger?: boolean
  divider?: boolean
  run: () => void
}

export interface MenuState { x: number; y: number; items: MenuItem[]; footer?: ReactNode; title?: string }

export const MenuClose = createContext<() => void>(() => {})

/** 右键菜单与下拉菜单共用，自动避开窗口边缘，支持方向键。 */
export function Menu({ state, onClose }: { state: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const r = { width: ref.current!.offsetWidth, height: ref.current!.offsetHeight }
    setPos({
      left: Math.max(8, Math.min(state.x, innerWidth - r.width - 8)),
      top: state.y + r.height > innerHeight - 8 ? Math.max(8, innerHeight - r.height - 8) : state.y,
    })
    const previous = document.activeElement as HTMLElement | null
    ref.current!.focus()
    return () => previous?.focus?.()
  }, [state])
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') onClose()
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || (e.target as Element).matches('select')) return
    e.preventDefault()
    const all = [...ref.current!.querySelectorAll<HTMLElement>('[role^=menuitem]')]
    const i = all.indexOf(document.activeElement as HTMLElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + all.length) % all.length]?.focus()
  }
  return createPortal(
    <div className="menu-layer" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }}>
      <div ref={ref} role="menu" tabIndex={-1} className="menu" style={pos ?? { opacity: 0 }}
        onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        {state.title && <div className="menu-title">{state.title}</div>}
        {state.items.map((it, i) => (
          <div key={i}>
            {it.divider && <div className="menu-divider" />}
            <button type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} className={`menu-item${it.danger ? ' danger' : ''}`}
              onClick={() => { onClose(); it.run() }}>
              {it.icon && <it.icon size={15} strokeWidth={1.7} />}
              <span>{it.label}</span>
              {it.hint && <kbd>{it.hint}</kbd>}
              {it.checked && <Check size={15} strokeWidth={2} />}
            </button>
          </div>
        ))}
        <MenuClose value={onClose}>{state.footer}</MenuClose>
      </div>
    </div>, document.body)
}

export function useMenu(): [ReactNode, (at: React.MouseEvent | { x: number; y: number }, menu: Omit<MenuState, 'x' | 'y'>) => void, () => void] {
  const [state, setState] = useState<MenuState | null>(null)
  const close = () => setState(null)
  const open = (at: React.MouseEvent | { x: number; y: number }, menu: Omit<MenuState, 'x' | 'y'>) => {
    if ('x' in at) return setState({ x: at.x, y: at.y, ...menu })
    at.preventDefault()
    if (at.type === 'contextmenu') return setState({ x: at.clientX, y: at.clientY, ...menu })
    const r = at.currentTarget.getBoundingClientRect()
    setState({ x: r.left, y: r.bottom + 6, ...menu })
  }
  return [state && <Menu state={state} onClose={close} />, open, close]
}

export function Dialog({ title, width = 420, onClose, children, bare }: {
  title: string; width?: number; onClose: () => void; children: ReactNode; bare?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  return (
    <dialog ref={ref} className={`dialog${bare ? ' bare' : ''}`} style={{ width }} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }} onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="dialog-inner">
        {!bare && <header><h2>{title}</h2><IconButton icon={X} label={tr('关闭')} onClick={onClose} /></header>}
        {children}
      </div>
    </dialog>
  )
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}><i /></button>
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <span>{t.text}</span>
          {t.action && <button type="button" onClick={() => { dismiss(t.id); t.action!.run() }}>{t.action.label}</button>}
          <button type="button" className="toast-x" aria-label={tr('关闭提示')} onClick={() => dismiss(t.id)}><X size={14} /></button>
        </div>
      ))}
    </div>
  )
}
