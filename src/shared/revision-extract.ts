export interface RevisionExtraction {
  requirements: string[]
  deadlineText: string
  keywords: string
  evidence: string
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const monthName = /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?/.source
const datePattern = new RegExp([
  /(?<!\d)(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/.source,
  /(?<!\d)(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.source,
  `\\b(${monthName})[ -]+(\\d{1,2})(?:st|nd|rd|th)?,?[ -]+(\\d{4})\\b`,
  `\\b(\\d{1,2})(?:st|nd|rd|th)?[ -]+(${monthName}),?[ -]+(\\d{4})\\b`,
].join('|'), 'gi')

function calendarDate(match: RegExpMatchArray) {
  const [, year, , month, day, cnYear, cnMonth, cnDay, usMonth, usDay, usYear, ukDay, ukMonth, ukYear] = match
  const y = Number(year || cnYear || usYear || ukYear)
  const m = Number(month || cnMonth) || months.indexOf((usMonth || ukMonth || '').slice(0, 3).toLowerCase()) + 1
  const d = Number(day || cnDay || usDay || ukDay)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (y < 1000 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return ''
  return date.toISOString().slice(0, 10)
}

// Intl 只负责按时区显示时刻。用前后两天的偏移量反查本地钟点，夏令时跳过或重复的钟点都不预填。
function uniqueClock(date: string, time: string, timeZone: string): boolean {
  try {
    const format = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
    })
    function wallClock(instant: number) {
      const parts = Object.fromEntries(format.formatToParts(instant).map(p => [p.type, Number(p.value)]))
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
    }
    const wall = Date.parse(date + 'T' + (time || '23:59:59') + 'Z')
    const offsets = new Set([wall - 86_400_000, wall + 86_400_000].map(t => wallClock(t) - t))
    return [...offsets].filter(offset => wallClock(wall - offset) === wall).length === 1
  } catch { return false }
}

const zonePattern = /^(?:北京时间|AoE|Z|(?:UTC|GMT)?[+-]\d{1,2}(?::?\d\d)?|UTC|GMT|[a-z_+-]+(?:\/[a-z0-9_+-]+)+)/i

// 只接受 deadline.ts 能无损解析的子集。不能把未识别的时间或时区悄悄降级成日期。
function withClock(date: string, before: string, after: string): string {
  let tail = after.trim().replace(/^[,，]\s*/, '')
  let zone = before.match(/北京时间\s*$/)?.[0].trim() || ''
  function takeZone() {
    const wrapped = /^[（(]/.test(tail)
    const rest = wrapped ? tail.slice(1).trimStart() : tail
    const value = rest.match(zonePattern)?.[0]
    if (!value || zone) return
    let next = rest.slice(value.length).trimStart()
    if (wrapped) {
      if (!/^[）)]/.test(next)) return
      next = next.slice(1).trimStart()
    }
    zone = value
    tail = next
  }
  takeZone()
  let time = ''
  const clock = /^(?:T|at\s+)?(\d{1,2})[:：](\d\d)(?:[:：](\d\d))?(?:\s*([ap])\.?m\b\.?)?/i.exec(tail)
  if (clock) {
    const [, hour, minute, second, ampm] = clock
    let h = Number(hour)
    if (h > 23 || +minute > 59 || +(second || 0) > 59) return ''
    if (ampm) {
      if (h < 1 || h > 12) return ''
      h = h % 12 + (ampm.toLowerCase() === 'p' ? 12 : 0)
    }
    time = String(h).padStart(2, '0') + ':' + minute + (second ? ':' + second : '')
    tail = tail.slice(clock[0].length).trim()
    takeZone()
  }
  if (tail && !/^(?:[.。；;!！]$|(?:之|以)?前|截[止至]|提交|交回|返回|上传|完成)/.test(tail)) return ''
  if (/北京时间|\d\s*[:：点时月/]|\b(?:[a-z]{2,5}|[a-z_]+\/[a-z_]+)\b/i.test(tail)) return ''
  const offset = /^(?:UTC|GMT)?[+-](\d{1,2})(?::?(\d\d))?$/i.exec(zone)
  if (offset) {
    const [, h, m = '00'] = offset
    if (+m > 59 || +h > 18 || (+h === 18 && +m)) return ''
  } else if (!/^(?:AoE|Z|GMT|UTC)$/i.test(zone)) {
    if (!uniqueClock(date, time, !zone || zone === '北京时间' ? 'Asia/Shanghai' : zone)) return ''
  }
  const value = [date, time, zone].filter(Boolean).join(' ')
  return value.length <= 160 ? value : ''
}

const deadlineLabel = /截[止至]|最迟|不晚于|交稿日期|返修期限|\b(?:deadline|ddl|due(?!\s+to\b)|no later than)\b/i
const revisionBy = /\b(?:resubmit|submit|revision|revised|upload|return|send)\b.{0,100}\b(?:by|before)\s*$/i
const beforeSubmit = /^[^。；;]{0,55}(?:前|提交|交回|返回|上传|完成|截[止至])/

// undefined：不是期限；null：有期限但不能安全预填，整封信的日期改由用户确认。
function deadlineIn(sentence: string): Pick<RevisionExtraction, 'deadlineText' | 'evidence'> | null | undefined {
  const [first, second] = sentence.matchAll(datePattern)
  if (!first) {
    if (deadlineLabel.test(sentence) && /\d/.test(sentence)) return null
    return
  }
  const before = sentence.slice(0, first.index).trimEnd()
  const after = sentence.slice(first.index + first[0].length)
  if (!deadlineLabel.test(before) && !revisionBy.test(before) &&
      !((!before || /(?:请|务必|于|在|提交|返修|交回|上传)/.test(before)) && beforeSubmit.test(after)) && !/截[止至]/.test(after)) return
  if (second || /(?:原定|原截止|预计|暂定|取消|延期|\b(?:old|previous|was|tentative|cancelled|not)\b)/i.test(sentence)) return null
  // 遇到日期前另写的时间/时区时，不可只截取后半段。
  if (/\d[:：]\d|\d\s*(?:am|pm)\b|\b(?:UTC|GMT|CST|EST|PST|AoE|[a-z_]+\/[a-z_]+)\b/i.test(before)) return null
  const date = calendarDate(first)
  const deadlineText = date && withClock(date, before, after)
  if (!deadlineText) return null
  const start = Math.max(0, first.index - 80)
  const evidence = sentence.slice(start, start + 300).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
  return evidence.includes(first[0]) ? { deadlineText, evidence } : null
}

function clipped(value: string, max: number) {
  if (value.length <= max) return value
  return value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

const marker = /^(?:[-*•●▪](?![-*])|[（(]?(?:\d{1,3}|[一二三四五六七八九十]+)[)）.．、])\s*/
const action = /(?:补充|增加|修改(?!稿)|修正|修订(?!稿)|更正|改进|解释|说明|澄清|完善|删除|调整|重写|核对|引用|对比|补做|讨论|标注|提供|逐条回复)|\b(?:clarify|explain|add|include|provide|revise|correct|discuss|compare|expand|address|justify|describe|update|rewrite|remove|report|cite|specify|should|must|need(?:s)? to)\b/i

/** 仅处理调用方提供的纯文本，不发起检索，也不读取日期、账户或其他邮件。 */
export function extractRevision(text: string): RevisionExtraction {
  const requirements = new Set<string>()
  let keywords = ''
  let deadline: ReturnType<typeof deadlineIn>
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (/^(?:-{2,}\s*(?:Original Message|原始邮件)\s*-*|On .+ wrote:|.+写道[：:])$/i.test(line)) break
    if (!line || line.startsWith('>')) continue
    const terms = /^(?:检索词|关键词|关键字|key\s*words?)\s*[:：]\s*(.+)/i.exec(line)
    if (terms) {
      keywords ||= clipped(terms[1], 120)
      continue
    }
    // 不在英文编号或 a.m./p.m. 与后面的时区之间断句。
    for (const part of line.split(/(?<=[。！？；;!?])|(?<=\.)(?<!(?:^|\s)\d{1,3}\.)(?<!\b[aApP]\.[mM]\.)\s+(?=[A-Z]|\d+[.)])/)) {
      const sentence = part.trim()
      if (!sentence) continue
      if (deadline !== null) {
        const found = deadlineIn(sentence)
        if (found !== undefined) {
          deadline = deadline && deadline.deadlineText !== found?.deadlineText ? null : found
          if (!action.test(sentence)) continue
        }
      }
      if (requirements.size >= 30) continue
      const body = sentence.replace(/^(?:Reviewer\s*#?\d+|审稿人\s*[一二三四五六七八九十\d]+)\s*[:：]\s*/i, '')
      const item = body.replace(marker, '').trim()
      if (!item || /[：:]$/.test(item) || (!marker.test(body) && !action.test(item))) continue
      requirements.add(clipped(item.replace(/\s+/g, ' '), 500))
    }
  }
  return { requirements: [...requirements], keywords, deadlineText: deadline?.deadlineText ?? '', evidence: deadline?.evidence ?? '' }
}
