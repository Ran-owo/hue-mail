// Windows 交互回归。先运行 npm run build，再运行 node test/drag-research.mjs [打包后的 exe]
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { _electron } from 'playwright-core'
import { startLocalMail } from './local-mail.ts'

const dir = mkdtempSync(resolve(tmpdir(), 'hue-research-drag-'))
const server = await startLocalMail()
let app
try {
  const packaged = process.argv[2]
  const executablePath = resolve(packaged || 'node_modules/electron/dist/electron.exe')
  const args = ['--user-data-dir=' + dir]
  if (!packaged) args.push(resolve('.'))
  app = await _electron.launch({ executablePath, args, cwd: dirname(executablePath), timeout: 15000 })
  const page = await app.firstWindow()
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  page.setDefaultTimeout(6500)
  await page.locator('.login-form').waitFor()
  server.receive('Test Mail', 'offline test')
  await page.evaluate(account => window.hue.call('addAccount', account), server.account)
  await page.locator('.row-subject').first().waitFor()
  await page.locator('.intro').waitFor({state:'hidden'})
  const entry = page.locator('.lab-entry')
  const hint = page.locator('.research-drag')
  const move = async dx => {
    const {x, y} = await entry.boundingBox()
    await page.mouse.move(x + 28, y + 14)
    await page.mouse.down()
    await page.mouse.move(x + 28 + dx, y + 14, {steps: 6})
  }
  const state = () => app.evaluate(({BrowserWindow, BaseWindow, webContents}) => {
    const main = BrowserWindow.getAllWindows()[0]
    const views = webContents.getAllWebContents().filter(w => w.getURL().includes('research=1'))
    const child = main.contentView.children.find(c => c.webContents === views[0])
    return { count: views.length, id: views[0]?.id, windows: BaseWindow.getAllWindows().length,
      bounds: child?.getBounds(), area: main.getContentSize() }
  })
  const lab = code => app.evaluate(({webContents}, code) =>
    webContents.getAllWebContents().find(w => w.getURL().includes('research=1')).executeJavaScript(code), code)
  const waitForLab = async label => {
    for (let n=0; n<50; n++) {
      if ((await state()).count && await lab('document.body.innerText.includes('+JSON.stringify(label)+')')) return
      await page.waitForTimeout(100)
    }
    assert.fail('未显示' + label)
  }
  const press = async label => {
    await waitForLab(label)
    await lab("Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()==="+JSON.stringify(label)+").click()")
    await page.waitForTimeout(350)
  }
  const bar = page.locator('.research-bar')
  const tool = name => bar.getByRole('button',{ name, exact:true }).click()
  const labButton = async name => {
    await lab("Array.from(document.querySelectorAll('button')).find(b=>b.ariaLabel==="+JSON.stringify(name)+").click()")
    await page.waitForTimeout(500)
  }
  const settle = () => page.waitForTimeout(500)
  const assertDocked = async () => {
    await bar.waitFor()
    await settle()
    const {windows, bounds, area} = await state()
    const rect = await bar.boundingBox()
    assert.equal(windows, 1)
    assert.equal(bounds.x, Math.round(rect.x))
    assert.equal(bounds.y, 46)
    assert.equal(bounds.x + bounds.width, area[0])
    assert.equal(await entry.getAttribute('aria-current'), 'page')
    assert.equal(await page.locator('.list').isVisible(),false)
    assert.equal(await page.locator('.research-backdrop').count(),0)
  }
  await move(130)
  await hint.waitFor()
  assert.equal((await state()).count, 0)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await hint.waitFor({state:'hidden'})
  assert.equal((await state()).count, 0)
  console.log('拖动预览期间没有窗口，Esc 可取消')
  await entry.click()
  await waitForLab('课题空间')
  await assertDocked()
  assert(await page.locator('.sidebar').isVisible())
  await tool('隐藏侧边栏')
  await assertDocked()
  assert.equal((await state()).bounds.x,0)
  await tool('显示侧边栏')
  await assertDocked()
  assert((await state()).bounds.x>0)
  await tool('全屏')
  await settle()
  assert.equal((await state()).bounds.y,0)
  await labButton('退出全屏')
  await assertDocked()
  console.log('单击切换、侧栏收放、主窗口全屏通过')
  const slide = await lab(`(async () => {
    const nav = document.querySelector('.lab-header nav')
    const buttons = nav.querySelectorAll('button')
    const glass = nav.querySelector('.lab-lens')
    const at = () => {
      const box = glass.getBoundingClientRect()
      const parent = nav.getBoundingClientRect()
      return [box.x-parent.x,box.y+box.height/2-parent.y,box.width].map(Math.round)
    }
    async function land(index) {
      buttons[index].click()
      for (let n=0;n<150;n++) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        if (buttons[index].getAttribute('aria-pressed')==='true' && !glass.getAnimations().length) return at()
      }
      throw Error('滑块未能落定')
    }
    const start = at()
    buttons[5].click()
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const samples = []
    for (let i=0;i<40;i++) {
      await new Promise(r=>requestAnimationFrame(r))
      samples.push([...at(),glass.getAnimations()[0]?.currentTime])
      if (at()[0] > start[0] + 12) break
    }
    const part = at()
    const stop = await land(2)
    const back = await land(0)
    return {start,part,stop,reduced,samples:samples.slice(-5),back,target:buttons[2].offsetLeft,far:buttons[5].offsetLeft}
  })()`)
  console.log('顶部玻璃滑块', slide)
  if (!slide.reduced) {
    assert(slide.part[0] > slide.start[0] && slide.part[0] < slide.far)
    assert(slide.part[2] > slide.start[2])
  }
  assert(Math.abs(slide.part[1] - slide.start[1]) <= 1)
  assert.equal(slide.stop[0], slide.target)
  assert.deepEqual(slide.back,slide.start)
  await press('新建项目')
  await lab(`{
    const input = document.querySelector('form input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'keep-me')
    input.dispatchEvent(new Event('input', {bubbles:true}))
  }`)
  const first = await state()
  const inbox = page.locator('[data-drop-view=inbox]')
  await inbox.click()
  await bar.waitFor({state:'detached'})
  await page.locator('.list').waitFor()
  await settle()
  await move(3)
  await page.mouse.up()
  await assertDocked()
  assert.equal((await state()).id,first.id)
  assert.equal(await lab("document.querySelector('form input').value"),'keep-me')
  console.log('切回邮件、轻微移动按单击处理，表单保留')
  await move(170)
  await hint.waitFor()
  assert.equal((await state()).windows,1)
  await page.mouse.up()
  await waitForLab('放回主窗口')
  await settle()
  const separate = await state()
  assert.equal(separate.windows, 2)
  assert.equal(separate.id,first.id)
  assert.equal(separate.bounds,undefined)
  assert(await page.locator('.list').isVisible())
  assert.equal(await lab("getComputedStyle(document.querySelector('.lab-page')).borderRadius"),'24px')
  if (process.env.HUE_TEST_SHOT) await app.evaluate(async ({webContents}, target) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().includes('research=1'))
    const image = await wc.capturePage()
    process.getBuiltinModule('node:fs').writeFileSync(target,image.resize({width:900}).toPNG())
  },resolve('.agent_tmp/glass.png'))
  const size = await app.evaluate(({BaseWindow, BrowserWindow})=>{
    const w = BaseWindow.getAllWindows().find(w=> w!==BrowserWindow.getAllWindows()[0])
    const initial = w.getSize()
    w.setSize(780,530)
    return [initial,w.isResizable(),w.getSize()]
  })
  await settle()
  console.log('独立面板尺寸与缩放', size)
  assert(size[1])
  assert.deepEqual(size[2],[780,530])
  assert(await lab('innerWidth <= 780 && innerHeight <= 530'))
  await labButton('全屏')
  await settle()
  assert(await lab("!!document.querySelector('.fullscreen')"))
  await labButton('退出全屏')
  await press('放回主窗口')
  await assertDocked()
  assert.equal(await lab("document.querySelector('form input').value"),'keep-me')
  await tool('独立窗口')
  await waitForLab('放回主窗口')
  await labButton('关闭科研箱')
  await page.bringToFront()
  assert.equal((await state()).count,0)
  await move(170)
  await hint.waitFor()
  assert.equal((await state()).count,0)
  await page.mouse.up()
  await waitForLab('放回主窗口')
  assert.equal((await state()).windows,2)
  await press('放回主窗口')
  await assertDocked()
  console.log('松手独立、调整大小、全屏、放回、关闭、直接拖出通过')
} finally {
  await app?.close()
  await server.close()
  rmSync(dir, {recursive:true, maxRetries:3, force:true})
}
