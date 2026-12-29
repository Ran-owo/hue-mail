// Windows 桌面离线测试。仅使用临时账户和本地模拟的 HTTPS 页面。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { startLocalMail } from './local-mail.ts'

const executablePath = resolve(process.argv[2])
const dir = mkdtempSync(resolve(tmpdir(), 'hue-language-'))
const server = await startLocalMail()
let app
try {
  server.receive('Submission received', 'Dear editor, thank you for your review. Our next meeting will be on Friday.')
  app = await _electron.launch({ executablePath, cwd: dirname(executablePath), args: ['--user-data-dir=' + dir] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  await page.locator('.login-form').waitFor()
  await page.evaluate(account => window.hue.call('addAccount', account), server.account)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  page.on('pageerror', e => console.log('ERROR', e.message))
  await page.locator('.row-subject').first().click()

  const bar = page.locator('.reader .translation')
  await bar.getByText('是否翻译成中文？').waitFor()
  await bar.getByRole('button', { name: '翻译', exact: true }).click()
  await bar.getByText(/请先在科研箱/).waitFor()
  const reader = app.waitForEvent('window', { timeout: 8000 })
  await page.locator('.row-subject').first().dblclick()
  const detached = await reader
  assert(detached)
  await detached.locator('.translation').getByText('是否翻译成中文？').waitFor({timeout:4000})
  const settings=page.locator('.sidebar footer .icon-btn, .sidebar footer button:last-child').last()
  await settings.click()
  const select=page.locator('.settings select')
  assert.equal(await select.locator('option').count(),6)
  for(const [code, title, prompt] of [
    ['en','Settings',''],['ja','設定','日本語に翻訳しますか？'],['ko','설정','한국어로 번역할까요?'],['de','Einstellungen','Ins Deutsche übersetzen?'],['fr','Paramètres','Traduire en français ?'],['zh','设置','是否翻译成中文？']
  ]){
    await select.selectOption(code)
    await page.locator('.settings nav h2').getByText(title,{exact:true}).waitFor()
    if(prompt){
      await bar.getByText(prompt,{exact:true}).waitFor()
      await detached.locator('.translation').getByText(prompt,{exact:true}).waitFor({timeout:2500})
    } else {await bar.waitFor({state:'hidden'}); await detached.locator('.translation').waitFor({state:'hidden',timeout:2500})}
    console.log('main and detached language',code)
  }
  await page.keyboard.press('Escape')
  await page.locator('.settings').waitFor({state:'hidden'})
  await app.evaluate(({session})=>session.fromPartition('research-sites').protocol.handle('https',()=>new Response(
   '<html><body><main><h1>Dear editor,</h1><p>Thank you for the invitation. The meeting is on Friday.</p><form><textarea>private</textarea></form><p hidden>private</p><span contenteditable>private</span></main></body></html>',
   {headers:{'Content-Type':'text/html; charset=utf-8'}})))
  await page.evaluate(()=>window.hue.on(e=>{if(e.type==='research-site')window.rev=e.revision}))
  await detached.frameLocator('.mail-frame').locator('body').evaluate(body=>{let link=document.createElement('a');link.href='https://test.example.invalid/';link.textContent='Read';body.append(link);link.click()})
  const web=page.locator('.lab .translation')
  await web.waitFor()
  await page.waitForFunction(()=>window.rev>0)
  await page.waitForTimeout(900)
  assert.equal((await page.evaluate(()=>window.hue.call('siteText',window.rev))).trim(), 'Dear editor,\nThank you for the invitation. The meeting is on Friday.')
  console.log('isolated test website text only passed')
  await web.getByRole('button', { name: '翻译', exact: true }).click()
  await web.getByText(/请先在科研箱/).waitFor()
  await click('关闭科研箱')
  await detached.close()
  console.log('Settings, detached reader, translation prompts and website isolation passed')
} finally {
  await app?.close()
  await server.close()
  rmSync(dir, { recursive: true, maxRetries: 3, force: true })
}
