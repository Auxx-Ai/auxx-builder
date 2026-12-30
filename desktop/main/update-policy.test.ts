import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UpdateStatus } from '../../src/platform/update-status.ts'
import { hasUnwrittenChanges, registerUnwrittenChangesSource } from './unwritten-changes.ts'
import {
  CHECK_INTERVAL_MS,
  decideRestart,
  FIRST_CHECK_DELAY_MS,
  reduceUpdateStatus,
  scheduleChecks,
  shouldCheck,
  updaterEnabled,
} from './update-policy.ts'

test('updates run only in a packaged macOS or Windows app', () => {
  const env = {}
  assert.equal(updaterEnabled({ isPackaged: false, platform: 'darwin', env }), false)
  assert.equal(updaterEnabled({ isPackaged: true, platform: 'darwin', env }), true)
  assert.equal(updaterEnabled({ isPackaged: true, platform: 'win32', env }), true)
  assert.equal(updaterEnabled({ isPackaged: true, platform: 'linux', env }), false)
  const off = { AUXX_DISABLE_AUTO_UPDATE: '1' }
  assert.equal(updaterEnabled({ isPackaged: true, platform: 'darwin', env: off }), false)
})

test('events become the status; a downloaded update stays ready', () => {
  let status: UpdateStatus = { state: 'idle' }
  status = reduceUpdateStatus(status, { type: 'checking-for-update' })
  assert.deepEqual(status, { state: 'checking' })
  status = reduceUpdateStatus(status, { type: 'update-available', version: '0.2.0' })
  status = reduceUpdateStatus(status, { type: 'download-progress', percent: 140 })
  assert.deepEqual(status, { state: 'downloading', version: '0.2.0', percent: 100 })
  status = reduceUpdateStatus(status, { type: 'update-downloaded', version: '0.2.0' })
  assert.deepEqual(status, { state: 'ready', version: '0.2.0' })
  const ready = status
  assert.equal(reduceUpdateStatus(ready, { type: 'error', message: 'offline' }), ready)
  assert.equal(reduceUpdateStatus(ready, { type: 'update-not-available' }), ready)
  assert.deepEqual(reduceUpdateStatus({ state: 'checking' }, { type: 'error', message: 'x' }), {
    state: 'error',
    message: 'x',
  })
})

test('a check starts only from idle or after an error', () => {
  assert.equal(shouldCheck({ state: 'idle' }), true)
  assert.equal(shouldCheck({ state: 'error', message: '' }), true)
  assert.equal(shouldCheck({ state: 'checking' }), false)
  assert.equal(shouldCheck({ state: 'downloading', version: '1', percent: 3 }), false)
  assert.equal(shouldCheck({ state: 'ready', version: '1' }), false)
})

test('Restart to update needs a downloaded update and no unwritten changes', () => {
  const ready: UpdateStatus = { state: 'ready', version: '0.2.0' }
  assert.deepEqual(decideRestart(ready, false), { restarting: true })
  assert.deepEqual(decideRestart(ready, true), {
    restarting: false,
    reason: 'unwritten-changes',
  })
  assert.deepEqual(decideRestart({ state: 'idle' }, false), {
    restarting: false,
    reason: 'not-ready',
  })
})

test('unwritten changes: any source says yes, a failing source counts as yes', async () => {
  assert.equal(await hasUnwrittenChanges(), false)
  const clean = registerUnwrittenChangesSource('clean', () => false)
  assert.equal(await hasUnwrittenChanges(), false)
  const dirty = registerUnwrittenChangesSource('dirty', async () => true)
  assert.equal(await hasUnwrittenChanges(), true)
  dirty()
  const failing = registerUnwrittenChangesSource('failing', () => {
    throw new Error('no answer')
  })
  assert.equal(await hasUnwrittenChanges(), true)
  failing()
  clean()
  assert.equal(await hasUnwrittenChanges(), false)
})

test('checks run after the first delay, then every interval after the last one settled', async () => {
  const pending: { callback: () => void; ms: number }[] = []
  const timers = {
    setTimeout: (callback: () => void, ms: number) => pending.push({ callback, ms }),
    clearTimeout: () => {
      pending.length = 0
    },
  }
  let checks = 0
  const stop = scheduleChecks(async () => {
    checks += 1
    if (checks === 2) throw new Error('feed missing')
  }, timers)
  const fire = async () => {
    const next = pending.shift()
    assert.ok(next)
    next.callback()
    await new Promise((resolve) => setImmediate(resolve))
    return next.ms
  }
  assert.equal(await fire(), FIRST_CHECK_DELAY_MS)
  assert.equal(await fire(), CHECK_INTERVAL_MS)
  // A failed check still schedules the next one.
  assert.equal(await fire(), CHECK_INTERVAL_MS)
  assert.equal(checks, 3)
  stop()
  assert.equal(pending.length, 0)
})
