import { describe, expect, it } from 'vitest'
import { flushMicrotasks } from '../test-support/async'
import { createMainThreadScheduler } from './main-thread-scheduler'

/** A scheduler on a clock the test sets, whose yields the test releases by hand. */
function setup(options: { budgetMs?: number; frameDeadline?: () => number | undefined } = {}) {
  const yields: (() => void)[] = []
  let time = 0
  let input = false
  const scheduler = createMainThreadScheduler({
    budgetMs: options.budgetMs ?? 10,
    now: () => time,
    yieldTask: () => new Promise<void>((resolve) => yields.push(resolve)),
    inputPending: () => input,
    frameDeadline: options.frameDeadline,
  })
  return {
    scheduler,
    advance: (ms: number) => (time += ms),
    setInput: (pending: boolean) => (input = pending),
    /** Releases the pending yield: the next slice runs. */
    async nextSlice() {
      for (const resolve of yields.splice(0)) resolve()
      await flushMicrotasks(10)
    },
  }
}

describe('createMainThreadScheduler', () => {
  it('runs visible tasks before background ones, first in, first out, after a yield', async () => {
    const { scheduler, nextSlice } = setup()
    const ran: string[] = []
    const tasks = [
      scheduler.scheduleTask(() => ran.push('b1'), { priority: 'background' }),
      scheduler.scheduleTask(() => ran.push('v1')),
      scheduler.scheduleTask(() => ran.push('b2'), { priority: 'background' }),
      scheduler.scheduleTask(() => ran.push('v2'), { priority: 'visible' }),
    ]
    await flushMicrotasks(10)
    expect(ran).toEqual([])
    expect(scheduler.pendingTasks()).toEqual({ visible: 2, background: 2 })
    await nextSlice()
    expect(ran).toEqual(['v1', 'v2', 'b1', 'b2'])
    expect(scheduler.pendingTasks()).toEqual({ visible: 0, background: 0 })
    await Promise.all(tasks)
  })

  it('resolves with the result of the task', async () => {
    const { scheduler, nextSlice } = setup()
    const result = scheduler.scheduleTask(() => 42)
    await nextSlice()
    await expect(result).resolves.toBe(42)
  })

  it('ends a slice once its budget is used; the rest run in the next slice', async () => {
    const { scheduler, advance, nextSlice } = setup({ budgetMs: 10 })
    const ran: number[] = []
    const left: number[] = []
    const tasks = Array.from({ length: 5 }, (_, index) =>
      scheduler.scheduleTask(() => {
        left.push(scheduler.sliceTimeLeft())
        ran.push(index)
        advance(4)
      }),
    )
    await nextSlice()
    // Tasks start at 0, 4 and 8 ms; at 12 ms the budget of 10 ms is used.
    expect(ran).toEqual([0, 1, 2])
    expect(left).toEqual([10, 6, 2])
    expect(scheduler.sliceTimeLeft()).toBe(0)
    expect(scheduler.pendingTasks().visible).toBe(2)
    await nextSlice()
    expect(ran).toEqual([0, 1, 2, 3, 4])
    await Promise.all(tasks)
  })

  it('ends a slice early when input waits', async () => {
    const { scheduler, setInput, nextSlice } = setup()
    const ran: number[] = []
    const tasks = [0, 1, 2].map((index) => scheduler.scheduleTask(() => ran.push(index)))
    setInput(true)
    await nextSlice()
    expect(ran).toEqual([0])
    setInput(false)
    await nextSlice()
    expect(ran).toEqual([0, 1, 2])
    await Promise.all(tasks)
  })

  it('does not start a slice with less than the budget before the next frame', async () => {
    let deadline: number | undefined = 5
    const { scheduler, nextSlice } = setup({ budgetMs: 10, frameDeadline: () => deadline })
    let ran = false
    const task = scheduler.scheduleTask(() => (ran = true))
    await nextSlice()
    expect(ran).toBe(false)
    deadline = undefined
    await nextSlice()
    expect(ran).toBe(true)
    await task
  })

  it('still makes progress after yielding once for a frame when every frame leaves less than the budget', async () => {
    // 120 Hz displays (8.33 ms interval) or slow frames can always leave < budget before the next
    // frame; deferring once per frame must not starve queued work indefinitely.
    const { scheduler, nextSlice } = setup({ budgetMs: 10, frameDeadline: () => 5 })
    let ran = false
    const task = scheduler.scheduleTask(() => (ran = true))
    await nextSlice()
    expect(ran).toBe(false)
    await nextSlice()
    expect(ran).toBe(true)
    await task
  })

  it('drops an aborted task that has not run, and rejects an already aborted one at once', async () => {
    const { scheduler, nextSlice } = setup()
    const ran: string[] = []
    const controller = new AbortController()
    const dropped = scheduler.scheduleTask(() => ran.push('dropped'), { signal: controller.signal })
    const kept = scheduler.scheduleTask(() => ran.push('kept'))
    controller.abort()
    await expect(dropped).rejects.toMatchObject({ name: 'AbortError' })
    expect(scheduler.pendingTasks().visible).toBe(1)

    const early = scheduler.scheduleTask(() => ran.push('early'), { signal: controller.signal })
    await expect(early).rejects.toMatchObject({ name: 'AbortError' })
    expect(scheduler.pendingTasks().visible).toBe(1)

    await nextSlice()
    await kept
    expect(ran).toEqual(['kept'])
  })

  it('rejects a throwing task without stopping the others', async () => {
    const { scheduler, nextSlice } = setup()
    const failure = new Error('boom')
    const failed = scheduler.scheduleTask(() => {
      throw failure
    })
    const after = scheduler.scheduleTask(() => 'after')
    const rejection = expect(failed).rejects.toBe(failure)
    await nextSlice()
    await rejection
    await expect(after).resolves.toBe('after')
  })

  it('runs steps within slices until the step reports no more work', async () => {
    const { scheduler, advance, nextSlice } = setup({ budgetMs: 10 })
    let count = 0
    let done = false
    void scheduler
      .scheduleSteps(() => {
        count++
        advance(4)
        return count < 5
      })
      .then(() => (done = true))
    await nextSlice()
    expect(count).toBe(3)
    expect(done).toBe(false)
    await nextSlice()
    expect(count).toBe(5)
    expect(done).toBe(true)
    expect(scheduler.pendingTasks().visible).toBe(0)
  })

  it('stops steps when aborted between them', async () => {
    const { scheduler, nextSlice } = setup()
    const controller = new AbortController()
    let count = 0
    const steps = scheduler.scheduleSteps(
      () => {
        count++
        if (count === 2) controller.abort()
        return true
      },
      { signal: controller.signal },
    )
    const rejection = expect(steps).rejects.toMatchObject({ name: 'AbortError' })
    await nextSlice()
    await rejection
    expect(count).toBe(2)
    expect(scheduler.pendingTasks().visible).toBe(0)
  })
})
