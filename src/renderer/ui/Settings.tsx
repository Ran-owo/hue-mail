import { Filter, Info, Keyboard, LayoutTemplate, Plus, SlidersHorizontal, Trash2, UserRound, X, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { Account, Rule, Settings as S, Template } from '../../shared/types.ts'
import { languages, type Language } from '../../shared/languages.ts'
import { tr, locale, setLanguage } from '../i18n.ts'
import { api } from '../api.ts'
import { closeModal, openModal, patchSettings, run, toast, useStore, type SettingsTab } from '../store.ts'
import { Avatar, Dialog, IconButton, Segmented, Switch } from './controls.tsx'
import { EditorArea, Toolbar, useMailEditor } from './Editor.tsx'
import { shortcutGroups } from './shortcuts.ts'

const tabs: { id: SettingsTab; label: string; icon: LucideIcon }[] = [
  { id: 'general', label: '通用', icon: SlidersHorizontal }, { id: 'account', label: '账户', icon: UserRound }, { id: 'rules', label: '规则', icon: Filter },
  { id: 'templates', label: '模板', icon: LayoutTemplate }, { id: 'shortcuts', label: '快捷键', icon: Keyboard }, { id: 'about', label: '关于', icon: Info },
]

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <div className="set-row"><div><b>{title}</b>{hint && <small>{hint}</small>}</div>{children}</div>
}

export const accents: { value: S['accent']; label: string }[] = [
  { value: 'lake', label: '玻璃蓝' }, { value: 'jade', label: '松绿' }, { value: 'plum', label: '梅紫' }, { value: 'amber', label: '琥珀' }, { value: 'graphite', label: '石墨' },
]

function General() {
  const s = useStore((x) => x.settings)
  return (
    <>
      <section>
        <Row title={tr('语言')} hint={tr('用于界面、邮件翻译和网页翻译。')}>
          <select className="field-input" aria-label={tr('语言')} value={locale} onChange={e => setLanguage(e.target.value as Language)}>
            {Object.entries(languages).map(([code, name]) => <option key={code} lang={code} value={code}>{name}</option>)}
          </select>
        </Row>
        <Row title={tr('外观')}><Segmented label={tr('外观')} value={s.theme} onChange={(theme) => patchSettings({ theme })} options={[{ value: 'system', label: tr('跟随系统') }, { value: 'light', label: tr('白天') }, { value: 'dark', label: tr('夜晚') }]} /></Row>
        <Row title={tr('强调色')}>
          <div className="swatches" role="radiogroup" aria-label={tr('强调色')}>
            {accents.map((a) => <button key={a.value} type="button" role="radio" aria-checked={s.accent === a.value} aria-label={tr(a.label)} data-tip={tr(a.label)} data-accent={a.value} onClick={() => patchSettings({ accent: a.value })} />)}
          </div>
        </Row>
        <Row title={tr('列表密度')}><Segmented label={tr('列表密度')} value={s.density} onChange={(density) => patchSettings({ density })} options={[{ value: 'comfortable', label: tr('宽松') }, { value: 'compact', label: tr('紧凑') }]} /></Row>
      </section>
      <section>
        <Row title={tr('撤销发送')} hint={tr('点击发送后，在这段时间内可以撤回修改。')}><Segmented label={tr('撤销发送')} value={s.undoSeconds} onChange={(undoSeconds) => patchSettings({ undoSeconds })} options={([0, 5, 10, 20, 30] as const).map((v) => ({ value: v, label: v ? `${v} ${tr('秒')}` : tr('关') }))} /></Row>
        <Row title={tr('外部图片')} hint={tr('自动显示图片，会让发件人知道你打开了邮件。')}><Segmented label={tr('外部图片')} value={s.remoteImages} onChange={(remoteImages) => patchSettings({ remoteImages })} options={[{ value: 'ask', label: tr('先询问') }, { value: 'always', label: tr('总是显示') }]} /></Row>
        {s.trustedSenders.length > 0 && <Row title={tr('信任的发件人')} hint={String(s.trustedSenders.length)}><button type="button" className="btn small" onClick={() => patchSettings({ trustedSenders: [] })}>{tr('全部移除')}</button></Row>}
        <Row title={tr('离线邮件')} hint={tr('提前下载正文，离线也能阅读和搜索。更早的邮件打开时再下载。')}><Segmented label={tr('离线邮件')} value={s.offlineDays} onChange={(offlineDays) => patchSettings({ offlineDays })} options={[{ value: 30, label: tr('30 天') }, { value: 90, label: tr('90 天') }, { value: 365, label: tr('1 年') }, { value: 0, label: tr('全部') }]} /></Row>
      </section>
      <section>
        <Row title={tr('新邮件通知')}><Switch label={tr('新邮件通知')} checked={s.notifications} onChange={(notifications) => patchSettings({ notifications })} /></Row>
        <Row title={tr('关闭窗口后继续收信')} hint={tr('留在任务栏托盘中运行，定时发送也依赖它。')}><Switch label={tr('关闭窗口后继续收信')} checked={s.closeToTray} onChange={(closeToTray) => patchSettings({ closeToTray })} /></Row>
        <Row title={tr('开机时启动')}><Switch label={tr('开机时启动')} checked={s.openAtLogin} onChange={(openAtLogin) => patchSettings({ openAtLogin })} /></Row>
        <Row title={tr('单键快捷键')} hint={tr('例如按 E 归档、按 R 回复。')}><Switch label={tr('单键快捷键')} checked={s.shortcuts} onChange={(shortcuts) => patchSettings({ shortcuts })} /></Row>
        <Row title={tr('默认邮件程序')} hint={tr('在 Windows 设置中，把 Hue Mail 设为默认。')}><button type="button" className="btn small" onClick={() => run(() => api.setDefaultMail())}>{tr('打开系统设置')}</button></Row>
      </section>
    </>
  )
}

