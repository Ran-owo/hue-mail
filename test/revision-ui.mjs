// 构建后运行 npm run test:revision-ui。仅用回环邮箱和独立临时用户目录，不发送邮件。
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { _electron } from 'playwright-core'
import { startLocalMail } from './local-mail.ts'

const dir = mkdtempSync(resolve(tmpdir(), 'hue-revision-ui-'))
const server = await startLocalMail()
let app
try {
  // Windows 低完整性工作树中 Chromium 可能在初始化前退出。只复制测试运行库，不修改原目录权限。
  const runtime = resolve('node_modules/electron/dist')
  const copy = resolve(dir, 'test-runtime')
  if (process.platform === 'win32') cpSync(runtime, copy, { recursive: true })
  const executablePath = resolve(process.platform === 'win32' ? copy : runtime, 'electron.exe')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({ executablePath, env, args: [`--user-data-dir=${dir}`, resolve('.')], cwd: dirname(executablePath), timeout: 20000 })
  const page = await app.firstWindow()
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  page.setDefaultTimeout(9000)
  await page.locator('.login-form').waitFor()
  server.receive('Revision requested: Sampling design', [
    'Dear Author,', '1. Please clarify the sampling method.', '2. Add a comparison with recent work.',
    'Please submit your revision by 2027-05-01 17:00 AoE.', 'Keywords: sampling design', 'Best regards,', 'Editorial Office',
  ].join('\r\n'), Buffer.from('%PDF-1.4\n%%EOF'))
  const account = await page.evaluate(a => window.hue.call('addAccount', a), server.account)
  await page.locator('.intro').waitFor({ state: 'hidden' })
  await page.locator('.row-subject').first().click()
  await page.locator('.revision-entry').click()
  const lab = expr => app.evaluate(({ webContents }, code) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().includes('research=1'))
    return wc?.executeJavaScript(code)
  }, expr)
  const wait = async expr => {
    for (let n = 0; n < 90; n++) {
      if (await lab(expr)) return
      await page.waitForTimeout(100)
    }
    assert.fail(`${expr} 未满足。科研箱：${await lab('document.body.innerText')}`)
  }
  const click = async selector => {
    const query = `document.querySelector(${JSON.stringify(selector)})`
    await wait(`!!${query}?.checkVisibility() && !${query}.disabled`)
    await lab(`${query}.click()`)
  }
  const fill = async (selector, value) => lab(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(value)})
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const shot = async label => {
    if (!process.env.HUE_TEST_SHOT) return
    await wait(`!document.querySelector('.toast') && !document.querySelector('.rev-editor').getAnimations({subtree:true}).length`)
    await lab('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    await app.evaluate(async ({ webContents }, path) => {
      const wc = webContents.getAllWebContents().find(w => w.getURL().includes('research=1'))
      const image = await wc.capturePage()
      process.getBuiltinModule('node:fs').writeFileSync(path, image.toPNG())
    }, resolve('.agent_tmp/revision-' + label + '.png'))
  }
  await wait(`document.querySelectorAll('.rev-item').length === 2 && document.body.innerText.includes('北京时间')`)
  assert.equal(await lab(`document.querySelector('.rev-fields label:last-child input').value`), '2027-05-01 17:00 AoE')
  assert.equal(await lab(`document.querySelector('.rev-letter .translation button').innerText`), '翻译')
  await fill('[list=rev-projects]', '抽样方法研究')
  await fill('[aria-label="逐条回复 1"]', 'We clarified the method in Section 2.')
  await click('.rev-item input')
  await click('.rev-actions button.primary')
  await wait(`document.querySelector('.rev-actions')?.innerText.includes('已保存')`)
  await shot('plan')
  await click('.rev-privacy button')
  await wait(`document.body.innerText.includes('继续返修')`)
  await click('.review-item .btn.small')
  await click('.rev-steps button:nth-child(2)')
  await wait(`document.querySelector('.rev-literature .ps-input-wrap input')?.value === 'sampling design'`)
  const [todo] = await page.evaluate(() => window.hue.call('researchTodos'))
  assert.equal(todo.project, '抽样方法研究')
  assert.equal(todo.done, false)
  assert.ok(todo.note.includes('1/2') && !todo.note.includes('Section 2'))
  const source = resolve(dir, '修改稿.txt')
  writeFileSync(source, 'Revised manuscript')
  await page.evaluate(p => window.hue.call('importPapers', '抽样方法研究', [p]), source)
  await click('.rev-steps button:nth-child(3)')
  await click('.rev-materials details summary')
  await click('.rev-materials details button')
  await wait(`document.querySelectorAll('.rev-files input').length === 2`)
  assert.equal(await lab(`document.querySelectorAll('.rev-files input:checked').length`), 0)
  await lab(`Array.from(document.querySelectorAll('.rev-files label')).find(el => el.innerText.includes('修改稿.txt')).click()`)
  await wait(`document.querySelector('.rev-reply textarea').value.includes('Section 2')`)
  const custom = await lab(`document.querySelector('.rev-reply textarea').value.replace('Best regards,', 'Kind regards,')`)
  await fill('.rev-reply textarea', custom)
  await click('.rev-steps button:first-child')
  await fill('[aria-label="逐条回复 2"]', 'Please see Section 3.')
  await click('.rev-actions button.primary')
  await click('.rev-steps button:nth-child(3)')
  assert.equal(await lab(`document.querySelector('.rev-reply textarea').value`), custom)
  await wait(`document.body.innerText.includes('按最新清单重写') && document.querySelectorAll('.rev-files input:checked').length === 1`)
  await click('.rev-materials details summary')
  await shot('reply')
  await click('.rev-reply .btn.primary')
  await page.locator('.composer .subject-input').waitFor()
  assert.equal(await page.locator('.composer .subject-input').inputValue(), 'Re: Revision requested: Sampling design')
  assert.match(await page.locator('.composer .files').innerText(), /抽样方法研究_\d{8}\.zip/)
  const draft = await page.evaluate(async accountId => {
    const { items } = await window.hue.call('threads', { accountId, view: 'drafts', limit: 10 })
    return window.hue.call('getDraft', items[0].draftId)
  }, account.id)
  assert.equal(draft.to[0].addr, 'office@example.invalid')
  assert.equal(draft.inReplyTo, todo.messageId)
  assert.ok(draft.html.includes('修改稿.txt') && !draft.html.includes('notice.pdf'))
  assert.equal(server.delivered.length, 0)
  console.log('返修界面通过：从原信提取、日期预览、保存待办、恢复进度、检索词、附件入库、仅选中材料打包、打开原信回复草稿，未发送。')
} finally {
  await app?.close()
  await server.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
