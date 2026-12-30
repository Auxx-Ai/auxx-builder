import { describe, expect, it } from 'vitest'
import { createActivityStore } from '../activity/activity-store'
import { reportingJobRunner } from './activity-runner'
import type { JobRunner } from './types'

/** A runner whose job runs until the test resolves it or the signal aborts it. */
function gatedRunner() {
  let finish: (value: unknown) => void = () => {}
  let progress: (done: number, total: number) => void = () => {}
  const runner: JobRunner = {
    run: (_kind, _input, options = {}) =>
      new Promise((resolve, reject) => {
        finish = resolve as (value: unknown) => void
        progress = (done, total) => options.onProgress?.(done, total)
        options.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      }),
  }
  return {
    runner,
    finish: (value: unknown) => finish(value),
    progress: (d: number, t: number) => progress(d, t),
  }
}

const kind = 'test.kind' as never

describe('reporting job runner', () => {
  it('reports a run as a job task named by its kind, ended when it resolves', async () => {
    const store = createActivityStore(() => 0)
    const gated = gatedRunner()
    const runs = reportingJobRunner(gated.runner, { store, schedule: (callback) => callback() })
    const result = runs.run(kind, {} as never)
    expect(store.snapshot().running).toMatchObject([{ kind: 'job', detail: 'test.kind' }])
    gated.progress(2, 4)
    expect(store.snapshot().running[0]).toMatchObject({ done: 2, total: 4 })
    gated.finish('out')
    await expect(result).resolves.toBe('out')
    expect(store.snapshot().recent[0].state).toBe('done')
  })

  it('aborts the job from the task’s Cancel and ends the task canceled', async () => {
    const store = createActivityStore(() => 0)
    const gated = gatedRunner()
    const result = reportingJobRunner(gated.runner, { store }).run(kind, {} as never)
    store.snapshot().running[0].cancel?.()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(store.snapshot().recent[0].state).toBe('canceled')
  })

  it('reports nothing for a run whose caller reports its own task', async () => {
    const store = createActivityStore(() => 0)
    const gated = gatedRunner()
    const result = reportingJobRunner(gated.runner, { store }).run(kind, {} as never, {
      activity: false,
    })
    expect(store.snapshot().running).toEqual([])
    gated.finish(1)
    await result
    expect(store.snapshot().recent).toEqual([])
  })
})
