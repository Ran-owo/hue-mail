import type { MessageStructureObject } from 'imapflow'
import type { Attachment } from '../shared/types.ts'

export interface BodyPart {
  part: string
  kind: 'html' | 'plain'
  charset: string
  flowed: boolean
  encoding: string
}

export interface Parts {
  bodies: BodyPart[]
  attachments: Attachment[]
}

const extensions: Record<string, string> = {
  'message/rfc822': '.eml', 'text/calendar': '.ics', 'image/png': '.png', 'image/jpeg': '.jpg',
  'image/gif': '.gif', 'application/pdf': '.pdf', 'text/plain': '.txt', 'text/html': '.html',
}

export function readStructure(root: MessageStructureObject | undefined): Parts {
  const out: Parts = { bodies: [], attachments: [] }
  if (!root) return out

  const attach = (node: MessageStructureObject, part: string) => {
    const name = node.dispositionParameters?.filename ?? node.parameters?.name
    const cid = node.id ? node.id.replace(/^<|>$/g, '') : null
    // base64 每 3 字节编码为 4 字符，外加换行
    const size = node.encoding?.toLowerCase() === 'base64' ? Math.floor((node.size ?? 0) * 0.73) : node.size ?? 0
    out.attachments.push({
      part,
      name: name ?? `附件 ${out.attachments.length + 1}${extensions[node.type] ?? ''}`,
      type: node.type,
      size,
      cid,
      inline: cid !== null && node.disposition !== 'attachment' && node.type.startsWith('image/'),
      encoding: node.encoding?.toLowerCase() ?? '',
    })
  }

  const walk = (node: MessageStructureObject, parentType: string) => {
    if (node.childNodes && node.type.startsWith('multipart/')) {
      let children = node.childNodes
      if (node.type === 'multipart/alternative') {
        const hasHtml = (n: MessageStructureObject): boolean =>
          n.type === 'text/html' || (n.type.startsWith('multipart/') && !!n.childNodes?.some(hasHtml))
        if (children.some(hasHtml)) children = children.filter((c) => c.type !== 'text/plain')
      }
      for (const child of children) walk(child, node.type)
      return
    }
    const part = node.part ?? '1'
    const named = node.dispositionParameters?.filename ?? node.parameters?.name
    const isText = node.type === 'text/html' || node.type === 'text/plain'
    if (isText && node.disposition !== 'attachment' && (!named || parentType === 'multipart/alternative')) {
      out.bodies.push({
        part,
        kind: node.type === 'text/html' ? 'html' : 'plain',
        charset: node.parameters?.charset ?? '',
        flowed: node.parameters?.format?.toLowerCase() === 'flowed',
        encoding: node.encoding?.toLowerCase() ?? '',
      })
    } else {
      attach(node, part)
    }
  }
  walk(root, '')
  return out
}

/** 国内系统常漏写或错写字符集，这里先信 UTF-8 校验结果，再按 GB18030 解码。 */
export function decodeText(data: Buffer, charset: string): string {
  const label = charset.trim().toLowerCase()
  const isGb = /^(gb2312|gbk|gb18030|gb_2312-80|x-gbk)$/.test(label)
  if (label && !isGb && !/^(utf-?8|us-ascii|ascii)$/.test(label)) {
    try {
      return new TextDecoder(label).decode(data)
    } catch {
      // 未知字符集名称，走下面的自动判断
    }
  }
  if (!isGb) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(data)
    } catch {
      // 不是合法的 UTF-8
    }
  }
  return new TextDecoder('gb18030').decode(data)
}

export function decodeTransfer(data: Buffer, encoding: string): Buffer {
  if (encoding === 'base64') return Buffer.from(data.toString('latin1'), 'base64')
  if (encoding === 'quoted-printable') {
    const text = data.toString('latin1').replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    return Buffer.from(text, 'latin1')
  }
  return data
}

export function unflow(text: string): string {
  const out: string[] = []
  let open = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.startsWith(' ') ? raw.slice(1) : raw
    const continues = raw.endsWith(' ') && raw !== '-- '
    if (open && !raw.startsWith('>')) out[out.length - 1] += line
    else out.push(line)
    open = continues
  }
  return out.join('\n')
}

const entities: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ldquo: '“', rdquo: '”',
  lsquo: '‘', rsquo: '’', mdash: '—', ndash: '–', hellip: '…', middot: '·', copy: '©', zwnj: '',
}

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => codePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => entities[n.toLowerCase()] ?? m)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function codePoint(n: number): string {
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function makeSnippet(plain: string): string {
  let snippet = ''
  for (const raw of plain.split(/\r\n?|\n/)) {
    const line = raw.replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f]/g, '').replace(/\s+/g, ' ').trim()
    if (!line || line.startsWith('>')) continue
    // 保留行边界来识别回复头。Hue Mail 在没有显示名时只写裸地址。
    if (/^(?:.{0,160}<[^<>\s@]+@[^<>\s@]+>|[^<>\s@]+@[^<>\s@]+) *在.{1,120}?写道 *[:：]/.test(line)
      || /^On .{1,260} wrote *[:：]/i.test(line)) break
    const marker = line.search(/-{2,} *(?:原始邮件|转发的邮件|Original Message|Original|Forwarded message) *-{2,}/i)
    const text = marker === -1 ? line : line.slice(0, marker).trimEnd()
    if (text) snippet += (snippet ? ' ' : '') + text
    if (marker !== -1 || snippet.length >= 200) break
  }
  return snippet.slice(0, 200)
}

const prefix = /^\s*(?:re|fw|fwd|aw|回复|答复|转发|回覆|轉寄)\s*(?:\[\d+\])?\s*[:：]\s*/i

export function baseSubject(subject: string): string {
  let s = subject
  while (prefix.test(s)) s = s.replace(prefix, '')
  return s.trim()
}

export function isReplySubject(subject: string): boolean {
  return prefix.test(subject)
}

export function parseHeaders(raw: Buffer | undefined): Map<string, string> {
  const map = new Map<string, string>()
  if (!raw) return map
  for (const line of raw.toString('utf8').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) map.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim())
  }
  return map
}

export function messageIds(value: string | undefined): string[] {
  return [...new Set(value?.match(/<[^<>\s]+>/g) ?? [])]
}
