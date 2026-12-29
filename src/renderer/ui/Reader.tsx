import {
  Archive, ArchiveRestore, ChevronDown, ChevronUp, Clock, Code, Download, Ellipsis, File as FileIcon, FileArchive, FileImage, FileSpreadsheet, FileText, FolderInput,
  Forward, ImageOff, Mail, Printer, Reply, ReplyAll, Save, ShieldAlert, Star, Trash2, UserPlus,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Attachment, Message } from '../../shared/types.ts'
import { api } from '../api.ts'
import { displayName, fileSize, formatAddress, fullDate, shortDate } from '../format.ts'
import { printDocument, renderMessage, unsubscribeTarget } from '../html.ts'
import { act, compose, openModal, patchSettings, respond, run, senderLabel, step, toast, toggleStar, trashOrDelete, useStore } from '../store.ts'
import { Avatar, IconButton, useMenu } from './controls.tsx'
import { snoozeMenu } from './ThreadList.tsx'
import { useDark } from './theme.ts'

function fileIcon(a: Attachment) {
  if (a.type.startsWith('image/')) return FileImage
  if (/\.(xlsx?|csv)$/i.test(a.name)) return FileSpreadsheet
  if (/\.(zip|rar|7z)$/i.test(a.name)) return FileArchive
  if (/\.(docx?|pdf|txt|pptx?)$/i.test(a.name)) return FileText
  return FileIcon
}

function Attachments({ message }: { message: Message }) {
  const files = message.attachments.filter((a) => !a.inline)
  const [busy, setBusy] = useState<string | null>(null)
  if (!files.length) return null
  const work = (part: string, fn: () => Promise<string | null | void>) => run(async () => {
    setBusy(part)
    try {
      const saved = await fn()
      if (saved) toast('已保存')
    } finally {
      setBusy(null)
    }
  })
  return (
    <div className="files">
      {files.map((a) => {
        const Icon = fileIcon(a)
        return (
          <div key={a.part} className={`file${busy === a.part ? ' busy' : ''}`}>
            <button type="button" className="file-open" title={a.name} onClick={() => work(a.part, () => api.openAttachment(message.id, a.part))}>
              <Icon size={20} strokeWidth={1.5} />
              <span><b>{a.name}</b><small>{busy === a.part ? '正在下载' : fileSize(a.size)}</small></span>
            </button>
            <IconButton icon={Download} size={15} label="另存为" onClick={() => work(a.part, () => api.saveAttachment(message.id, a.part))} />
          </div>
        )
      })}
      {files.length > 1 && <button type="button" className="btn small" disabled={busy !== null} onClick={() => work('*', () => api.saveAllAttachments(message.id))}>全部保存</button>}
    </div>
  )
}

function Body({ message, remote, onRemote }: { message: Message; remote: boolean; onRemote: (has: boolean) => void }) {
  const dark = useDark()
  const [quotes, setQuotes] = useState(false)
  const [height, setHeight] = useState(60)
  const frame = useRef<HTMLIFrameElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const view = useMemo(() => renderMessage(message, { remote, quotes, dark }), [message.id, message.html, message.text, remote, quotes, dark])
  useEffect(() => { onRemote(view.hasRemote) }, [view.hasRemote])
  useEffect(() => () => observer.current?.disconnect(), [])

  const onLoad = () => {
    const doc = frame.current!.contentDocument!
    const measure = () => setHeight(Math.ceil(doc.documentElement.getBoundingClientRect().height) + (doc.documentElement.scrollWidth > doc.documentElement.clientWidth ? 14 : 0))
    observer.current?.disconnect()
    observer.current = new ResizeObserver(measure)
    observer.current.observe(doc.documentElement)
    measure()
    doc.addEventListener('click', (e) => {
      const link = (e.target as Element).closest?.('a[href], area[href]')
      if (!link) return
      e.preventDefault()
      const href = link.getAttribute('href')!
      if (href.startsWith('#')) return
      run(() => openLink(link.textContent ?? '', href))
    })
    // 焦点在正文里时，快捷键仍交给主界面处理
    doc.addEventListener('keydown', (e) => {
      if (!e.ctrlKey || e.key.toLowerCase() !== 'c') window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey }))
    })
  }
  return (
    <>
      {/* 没有 allow-scripts：邮件里的脚本不会执行 */}
      <iframe ref={frame} className="mail-frame" title="邮件正文" sandbox="allow-same-origin" srcDoc={view.srcdoc} style={{ height }} onLoad={onLoad} />
      {view.hasQuote && (
        <button type="button" className="quote-btn" aria-expanded={quotes} onClick={() => setQuotes(!quotes)}>{quotes ? '收起历史邮件' : '显示历史邮件'}</button>
      )}
    </>
  )
}

const hostOf = (s: string) => /^(?:https?:\/\/)?([\w-]+(?:\.[\w-]+)+)/i.exec(s.trim())?.[1].toLowerCase()

