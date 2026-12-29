import { ChevronDown, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import type { AccountInput, ServerConfig } from '../../shared/types.ts'
import { api } from '../api.ts'
import { run } from '../store.ts'

const exmail: ServerConfig = {
  imapHost: 'imap.exmail.qq.com', imapPort: 993, imapSecure: true, smtpHost: 'smtp.exmail.qq.com', smtpPort: 465, smtpSecure: true,
}

export function LoginForm({ onDone }: { onDone?: () => void }) {
  const [form, setForm] = useState<AccountInput>({ ...exmail, email: '', name: '', password: '' })
  const [advanced, setAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = (key: keyof AccountInput) => ({
    value: String(form[key]),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: key.endsWith('Port') ? Number(e.target.value) : e.target.value }),
  })
  const email = form.email.trim() && !form.email.includes('@') ? `${form.email.trim()}@hue.edu.cn` : form.email.trim()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api.addAccount({
        ...form, email, password: form.password.trim(),
        // 465/993 直接加密，其余端口使用 STARTTLS
        imapSecure: form.imapPort === 993, smtpSecure: form.smtpPort === 465,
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
      <label>邮箱
        <span className="input-suffix"><input autoFocus required autoComplete="username" spellCheck={false} {...field('email')} />
          {!form.email.includes('@') && <i>@hue.edu.cn</i>}</span>
      </label>
      <label>密码<input type="password" required autoComplete="current-password" {...field('password')} /></label>
      <label>你的名字<input placeholder="收件人会看到这个名字" {...field('name')} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="btn primary large" disabled={busy}>{busy && <LoaderCircle size={16} className="spin" />}{busy ? '正在验证' : '登录'}</button>
      <details>
        <summary>登录不上？</summary>
        <ol>
          <li>在 <button type="button" className="link" onClick={() => run(() => api.openExternal('https://exmail.qq.com/login'))}>网页版邮箱</button> 登录，进入“设置”，确认 IMAP/SMTP 服务已开启。</li>
          <li>如果开启了“安全登录”，普通密码在这里无效。到“设置 → 邮箱绑定”生成“客户端专用密码”，填入上面的密码框。</li>
          <li>仍然不行，可能是学校关闭了客户端访问，请联系学校的邮箱管理员。</li>
        </ol>
      </details>
      <button type="button" className="link muted" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>服务器设置<ChevronDown size={13} /></button>
      {advanced && (
        <div className="servers">
          <label>收信 (IMAP)<input required {...field('imapHost')} /></label><label>端口<input required inputMode="numeric" {...field('imapPort')} /></label>
          <label>发信 (SMTP)<input required {...field('smtpHost')} /></label><label>端口<input required inputMode="numeric" {...field('smtpPort')} /></label>
        </div>
      )}
    </form>
  )
}

export function Login() {
  return (
    <div className="login">
      <div className="drag login-drag" />
      <div className="login-card">
        <img src="./icon.png" alt="" width={76} height={76} />
        <h1>登录学校邮箱</h1>
        <p>密码用 Windows 账户加密后保存在本机，只用于连接邮件服务器。</p>
        <LoginForm />
      </div>
    </div>
  )
}
