import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BURST_LIMIT,
  createWindowOpenGuard,
  overWindowCap,
  quietWindowsFromEnv,
  windowCapFromEnv,
} from './window-guard.ts'

test('a burst of windows nobody asked for is refused past the limit; the person is never refused', () => {
  let now = 0
  const guard = createWindowOpenGuard({ limit: 3, windowMs: 1000, now: () => now })
  assert.equal(guard.allow('restore'), true)
  assert.equal(guard.allow('renderer'), true)
  assert.equal(guard.allow('system'), true)
  assert.equal(guard.allow('renderer'), false)
  assert.equal(guard.allow('restore'), false)
  // New window from the menu still opens.
  assert.equal(guard.allow('user'), true)
  // Once the burst is over, windows open again.
  now = 1500
  assert.equal(guard.allow('renderer'), true)
})

test('a loop of renderer opens makes at most the limit of windows', () => {
  const guard = createWindowOpenGuard()
  let made = 0
  for (let i = 0; i < 500; i++) if (guard.allow('renderer')) made++
  assert.equal(made, BURST_LIMIT)
})

test('the test switches: the window cap and quiet windows', () => {
  assert.equal(windowCapFromEnv({}), undefined)
  assert.equal(windowCapFromEnv({ AUXX_DESKTOP_MAX_WINDOWS: '8' }), 8)
  assert.equal(windowCapFromEnv({ AUXX_DESKTOP_MAX_WINDOWS: 'many' }), undefined)
  assert.equal(windowCapFromEnv({ AUXX_DESKTOP_MAX_WINDOWS: '0' }), undefined)
  assert.equal(overWindowCap(8, 8), false)
  assert.equal(overWindowCap(9, 8), true)
  assert.equal(overWindowCap(500, undefined), false)
  assert.equal(quietWindowsFromEnv({ AUXX_DESKTOP_QUIET_WINDOWS: '1' }), true)
  assert.equal(quietWindowsFromEnv({ AUXX_DESKTOP_QUIET_WINDOWS: '0' }), false)
  assert.equal(quietWindowsFromEnv({}), false)
})
