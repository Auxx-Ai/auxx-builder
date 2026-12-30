import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  parseTileWindowFeatures,
  tileWindowFeatures,
  tileWindowFrameName,
  tileWindowIdOf,
} from '../../src/platform/tile-window-frame.ts'
import {
  createTileWindowRegistry,
  decideTileWindowOpen,
  isWindowBounds,
  placeTileWindow,
  TILE_WINDOW_CASCADE,
  TILE_WINDOW_MIN_SIZE,
  tileWindowOptions,
  tileWindowSettings,
  dragGhostOptions,
  dragGhostPage,
  isScreenPoint,
} from './tile-windows-policy.ts'

const app = { appWindow: true }

test('TW13: only about:blank as auxx-tile-<id> from an app window opens a tile window', () => {
  const name = tileWindowFrameName('window-1')
  assert.deepEqual(decideTileWindowOpen({ url: 'about:blank', frameName: name }, app), {
    kind: 'tile',
    id: 'window-1',
  })
  // Another page, another opener (the hidden window, a tile window) or a bad id: refused.
  for (const [url, frameName, opener] of [
    ['app://bundle/', name, app],
    ['https://auxx.ai/', name, app],
    ['about:blank#x', name, app],
    ['about:blank', name, { appWindow: false }],
    ['about:blank', 'auxx-tile-', app],
    ['about:blank', 'auxx-tile-a/b', app],
    ['about:blank', `auxx-tile-${'x'.repeat(129)}`, app],
  ] as const)
    assert.deepEqual(decideTileWindowOpen({ url, frameName }, opener), { kind: 'deny' }, url)
  // Any other window.open is the app's usual rule.
  assert.deepEqual(decideTileWindowOpen({ url: 'about:blank', frameName: '' }, app), {
    kind: 'other',
  })
  assert.deepEqual(decideTileWindowOpen({ url: 'https://auxx.ai/', frameName: '_blank' }, app), {
    kind: 'other',
  })
})

test('frame names and features round-trip between the renderer and the main process', () => {
  assert.equal(tileWindowIdOf(tileWindowFrameName('abc_D-9')), 'abc_D-9')
  assert.equal(tileWindowIdOf('other'), null)
  const features = tileWindowFeatures({ x: -1200.6, y: 40, width: 900, height: 700 })
  assert.equal(features, 'left=-1201,top=40,width=900,height=700')
  assert.deepEqual(parseTileWindowFeatures(features), { x: -1201, y: 40, width: 900, height: 700 })
  assert.equal(tileWindowFeatures(undefined), '')
  assert.deepEqual(parseTileWindowFeatures('width=abc, height = 300,noopener'), { height: 300 })
})

const primary = { workArea: { x: 0, y: 25, width: 1728, height: 1092 }, primary: true }
const external = { workArea: { x: 1728, y: 0, width: 2560, height: 1415 }, primary: false }
const opener = { x: 100, y: 100, width: 1440, height: 900 }

test('TW9: a tile window opens where asked while that is on a display, else cascaded', () => {
  const onExternal = { x: 2000, y: 100, width: 1200, height: 800 }
  assert.deepEqual(placeTileWindow(onExternal, opener, [primary, external]), onExternal)
  // The monitor is gone: beside the opener, at the size asked for.
  assert.deepEqual(placeTileWindow(onExternal, opener, [primary]), {
    x: opener.x + TILE_WINDOW_CASCADE,
    y: opener.y + TILE_WINDOW_CASCADE,
    width: 1200,
    height: 800,
  })
  // No place asked: the opener's size, cascaded, kept inside the display.
  assert.deepEqual(placeTileWindow({}, opener, [primary]), {
    x: 132,
    y: 132,
    width: 1440,
    height: 900,
  })
  const big = placeTileWindow({}, { x: 600, y: 300, width: 1728, height: 1092 }, [primary])
  assert.deepEqual(big, primary.workArea)
  // Too small or half off the display: grown to the minimum, moved inside.
  assert.deepEqual(
    placeTileWindow({ x: 1600, y: 30, width: 100, height: 100 }, opener, [primary]),
    {
      x: 1728 - TILE_WINDOW_MIN_SIZE.width,
      y: 30,
      width: TILE_WINDOW_MIN_SIZE.width,
      height: TILE_WINDOW_MIN_SIZE.height,
    },
  )
})

