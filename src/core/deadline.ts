import { Temporal } from '@js-temporal/polyfill'
import type { Deadline } from '../shared/research.ts'

export function zoneId(value: string) {
  const s = value.trim()
  if (/^AoE$/i.test(s)) return '-12:00'
  if (/^(UTC|GMT|Z)$/i.test(s)) return 'UTC'
  if (s === '北京时间') return 'Asia/Shanghai'
  const off = /^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d\d))?$/i.exec(s)
  if (off) {
    const [, sign, h, m = '00'] = off
    if (+m > 59 || +h > 18 || (+h === 18 && +m)) throw Error('无效 UTC 偏移量')
    return sign + h.padStart(2, '0') + ':' + m
  }
  if (!/^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)+$/.test(s)) throw Error('请指定 IANA 时区或 UTC 偏移量')
  // Intl accepts lower-case names, but java.time on Android is case-sensitive.
  const canonical = new Intl.DateTimeFormat('en', { timeZone: s }).resolvedOptions().timeZone
  return canonical.toLowerCase() === s.toLowerCase() ? canonical : s
}

// Never silently shift a nonexistent or repeated local clock time through DST.
export function parseDeadline(input: string, fallback = 'Asia/Shanghai'): Deadline {
  const raw = input.trim()
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d\d)(?::(\d\d))?)?\s*(.*)$/u.exec(
    raw,
  )
  if (!match || raw.length > 160) throw Error('请核对截止日期、时间和时区')
  const [, y, m, d, h, min, sec, zone] = match
  const timeZone = zoneId(zone || fallback)
  const dateOnly = h === undefined
  const dt = Temporal.ZonedDateTime.from(
    {
      timeZone,
      year: +y,
      month: +m,
      day: +d,
      hour: dateOnly ? 23 : +h,
      minute: dateOnly ? 59 : +min,
      second: dateOnly ? 59 : +(sec || 0),
    },
    { overflow: 'reject', disambiguation: 'reject' },
  )
  return { raw, dueAt: dt.epochMilliseconds, timeZone, dateOnly }
}

export function deadlineFor(input: {
  deadlineText?: string
  dueAt?: number | null
  dueTimezone?: string
  timeZone?: string
  note?: string
}) {
  // Older clients may have stored a lossy 23:59 timestamp alongside the original excerpt.
  const legacy = input.note?.match(/(?:^| · )原文截止[：:]\s*(.*)$/u)?.[1]
  const raw = input.deadlineText ?? legacy
  if (raw) {
    try {
      return parseDeadline(raw, input.dueTimezone ?? input.timeZone)
    } catch {
      if (input.deadlineText !== undefined) throw Error('截止时间无效或有歧义，请指定完整时间和时区。')
      return { raw: raw.slice(0, 160), dueAt: null, timeZone: null, dateOnly: false }
    }
  }
  const dueAt = input.dueAt ?? null
  if (dueAt !== null && (!Number.isSafeInteger(dueAt) || Math.abs(dueAt) > 8640000000000000))
    throw Error('截止时间无效。')
  return {
    raw: '',
    dueAt,
    timeZone: dueAt === null ? null : zoneId(input.dueTimezone || input.timeZone || 'Asia/Shanghai'),
    dateOnly: false,
  }
}
