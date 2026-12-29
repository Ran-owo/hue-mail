import type { AppEvent } from '../shared/types.ts'

type PasswordStorage = Pick<Electron.SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>

class StorageError extends Error {
  readonly code = 'ELOCALCREDENTIALS'
}

/** 只在系统加密可用时存取密码；不要把原始异常和输入转发到界面。 */
export function passwordProtection(storage: PasswordStorage) {
  return {
    encrypt(plain: string): string {
      try {
        if (storage.isEncryptionAvailable()) {
          const cipher = storage.encryptString(plain)
          if (cipher.length) return cipher.toString('base64')
        }
      } catch { /* 统一提示 */ }
      throw new StorageError('Windows 暂时无法安全加密密码，未保存新密码。请重新登录当前 Windows 账户后再试。')
    },
    decrypt(secret: string): string {
      try {
        if (storage.isEncryptionAvailable()) {
          const plain = storage.decryptString(Buffer.from(secret, 'base64'))
          if (plain) return plain
        }
      } catch { /* 密钥或 Windows 用户可能已经改变 */ }
      throw new StorageError('无法用当前 Windows 账户解密邮箱密码。请在“设置 → 账户”重新输入邮箱密码，原有邮件不会被删除。')
    },
  }
}

/** 仅接受写信所需的字段，忽略附件路径、密送等外部指令；始终由用户确认发送。 */
export function parseMailto(value: string): Extract<AppEvent, { type: 'compose' }> | null {
  if (!/^mailto:/i.test(value) || value.length > 32_768) return null
  try {
    const url = new URL(value)
    if (url.host) return null
    // URLSearchParams 按表单规则把 + 变为空格，邮箱别名里的 + 必须原样保留。
    const fields = new URLSearchParams(url.search.replaceAll('+', '%2B'))
    const header = (s: string) => s.replace(/[\r\n\0]+/g, ' ').trim()
    const to = [decodeURIComponent(url.pathname), ...fields.getAll('to')].map(header).filter(Boolean).join(', ')
    return { type: 'compose', to, cc: fields.getAll('cc').map(header).join(', '),
      subject: header(fields.get('subject') ?? ''), body: fields.get('body') ?? '' }
  } catch {
    return null
  }
}
