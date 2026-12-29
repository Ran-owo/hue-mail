import { tr } from '../i18n.ts'
import { LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { detectProvider, preset, type Provider } from '../../shared/providers.ts'
import { api } from '../api.ts'
import { run } from '../store.ts'

export function LoginForm({ onDone }: { onDone?: () => void }) {
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [choice, setChoice] = useState<Provider | 'auto'>('auto')
  const [custom, setCustom] = useState({ imapHost: '', smtpHost: '', imapPort: '993', smtpPort: '465' })
  const [clientId, setClientId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const provider = choice === 'auto' ? detectProvider(address) : choice
  const school = provider === 'school'
  const microsoft = provider === 'outlook'
  const gmail = provider === 'gmail'
  const suffix = school && !address.includes('@') ? '@hue.edu.cn' : ''

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const config = provider === 'custom' ? {
        imapHost: custom.imapHost.trim(), smtpHost: custom.smtpHost.trim(),
        imapPort: Number(custom.imapPort), smtpPort: Number(custom.smtpPort),
        imapSecure: Number(custom.imapPort) === 993, smtpSecure: Number(custom.smtpPort) === 465,
      } : preset(provider)
      await api.addAccount({
        ...config, email: address.trim() + suffix, name: '',
        password: microsoft ? '' : gmail ? password.replace(/\s/g, '') : password,
        microsoftClientId: microsoft ? clientId.trim() : undefined,
      })
      onDone?.()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="login-form" onSubmit={submit}>
      <label>{tr('邮箱')}
        <span className="input-suffix"><input autoFocus required autoComplete="username" spellCheck={false}
          value={address} disabled={busy} onChange={(e) => {
            const next = e.target.value
            if (choice === 'auto' && detectProvider(next) !== provider) setPassword('')
            setAddress(next)
            setError('')
          }} />{suffix && <i>{suffix}</i>}</span>
      </label>
      {microsoft ? <>
        <label>{tr('Microsoft 应用（客户端）ID')}
          <input required value={clientId} disabled={busy} placeholder={tr('填写 Hue Mail 的公开客户端 ID')}
            onChange={(e) => setClientId(e.target.value)} />
        </label>
        <p className="login-help">{tr('首次使用需在')} <button type="button" className="link" onClick={() => run(() => api.openExternal('https://entra.microsoft.com/'))}>Microsoft Entra</button> {tr('注册支持个人账户的桌面应用，重定向 URI 填 http://localhost。请在 Outlook 网页设置中开启 IMAP。')}</p>
      </> : <label>{gmail ? tr('Google 应用专用密码') : tr('密码')}
        <input type="password" required autoComplete="current-password" value={password} disabled={busy}
          placeholder={gmail ? tr('16 位应用专用密码') : undefined} onChange={(e) => setPassword(e.target.value)} />
      </label>}
      {gmail && <p className="login-help">{tr('开启两步验证后，')}<button type="button" className="link" onClick={() => run(() => api.openExternal('https://myaccount.google.com/apppasswords'))}>{tr('生成应用专用密码')}</button>{tr('。仅支持提供此选项的 Google 账户。')}</p>}
      {provider === 'custom' && <div className="servers">
        {(['imap', 'smtp'] as const).map((key) => {
          const host = `${key}Host` as const
          const port = `${key}Port` as const
          return <div className="server-row" key={key}>
            <label>{key === 'imap' ? tr('收信 (IMAP)') : tr('发信 (SMTP)')}<input required value={custom[host]} disabled={busy}
              onChange={(e) => setCustom({ ...custom, [host]: e.target.value })} /></label>
            <label>{tr('端口')}<input required inputMode="numeric" value={custom[port]} disabled={busy}
              onChange={(e) => setCustom({ ...custom, [port]: e.target.value })} /></label>
          </div>
        })}
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn primary large" disabled={busy}>
        {busy && <LoaderCircle size={16} className="spin" />}{microsoft ? (busy ? tr('等待微软授权') : tr('使用 Microsoft 登录')) : (busy ? tr('正在验证') : tr('登录'))}
      </button>
      <div className="login-options">
        <select data-provider={provider} aria-label={tr('邮箱服务商')} value={choice} disabled={busy} onChange={(e) => {
          setChoice(e.target.value as Provider | 'auto')
          setPassword('')
          setError('')
        }}>
          <option value="auto">{tr('自动识别 ·')} {school ? tr('学校邮箱') : gmail ? 'Gmail' : microsoft ? 'Outlook' : tr('其他邮箱')}</option>
          <option value="school">{tr('学校邮箱 / 腾讯企业邮')}</option>
          <option value="gmail">Gmail</option>
          <option value="outlook">Outlook / Hotmail</option>
          <option value="custom">{tr('其他邮箱 · 手动配置')}</option>
        </select>
        {school && <button className="link" type="button" onClick={() => run(() => api.openExternal('https://exmail.qq.com/login'))}>{tr('网页版邮箱')}</button>}
      </div>
      {school && <details><summary>{tr('登录不上？')}</summary>
        <p>{tr('在网页版邮箱设置中开启 IMAP/SMTP。若已开启安全登录，请在“邮箱绑定”中生成客户端专用密码。学校也可能限制客户端访问。')}</p>
      </details>}
    </form>
  )
}

export function Login() {
  return (
    <div className="login">
      <div className="drag login-drag" />
      <div className="login-card">
        <img src="./icon.png" alt="" width={84} height={84} />
        <h1>{tr('登录 Hue Mail')}</h1>
        <p>{tr('登录凭据由 Windows 加密，保存在本机。')}</p>
        <LoginForm />
      </div>
    </div>
  )
}