/** 链接文字写着一个网址、实际却指向另一个网站，是典型的钓鱼手法 */
async function openLink(text: string, href: string): Promise<void> {
  const shown = hostOf(text)
  const real = hostOf(href)
  if (shown && real && !text.includes('@') && shown.replace(/^www\./, '') !== real.replace(/^www\./, '')) {
    openModal({
      kind: 'confirm', title: '这个链接与显示的网址不一致', body: `显示为 ${shown}，实际会打开 ${real}。请确认你信任这个网站。`, submit: '仍然打开',
      run: () => api.openExternal(href),
    })
    return
  }
  await api.openExternal(href)
}

function MessageCard({ message, expanded, onToggle }: { message: Message; expanded: boolean; onToggle: () => void }) {
  const settings = useStore((s) => s.settings)
  const [details, setDetails] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const [hasRemote, setHasRemote] = useState(false)
  const [error, setError] = useState('')
  const [menu, openMenu] = useMenu()
  const addr = message.from.addr
  const trusted = settings.remoteImages === 'always' || settings.trustedSenders.includes(addr)
  const junk = message.folderRole === 'junk'
  const remote = !junk && (trusted || allowed)

  const load = () => {
    setError('')
    api.loadBody(message.id).catch((e: Error) => setError(e.message))
  }
  useEffect(() => { if (expanded && !message.bodyLoaded) load() }, [expanded, message.id, message.bodyLoaded])

  if (!expanded) {
    return (
      <button type="button" className={`card collapsed${message.seen ? '' : ' unread'}`} onClick={onToggle}>
        <Avatar name={displayName(message.from)} addr={addr} size={32} />
        <b>{senderLabel(message)}</b>
        <span>{message.snippet || '（无正文）'}</span>
        <time>{shortDate(message.date)}</time>
      </button>
    )
  }
  const more = (e: React.MouseEvent) => openMenu(e, {
    items: [
      { label: '回复', icon: Reply, run: () => run(() => respond(message, 'reply')) },
      { label: '全部回复', icon: ReplyAll, run: () => run(() => respond(message, 'replyAll')) },
      { label: '转发', icon: Forward, run: () => run(() => respond(message, 'forward')) },
      { label: '从这封起标为未读', icon: Mail, divider: true, run: () => run(() => api.markMessageUnread(message.id)) },
      { label: '给发件人写信', icon: UserPlus, run: () => run(() => compose({ to: [message.from] })) },
      { label: '打印', icon: Printer, run: () => run(() => api.print(printDocument([message]))) },
      { label: '保存为 .eml', icon: Save, divider: true, run: () => run(async () => { if (await api.saveSource(message.id)) toast('已保存') }) },
      { label: '查看原始邮件', icon: Code, run: () => run(async () => openModal({ kind: 'source', text: await api.source(message.id) })) },
    ],
  })
  const target = message.unsubscribe && unsubscribeTarget(message.unsubscribe)
  const people = [...message.to, ...message.cc]
  return (
    <article className="card">
      <header className="card-head">
        <Avatar name={displayName(message.from)} addr={addr} size={38} />
        <div className="card-who">
          <div><b className="selectable">{displayName(message.from)}</b>{message.from.name && <small className="selectable">{addr}</small>}
            {target && <button type="button" className="link" onClick={() => openModal({
              kind: 'confirm', title: `退订“${displayName(message.from)}”？`, body: target.startsWith('mailto:') ? '会写一封退订邮件，发出后生效。' : `会在浏览器中打开 ${hostOf(target)} 的退订页面。`,
              submit: '继续', run: () => api.openExternal(target),
            })}>退订</button>}
          </div>
          <button type="button" className="card-to" aria-expanded={details} onClick={() => setDetails(!details)}>
            <span>发给 {people.slice(0, 3).map(displayName).join('、') || '未公开的收件人'}{people.length > 3 && ` 等 ${people.length} 人`}</span><ChevronDown size={13} />
          </button>
        </div>
        <time onClick={onToggle}>{fullDate(message.date)}</time>
        <IconButton icon={Reply} label="回复" keys="R" onClick={() => run(() => respond(message, 'reply'))} />
        <IconButton icon={Ellipsis} label="更多" onClick={more} />
      </header>
      {details && (
        <dl className="card-details selectable">
          <dt>发件人</dt><dd>{formatAddress(message.from)}</dd>
          <dt>收件人</dt><dd>{message.to.map(formatAddress).join('，')}</dd>
          {message.cc.length > 0 && <><dt>抄送</dt><dd>{message.cc.map(formatAddress).join('，')}</dd></>}
          {message.bcc.length > 0 && <><dt>密送</dt><dd>{message.bcc.map(formatAddress).join('，')}</dd></>}
          {message.replyTo.length > 0 && message.replyTo[0].addr !== addr && <><dt>回复到</dt><dd>{message.replyTo.map(formatAddress).join('，')}</dd></>}
          <dt>位置</dt><dd>{message.folderName}</dd>
        </dl>
      )}
      {junk && <div className="notice warn"><ShieldAlert size={16} /><span>这封邮件在垃圾邮件中，图片已停用。不要点击可疑链接或填写密码。</span></div>}
      {hasRemote && !remote && !junk && (
        <div className="notice"><ImageOff size={16} /><span>已拦截外部图片，防止发件人得知你何时打开邮件。</span>
          <button type="button" className="link" onClick={() => setAllowed(true)}>显示图片</button>
          <button type="button" className="link" onClick={() => patchSettings({ trustedSenders: [...settings.trustedSenders, addr] })}>总是显示此发件人的图片</button>
        </div>
      )}
      {error ? <div className="notice warn"><span>没能取回正文：{error}</span><button type="button" className="link" onClick={load}>重试</button></div>
        : message.bodyLoaded ? <Body message={message} remote={remote} onRemote={setHasRemote} />
          : <div className="skeleton" aria-label="正在取回正文"><i /><i /><i /></div>}
      <Attachments message={message} />
      {menu}
    </article>
  )
}

