import { get } from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import type { PaperLibrary } from './paper-library.ts'
import type { SavePaperPdfInput, SavedPaper } from '../shared/research.ts'
import { httpsUrl } from './paper-search.ts'

const max = 50 * 1024 * 1024
export function publicAddress(address: string) {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast'
}

// Resolve once per hop, validate every result and pin the socket to a checked address.
// No browser cookie jar, institutional credential, or model proxy involved.
async function download(href: string, signal: AbortSignal, redirects = 0): Promise<Buffer | { bytes: Buffer; contentType: string }> {
  const safe = httpsUrl(href)
  if (!safe || redirects > 4) throw Error('PDF 链接无效或跳转次数过多。')
  const url = new URL(safe)
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.'))
    throw Error('仅允许公网 HTTPS 域名。')
  const addresses = await lookup(url.hostname, { all: true, verbatim: false })
  if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
    throw Error('不允许访问本地或保留地址。')
  signal.throwIfAborted()
  const chosen = addresses[0]
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(
      url,
      {
        signal,
        agent: false,
        family: chosen.family,
        servername: url.hostname,
        headers: { Accept: 'application/pdf' },
        lookup: (_host, _options, cb) => cb(null, chosen.address, chosen.family),
      },
      resolve,
    ).on('error', reject)
  })
  const code = response.statusCode ?? 0,
    location = response.headers.location
  if ([301, 302, 303, 307, 308].includes(code) && location) {
    response.destroy()
    return download(new URL(location, url).href, signal, redirects + 1)
  }
  if (code !== 200 || Number(response.headers['content-length']) > max) {
    response.destroy()
    throw Error('无法获取开放 PDF，文件超过 50 MiB 或需要机构权限。')
  }
  const parts: Buffer[] = []
  let n = 0
  for await (const chunk of response) {
    if ((n += chunk.length) > max) throw Error('文件超过 50 MiB。')
    parts.push(chunk)
  }
  return { bytes: Buffer.concat(parts,n), contentType: response.headers['content-type'] ?? '' }
}

export function pdfSaver(library: PaperLibrary, load = download) {
  return async ({ project, title, pdfUrl }: SavePaperPdfInput): Promise<SavedPaper> => {
    if (!httpsUrl(pdfUrl) || typeof title !== 'string' || !title.trim())
      throw Error('请先选择有效的开放论文链接。')
    const signal = AbortSignal.timeout(30000)
    let bytes: Buffer, pdfType = false
    try {
      const result = await load(pdfUrl, signal)
      bytes = Buffer.isBuffer(result) ? result : result.bytes
      pdfType = !Buffer.isBuffer(result) && result.contentType.split(';')[0].trim().toLowerCase() === 'application/pdf'
    } catch {
      throw Error('未能获取开放 PDF，请确认来源、访问权限及文件大小（最多 50 MiB）。')
    }
    if (
      bytes.length > max ||
      !(pdfType || bytes.subarray(0,4).toString('latin1') === '%PDF') ||
      /^\s*</.test(bytes.subarray(0,512).toString('latin1')) ||
      !bytes.subarray(-4096).includes('%%EOF')
    )
      throw Error('返回内容不是完整的 PDF，未保存。')
    let stem = title
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_')
      .trim()
      .replace(/\.pdf$/i, '')
      .slice(0, 125)
      .replace(/[ .]+$/, '')
    if (!stem || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(stem)) stem = '论文_' + stem
    const fileName = await library.add(project, stem + '.pdf', bytes)
    return { savedPath: await library.path(project, fileName), fileName, size: bytes.length }
  }
}
