// Windows 交互回归测试。node test/drag-reader.mjs "…/win-unpacked/Hue Mail.exe"
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { startLocalMail } from './local-mail.ts'

const executablePath = resolve(process.argv[2])
const dir = mkdtempSync(resolve(tmpdir(), 'hue-drag-'))
const server = await startLocalMail()
let app
try {
  server.receive('DragCheck', 'body for drag')
  app = await _electron.launch({ executablePath, cwd: dirname(executablePath), args: ['--user-data-dir=' + dir] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  await page.locator('.login-form').waitFor()
  await page.evaluate(account => window.hue.call('addAccount', account), server.account)
  const row = page.locator('.row-subject').first()
  const hint = page.locator('.thread-drag')
  const reader = page.locator('.reader')
  await row.waitFor()
  await page.locator('.intro').waitFor({ state: 'hidden' })
  const start = async () => {
    const { x, y } = await row.boundingBox()
    await page.mouse.move(x + 24, y + 9)
    await page.mouse.down()
    return { x: x + 24, y: y + 9 }
  }
  const pop = async () => {
    await hint.filter({ hasText: '松开在新窗口打开' }).waitFor()
    const opened = app.waitForEvent('window', { timeout: 7000 })
    await page.mouse.up()
    const window = await opened
    await window.locator('.reader.detached h1').waitFor({ timeout: 8000 })
    await window.frameLocator('iframe').first().getByText('body for drag').waitFor({ timeout: 8000 })
    await window.close()
    await page.bringToFront()
    await hint.waitFor({ state: 'detached' })
  }
  const main = await app.browserWindow(page)
  await main.evaluate(w => w.maximize())
  await page.waitForFunction(() => outerWidth >= screen.availWidth - 4)
  assert.ok(await main.evaluate(w => w.isMaximized()))
  const short = await start()
  await page.mouse.move(short.x + 52, short.y, { steps: 6 })
  await pop()
  await page.locator('.reader.blank').waitFor()
  console.log('短拖独立打开，不改变主窗口选择')

  const area = await reader.boundingBox()
  await start()
  await page.mouse.move(area.x + 90, area.y + 205, { steps: 10 })
  await hint.waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await hint.waitFor({ state: 'detached' })
  await page.locator('.reader.blank').waitFor()
  assert.equal(app.windows().length, 1)
  console.log('Esc 取消')

  await row.click()
  const body = page.locator('.reader iframe').first()
  await body.waitFor()
  const box = await body.boundingBox()
  await start()
  await page.mouse.move(box.x + 18, box.y + 8, { steps: 12 })
  await pop()
  console.log('单击预览，拖进正文独立打开')

  await main.evaluate(w => { w.unmaximize(); w.setSize(950, 620) })
  await page.waitForFunction(() => innerWidth <= 970)
  const size = await page.evaluate(() => innerWidth)
  await start()
  await page.mouse.move(size + 50, 220, { steps: 16 })
  await pop()
  console.log('拖过主窗口边缘')

  const opened = app.waitForEvent('window', { timeout: 7000 })
  await row.dblclick()
  const popup = await opened
  await popup.locator('.reader.detached h1').waitFor({ timeout: 8000 })
  await popup.close()
  await page.bringToFront()
  console.log('双击正常')
  const archive = page.locator('[data-drop-view="archive"]')
  const dest = await archive.boundingBox()
  await start()
  await page.mouse.move(dest.x + 30, dest.y + 15, { steps: 10 })
  await page.locator('.nav-item.over').waitFor()
  await page.mouse.up()
  await row.waitFor({ state: 'detached' })
  assert.equal(app.windows().length, 1)
  await archive.click()
  await row.waitFor()
  assert.equal(await row.textContent(), 'DragCheck')
  console.log('侧栏归档仍可拖放')
} finally {
  await app?.close()
  await server.close()
  rmSync(dir, { recursive: true, maxRetries: 3, force: true })
}
