import { describe, expect, it, vi } from 'vitest'
import { createActivityStore } from './activity-store'
import { createActivityBurst, type FrameScheduler, startCoalesced } from './coalesce'

/** A frame scheduler the test runs by hand. */
function manualFrames() {
  const queue: (() => void)[] = []
  const schedule: FrameScheduler = (callback) => {
    queue.push(callback)
  }
  const frame = () => {
    for (const callback of queue.splice(0)) callback()
  }
  return { schedule, frame, queued: () => queue.length }
}

const app = { kind: 'app' } as const

describe('coalesced updates', () => {
  it('passes many updates in one frame to the store once, with the latest values', () => {
    const store = createActivityStore(() => 0)
    const frames = manualFrames()
    const listener = vi.fn()
    const task = startCoalesced({ kind: 'job', scope: app }, { store, schedule: frames.schedule })
    store.subscribe(listener)
    for (let done = 1; done <= 100; done++) task.update({ done, total: 100 })
    expect(listener).not.toHaveBeenCalled()
    expect(frames.queued()).toBe(1)
    frames.frame()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.snapshot().running[0]).toMatchObject({ done: 100, total: 100 })
  })

  it('drops an update still queued when the task ends', () => {
    const store = createActivityStore(() => 0)
    const frames = manualFrames()
    const task = startCoalesced({ kind: 'job', scope: app }, { store, schedule: frames.schedule })
    task.update({ done: 5, total: 10 })
    task.done()
    frames.frame()
    expect(store.snapshot().recent[0]).toMatchObject({ state: 'done' })
    expect(store.snapshot().recent[0].done).toBeUndefined()
  })
})

describe('activity burst', () => {
  it('is one task over a burst, counting done of total, ending when nothing is pending', () => {
    const store = createActivityStore(() => 0)
    const frames = manualFrames()
    const burst = createActivityBurst(
      { kind: 'family.evaluate', scope: app },
      { store, schedule: frames.schedule },
    )
    burst.pending(3)
    expect(store.snapshot().running).toMatchObject([{ kind: 'family.evaluate', done: 0, total: 3 }])
    burst.pending(2)
    burst.pending(4)
    burst.pending(1)
    frames.frame()
    expect(store.snapshot().running).toHaveLength(1)
    expect(store.snapshot().running[0]).toMatchObject({ done: 4, total: 5 })
    burst.pending(0)
    expect(store.snapshot().running).toEqual([])
    expect(store.snapshot().recent).toHaveLength(1)
    burst.pending(2)
    expect(store.snapshot().running[0]).toMatchObject({ done: 0, total: 2 })
  })

  it('starts nothing for a queue that stays empty', () => {
    const store = createActivityStore(() => 0)
    const burst = createActivityBurst({ kind: 'family.evaluate', scope: app }, { store })
    burst.pending(0)
    expect(store.snapshot().running).toEqual([])
    expect(store.snapshot().recent).toEqual([])
  })
})
