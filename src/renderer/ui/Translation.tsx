import { Languages } from 'lucide-react'
import { useState } from 'react'
import { detectLanguage } from '../../shared/languages.ts'
import { api } from '../api.ts'
import { locale, tr } from '../i18n.ts'

type Source = { text: string; messageId: number; toChinese?: boolean } | { revision: number }

export function Translation(source: Source) {
  const [result, setResult] = useState('')
  const [remaining, setRemaining] = useState('')
  const [visible, show] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const web = 'revision' in source
  const target = !web && source.toChinese ? 'zh' : locale
  if (!web && !source.toChinese) {
    const detected = detectLanguage(source.text)
    if (!detected || detected === locale) return null
  }

  async function translate() {
    setBusy(true)
    setError('')
    try {
      const text = remaining || (web ? await api.siteText(source.revision) : source.text)
      let end = Math.min(6000, text.length)
      if (text.length > end) {
        const split = Math.max(text.lastIndexOf('\n', end), text.lastIndexOf(' ', end))
        if (split > 3000) end = split
        else if (/^[\uDC00-\uDFFF]$/.test(text[end])) end--
      }
      const translated = await api.translateText(web ? 0 : source.messageId, target, text.slice(0, end))
      setResult(result ? result + '\n\n' + translated : translated)
      setRemaining(text.slice(end).trimStart())
      show(true)
    } catch (e) {
      const message = (e as Error).message
      setError(locale !== 'zh' && tr(message) === message ? tr('翻译失败，请检查网络和模型设置。') : tr(message))
    } finally { setBusy(false) }
  }

  return <div className="translation">
    <div className="notice">
      <Languages size={17} aria-hidden />
      <span aria-live="polite">{busy ? tr('正在翻译…') : result ? tr('机器翻译') : tr('是否翻译成中文？')}</span>
      {!result && <button type="button" className="link" disabled={busy} onClick={translate}>{tr('翻译')}</button>}
      {result && remaining && <button type="button" className="link" disabled={busy} onClick={translate}>{tr('继续翻译')}</button>}
      {result && <button type="button" className="link" aria-expanded={visible} onClick={() => show(!visible)}>{visible ? tr('显示原文') : tr('显示译文')}</button>}
      {!result && !busy && <small>{tr('点击后将文字发送至模型代理')}</small>}
      {error && <small role="alert">{error}</small>}
    </div>
    {result && visible && <div className="translated-text selectable" lang={target} tabIndex={0}>{result}</div>}
  </div>
}
