import { describe, expect, it, vi } from 'vitest'
import {
  createSheetIndexQueue,
  createSheetWorkOrder,
  type SheetIndexItem,
  type SheetIndexStep,
  type SheetQueueRole,
} from './sheet-queue'

const item = (n: number, bytes = 1): SheetIndexItem => ({
  projectId: 'p',
  sha256: `s${n}`,
  bytes,
})

/** A queue whose runs wait until released, recording the order they started in. */
function harness(concurrency: number | null = 2, bytesInFlight?: number) {
  const started: string[] = []
  const pending = new Map<string, () => void>()
  const queue = createSheetIndexQueue({
    ...(concurrency === null ? {} : { concurrency }),
    ...(bytesInFlight === undefined ? {} : { bytesInFlight }),
    run: (entry, signal) =>
      new Promise<void>((resolve, reject) => {
        started.push(entry.sha256)
        pending.set(entry.sha256, resolve)
        signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))
      }),
  })
  const finish = async (sha: string) => {
    pending.get(sha)?.()
    pending.delete(sha)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { queue, started, finish }
}

describe('the background index queue of sheet files (PS-6)', () => {
  it('runs a finished sheet again only when asked, and never one still running', async () => {
    const { queue, started, finish } = harness(1)
    queue.enqueue([item(1)])
    queue.enqueue([item(1)], 'background', { again: true })
    expect(started).toEqual(['s1'])
    await finish('s1')
    queue.enqueue([item(1)])
    expect(started).toEqual(['s1'])
    queue.enqueue([item(1)], 'background', { again: true })
    expect(started).toEqual(['s1', 's1'])
    await finish('s1')
  })

  it('runs one at a time unless asked for more, background in intake order', async () => {
    const { queue, started, finish } = harness(null)
    queue.enqueue([1, 2, 3, 4].map(item))
    expect(started).toEqual(['s1'])
    expect(queue.status()).toMatchObject({ queued: 3, running: 1 })
    await finish('s1')
    expect(started).toEqual(['s1', 's2'])
    const two = harness(2)
    two.queue.enqueue([1, 2, 3].map(item))
    expect(two.started).toEqual(['s1', 's2'])
  })

  it('starts a file only while the bytes in flight stay within the budget (IR-4)', async () => {
    const { queue, started, finish } = harness(4, 10)
    queue.enqueue([item(1, 4), item(2, 4), item(3, 8), item(4, 1)])
    // s3 would pass the budget; s4 behind it waits rather than passing it.
    expect(started).toEqual(['s1', 's2'])
    await finish('s1')
    expect(started).toEqual(['s1', 's2'])
    await finish('s2')
    expect(started).toEqual(['s1', 's2', 's3', 's4'])
    await finish('s3')
    await finish('s4')
    // A file over the budget runs alone; one of unknown size counts as the whole budget.
    queue.enqueue([item(5, 50), item(6, 1)])
    expect(started.slice(4)).toEqual(['s5'])
    await finish('s5')
    queue.enqueue([{ projectId: 'p', sha256: 's7' }, item(8, 1)])
    expect(started.slice(4)).toEqual(['s5', 's6'])
    await finish('s6')
    expect(started.slice(4)).toEqual(['s5', 's6', 's7'])
    await finish('s7')
    expect(started.slice(4)).toEqual(['s5', 's6', 's7', 's8'])
    await finish('s8')
  })

  it('tells when given sheet files settled, before the rest (SR-9)', async () => {
    const { queue, finish } = harness(1)
    queue.enqueue([1, 2, 3].map(item))
    const done: string[] = []
    void queue.settled(['s1', 's2']).then(() => done.push('s1+s2'))
    void queue.settled(['s9']).then(() => done.push('never queued'))
    await finish('s1')
    expect(done).toEqual(['never queued'])
    await finish('s2')
    expect(done).toEqual(['never queued', 's1+s2'])
    expect(queue.status()).toMatchObject({ running: 1 })
  })

  it('takes visible sheets first, the latest visible call before earlier ones', async () => {
    const { queue, started, finish } = harness(2)
    queue.enqueue([1, 2, 3, 4, 5, 6, 7].map(item))
    expect(started).toEqual(['s1', 's2'])
    queue.prioritize(['s6'], 'visible')
    queue.prioritize(['s4', 's5'], 'opened')
    queue.prioritize(['s7', 's3'], 'visible')
    await finish('s1')
    await finish('s2')
    await finish('s7')
    await finish('s3')
    await finish('s6')
    await finish('s4')
    expect(started).toEqual(['s1', 's2', 's7', 's3', 's6', 's4', 's5'])
  })

  it('does not lower a priority, queues a sheet once, and reports failures', async () => {
    const errors: string[] = []
    const started: string[] = []
    const queue = createSheetIndexQueue({
      concurrency: 2,
      run: async (entry) => {
        started.push(entry.sha256)
        if (entry.sha256 === 's2') throw new Error('unreadable')
      },
      onError: (entry, error) => errors.push(`${entry.sha256}: ${(error as Error).message}`),
    })
    queue.enqueue([1, 2].map(item))
    queue.enqueue([1, 2].map(item))
    await queue.idle()
    expect(started).toEqual(['s1', 's2'])
    expect(errors).toEqual(['s2: unreadable'])
    expect(queue.status()).toEqual({ queued: 0, running: 0, done: 1, failed: 1 })
  })

  it('starts nothing new while paused; running sheets go on', async () => {
    vi.useFakeTimers()
    try {
      const { queue, started, finish } = harness(2)
      queue.enqueue([1, 2, 3, 4].map(item))
      expect(started).toEqual(['s1', 's2'])
      queue.pause(1000)
      const done = finish('s1')
      await vi.advanceTimersByTimeAsync(1)
      await done
      expect(started).toEqual(['s1', 's2'])
      // A later pause extends it.
      await vi.advanceTimersByTimeAsync(500)
      queue.pause(1000)
      await vi.advanceTimersByTimeAsync(600)
      expect(started).toEqual(['s1', 's2'])
      await vi.advanceTimersByTimeAsync(500)
      expect(started).toEqual(['s1', 's2', 's3'])
      queue.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancels queued and running sheets', async () => {
    const { queue, started } = harness(2)
    queue.enqueue([1, 2, 3].map(item))
    queue.cancel(['s1', 's3'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(started).toEqual(['s1', 's2'])
    expect(queue.status()).toMatchObject({ queued: 0, running: 1, failed: 0 })
    queue.dispose()
    await queue.idle()
  })
})

describe('each sheet file in the queue (SF-1)', () => {
  it('says queued, running and failed, and retries a failed one', async () => {
    let fail = true
    const started: string[] = []
    const queue = createSheetIndexQueue({
      concurrency: 1,
      run: async (entry) => {
        started.push(entry.sha256)
        await new Promise((resolve) => setTimeout(resolve, 0))
        if (fail && entry.sha256 === 's1') throw new Error('unreadable')
      },
    })
    expect(queue.stateOf('s1')).toBeNull()
    queue.enqueue([item(1), item(2)])
    expect(queue.stateOf('s1')).toBe('running')
    expect(queue.stateOf('s2')).toBe('queued')
    await queue.idle()
    expect(queue.stateOf('s1')).toBe('failed')
    // Done: nothing to show.
    expect(queue.stateOf('s2')).toBeNull()
    // Retry runs only a failed one.
    fail = false
    queue.retry(['s1', 's2'])
    expect(queue.stateOf('s1')).toBe('running')
    await queue.idle()
    expect(queue.stateOf('s1')).toBeNull()
    expect(started).toEqual(['s1', 's2', 's1'])
  })

  it('forgets a failure once cancelled or queued again', async () => {
    const queue = createSheetIndexQueue({
      run: async () => {
        throw new Error('unreadable')
      },
    })
    queue.enqueue([item(1)])
    await queue.idle()
    expect(queue.stateOf('s1')).toBe('failed')
    queue.cancel(['s1'])
    expect(queue.stateOf('s1')).toBeNull()
  })
})

describe('the queue at intake (SF3)', () => {
  it('runs more at a time while raised, and its own count once given back', async () => {
    const { queue, started, finish } = harness(1)
    queue.enqueue([item(1), item(2), item(3), item(4)])
    expect(started).toEqual(['s1'])
    queue.setConcurrency(3)
    expect(started).toEqual(['s1', 's2', 's3'])
    queue.setConcurrency()
    await finish('s1')
    await finish('s2')
    // Back to one: s4 waits until nothing runs.
    expect(started).toEqual(['s1', 's2', 's3'])
    await finish('s3')
    expect(started).toEqual(['s1', 's2', 's3', 's4'])
    await finish('s4')
  })
})

/**
 * An index queue and an alignment queue in one work order, their runs recorded as `index:s1:views`,
 * `align:s1`, waiting until released.
 */
function workOrder(concurrency = 1) {
  const order = createSheetWorkOrder()
  const started: string[] = []
  const pending = new Map<string, () => void>()
  const signals = new Map<string, AbortSignal>()
  const make = (role: SheetQueueRole, name: string) =>
    createSheetIndexQueue({
      concurrency,
      order,
      role,
      run: (entry, signal, step: SheetIndexStep) =>
        new Promise<void>((resolve, reject) => {
          const key =
            role === 'index' ? `${name}:${entry.sha256}:${step}` : `${name}:${entry.sha256}`
          started.push(key)
          pending.set(key, resolve)
          signals.set(key, signal)
          signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))
        }),
    })
  const index = make('index', 'index')
  const align = make('alignment', 'align')
  const finish = async (key: string) => {
    const resolve = pending.get(key)
    if (!resolve) throw new Error(`${key} is not running`)
    resolve()
    pending.delete(key)
    await new Promise((done) => setTimeout(done, 0))
  }
  /** Finishes whatever runs first, `count` times. */
  const drain = async (count = 100) => {
    for (let i = 0; i < count && pending.size; i++) await finish([...pending.keys()][0]!)
  }
  return { index, align, started, finish, drain, signals }
}

describe('one work order for the index and the alignments (WO6, WO7)', () => {
  it("writes every drawing's views before any other pass, and a file is queued between", async () => {
    const { index, started, finish, drain } = workOrder()
    index.enqueue([1, 2, 3].map((n) => item(n)))
    const settled: string[] = []
    void index.settled(['s1']).then(() => settled.push('s1'))
    await finish('index:s1:views')
    // Between its steps the file is still being indexed ("Indexing…").
    expect(index.stateOf('s1')).toBe('queued')
    expect(settled).toEqual([])
    await drain()
    expect(started).toEqual([
      'index:s1:views',
      'index:s2:views',
      'index:s3:views',
      'index:s1:rest',
      'index:s2:rest',
      'index:s3:rest',
    ])
    expect(settled).toEqual(['s1'])
    expect(index.status()).toMatchObject({ queued: 0, running: 0, done: 3 })
  })

  it('runs the alignments after the views, each after its own grids, before the other passes', async () => {
    const { index, align, started, drain } = workOrder()
    // s1 and s2 added, s3 and s4 received again.
    index.enqueue([1, 2, 3, 4].map((n) => item(n)))
    align.enqueue([3, 4].map((n) => item(n)))
    await drain()
    expect(started).toEqual([
      'index:s1:views',
      'index:s2:views',
      'index:s3:views',
      'index:s4:views',
      // The alignment's grids raised just ahead of it (WO7).
      'index:s3:rest',
      'align:s3',
      'index:s4:rest',
      'align:s4',
      'index:s1:rest',
      'index:s2:rest',
    ])
  })

  it('takes a sheet on screen first with all its work, its alignment raised with its index', async () => {
    const { index, align, started, finish, drain } = workOrder()
    index.enqueue([1, 2, 3].map((n) => item(n)))
    align.enqueue([item(3)])
    index.prioritize(['s3'], 'visible')
    await finish('index:s1:views')
    // One run of every pass for the visible sheet, then its alignment, before the other views.
    await finish('index:s3:all')
    expect(started).toEqual(['index:s1:views', 'index:s3:all', 'align:s3'])
    await drain()
    expect(started.slice(3)).toEqual(['index:s2:views', 'index:s1:rest', 'index:s2:rest'])
  })

  it("raises a running views step's later step with the sheet", async () => {
    const { index, started, finish, drain } = workOrder()
    index.enqueue([1, 2].map((n) => item(n)))
    index.prioritize(['s1'], 'opened')
    await finish('index:s1:views')
    await drain()
    expect(started).toEqual(['index:s1:views', 'index:s1:rest', 'index:s2:views', 'index:s2:rest'])
  })

  it('shares one count: an alignment waits while views wait, then passes the other steps', async () => {
    const { index, align, started, finish } = workOrder(2)
    index.enqueue([1, 2, 3].map((n) => item(n)))
    align.enqueue([item(9)])
    expect(started).toEqual(['index:s1:views', 'index:s2:views'])
    await finish('index:s1:views')
    expect(started.slice(2)).toEqual(['index:s3:views'])
    await finish('index:s2:views')
    expect(started.slice(3)).toEqual(['align:s9'])
    index.dispose()
    align.dispose()
  })

  it("lends the place of an alignment waiting for an earlier revision's index (SF-4)", async () => {
    const { index, align, started, finish, signals } = workOrder(1)
    align.enqueue([item(5)])
    expect(started).toEqual(['align:s5'])
    // Its earlier revision s4 is queued behind it at one item at a time.
    index.enqueue([item(4)])
    expect(started).toEqual(['align:s5'])
    index.prioritize(['s4'], 'opened')
    const waited = index.settled(['s4'], { lendSlotOf: signals.get('align:s5')! })
    expect(started).toEqual(['align:s5', 'index:s4:all'])
    await finish('index:s4:all')
    await waited
    await finish('align:s5')
    expect(align.status()).toMatchObject({ done: 1 })
  })
})
