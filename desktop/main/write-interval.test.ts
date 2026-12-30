import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_WRITE_INTERVAL_MINUTES,
  FileWriteScheduler,
  type IntervalTimers,
  normalizeWriteInterval,
} from './write-interval.ts'

/** Interval timers a test advances by hand. */
function fakeTimers() {
  let now = 0
  let id = 0
  const intervals = new Map<number, { every: number; next: number; callback: () => void }>()
  const timers: IntervalTimers = {
    setInterval: (callback, ms) => {
      intervals.set(++id, { every: ms, next: now + ms, callback })
      return id
    },
    clearInterval: (handle) => void intervals.delete(handle as number),
  }
  const advance = async (ms: number) => {
    const end = now + ms
    for (;;) {
      const due = [...intervals.values()]
        .filter((entry) => entry.next <= end)
        .sort((a, b) => a.next - b.next)[0]
      if (!due) break
      now = due.next
      due.next += due.every
      due.callback()
      await new Promise((resolve) => setImmediate(resolve))
    }
    now = end
  }
  return { timers, advance, count: () => intervals.size }
}

test('the interval is one of the choices; anything else is the default of 5 minutes', () => {
  assert.equal(DEFAULT_WRITE_INTERVAL_MINUTES, 5)
  for (const value of [1, 2, 5, 10, 15, null]) assert.equal(normalizeWriteInterval(value), value)
  for (const value of [0, 3, '5', undefined, 60]) assert.equal(normalizeWriteInterval(value), 5)
})

test('the scheduler writes every N minutes and not at all when Off', async () => {
  const { timers, advance, count } = fakeTimers()
  let ticks = 0
  const scheduler = new FileWriteScheduler(() => void ticks++, timers)
  scheduler.setInterval(5)
  await advance(4 * 60_000)
  assert.equal(ticks, 0)
  await advance(60_000)
  assert.equal(ticks, 1)
  await advance(10 * 60_000)
  assert.equal(ticks, 3)
  scheduler.setInterval(null)
  assert.equal(scheduler.minutes, null)
  assert.equal(count(), 0)
  await advance(60 * 60_000)
  assert.equal(ticks, 3)
})

test('changing the interval starts the count again', async () => {
  const { timers, advance, count } = fakeTimers()
  let ticks = 0
  const scheduler = new FileWriteScheduler(() => void ticks++, timers)
  scheduler.setInterval(5)
  await advance(4 * 60_000)
  scheduler.setInterval(2)
  assert.equal(count(), 1)
  await advance(60_000)
  assert.equal(ticks, 0)
  await advance(60_000)
  assert.equal(ticks, 1)
  scheduler.stop()
  assert.equal(count(), 0)
})

test('a write still running when the next is due is not doubled', async () => {
  const { timers, advance } = fakeTimers()
  let started = 0
  let release: () => void = () => {}
  const scheduler = new FileWriteScheduler(
    () =>
      new Promise<void>((resolve) => {
        started++
        release = resolve
      }),
    timers,
  )
  scheduler.setInterval(1)
  await advance(3 * 60_000)
  assert.equal(started, 1)
  release()
  await new Promise((resolve) => setImmediate(resolve))
  await advance(60_000)
  assert.equal(started, 2)
})
