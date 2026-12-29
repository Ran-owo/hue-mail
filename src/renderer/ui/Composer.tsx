import { tr } from '../i18n.ts'
import { BookOpen, ChevronDown, Clock, Ellipsis, LayoutTemplate, Maximize2, Minimize2, Minus, Paperclip, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Address, Draft, DraftAttachment } from '../../shared/types.ts'
import { api } from '../api.ts'
import { displayName, fileSize, formatAddress, futureDate, laterPresets, parseAddresses, validAddress } from '../format.ts'
import { renderQuote } from '../html.ts'
import { closeComposer, fail, openModal, run, send, setComposerMode, toast, useStore, type ComposerState } from '../store.ts'
import { Avatar, IconButton, useMenu } from './controls.tsx'
import { DateTimeForm } from './DateTimeForm.tsx'
import { EditorArea, Toolbar, useMailEditor } from './Editor.tsx'
import { useDark } from './theme.ts'

/** 腾讯企业邮 SMTP 公布的单封上限为 70 MB，附件经 base64 编码后会增大约 37% */
const MAX_ATTACHMENTS = 50 * 1024 * 1024

function Recipients({ label, value, accountId, onChange, autoFocus, children }: {
  label: string; value: Address[]; accountId: number; onChange: (v: Address[]) => void; autoFocus?: boolean; children?: React.ReactNode
}) {
  const [text, setText] = useState('')
  const [options, setOptions] = useState<Address[]>([])
  const [index, setIndex] = useState(0)
  const seq = useRef(0)
  const id = useId()
  const add = (list: Address[]) => {
    const seen = new Set(value.map((a) => a.addr.toLowerCase()))
    onChange([...value, ...list.filter((a) => !seen.has(a.addr.toLowerCase()) && !!seen.add(a.addr.toLowerCase()))])
    setText('')
    setOptions([])
    seq.current++
  }
  const type = (v: string) => {
    if (/[,;，；、\n]/.test(v)) return add(parseAddresses(v))
    setText(v)
    const n = ++seq.current
    if (!v.trim()) return setOptions([])
    api.contacts(accountId, v).then((list) => {
      if (n !== seq.current) return
      setOptions(list.filter((a) => !value.some((x) => x.addr === a.addr)))
      setIndex(0)
    }, fail)
  }
  return (
    <div className="recipients">
      <label htmlFor={id}>{label}</label>
      <div className="recipient-box">
        {value.map((a, i) => (
          <span key={a.addr} className={`pill${validAddress(a.addr) ? '' : ' bad'}`} title={validAddress(a.addr) ? formatAddress(a) : tr('地址格式不正确')}>
            {displayName(a)}<button type="button" tabIndex={-1} aria-label={`${tr('移除')} ${displayName(a)}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><X size={12} /></button>
          </span>
        ))}
        <input id={id} value={text} autoFocus={autoFocus} spellCheck={false} autoComplete="off" role="combobox" aria-expanded={options.length > 0} aria-controls={`${id}-list`}
          onChange={(e) => type(e.target.value)}
          onBlur={() => { if (text.trim()) add(parseAddresses(text)); setOptions([]) }}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text')
            if (/[,;，；\n<]/.test(t)) { e.preventDefault(); add(parseAddresses(t)) }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
            else if (options.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              setIndex((index + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
            } else if ((e.key === 'Enter' && !e.ctrlKey || e.key === 'Tab') && text.trim()) {
              e.preventDefault()
              add(options.length ? [options[index]] : parseAddresses(text))
            } else if (e.key === 'Escape' && options.length) { e.stopPropagation(); setOptions([]) }
          }} />
        {options.length > 0 && (
          <div className="suggest" role="listbox" id={`${id}-list`}>
            {options.map((a, i) => (
              <div key={a.addr} role="option" aria-selected={i === index} onMouseDown={(e) => { e.preventDefault(); add([a]) }} onMouseEnter={() => setIndex(i)}>
                <Avatar name={a.name} addr={a.addr} size={28} /><span><b>{displayName(a)}</b><small>{a.addr}</small></span>
              </div>
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

function Quote({ html }: { html: string }) {
  const dark = useDark()
  const [height, setHeight] = useState(80)
  return <iframe className="quote-frame" title={tr('引用的邮件')} sandbox="allow-same-origin" srcDoc={renderQuote(html, dark)} style={{ height }}
    onLoad={(e) => setHeight(e.currentTarget.contentDocument!.documentElement.scrollHeight + 12)} />
}

export function Composer({ state }: { state: ComposerState }) {
  const { mode } = state
  const [draft, setDraft] = useState<Draft>(state.draft)
  const [showCc, setShowCc] = useState(draft.cc.length > 0 || draft.bcc.length > 0)
  const [showQuote, setShowQuote] = useState(false)
  const [saved, setSaved] = useState('')
  const [dropping, setDropping] = useState(false)
  const [busy, setBusy] = useState(false)
  const [menu, openMenu] = useMenu()
  const accounts = useStore((s) => s.accounts)
  const current = useRef(draft)
  const dirty = useRef(false)
  const timer = useRef(0)

  const save = async () => {
    window.clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    await api.saveDraft(current.current)
    setSaved(tr('草稿已保存'))
  }
  const patch = (p: Partial<Draft>) => {
    current.current = { ...current.current, ...p }
    dirty.current = true
    setDraft(current.current)
    setSaved('')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => run(save), 1200)
  }
  const editor = useMailEditor(state.draft.html, (html) => patch({ html }), tr('写点什么…'))
  useEffect(() => {
    if (draft.to.length) editor.commands.focus('start')
    const flush = () => { if (dirty.current) void api.saveDraft(current.current) }
    window.addEventListener('beforeunload', flush)
    return () => { window.removeEventListener('beforeunload', flush); window.clearTimeout(timer.current) }
  }, [])

  const addFiles = (files: DraftAttachment[]) => {
    if (!files.length) return
    const attachments = [...current.current.attachments, ...files]
    patch({ attachments })
    if (attachments.reduce((n, a) => n + a.size, 0) > MAX_ATTACHMENTS) toast(tr('附件总大小超过 50 MB，服务器可能会拒收。'), { tone: 'error' })
  }
  const close = () => run(async () => {
    await save()
    closeComposer(draft.id)
  })
  const discard = () => {
    const go = async () => {
      window.clearTimeout(timer.current)
      dirty.current = false
      await api.deleteDraft(draft.id)
      closeComposer(draft.id)
    }
    const empty = !editor.getText().trim() && !draft.subject && !draft.attachments.length
    if (empty) run(go)
    else openModal({ kind: 'confirm', title: tr('丢弃这封草稿？'), body: tr('丢弃后无法恢复。'), submit: tr('丢弃'), run: go })
  }

  const submit = (sendAt: number | null) => {
    if (busy) return
    const d = current.current
    const all = [...d.to, ...d.cc, ...d.bcc]
    if (!all.length) return fail(new Error(tr('请至少填写一位收件人')))
    const bad = all.find((a) => !validAddress(a.addr))
    if (bad) return fail(new Error(`${tr('地址格式不正确')} · ${bad.addr}`))
    const deliver = () => run(async () => {
      setBusy(true)
      window.clearTimeout(timer.current)
      dirty.current = false
      try { await send(d, sendAt) } finally { setBusy(false) }
    })
    const mentions = /附件|附上|见附|attach/i.test(editor.getText()) && !d.attachments.length
    if (!d.subject.trim() || mentions) {
      openModal({
        kind: 'confirm', title: mentions ? tr('忘记添加附件了吗？') : tr('不写主题就发送？'), body: mentions ? tr('正文提到了附件，但这封邮件没有附件。') : tr('收件人可能会忽略没有主题的邮件。'),
        submit: tr('仍然发送'), run: deliver,
      })
    } else deliver()
  }

  const title = draft.subject || (draft.inReplyTo ? tr('回复') : tr('新邮件'))
  if (mode === 'minimized') {
    return (
      <div className="composer minimized">
        <button type="button" onClick={() => setComposerMode(draft.id, 'normal')}>{title}</button>
        <IconButton icon={X} size={15} label={tr('保存并关闭')} onClick={close} />
      </div>
    )
  }
  return (
    <section className={`composer ${mode}${dropping ? ' dropping' : ''}`} role="dialog" aria-label={title}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); submit(null) }
        if (e.key === 'Escape') close()
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false) }}
      onDropCapture={(e) => {
        setDropping(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        const paths = [...e.dataTransfer.files].map((f) => window.hue.pathForFile(f))
        run(async () => addFiles(await api.attachPaths(draft.id, paths)))
      }}>
      <header onDoubleClick={() => setComposerMode(draft.id, mode === 'full' ? 'normal' : 'full')}>
        <b>{title}</b><small>{saved}</small>
        <IconButton icon={Minus} size={15} label={tr('最小化')} onClick={() => setComposerMode(draft.id, 'minimized')} />
        <IconButton icon={mode === 'full' ? Minimize2 : Maximize2} size={14} label={mode === 'full' ? tr('还原') : tr('展开')} onClick={() => setComposerMode(draft.id, mode === 'full' ? 'normal' : 'full')} />
        <IconButton icon={X} size={16} label={tr('保存并关闭')} keys="Esc" onClick={close} />
      </header>
      {accounts.length > 1 && !draft.inReplyTo && (
        <div className="recipients"><label htmlFor={`from-${draft.id}`}>{tr('发件人')}</label>
          <select id={`from-${draft.id}`} value={draft.accountId} onChange={(e) => patch({ accountId: Number(e.target.value) })}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.email})</option>)}
          </select>
        </div>
      )}
      <Recipients label={tr('收件人')} value={draft.to} accountId={draft.accountId} onChange={(to) => patch({ to })} autoFocus={!draft.to.length}>
        {!showCc && <button type="button" className="link muted" onClick={() => setShowCc(true)}>{tr('抄送/密送')}</button>}
      </Recipients>
      {showCc && <Recipients label={tr('抄送')} value={draft.cc} accountId={draft.accountId} onChange={(cc) => patch({ cc })} />}
      {showCc && <Recipients label={tr('密送')} value={draft.bcc} accountId={draft.accountId} onChange={(bcc) => patch({ bcc })} />}
      <div className="recipients"><label htmlFor={`subject-${draft.id}`}>{tr('主题')}</label>
        <input id={`subject-${draft.id}`} className="subject-input" value={draft.subject} onChange={(e) => patch({ subject: e.target.value })} />
      </div>
      <div className="composer-body" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); editor.commands.focus('end') } }}>
        <EditorArea editor={editor} />
        {draft.quote && (
          <div className="quote-box">
            <button type="button" className="quote-btn" aria-expanded={showQuote} onClick={() => setShowQuote(!showQuote)}>{showQuote ? tr('收起引用') : tr('显示引用')}</button>
            {showQuote && <button type="button" className="quote-btn" onClick={() => patch({ quote: '' })}>{tr('移除引用')}</button>}
            {showQuote && <Quote html={draft.quote} />}
          </div>
        )}
        {draft.attachments.length > 0 && (
          <div className="files">
            {draft.attachments.map((a) => (
              <div key={a.id} className="file"><span className="file-open"><Paperclip size={16} strokeWidth={1.6} /><span><b>{a.name}</b><small>{fileSize(a.size)}</small></span></span>
                <IconButton icon={X} size={14} label={tr('移除')} onClick={() => patch({ attachments: draft.attachments.filter((x) => x.id !== a.id) })} />
              </div>
            ))}
          </div>
        )}
      </div>
      <Toolbar editor={editor} />
      <footer>
        <div className="send">
          <button type="button" className="btn primary" disabled={busy} data-tip="Ctrl Enter" onClick={() => submit(null)}>{tr('发送')}</button>
          <button type="button" className="btn primary caret" aria-label={tr('定时发送')} disabled={busy} onClick={(e) => openMenu(e, {
            title: tr('定时发送'),
            items: laterPresets('send').map((p) => ({ label: p.label, icon: Clock, hint: futureDate(p.at).replace(/^明天 /, ''), run: () => submit(p.at) })),
            footer: <><DateTimeForm submit={tr('安排')} onPick={submit} /><p className="menu-note">{tr('到时间需要电脑开机、联网，且 Hue Mail 在运行。')}</p></>,
          })}><ChevronDown size={15} /></button>
        </div>
        <IconButton icon={BookOpen} label={tr('从科研箱添加')} onClick={() => openModal({
          kind: 'research', draftId: draft.id, onFiles: addFiles,
          onBundle: (res) => {
            addFiles([res.attachment])
            editor.chain().focus().insertContent(res.manifestHtml).run()
          },
        })} />
        <IconButton icon={Paperclip} label={tr('添加附件')} onClick={() => run(async () => addFiles(await api.pickFiles(draft.id)))} />
        <IconButton icon={LayoutTemplate} label={tr('模板')} onClick={(e) => {
          const at = { x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().top }
          run(async () => {
            const list = await api.templates()
            openMenu(at, {
              title: tr('模板'),
              items: [
                ...list.map((t) => ({ label: t.name, run: () => { editor.chain().focus().insertContent(t.html).run() } })),
                {
                  label: tr('把当前正文存为模板…'), divider: list.length > 0,
                  run: () => openModal({ kind: 'prompt', title: tr('模板名称'), value: draft.subject, submit: tr('保存'), run: async (name) => { await api.saveTemplate({ id: 0, name, html: editor.getHTML() }); toast(tr('模板已保存')) } }),
                },
              ],
            })
          })
        }} />
        <IconButton icon={Ellipsis} label={tr('更多选项')} onClick={(e) => openMenu(e, { items: [{ label: tr('请求已读回执'), checked: draft.receipt, run: () => patch({ receipt: !draft.receipt }) }] })} />
        <span className="spacer" />
        <IconButton icon={Trash2} label={tr('丢弃草稿')} onClick={discard} />
      </footer>
      {dropping && <div className="drop-hint">{tr('松开即可添加为附件')}</div>}
      {menu}
    </section>
  )
}