export function Reader() {
  const { openId, messages, view, items, selected } = useStore()
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [menu, openMenu] = useMenu()
  const scroller = useRef<HTMLDivElement>(null)
  const last = messages.at(-1)

  useEffect(() => {
    const open = messages.filter((m, i) => !m.seen || i === messages.length - 1).map((m) => m.id)
    setExpanded(new Set(open))
    requestAnimationFrame(() => {
      const first = messages.findIndex((m) => m.id === open[0])
      if (first > 0) scroller.current?.querySelectorAll('.card')[first]?.scrollIntoView({ block: 'start' })
      else scroller.current?.scrollTo(0, 0)
    })
  }, [openId])
  const lastId = last?.id
  useEffect(() => { if (lastId) setExpanded((s) => new Set(s).add(lastId)) }, [lastId])

  if (openId === null || !last) {
    return (
      <main className="reader blank">
        <div className="drag reader-bar" />
        <div className="blank-text">
          {selected.size > 1 ? <b>已选 {selected.size} 个会话</b> : <><b>选择一封邮件阅读</b><p><kbd>J</kbd><kbd>K</kbd> 上下切换　<kbd>C</kbd> 写邮件　<kbd>Ctrl K</kbd> 查找命令</p></>}
        </div>
      </main>
    )
  }
  const ids = [openId]
  const starred = messages.some((m) => m.flagged)
  const index = items.findIndex((t) => t.threadId === openId)
  const restore = view === 'archive' || view === 'junk' || view === 'trash'
  return (
    <main className="reader">
      <div className="drag reader-bar">
        {restore ? <IconButton icon={ArchiveRestore} label={view === 'junk' ? '不是垃圾邮件' : '移到收件箱'} onClick={() => act(ids, { type: 'inbox' })} />
          : <IconButton icon={Archive} label="归档" keys="E" onClick={() => act(ids, { type: 'archive' })} />}
        <IconButton icon={Trash2} label={view === 'trash' ? '永久删除' : '删除'} keys="#" onClick={() => trashOrDelete(ids)} />
        {view !== 'junk' && <IconButton icon={ShieldAlert} label="标记为垃圾邮件" keys="!" onClick={() => act(ids, { type: 'junk' })} />}
        <i className="sep" />
        <IconButton icon={Mail} label="标为未读" keys="U" onClick={() => act(ids, { type: 'unread' })} />
        <IconButton icon={Clock} label="稍后处理" keys="B" onClick={(e) => openMenu(e, snoozeMenu(ids))} />
        <IconButton icon={FolderInput} label="移动到" keys="V" onClick={() => openModal({ kind: 'move', threadIds: ids })} />
        <IconButton icon={Star} label={starred ? '取消星标' : '加星标'} keys="S" active={starred} onClick={() => toggleStar({ threadId: openId, starred })} />
        <i className="sep" />
        <IconButton icon={ChevronUp} label="上一封" keys="K" disabled={index <= 0} onClick={() => step(-1)} />
        <IconButton icon={ChevronDown} label="下一封" keys="J" disabled={index < 0 || index >= items.length - 1} onClick={() => step(1)} />
      </div>
      <div ref={scroller} className="reader-scroll" key={openId}>
        <div className="reader-body">
          <div className="subject">
            <h1 className="selectable">{messages[0].subject || '（无主题）'}</h1>
            <IconButton icon={Printer} label="打印会话" onClick={() => run(async () => api.print(printDocument(await Promise.all(messages.map((m) => api.loadBody(m.id))))))} />
          </div>
          {messages.map((m) => (
            <MessageCard key={m.id} message={m} expanded={expanded.has(m.id)} onToggle={() => setExpanded((s) => {
              const next = new Set(s)
              if (!next.delete(m.id)) next.add(m.id)
              return next
            })} />
          ))}
          <div className="respond">
            <button type="button" className="btn" onClick={() => run(() => respond(last, 'reply'))}><Reply size={15} />回复</button>
            {last.to.length + last.cc.length > 1 && <button type="button" className="btn" onClick={() => run(() => respond(last, 'replyAll'))}><ReplyAll size={15} />全部回复</button>}
            <button type="button" className="btn" onClick={() => run(() => respond(last, 'forward'))}><Forward size={15} />转发</button>
          </div>
        </div>
      </div>
      {menu}
    </main>
  )
}