test('TW10, TW13: the options turn throttling off and load no preload', () => {
  const options = tileWindowOptions({
    bounds: { x: 1, y: 2, width: 800, height: 600 },
    title: 'Plan — Tower A',
    fullScreen: true,
  })
  assert.equal(options.webPreferences.backgroundThrottling, false)
  assert.equal(options.webPreferences.preload, undefined)
  assert.equal(options.webPreferences.sandbox, true)
  assert.equal(options.webPreferences.contextIsolation, true)
  assert.equal(options.fullscreen, true)
  assert.equal(options.title, 'Plan — Tower A')
  assert.deepEqual([options.x, options.y, options.width, options.height], [1, 2, 800, 600])
})

test('what the renderer sends is checked', () => {
  assert.equal(isWindowBounds({ x: 0, y: 0, width: 10, height: 10 }), true)
  for (const bad of [
    null,
    {},
    { x: 0, y: 0, width: 0, height: 10 },
    { x: '1', y: 0, width: 1, height: 1 },
  ])
    assert.equal(isWindowBounds(bad), false)
  assert.deepEqual(tileWindowSettings({ title: 'A', fullScreen: 'yes', representedFile: null }), {
    title: 'A',
    representedFile: null,
  })
  assert.deepEqual(tileWindowSettings('x'), {})
  assert.equal(tileWindowSettings({ title: 'x'.repeat(900) }).title?.length, 500)
})

test('the registry keeps windows per opener and settings sent before the window', () => {
  const registry = createTileWindowRegistry<{ name: string }>()
  assert.equal(registry.configure(1, 'a', { title: 'Plan' }), undefined)
  assert.equal(registry.configure(1, 'a', { fullScreen: true }), undefined)
  assert.deepEqual(registry.pending(1, 'a'), { title: 'Plan', fullScreen: true })
  const window = { name: 'a' }
  assert.deepEqual(registry.add(1, 'a', window), { title: 'Plan', fullScreen: true })
  assert.deepEqual(registry.pending(1, 'a'), {})
  assert.equal(registry.configure(1, 'a', { title: 'Iso' }), window)
  assert.equal(registry.get(2, 'a'), undefined)
  registry.add(2, 'b', { name: 'b' })
  assert.equal(registry.openerOf(window), 1)
  assert.deepEqual(registry.ofOpener(1), [['a', window]])
  registry.configure(1, 'c', { title: 'Later' })
  registry.forget(1)
  assert.deepEqual(registry.ofOpener(1), [])
  assert.deepEqual(registry.pending(1, 'c'), {})
  assert.equal(registry.ofOpener(2).length, 1)
  registry.remove(2, 'b')
  assert.equal(registry.openerOf(window), undefined)
})

test('a dragged tab’s picture: screen points checked, the image filling a sandboxed page', () => {
  assert.equal(isScreenPoint({ x: 1, y: 2 }), true)
  assert.equal(isScreenPoint({ x: 1 }), false)
  assert.equal(isScreenPoint({ x: Number.NaN, y: 2 }), false)
  assert.equal(isScreenPoint(null), false)
  const page = decodeURIComponent(dragGhostPage('data:image/png;base64,AAAA'))
  assert.match(page, /^data:text\/html;charset=utf-8,/)
  assert.match(page, /<img src="data:image\/png;base64,AAAA"/)
  const options = dragGhostOptions()
  assert.equal(options.focusable, false)
  assert.equal(options.webPreferences?.javascript, false)
})
