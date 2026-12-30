import { describe, expect, it } from 'vitest'
import { flushMicrotasks } from '../test-support/async'
import { createFrameDeadline, frameDeadline } from './frame-deadline'
import { createMainThreadScheduler } from './main-thread-scheduler'

/** A frame source on a clock the test sets, whose "frame asked for" the test toggles. */
function setup(intervalMs = 16) {
  let time = 0
  let pending = false
  const source = createFrameDeadline({ now: () => time, pending: () => pending, intervalMs })
  return {
    source,
    at: (ms: number) => (time = ms),
    setPending: (value: boolean) => (pending = value),
  }
}

describe('createFrameDeadline', () => {
  it('reports no deadline while no frame is asked for', () => {
    const { source, at } = setup()
    source.frameRan(0)
    at(5)
    expect(source.deadline()).toBeUndefined()
  })

  it('expects the asked-for frame at the next refresh after the last frame', () => {
    const { source, at, setPending } = setup(16)
    source.frameRan(100)
    setPending(true)
    at(105)
    expect(source.deadline()).toBe(116)
    // Past that refresh (the frame is late or was asked for later): the following one.
    at(120)
    expect(source.deadline()).toBe(132)
  })

  it('assumes one interval ahead before any frame ran', () => {
    const { source, at, setPending } = setup(16)
    setPending(true)
    at(40)
    expect(source.deadline()).toBe(56)
  })

  it('measures a faster display from consecutive frames, ignoring dropped frames and pauses', () => {
    const { source } = setup(16)
    source.frameRan(0)
    source.frameRan(8)
    expect(source.intervalMs()).toBe(8)
    // A dropped frame (two refreshes) and an idle pause leave it.
    source.frameRan(24)
    source.frameRan(2000)
    expect(source.intervalMs()).toBe(8)
  })

  it('reports none by default, with no renderer probe installed (Node, workers)', () => {
    expect(frameDeadline()).toBeUndefined()
  })
})

describe('the scheduler on a frame source', () => {
  it('starts no slice with less than the budget before an asked-for frame, and runs freely otherwise', async () => {
    const yields: (() => void)[] = []
    let time = 0
    let pending = true
    const source = createFrameDeadline({ now: () => time, pending: () => pending, intervalMs: 16 })
    const scheduler = createMainThreadScheduler({
      budgetMs: 6,
      now: () => time,
      yieldTask: () => new Promise<void>((resolve) => yields.push(resolve)),
      inputPending: () => false,
      frameDeadline: source.deadline,
    })
    const nextSlice = async () => {
      for (const resolve of yields.splice(0)) resolve()
      await flushMicrotasks(10)
    }
    source.frameRan(0)
    const ran: number[] = []
    const tasks = [1, 2].map((n) => scheduler.scheduleTask(() => ran.push(n)))
    // 4 ms before the asked-for frame at 16: no slice starts.
    time = 12
    await nextSlice()
    expect(ran).toEqual([])
    // The frame ran at 16 and asked for another (at 32): 15 ms left, the slice runs.
    source.frameRan(16)
    time = 17
    await nextSlice()
    expect(ran).toEqual([1, 2])
    await Promise.all(tasks)
    // No frame asked for: no deadline holds a slice back.
    pending = false
    time = 31
    const late = scheduler.scheduleTask(() => ran.push(3))
    await nextSlice()
    expect(ran).toEqual([1, 2, 3])
    await late
  })
})
