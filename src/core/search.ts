import type { SQLInputValue } from 'node:sqlite'

export interface Condition {
  sql: string
  args: SQLInputValue[]
}

export interface ParsedSearch {
  conditions: Condition[]
  /** 用户用 in: 指定了范围 */
  scope: string | null
}

const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`
const DAY = 86_400_000

function parseDate(value: string): number | null {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null
}

function parseAge(value: string): number | null {
  const m = /^(\d+)([dwmy])$/.exec(value)
  if (!m) return null
  return Number(m[1]) * { d: 1, w: 7, m: 30, y: 365 }[m[2] as 'd' | 'w' | 'm' | 'y'] * DAY
}

function operator(key: string, value: string, now: number): Condition | null {
  switch (key) {
    case 'from':
      return { sql: "(m.from_name LIKE ? ESCAPE '\\' OR m.from_addr LIKE ? ESCAPE '\\')", args: [like(value), like(value)] }
    case 'to':
      return { sql: "(m.to_json LIKE ? ESCAPE '\\' OR m.cc_json LIKE ? ESCAPE '\\')", args: [like(value), like(value)] }
    case 'subject':
      return { sql: "m.subject LIKE ? ESCAPE '\\'", args: [like(value)] }
    case 'filename':
      return { sql: "m.attachments LIKE ? ESCAPE '\\'", args: [like(value)] }
    case 'has':
      return value === 'attachment' ? { sql: 'm.has_att = 1', args: [] } : null
    case 'is':
      if (value === 'unread') return { sql: 'm.seen = 0', args: [] }
      if (value === 'read') return { sql: 'm.seen = 1', args: [] }
      if (value === 'starred') return { sql: 'm.flagged = 1', args: [] }
      return null
    case 'after': {
      const t = parseDate(value)
      return t === null ? null : { sql: 'm.date >= ?', args: [t] }
    }
    case 'before': {
      const t = parseDate(value)
      return t === null ? null : { sql: 'm.date < ?', args: [t] }
    }
    case 'newer_than': {
      const t = parseAge(value)
      return t === null ? null : { sql: 'm.date >= ?', args: [now - t] }
    }
    case 'older_than': {
      const t = parseAge(value)
      return t === null ? null : { sql: 'm.date < ?', args: [now - t] }
    }
    default:
      return null
  }
}

function term(value: string): Condition {
  // trigram 分词最少需要 3 个字符，两个字的中文词退回到 LIKE
  if ([...value].length >= 3) {
    return { sql: 'm.id IN (SELECT rowid FROM fts WHERE fts MATCH ?)', args: [`"${value.replace(/"/g, '""')}"`] }
  }
  const v = like(value)
  return {
    sql: `(m.subject LIKE ? ESCAPE '\\' OR m.from_name LIKE ? ESCAPE '\\' OR m.from_addr LIKE ? ESCAPE '\\'
      OR m.to_json LIKE ? ESCAPE '\\' OR m.plain LIKE ? ESCAPE '\\')`,
    args: [v, v, v, v, v],
  }
}

export function parseSearch(input: string, now = Date.now()): ParsedSearch {
  const out: ParsedSearch = { conditions: [], scope: null }
  for (const m of input.matchAll(/(-?)(?:([a-z_]+)[:：])?(?:"([^"]*)"|(\S+))/gi)) {
    const [, minus, key, quoted, bare] = m
    const value = quoted ?? bare ?? ''
    if (!value) continue
    if (key?.toLowerCase() === 'in') {
      out.scope = value.toLowerCase()
      continue
    }
    const cond = (key && operator(key.toLowerCase(), value, now)) || term(key ? `${key}:${value}` : value)
    out.conditions.push(minus ? { sql: `NOT ${cond.sql}`, args: cond.args } : cond)
  }
  return out
}
