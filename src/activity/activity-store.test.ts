import { describe, expect, it, vi } from 'vitest'
import { createActivityStore, RECENT_ACTIVITY_LIMIT } from './activity-store'

const app = { kind: 'app' } as const

describe('activity store', () => {
  it('runs a task from start through updates to its end, then keeps it as recent', () => {
    let now = 10
    const store = createActivityStore(() => now)
    const handle = store.start({ kind: 'export', scope: app, detail: 'a.pdf' })
    expect(store.snapshot().running).toMatchObject([
      { id: handle.id, kind: 'export', state: 'running', startedAt: 10, detail: 'a.pdf' },
    ])
    handle.update({ done: 2, total: 5 })
    expect(store.snapshot().running[0]).toMatchObject({ done: 2, total: 5 })
    now = 40
    handle.fail('Disk full')
    const { running, recent } = store.snapshot()
    expect(running).toEqual([])
    expect(recent[0]).toMatchObject({
      id: handle.id,
      state: 'failed',
      error: 'Disk full',
      endedAt: 40,
    })
  })

  it('ignores calls on a task that already ended', () => {
    const store = createActivityStore(() => 0)
    const handle = store.start({ kind: 'job', scope: app })
    handle.canceled()
    const ended = store.snapshot()
    handle.update({ done: 1, total: 2 })
    handle.done()
    expect(store.snapshot()).toBe(ended)
    expect(ended.recent[0].state).toBe('canceled')
  })

  it('keeps only the newest ended tasks, newest first', () => {
    const store = createActivityStore(() => 0)
    const ids: number[] = []
    for (let index = 0; index < RECENT_ACTIVITY_LIMIT + 2; index++) {
      const handle = store.start({ kind: 'job', scope: app })
      ids.push(handle.id)
      handle.done()
    }
    const recent = store.snapshot().recent.map((task) => task.id)
    expect(recent).toHaveLength(RECENT_ACTIVITY_LIMIT)
    expect(recent[0]).toBe(ids.at(-1))
    expect(recent).not.toContain(ids[0])
  })

  it('gives the same snapshot until something changes, and notifies on each change', () => {
    const store = createActivityStore(() => 0)
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    const empty = store.snapshot()
    expect(store.snapshot()).toBe(empty)
    store.clearRecent()
    expect(store.snapshot()).toBe(empty)
    expect(listener).not.toHaveBeenCalled()
    const handle = store.start({ kind: 'job', scope: app })
    const started = store.snapshot()
    expect(started).not.toBe(empty)
    expect(store.snapshot()).toBe(started)
    handle.done()
    store.clearRecent()
    expect(store.snapshot().recent).toEqual([])
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
    store.start({ kind: 'job', scope: app })
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('keeps the snapshot and notifies no one for an update that changes nothing', () => {
    const store = createActivityStore(() => 0)
    const handle = store.start({ kind: 'job', scope: app, done: 1, total: 4, detail: 'a' })
    const listener = vi.fn()
    store.subscribe(listener)
    const before = store.snapshot()
    handle.update({ done: 1, detail: 'a' })
    expect(store.snapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
    handle.update({ done: 2 })
    expect(store.snapshot().running[0].done).toBe(2)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