function AccountPanel({ account }: { account: Account }) {
  const status = useStore((s) => s.statuses[account.id])
  const [name, setName] = useState(account.name)
  const [signature, setSignature] = useState(account.signature)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const editor = useMailEditor(account.signature, setSignature, tr('签名会加在新邮件的末尾'))
  const blank = signature === '<p></p>' ? '' : signature
  return (
    <section className="account-panel">
      <div className="account-title"><Avatar name={account.name} addr={account.email} /><div><b>{account.email}</b><small>{account.imapHost}，{account.smtpHost}</small></div>
        <button type="button" className="btn small danger" onClick={() => openModal({
          kind: 'confirm', title: `${tr('移除')} ${account.email}?`, body: tr('本机的邮件、未同步的草稿和待发送的邮件会被删除，服务器上的邮件不受影响。'), submit: tr('移除'),
          run: async () => { await api.removeAccount(account.id) },
        })}>{tr('移除账户')}</button>
      </div>
      {status?.state === 'auth' && <p className="form-error">{status.detail}</p>}
      <label>{tr('发件人名称（选填）')}<input placeholder={account.email.split('@')[0]} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="field">{tr('签名')}<div className="mini-editor"><Toolbar editor={editor} /><EditorArea editor={editor} /></div></div>
      <button type="button" className="btn" disabled={name === account.name && blank === account.signature}
        onClick={() => run(async () => {
          const displayName = name.trim() || account.email.split('@')[0]
          await api.updateAccount(account.id, { name: displayName, signature: blank })
          setName(displayName)
          toast(tr('已保存'), { ms: 2000 })
        })}>{tr('保存')}</button>
      <form className="inline" onSubmit={(e) => {
        e.preventDefault()
        setBusy(true)
        run(() => api.updatePassword(account.id, account.imapHost === 'imap.gmail.com' ? password.replace(/\s/g, '') : password)
          .then(() => { setPassword(''); toast(account.microsoftClientId ? tr('已重新授权') : tr('密码已更新')) })
          .finally(() => setBusy(false)))
      }}>
        {!account.microsoftClientId && <label>{tr('更新密码')}<input type="password" value={password} placeholder={tr('登录密码或客户端专用密码')} onChange={(e) => setPassword(e.target.value)} /></label>}
        <button type="submit" className="btn" disabled={(!account.microsoftClientId && !password.trim()) || busy}>{busy ? tr('正在验证') : account.microsoftClientId ? tr('重新授权 Microsoft') : tr('更新')}</button>
      </form>
    </section>
  )
}

