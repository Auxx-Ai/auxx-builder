import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActivityStore } from './activity-store'
import {
  ACTIVITY_MIN_SHOWN_MS,
  ACTIVITY_NOTIFY_INTERVAL_MS,
  ACTIVITY_SHOW_DELAY_MS,
  type ActivityPresenter,
  type ActivityTimers,
  createActivityPresenter,
} from './presenter'

const app = { kind: 'app' } as const
const timers: ActivityTimers = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

let presenter: ActivityPresenter | undefined

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  presenter?.dispose()
  presenter = undefined
  vi.useRealTimers()
})

function setup() {
  const store = createActivityStore(() => Date.now())
  presenter = createActivityPresenter(store, timers)
  const listener = vi.fn()
  presenter.subscribe(listener)
  const shownIds = () => presenter!.snapshot().shown.map((task) => task.id)
  return { store, presenter, listener, shownIds }
}

describe('activity presenter timing', () => {
  it('never shows a task that ends before the delay', () => {
    const { store, shownIds } = setup()
    const handle = store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS - 1)
    handle.done()
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS * 2)
    expect(shownIds()).toEqual([])
    // The ended task still reaches the task list's recent entries.
    expect(presenter!.snapshot().recent.map((task) => task.id)).toEqual([handle.id])
  })

  it('shows a running task once the delay has passed', () => {
    const { store, shownIds } = setup()
    const handle = store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS - 1)
    expect(shownIds()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(shownIds()).toEqual([handle.id])
  })

  it('keeps an ended task shown for the minimum time, in its ended state', () => {
    const { store, shownIds } = setup()
    const handle = store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS)
    handle.fail('Broken')
    vi.advanceTimersByTime(ACTIVITY_MIN_SHOWN_MS - 1)
    expect(presenter!.snapshot().shown).toMatchObject([{ id: handle.id, state: 'failed' }])
    vi.advanceTimersByTime(1)
    expect(shownIds()).toEqual([])
  })

  it('lets a task shown longer than the minimum go as soon as it ends', () => {
    const { store, shownIds } = setup()
    const handle = store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS + ACTIVITY_MIN_SHOWN_MS)
    handle.done()
    vi.advanceTimersByTime(0)
    expect(shownIds()).toEqual([])
  })

  it('follows the store a tick later, never inside its change', () => {
    const { store, listener } = setup()
    const before = presenter!.snapshot()
    listener.mockClear()
    store.start({ kind: 'job', scope: app })
    expect(listener).not.toHaveBeenCalled()
    expect(presenter!.snapshot()).toBe(before)
    vi.advanceTimersByTime(0)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(presenter!.snapshot().running).toHaveLength(1)
  })

  it('keeps the shown list object while only progress outside it changes', () => {
    const { store } = setup()
    const shownTask = store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS)
    const first = presenter!.snapshot()
    store.start({ kind: 'export', scope: app })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS)
    const second = presenter!.snapshot()
    expect(second).not.toBe(first)
    expect(second.shown).toBe(first.shown)
    shownTask.update({ done: 1, total: 2 })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS)
    expect(presenter!.snapshot().shown).not.toBe(first.shown)
  })
})

describe('activity presenter notifications', () => {
  it('passes a burst of progress reports on as one notification per interval, with the last report', () => {
    const { store, listener } = setup()
    const handle = store.start({ kind: 'job', scope: app, done: 0, total: 100 })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS)
    listener.mockClear()
    for (let done = 1; done <= 50; done++) handle.update({ done })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS - 1)
    expect(listener).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(presenter!.snapshot().running[0].done).toBe(50)
  })

  it('follows the first change after a quiet spell a tick later', () => {
    const { store, listener } = setup()
    const handle = store.start({ kind: 'job', scope: app, done: 0, total: 2 })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS + ACTIVITY_NOTIFY_INTERVAL_MS)
    listener.mockClear()
    handle.update({ done: 1 })
    vi.advanceTimersByTime(0)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the same snapshot and notifies no one for a report that changes nothing', () => {
    const { store, listener } = setup()
    const handle = store.start({ kind: 'job', scope: app, done: 1, total: 2 })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS + ACTIVITY_NOTIFY_INTERVAL_MS)
    const before = presenter!.snapshot()
    listener.mockClear()
    handle.update({ done: 1, total: 2 })
    vi.advanceTimersByTime(ACTIVITY_NOTIFY_INTERVAL_MS)
    expect(listener).not.toHaveBeenCalled()
    expect(presenter!.snapshot()).toBe(before)
  })

  it('keeps show times exact while notifications wait for the interval', () => {
    const { store, shownIds } = setup()
    store.start({ kind: 'job', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS)
    // Just notified: this change waits for the interval, its show time does not.
    const second = store.start({ kind: 'export', scope: app })
    vi.advanceTimersByTime(ACTIVITY_SHOW_DELAY_MS - 1)
    expect(shownIds()).not.toContain(second.id)
    vi.advanceTimersByTime(1)
    expect(shownIds()).toContain(second.id)
  })
})
