import DOMPurify from 'dompurify'
import { escapeHtml } from '../core/mime.ts'
import type { Message } from '../shared/types.ts'
import { formatAddress, fullDate } from './format.ts'

const linkPattern = /\b(?:https?:\/\/|www\.)[^\s<>"'，。；、）】》]+|[\w.+-]+@[\w-]+\.[\w.-]*\w/g

function linkify(text: string): string {
  let out = ''
  let last = 0
  for (const m of text.matchAll(linkPattern)) {
    const url = m[0].replace(/[.,;:!?)]+$/, '')
    const href = url.startsWith('http') ? url : url.startsWith('www.') ? `http://${url}` : `mailto:${url}`
    out += `${escapeHtml(text.slice(last, m.index))}<a href="${escapeHtml(href)}">${escapeHtml(url)}</a>`
    last = m.index + url.length
  }
  return out + escapeHtml(text.slice(last))
}

export function textToHtml(text: string): string {
  const out: string[] = []
  let quote: string[] = []
  const flush = () => {
    if (quote.length) out.push(`<blockquote type="cite">${quote.join('<br>')}</blockquote>`)
    quote = []
  }
  for (const line of text.split('\n')) {
    if (line.startsWith('>')) {
      quote.push(linkify(line.replace(/^>\s?/, '')))
      continue
    }
    flush()
    out.push(line.trim() ? `<div>${linkify(line)}</div>` : '<br>')
  }
  flush()
  return out.join('')
}

const messageHtml = (m: Message) => m.html ?? textToHtml(m.text ?? '')

function sanitize(m: Message): HTMLElement {
  const root: HTMLElement = DOMPurify.sanitize(messageHtml(m), {
    WHOLE_DOCUMENT: true, RETURN_DOM: true,
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'dialog'],
    FORBID_ATTR: ['autofocus', 'srcset', 'contenteditable'],
  }) as HTMLElement
  for (const img of root.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? ''
    if (!/^cid:/i.test(src)) continue
    const cid = decodeURIComponent(src.slice(4))
    const att = m.attachments.find((a) => a.cid === cid)
    if (att) img.setAttribute('src', `hue-part://m/${m.id}/${att.part}`)
  }
  return root
}

const quoteMarkers = '.hue-quote, .gmail_quote, blockquote[type="cite"], #divRplyFwdMsg, #appendonsend, .moz-cite-prefix, #isReplyContent, #mail-editor-reference-message-container'
const originalLine = /^\s*-{3,}\s*(原始邮件|Original( Message)?|转发的?邮件|Forwarded message)\s*-{3,}/i

/** 找到引用的历史邮件，隐藏它以及它之后的全部内容。 */
function foldQuote(body: HTMLElement): boolean {
  let marker: Element | null = body.querySelector(quoteMarkers)
  if (!marker) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    while (!marker && walker.nextNode()) {
      if (originalLine.test(walker.currentNode.nodeValue!)) marker = walker.currentNode.parentElement
    }
  }
  if (!marker || marker === body) return false
  const range = document.createRange()
  range.setStartAfter(marker)
  range.setEnd(body, body.childNodes.length)
  // 引用后面还有回复内容（逐段回复），不折叠
  const wraps = marker.matches('.hue-quote, .gmail_quote, blockquote')
  if (wraps && range.toString().trim()) return false
  range.setStart(body, 0)
  range.setEndBefore(marker)
  if (!range.toString().trim() && !range.cloneContents().querySelector('img')) return false
  range.setStartBefore(marker)
  range.setEnd(body, body.childNodes.length)
  range.deleteContents()
  return true
}

