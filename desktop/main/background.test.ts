import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { test } from 'node:test'
import {
  activateOpens,
  BACKGROUND_ARGUMENT,
  createWindowKeeper,
  type KeptWindow,
  startsInBackground,
  type WindowRole,
} from './background.ts'
import { clickOpens, encodePng, glyphCoverage, trayIconPng, trayMenuTemplate } from './tray.ts'

class FakeWindow implements KeptWindow {
  destroyed = false
  visible: boolean
  minimized = false
  focused = 0
  readonly role: WindowRole
  private readonly onClose: (window: FakeWindow) => void
  constructor(role: WindowRole, onClose: (window: FakeWindow) => void) {
    this.role = role
    this.onClose = onClose
    this.visible = role === 'visible'
  }
  isDestroyed = () => this.destroyed
  isVisible = () => this.visible
  isMinimized = () => this.minimized
  restore() {
    this.minimized = false
  }
  show() {
    this.visible = true
  }
  focus() {
    this.focused++
  }
  close() {
    if (this.destroyed) return
    this.destroyed = true
    this.visible = false
    this.onClose(this)
  }
}

function setup() {
  const made: FakeWindow[] = []
  const visibility: boolean[] = []
  const revealed: FakeWindow[] = []
  const keeper = createWindowKeeper<FakeWindow>({
    reveal: (window) => revealed.push(window),
    create(role) {
      const window = new FakeWindow(role, (closed) => keeper.closed(closed))
      made.push(window)
      return window
    },
    onVisibility: (visible) => visibility.push(visible),
  })
  return { keeper, made, visibility, revealed }
}

test('the last window closing leaves a hidden window serving agents (decision 3)', () => {
  const { keeper, made, visibility } = setup()
  const first = keeper.start([])
  assert.equal(first.role, 'visible')
  first.close()
  assert.equal(made.length, 2)
  assert.equal(made[1]?.role, 'background')
  assert.equal(made[1]?.visible, false)
  assert.equal(keeper.main(), made[1])
  // The Dock icon follows: shown, then hidden with only the hidden window.
  assert.deepEqual(visibility, [true, false])
})

test('Open shows the hidden window with the start page; Open again brings it to the front', () => {
  const { keeper, made, visibility, revealed } = setup()
  const hidden = keeper.start([BACKGROUND_ARGUMENT])
  assert.equal(hidden.role, 'background')
  assert.equal(hidden.visible, false)
  assert.equal(keeper.main(), hidden)
  const shown = keeper.open()
  // One window: the hidden one, its documents written and the start page loaded (`reveal`).
  assert.equal(shown, hidden)
  assert.deepEqual(revealed, [hidden])
  assert.equal(hidden.visible, true)
  assert.equal(keeper.roleOf(hidden), 'visible')
  assert.equal(made.length, 1)
  shown.minimized = true
  assert.equal(keeper.open(), shown)
  assert.equal(shown.minimized, false)
  assert.equal(shown.focused, 2)
  assert.equal(made.length, 1)
  assert.deepEqual(visibility, [false, true])
  // With every window gone, Open makes a new one.
  keeper.beginQuit()
  shown.close()
  assert.equal(keeper.main(), undefined)
})

test('a quit closes every window without a hidden one taking over', () => {
  const { keeper, made } = setup()
  const window = keeper.start([])
  keeper.beginQuit()
  window.close()
  assert.equal(made.length, 1)
  assert.equal(keeper.main(), undefined)
  assert.equal(keeper.quitting, true)
})

test('the hidden window shown for a consent question counts as open', () => {
  const { keeper, made } = setup()
  const hidden = keeper.start([BACKGROUND_ARGUMENT])
  hidden.show()
  keeper.shown(hidden)
  assert.equal(keeper.roleOf(hidden), 'visible')
  assert.equal(keeper.open(), hidden)
  assert.equal(made.length, 1)
})

test('the app starts in the background only when asked, and ignores the launch’s own activate', () => {
  assert.equal(startsInBackground(['/app', BACKGROUND_ARGUMENT]), true)
  assert.equal(startsInBackground(['/app', '/tmp/a.auxx']), false)
  assert.equal(activateOpens(true, 1000, 1500), false)
  assert.equal(activateOpens(true, 1000, 5000), true)
  assert.equal(activateOpens(false, 1000, 1001), true)
})

test('the tray menu opens and quits; a click opens it on Windows', () => {
  const calls: string[] = []
  const menu = trayMenuTemplate({ open: () => calls.push('open'), quit: () => calls.push('quit') })
  assert.deepEqual(
    menu.map((item) => ('label' in item ? item.label : '-')),
    ['Open Auxx Builder', '-', 'Quit Auxx Builder'],
  )
  for (const item of menu) if ('click' in item) item.click()
  assert.deepEqual(calls, ['open', 'quit'])
  assert.equal(clickOpens('win32'), true)
  assert.equal(clickOpens('darwin'), false)
})

test('the tray picture is a PNG of the glyph at its size', () => {
  const png = trayIconPng(32, 'darwin')
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(png.buffer, png.byteOffset)
  assert.equal(view.getUint32(16), 32)
  assert.equal(view.getUint32(20), 32)
  const coverage = glyphCoverage(16)
  // The roof's peak and the door: covered above, open in the door.
  assert.ok(coverage[5 * 16 + 8]! > 0.9)
  assert.equal(coverage[12 * 16 + 8], 0)
  // The image data inflates to one filter byte and 4 bytes per pixel per row.
  const rgba = new Uint8Array(4 * 4 * 4).fill(255)
  const small = encodePng(4, 4, rgba)
  const idatLength = new DataView(small.buffer, small.byteOffset).getUint32(33)
  const rows = inflateSync(small.subarray(41, 41 + idatLength))
  assert.equal(rows.length, 4 * (4 * 4 + 1))
})

test('a new window on a target: the hidden one revealed with it, else a new visible one (DW2)', () => {
  const made: { role: WindowRole; target?: string }[] = []
  const revealed: (string | undefined)[] = []
  const keeper = createWindowKeeper<FakeWindow, string>({
    create(role, target) {
      made.push({ role, ...(target !== undefined ? { target } : {}) })
      return new FakeWindow(role, (closed) => keeper.closed(closed))
    },
    reveal: (_window, target) => revealed.push(target),
  })
  const hidden = keeper.start([BACKGROUND_ARGUMENT])
  assert.equal(keeper.openNew('/a.pdf'), hidden)
  assert.deepEqual(revealed, ['/a.pdf'])
  assert.equal(keeper.roleOf(hidden), 'visible')
  const second = keeper.openNew('/b.pdf')
  assert.notEqual(second, hidden)
  assert.deepEqual(made, [{ role: 'background' }, { role: 'visible', target: '/b.pdf' }])
  // Open Auxx Builder brings the most recent visible one forward, making none.
  assert.equal(keeper.open(), second)
  assert.equal(made.length, 2)
})
