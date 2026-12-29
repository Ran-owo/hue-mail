import { tr } from '../i18n.ts'
import { Folder, FolderPlus, Moon, RefreshCw, Search, Settings as Gear, SquarePen, Sun, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { View } from '../../shared/types.ts'
import { api } from '../api.ts'
import { act, closeModal, compose, go, openModal, patchSettings, run, setSearch, useStore, viewNames, type Modal } from '../store.ts'
import { Dialog } from './controls.tsx'
import { LoginForm } from './Login.tsx'
import { Research } from './Research.tsx'
import { Settings } from './Settings.tsx'
import { askNewFolder, viewIcons } from './Sidebar.tsx'
import { useDark } from './theme.ts'

interface Command { label: string; hint?: string; icon: LucideIcon; run: () => void }

function Picker({ title, placeholder, commands, fallback }: {
  title: string; placeholder: string; commands: Command[]; fallback?: (query: string) => Command[]
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...commands.filter((c) => c.label.toLowerCase().includes(q)), ...(q && fallback ? fallback(query.trim()) : [])]
  }, [query, commands])
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }) }, [index])
  const pick = (c: Command | undefined) => { if (c) { closeModal(); c.run() } }
  return (
    <Dialog title={title} width={560} bare onClose={closeModal}>
      <div className="palette">
        <label><Search size={17} strokeWidth={1.7} />
          <input autoFocus value={query} placeholder={placeholder} spellCheck={false} onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(Math.min(shown.length - 1, index + 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(Math.max(0, index - 1)) }
              if (e.key === 'Enter') { e.preventDefault(); pick(shown[index]) }
            }} />
        </label>
        <div ref={list} role="listbox">
          {shown.map((c, i) => (
            <button key={c.label} type="button" role="option" aria-selected={i === index} onMouseMove={() => setIndex(i)} onClick={() => pick(c)}>
              <c.icon size={16} strokeWidth={1.7} /><span>{c.label}</span>{c.hint && <kbd>{c.hint}</kbd>}
            </button>
          ))}
          {!shown.length && <p>{tr('没有匹配的结果')}</p>}
        </div>
      </div>
    </Dialog>
  )
}

function Palette() {
  const { folders, accountId } = useStore()
  const dark = useDark()
  const commands: Command[] = [
    { label: tr('写邮件'), hint: 'C', icon: SquarePen, run: () => run(() => compose()) },
    ...Object.entries(viewNames).map(([v, name]) => ({ label: tr('前往') + ' ' + tr(name), icon: viewIcons[v], run: () => go(v as View) })),
    ...folders.filter((f) => f.role === null).map((f) => ({ label: `前往 ${f.name}`, icon: Folder, run: () => go(`folder:${f.id}`) })),
    { label: tr('科研箱'), icon: Folder, run: () => openModal({ kind: 'research' }) },
    { label: tr('立即同步'), icon: RefreshCw, run: () => run(() => api.sync(accountId)) },
    { label: tr('新建文件夹'), icon: FolderPlus, run: () => askNewFolder(accountId) },
    { label: dark ? tr('切换到白天模式') : tr('切换到夜晚模式'), icon: dark ? Sun : Moon, run: () => patchSettings({ theme: dark ? 'light' : 'dark' }) },
    { label: tr('设置'), hint: 'Ctrl ,', icon: Gear, run: () => openModal({ kind: 'settings', tab: 'general' }) },
    { label: tr('规则'), icon: Gear, run: () => openModal({ kind: 'settings', tab: 'rules' }) },
    { label: tr('快捷键'), hint: '?', icon: Gear, run: () => openModal({ kind: 'settings', tab: 'shortcuts' }) },
  ]
  return <Picker title={tr('查找命令')} placeholder={tr('输入命令，或搜索邮件')} commands={commands} fallback={(q) => [{ label: `搜索邮件：${q}`, icon: Search, run: () => setSearch(q) }]} />
}

function MoveTo({ threadIds }: { threadIds: number[] }) {
  const { folders, view, accountId } = useStore()
  const commands: Command[] = [
    { label: tr('收件箱'), icon: viewIcons.inbox, run: () => act(threadIds, { type: 'inbox' }) },
    ...folders.filter((f) => f.role === null && view !== `folder:${f.id}`).map((f) => ({ label: f.name, icon: Folder, run: () => act(threadIds, { type: 'move', folderId: f.id }) })),
  ]
  const create = (q: string): Command[] => (folders.some((f) => f.name === q) ? [] : [{
    label: `新建“${q}”并移动`, icon: FolderPlus,
    run: () => run(async () => {
      await api.createFolder(accountId, q)
      const f = (await api.folders(accountId)).find((x) => x.name === q)
      if (f) act(threadIds, { type: 'move', folderId: f.id })
    }),
  }])
  return <Picker title={tr('移动到')} placeholder={tr('移动到哪个文件夹')} commands={commands} fallback={create} />
}

function Prompt({ modal }: { modal: Extract<Modal, { kind: 'prompt' }> }) {
  const [value, setValue] = useState(modal.value)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={modal.title} onClose={closeModal}>
      <form onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        modal.run(value.trim()).then(closeModal, (err: Error) => { setError(err.message); setBusy(false) })
      }}>
        <input autoFocus className="field-input" aria-label={modal.title} value={value} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="actions"><button type="button" className="btn" onClick={closeModal}>{tr('取消')}</button><button type="submit" className="btn primary" disabled={!value.trim() || busy}>{modal.submit}</button></div>
      </form>
    </Dialog>
  )
}

function Confirm({ modal }: { modal: Extract<Modal, { kind: 'confirm' }> }) {
  return (
    <Dialog title={modal.title} onClose={closeModal}>
      <p className="dialog-text">{modal.body}</p>
      <div className="actions"><button type="button" className="btn" autoFocus onClick={closeModal}>{tr('取消')}</button>
        <button type="button" className="btn primary" onClick={() => { closeModal(); run(async () => modal.run()) }}>{modal.submit}</button></div>
    </Dialog>
  )
}

export function Modals() {
  const modal = useStore((s) => s.modal)
  if (!modal) return null
  switch (modal.kind) {
    case 'research': return <Research modal={modal} />
    case 'settings': return <Settings tab={modal.tab} />
    case 'palette': return <Palette />
    case 'move': return <MoveTo threadIds={modal.threadIds} />
    case 'prompt': return <Prompt key={modal.title} modal={modal} />
    case 'confirm': return <Confirm modal={modal} />
    case 'source': return <Dialog title={tr('原始邮件')} width={820} onClose={closeModal}><pre className="source selectable">{modal.text}</pre></Dialog>
    case 'addAccount': return <Dialog title={tr('添加账户')} onClose={closeModal}><LoginForm onDone={closeModal} /></Dialog>
  }
}
