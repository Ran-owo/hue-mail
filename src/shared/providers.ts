import type { ServerConfig } from './types.ts'

export const servers = {
  school: { imapHost: 'imap.exmail.qq.com', smtpHost: 'smtp.exmail.qq.com', smtpPort: 465 },
  gmail: { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com', smtpPort: 465 },
  outlook: { imapHost: 'outlook.office365.com', smtpHost: 'smtp-mail.outlook.com', smtpPort: 587 },
} as const

export type Provider = keyof typeof servers | 'custom'

export function detectProvider(address: string): Provider {
  const domain = address.trim().toLowerCase().split('@')[1]
  if (!domain || domain === 'hue.edu.cn') return 'school'
  if (['gmail.com', 'googlemail.com'].includes(domain)) return 'gmail'
  if (['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.cn'].includes(domain)) return 'outlook'
  return 'custom'
}

export function preset(provider: keyof typeof servers): ServerConfig {
  const server = servers[provider]
  return { ...server, imapPort: 993, imapSecure: true, smtpSecure: server.smtpPort === 465 }
}
