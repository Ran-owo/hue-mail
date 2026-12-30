const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const sky = document.querySelector<HTMLElement>('.haze')!
let drift: Animation | undefined
let release: (() => void) | undefined

// 复用静态渐变。连点从当前偏移继续，保持亮度不变。
function shiftSky(event: PointerEvent) {
  const x = event.clientX < innerWidth / 2 ? 6 : -6
  const y = event.clientY < innerHeight / 2 ? 4 : -4
  const current = getComputedStyle(sky).transform
  drift?.cancel()
  drift = sky.animate([
    { transform: current },
    { transform: `translate3d(${x}px, ${y}px, 0)`, offset: .34 },
    { transform: `translate3d(${-x * .2}px, ${-y * .2}px, 0)`, offset: .76 },
    { transform: 'none' },
  ], { duration: 960, easing: 'ease-in-out' })
}

function releasePress() {
  release?.()
  release = undefined
}

document.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || reducedMotion.matches || !(event.target instanceof Element)) return
  releasePress()
  const target = event.target.closest<HTMLElement>('button, .row, .login-options select')
  if (!target || target.matches(':disabled, .lab-header nav button')) return
  shiftSky(event)
  if (target.matches('select')) return

  const down = target.offsetWidth > 108 ? '.982 .96' : '.935'
  const press = target.animate([{ scale: '1' }, { scale: down }], { duration: 85, easing: 'ease-out', fill: 'forwards' })
  release = () => {
    press.finished.then(() => {
      press.cancel()
      if (!target.isConnected) return
      target.animate([{ scale: down }, { scale: '1' }], {
        duration: 430,
        easing: 'linear(0, .17 5%, .57 11%, 1 18%, 1.22 26%, 1.16 32%, 1 43%, .952 51%, .974 58%, 1.012 72%, 1)',
      })
    })
  }
})
window.addEventListener('pointerup', releasePress, true)
window.addEventListener('pointercancel', releasePress, true)
window.addEventListener('dragstart', releasePress, true)
window.addEventListener('blur', releasePress)