const emptyRule = (accountId: number): Rule => ({ id: 0, accountId, from: '', to: '', subject: '', hasAttachment: false, markRead: false, star: false, moveTo: null })

function Rules() {
  const { accountId, folders } = useStore()
  const [rules, setRules] = useState<Rule[]>([])
  const [edit, setEdit] = useState<Rule | null>(null)
  const load = () => run(async () => setRules(await api.rules(accountId)))
  useEffect(load, [accountId])
  const custom = folders.filter((f) => f.role === null)
  const describe = (r: Rule) => [r.from && `${tr('发件人包含')} “${r.from}”`, r.to && `${tr('收件人包含')} “${r.to}”`, r.subject && `${tr('主题包含')} “${r.subject}”`, r.hasAttachment && tr('有附件')].filter(Boolean).join('，')
  const effect = (r: Rule) => [r.moveTo === 'archive' ? tr('归档') : r.moveTo === 'trash' ? tr('删除') : r.moveTo && `${tr('移动到')} “${folders.find((f) => f.id === r.moveTo)?.name ?? tr('已删除的文件夹')}”`, r.markRead && tr('标为已读'), r.star && tr('加星标')].filter(Boolean).join('，')
  if (edit) {
    const set = (p: Partial<Rule>) => setEdit({ ...edit, ...p })
    const valid = (edit.from.trim() || edit.to.trim() || edit.subject.trim() || edit.hasAttachment) && (edit.moveTo || edit.markRead || edit.star)
    return (
      <form className="rule-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.saveRule(edit); setEdit(null); load() }) }}>
        <h3>{tr('新邮件同时满足')}</h3>
        <label>{tr('发件人包含')}<input autoFocus value={edit.from} onChange={(e) => set({ from: e.target.value })} /></label>
        <label>{tr('收件人包含')}<input value={edit.to} onChange={(e) => set({ to: e.target.value })} /></label>
        <label>{tr('主题包含')}<input value={edit.subject} onChange={(e) => set({ subject: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={edit.hasAttachment} onChange={(e) => set({ hasAttachment: e.target.checked })} />{tr('带有附件')}</label>
        <h3>{tr('就这样处理')}</h3>
        <label>{tr('移动到')}
          <select value={edit.moveTo ?? ''} onChange={(e) => set({ moveTo: e.target.value === '' ? null : e.target.value === 'archive' || e.target.value === 'trash' ? e.target.value : Number(e.target.value) })}>
            <option value="">{tr('留在收件箱')}</option><option value="archive">{tr('归档')}</option><option value="trash">{tr('已删除')}</option>
            {custom.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={edit.markRead} onChange={(e) => set({ markRead: e.target.checked })} />{tr('标为已读')}</label>
        <label className="check"><input type="checkbox" checked={edit.star} onChange={(e) => set({ star: e.target.checked })} />{tr('加星标')}</label>
        <div className="actions"><button type="button" className="btn" onClick={() => setEdit(null)}>{tr('取消')}</button><button type="submit" className="btn primary" disabled={!valid}>{tr('保存')}</button></div>
      </form>
    )
  }
  return (
    <section>
      <p className="lead">{tr('规则会处理之后收到的新邮件。Hue Mail 需要在运行，修改结果会同步到服务器。')}</p>
      {rules.map((r) => (
        <div key={r.id} className="set-row"><button type="button" className="plain" onClick={() => setEdit(r)}><b>{describe(r)}</b><small>{effect(r)}</small></button>
          <IconButton icon={Trash2} size={15} label={tr('删除规则')} onClick={() => run(async () => { await api.deleteRule(r.id); load() })} /></div>
      ))}
      <button type="button" className="btn" onClick={() => setEdit(emptyRule(accountId))}><Plus size={15} />{tr('新建规则')}</button>
    </section>
  )
}

function TemplateForm({ template, onDone }: { template: Template; onDone: () => void }) {
  const [name, setName] = useState(template.name)
  const [html, setHtml] = useState(template.html)
  const editor = useMailEditor(template.html, setHtml, tr('模板内容'))
  return (
    <form className="rule-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.saveTemplate({ ...template, name: name.trim(), html }); onDone() }) }}>
      <label>{tr('名称')}<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="mini-editor tall"><Toolbar editor={editor} /><EditorArea editor={editor} /></div>
      <div className="actions"><button type="button" className="btn" onClick={onDone}>{tr('取消')}</button><button type="submit" className="btn primary" disabled={!name.trim()}>{tr('保存')}</button></div>
    </form>
  )
}

function Templates() {
  const [list, setList] = useState<Template[]>([])
  const [edit, setEdit] = useState<Template | null>(null)
  const load = () => run(async () => setList(await api.templates()))
  useEffect(load, [])
  if (edit) return <TemplateForm template={edit} onDone={() => { setEdit(null); load() }} />
  return (
    <section>
      <p className="lead">{tr('把常写的内容存成模板，写信时从底部的模板按钮插入。')}</p>
      {list.map((t) => (
        <div key={t.id} className="set-row"><button type="button" className="plain" onClick={() => setEdit(t)}><b>{t.name}</b></button>
          <IconButton icon={Trash2} size={15} label={tr('删除模板')} onClick={() => run(async () => { await api.deleteTemplate(t.id); load() })} /></div>
      ))}
      <button type="button" className="btn" onClick={() => setEdit({ id: 0, name: '', html: '' })}><Plus size={15} />{tr('新建模板')}</button>
    </section>
  )
}

function About() {
  const [version, setVersion] = useState('')
  useEffect(() => run(async () => setVersion(await api.version())), [])
  return (
    <section className="about">
      <img src="./icon.png" width={84} height={84} alt="" />
      <h3>Hue Mail</h3><p>{tr('版本')} {version}</p>
      <p>{tr('通过标准的 IMAP 和 SMTP 协议连接邮箱。这不是学校或腾讯的官方软件。')}</p>
    </section>
  )
}

export function Settings({ tab }: { tab: SettingsTab }) {
  const accounts = useStore((s) => s.accounts)
  return (
    <Dialog title={tr('设置')} width={820} bare onClose={closeModal}>
      <div className="settings">
        <nav aria-label={tr('设置分类')}><h2>{tr('设置')}</h2>
          {tabs.map((t) => <button key={t.id} type="button" className={t.id === tab ? 'active' : ''} aria-current={t.id === tab} onClick={() => openModal({ kind: 'settings', tab: t.id })}><t.icon size={16} strokeWidth={1.7} />{tr(t.label)}</button>)}
        </nav>
        <div className="settings-main">
          <header><h3>{tr(tabs.find((t) => t.id === tab)!.label)}</h3><IconButton icon={X} label={tr('关闭')} onClick={closeModal} /></header>
          <div className="settings-scroll" key={tab}>
            {tab === 'general' && <General />}
            {tab === 'account' && <>{accounts.map((a) => <AccountPanel key={a.id} account={a} />)}<button type="button" className="btn" onClick={() => openModal({ kind: 'addAccount' })}><Plus size={15} />{tr('添加账户')}</button></>}
            {tab === 'rules' && <Rules />}
            {tab === 'templates' && <Templates />}
            {tab === 'shortcuts' && shortcutGroups.map((g) => (
              <section key={g.title}><h4>{tr(g.title)}</h4><dl className="keys">{g.keys.map(([k, v]) => <div key={k}><dt>{tr(v)}</dt><dd>{k.split(' ').map((x) => <kbd key={x}>{x}</kbd>)}</dd></div>)}</dl></section>
            ))}
            {tab === 'about' && <About />}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