/** 邮件在独立 iframe 中显示，需要把界面字体一并带进去。 */
let fontCache: string | null = null
function fontFaces(): string {
  fontCache ??= [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]
    .filter((r) => r instanceof CSSFontFaceRule)
    .map((r) => r.cssText.replace(/url\("([^"]+)"\)/g, (_, u: string) => `url("${new URL(u, sheet.href ?? location.href).href}")`))).join('\n')
  return fontCache
}

export interface Rendered {
  srcdoc: string
  hasRemote: boolean
  hasQuote: boolean
  /** 邮件自带配色，深色模式下保留白底 */
  styled: boolean
}

export function renderMessage(m: Message, opts: { remote: boolean; quotes: boolean; dark: boolean }): Rendered {
  const raw = messageHtml(m)
  const root = sanitize(m)
  const body = root.querySelector('body')!
  const hasRemote = /(?:src|background)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i.test(raw)
  const styled = m.html !== null && /bgcolor|background|<style|[^-]color\s*[:=]/i.test(m.html)
  const probe = body.cloneNode(true) as HTMLElement
  const hasQuote = foldQuote(probe)
  if (hasQuote && !opts.quotes) body.replaceChildren(...probe.childNodes)

  const dark = opts.dark && !styled
  const img = opts.remote ? 'data: hue-part: http: https:' : 'data: hue-part:'
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${img}; font-src app: data:`
  const css = `${fontFaces()}
    :root { color-scheme: ${dark ? 'dark' : 'light'}; }
    html, body { height: auto !important; min-height: 0 !important; }
    html { overflow-x: auto; overflow-y: hidden; }
    body { margin: 0; padding: ${opts.dark && styled ? '16px' : '1px 0'}; font: 14.5px/1.72 'Noto Sans SC Variable', 'Microsoft YaHei', sans-serif;
      color: ${dark ? '#e8f0ff' : '#172640'}; ${opts.dark && styled ? 'background: #fff;' : ''} overflow-wrap: anywhere; }
    a { color: ${dark ? '#9ac5ff' : '#205de2'}; }
    img { max-width: 100%; height: auto; }
    table { max-width: 100%; }
    pre { white-space: pre-wrap; }
    blockquote[type="cite"], .hue-quote blockquote { margin: 8px 0; padding: 0 0 0 14px; border-left: 2px solid ${dark ? '#475c7e' : '#cfdaef'}; color: ${dark ? '#adbfe0' : '#516482'}; }`
  const head = root.querySelector('head')!
  const meta = document.createElement('meta')
  meta.setAttribute('http-equiv', 'Content-Security-Policy')
  meta.setAttribute('content', csp)
  const style = document.createElement('style')
  style.textContent = css
  head.prepend(meta, style)
  return { srcdoc: `<!doctype html>${root.outerHTML}`, hasRemote, hasQuote, styled }
}

export function renderQuote(html: string, dark: boolean): string {
  return renderMessage({ html, text: '', attachments: [], id: 0 } as unknown as Message, { remote: false, quotes: true, dark }).srcdoc
}

export function buildQuote(m: Message, kind: 'reply' | 'forward'): string {
  const root = sanitize(m)
  root.querySelectorAll('style').forEach((s) => s.remove())
  const inner = root.querySelector('body')!.innerHTML
  if (kind === 'reply') {
    const who = escapeHtml(formatAddress(m.from))
    return `<div class="hue-quote"><br><div style="color:#697b96">${who} 在 ${fullDate(m.date)} 写道：</div>`
      + `<blockquote type="cite" style="margin:8px 0;padding:0 0 0 14px;border-left:2px solid #cfdaef">${inner}</blockquote></div>`
  }
  const row = (k: string, v: string) => (v ? `<div>${k}：${escapeHtml(v)}</div>` : '')
  return `<div class="hue-quote"><br><div style="color:#697b96">---------- 转发的邮件 ----------</div>`
    + `<div style="color:#697b96">${row('发件人', formatAddress(m.from))}${row('时间', fullDate(m.date))}${row('主题', m.subject)}`
    + `${row('收件人', m.to.map(formatAddress).join('，'))}${row('抄送', m.cc.map(formatAddress).join('，'))}</div><br>${inner}</div>`
}

export function printDocument(messages: Message[]): string {
  const parts = messages.map((m) => {
    const root = sanitize(m)
    return `<section><p><b>${escapeHtml(formatAddress(m.from))}</b><br>${escapeHtml(fullDate(m.date))}<br>收件人：${escapeHtml(m.to.map(formatAddress).join('，'))}</p>${root.querySelector('body')!.innerHTML}</section>`
  })
  return `<!doctype html><meta charset="utf-8"><style>body{font:13px/1.7 'Microsoft YaHei',sans-serif;margin:24px}h1{font-size:20px}
    section{border-top:1px solid #ccc;padding:12px 0}img{max-width:100%}</style><h1>${escapeHtml(messages[0].subject || '（无主题）')}</h1>${parts.join('')}`
}

export function unsubscribeTarget(header: string): string | null {
  const links = [...header.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
  return links.find((l) => /^https?:/i.test(l)) ?? links.find((l) => /^mailto:/i.test(l)) ?? null
}
