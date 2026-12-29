import { tr, locale } from './i18n.ts'
import type { Address } from '../shared/types.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const pad = (n: number) => String(n).padStart(2, '0')
const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0)
export const clock = (t: number) => `${new Date(t).getHours()}:${pad(new Date(t).getMinutes())}`

/** 以当地日历日计算相差天数，过去为正 */
const daysAgo = (t: number, now: number) => Math.round((startOfDay(now) - startOfDay(t)) / DAY)

export function shortDate(t: number, now = Date.now()): string {
  const d = new Date(t)
  if (locale !== 'zh') return daysAgo(t, now) === 0 ? clock(t) : d.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  const n = daysAgo(t, now)
  if (n === 0) return clock(t)
  if (n === 1) return tr('昨天')
  if (n > 1 && n < 7) return week[d.getDay()]
  if (d.getFullYear() === new Date(now).getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

export function fullDate(t: number, now = Date.now()): string {
  const d = new Date(t)
  if (locale !== 'zh') return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}年`
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${week[d.getDay()]} ${clock(t)}`
}

export function futureDate(t: number, now = Date.now()): string {
  const n = -daysAgo(t, now)
  if (n === 0) return `${tr('今天')} ${clock(t)}`
  if (n === 1) return `${tr('明天')} ${clock(t)}`
  return fullDate(t, now)
}

export function dateGroup(t: number, now = Date.now()): string {
  const n = daysAgo(t, now)
  if (n <= 0) return tr('今天')
  if (n === 1) return tr('昨天')
  if (n < 7) return tr('过去 7 天')
  const d = new Date(t)
  const same = d.getFullYear() === new Date(now).getFullYear()
  if (locale !== 'zh') return d.toLocaleDateString(locale, same ? { month: 'long' } : { year: 'numeric' })
  return same ? `${d.getMonth() + 1}月` : `${d.getFullYear()}年`
}

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export const displayName = (a: Address) => a.name || a.addr
export const formatAddress = (a: Address) => (a.name && a.name !== a.addr ? `${a.name} <${a.addr}>` : a.addr)

export function initials(name: string): string {
  const clean = name.replace(/[（(<\[].*$/, '').replace(/["'“”]/g, '').trim() || name
  const han = clean.match(/\p{Script=Han}+/u)?.[0]
  if (han) {
    const surname = /^(.{1,2})(老师|教授|主任|院长|同学)$/.exec(han)?.[1]
    if (surname) return surname
    // 人名取后两字，机构名取前两字
    const org = han.length > 3 || /[处部院系馆室科所社团会办]$/.test(han)
    return org ? han.slice(0, 2) : han.slice(-2)
  }
  return (clean.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase()
}

export function hue(seed: string): number {
  let h = 0
  for (const c of seed) h = (h * 31 + c.codePointAt(0)!) % 360
  return h
}

const at = (days: number, hour: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.setHours(hour, 0, 0, 0)
}

export interface Preset { label: string; at: number }

export function laterPresets(purpose: 'snooze' | 'send'): Preset[] {
  const now = new Date()
  const out: Preset[] = []
  const toMonday = ((8 - now.getDay()) % 7) || 7
  if (purpose === 'snooze' && now.getHours() < 20) {
    out.push({ label: tr('今天晚些时候'), at: new Date(now.getTime() + 3 * HOUR).setMinutes(0, 0, 0) })
  }
  out.push({ label: tr('明天早上'), at: at(1, 8) })
  if (purpose === 'send') out.push({ label: tr('明天下午'), at: at(1, 14) })
  const toSaturday = 6 - now.getDay()
  if (purpose === 'snooze' && toSaturday > 1) out.push({ label: tr('本周末'), at: at(toSaturday, 9) })
  if (toMonday > 1) out.push({ label: tr('下周一早上'), at: at(toMonday, 8) })
  return out
}

/** 从今天起连续若干天，at 为当地零点 */
export function dayOptions(count: number): Preset[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() + i)
    const date = locale !== 'zh' ? d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }) : `${d.getMonth() + 1}月${d.getDate()}日 ${week[d.getDay()]}`
    return { label: i === 0 ? tr('今天') : i === 1 ? tr('明天') : date, at: d.getTime() }
  })
}

export function parseAddresses(input: string): Address[] {
  return input.split(/[,;，；、\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^"?([^"<]*?)"?\s*<([^<>\s]+)>$/.exec(s)
    return m ? { name: m[1].trim(), addr: m[2] } : { name: '', addr: s }
  })
}

export const validAddress = (addr: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(addr)
