import type { ListResponse } from 'imapflow'

export const SYNC_FOLDER = 'HueMail-Sync'
export const ARCHIVE_DEFAULT = '归档'
const aliases = ['archive', '归档', 'archives', '已归档', '归档邮件']
export const reserved = (name: string) => name.trim().toLowerCase() === SYNC_FOLDER.toLowerCase()
export const school = (email: string) => /^[a-z0-9._%+-]{1,80}@hue\.edu\.cn$/i.test(email)

// Same precedence on Android. Do not rename, merge or move either existing folder.
export function archivePath(
  list: Pick<ListResponse, 'path' | 'name' | 'flags' | 'specialUse' | 'specialUseSource'>[],
): string | undefined {
  let best: string | undefined
  let score = Infinity
  for (const f of list) {
    if (
      f.path.toUpperCase() === 'INBOX' ||
      reserved(f.name) ||
      [...f.flags].some((s) => /^\\(?:Noselect|NonExistent)$/i.test(s))
    )
      continue
    const explicit =
      [...f.flags].some((s) => s.toLowerCase() === '\\archive') ||
      (f.specialUse?.toLowerCase() === '\\archive' && f.specialUseSource !== 'name')
    if (!explicit && f.specialUse && f.specialUseSource !== 'name') continue
    const i = aliases.indexOf(f.name.trim().toLowerCase())
    if (!explicit && i < 0) continue
    const rank = explicit ? 0 : 1 + i
    if (rank < score || (rank === score && f.path < best!)) {
      best = f.path
      score = rank
    }
  }
  return best
}
