import { useSyncExternalStore } from 'react'
import { languages, type Language } from '../shared/languages.ts'
import { translations } from './translations.ts'

export let locale: Language = 'zh'
const key = 'hue.language'

function refresh() {
  const lang = localStorage.getItem(key)
  locale = lang && Object.hasOwn(languages, lang) ? lang as Language : 'zh'
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : locale
}
if (typeof window !== 'undefined') {
  refresh()
  window.addEventListener('storage', e => { if (e.key === key) refresh() })
}

export function setLanguage(lang: Language) {
  localStorage.setItem(key, lang)
  refresh()
  window.dispatchEvent(new Event('languagechange'))
}

function subscribe(notify: () => void) {
  window.addEventListener('languagechange', notify)
  window.addEventListener('storage', notify)
  return () => {
    window.removeEventListener('languagechange', notify)
    window.removeEventListener('storage', notify)
  }
}

export const useLanguage = () => useSyncExternalStore(subscribe, () => locale)
export function tr(text: string): string {
  return locale === 'zh' ? text : translations.get(text)?.[locale] ?? text
}
