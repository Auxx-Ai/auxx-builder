import { afterEach, describe, expect, it, vi } from 'vitest'
import { jobWorkerLimit } from '../config/jobs-policy'
import { reportingJobRunner } from './activity-runner'
import { browserJobRunner } from './browser-runner'
import { type JobCapabilities, runsInWorker } from './capabilities'
import { inProcessJobRunner } from './in-process-runner'
import {
  collectTransferables,
  JOB_WORKER_ERROR,
  type JobRequest,
  type JobResponse,
  type JobWorkerPort,
  type JobWorkerScope,
} from './protocol'
import { JobRegistry, jobRegistry } from './registry'
import { serveJobs } from './serve'
import { openJobSession } from './index'
import type { JobContext, JobHandlers, JobRunner } from './types'
import { announcingEnd, watchedWorker } from './worker-end'

// Test kinds; declaration merging makes them part of the program's `JobKinds`.
declare module './types' {
  interface JobKinds {
    'test.echo': { input: { value: number }; output: { value: number } }
    'test.gate': { input: { gate: string; obeysAbort?: boolean }; output: string }
    'test.bytes': { input: { bytes: ArrayBuffer }; output: { bytes: Uint8Array } }
    'test.fail': { input: null; output: never }
    'test.keep': { input: { value: number }; output: number[] }
  }
}

/** A page with workers and `OffscreenCanvas` (Node has neither). */
const WORKERS: JobCapabilities = { worker: true, offscreenCanvas: true }

/** Lets `ms` pass: on the fake clock when a test installed one, else for real. */
const tick = (ms = 0): Promise<unknown> =>
  vi.isFakeTimers()
    ? vi.advanceTimersByTimeAsync(ms)
    : new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  vi.useRealTimers()
})

/**
 * Waits a few macrotasks, enough for fake messages to cross both ways. The fake clock moves a
 * timer queued while timers run by 1 ms, so there each round lets 1 ms pass.
 */
const settle = async () => {
  for (let index = 0; index < 10; index += 1) await tick(vi.isFakeTimers() ? 1 : 0)
}

/** Test state the handlers share: gates a test opens, and what the handlers saw. */
function harness() {
  const gates = new Map<string, () => void>()
  const started: string[] = []
  const aborted: string[] = []
  const handlers: JobHandlers = {
    'test.echo': async ({ value }, { progress }) => {
      progress(1, 2)
      progress(2, 2, 'second')
      return { value: value * 2 }
    },
    'test.gate': ({ gate, obeysAbort = true }, { signal }: JobContext) => {
      started.push(gate)
      return new Promise<string>((resolve, reject) => {
        gates.set(gate, () => resolve(gate))
        signal.addEventListener('abort', () => {
          aborted.push(gate)
          if (obeysAbort) reject(signal.reason)
        })
      })
    },
    'test.bytes': ({ bytes }) => ({ bytes: new Uint8Array(bytes).map((byte) => byte + 1) }),
    'test.fail': () => {
      throw new TypeError('bad input')
    },
    // Adds `value` to what the session keeps and returns it all.
    'test.keep': ({ value }, { session }) => {
      if (!session) throw new Error('No session.')
      const kept = [...((session.get('kept') as number[] | undefined) ?? []), value]
      session.set('kept', kept)
      return kept
    },
  }
  const open = async (gate: string) => {
    await settle()
    gates.get(gate)?.()
    await settle()
  }
  return { handlers, started, aborted, open }
}

/** A worker over `serveJobs` in this thread; messages are cloned (with transfers) and delayed. */
function fakeWorkers(handlers: JobHandlers, jobsPerWorker?: number) {
  const created: string[] = []
  let terminated = 0
  const factory = (kind: string) => (): JobWorkerPort => {
    created.push(kind)
    let alive = true
    const pageListeners: ((event: { data: JobResponse }) => void)[] = []
    const errorListeners: ((event: unknown) => void)[] = []
    const workerListeners: ((event: { data: JobRequest }) => void)[] = []
    const scope: JobWorkerScope = {
      addEventListener: (_type, listener) => workerListeners.push(listener),
      postMessage(message, transfer) {
        const data = structuredClone(message, { transfer })
        setTimeout(() => {
          if (alive) for (const listener of pageListeners) listener({ data })
        })
      },
    }
    serveJobs(handlers, scope)
    const port: JobWorkerPort & { fail(message: string): void } = {
      postMessage(message: JobRequest, transfer?: Transferable[]) {
        const data = structuredClone(message, { transfer })
        setTimeout(() => {
          if (alive) for (const listener of workerListeners) listener({ data })
        })
      },
      addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
        if (type === 'message')
          pageListeners.push(listener as (event: { data: JobResponse }) => void)
        else errorListeners.push(listener as (event: unknown) => void)
      },
      terminate() {
        if (alive) terminated += 1
        alive = false
      },
      fail(message: string) {
        for (const listener of errorListeners) listener({ message })
      },
    }
    ports.push(port)
    return port
  }
  const ports: { fail(message: string): void }[] = []
  const registry = new JobRegistry()
  for (const kind of ['test.echo', 'test.gate', 'test.bytes', 'test.fail', 'test.keep'] as const) {
    registry.register(kind, {
      worker: factory(kind),
      ...(jobsPerWorker === undefined ? {} : { jobsPerWorker }),
    })
  }
  return { registry, created, ports, terminatedCount: () => terminated }
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

describe('browser job runner', () => {
  it('runs a job in a worker and reports its progress', async () => {
    const { handlers } = harness()
    const { registry, created } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 2 })
    const progress: [number, number, string | undefined][] = []
    const output = await runner.run(
      'test.echo',
      { value: 21 },
      { onProgress: (done, total, detail) => progress.push([done, total, detail]) },
    )
    expect(output).toEqual({ value: 42 })
    // The stage's name crosses with the numbers where the handler gives one.
    expect(progress).toEqual([
      [1, 2, undefined],
      [2, 2, 'second'],
    ])
    expect(created).toEqual(['test.echo'])
    runner.dispose()
  })

  it('keeps at most maxWorkers alive, queues the rest in order and reuses workers', async () => {
    const { handlers, started, open } = harness()
    const { registry, created } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 2 })
    const results = ['a', 'b', 'c', 'd'].map((gate) => runner.run('test.gate', { gate }))
    await settle()
    expect(started).toEqual(['a', 'b'])
    expect(created).toHaveLength(2)
    await open('b')
    expect(started).toEqual(['a', 'b', 'c'])
    await open('a')
    await open('c')
    await open('d')
    expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd'])
    expect(created).toHaveLength(2)
    runner.dispose()
  })

  it('replaces an idle worker of another kind when the pool is full', async () => {
    const { handlers } = harness()
    const { registry, created, terminatedCount } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    await runner.run('test.echo', { value: 1 })
    expect(await runner.run('test.bytes', { bytes: new Uint8Array([1]).buffer })).toEqual({
      bytes: new Uint8Array([2]),
    })
    expect(created).toEqual(['test.echo', 'test.bytes'])
    expect(terminatedCount()).toBe(1)
    runner.dispose()
  })

  it('removes a cancelled queued job without running it', async () => {
    const { handlers, started, open } = harness()
    const { registry } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const first = runner.run('test.gate', { gate: 'a' })
    const controller = new AbortController()
    const second = runner.run('test.gate', { gate: 'b' }, { signal: controller.signal })
    controller.abort()
    await expect(second).rejects.toSatisfy(isAbort)
    await open('a')
    expect(await first).toBe('a')
    expect(started).toEqual(['a'])
    runner.dispose()
  })

  it('cancels a running job at once and keeps a worker that stops on its signal', async () => {
    const { handlers, aborted, open } = harness()
    const { registry, created, terminatedCount } = fakeWorkers(handlers)
    const runner = browserJobRunner({
      capabilities: WORKERS,
      registry,
      maxWorkers: 1,
      abortGraceMs: 10_000,
    })
    const controller = new AbortController()
    const first = runner.run('test.gate', { gate: 'a' }, { signal: controller.signal })
    const second = runner.run('test.gate', { gate: 'b' })
    await settle()
    controller.abort()
    await expect(first).rejects.toSatisfy(isAbort)
    await settle()
    expect(aborted).toEqual(['a'])
    await open('b')
    expect(await second).toBe('b')
    expect(created).toHaveLength(1)
    expect(terminatedCount()).toBe(0)
    runner.dispose()
  })

  it('terminates a worker that ignores the cancel after the grace time', async () => {
    vi.useFakeTimers()
    const { handlers, open } = harness()
    const { registry, created, terminatedCount } = fakeWorkers(handlers)
    const runner = browserJobRunner({
      capabilities: WORKERS,
      registry,
      maxWorkers: 1,
      abortGraceMs: 1000,
    })
    const controller = new AbortController()
    const first = runner.run(
      'test.gate',
      { gate: 'a', obeysAbort: false },
      { signal: controller.signal },
    )
    const second = runner.run('test.gate', { gate: 'b' })
    await settle()
    controller.abort()
    await expect(first).rejects.toSatisfy(isAbort)
    await tick(500)
    expect(terminatedCount()).toBe(0)
    await tick(500)
    expect(terminatedCount()).toBe(1)
    await open('b')
    expect(await second).toBe('b')
    expect(created).toHaveLength(2)
    runner.dispose()
  })

  it('rejects with the handler error, rebuilt with its name', async () => {
    const { handlers } = harness()
    const { registry } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const failure = runner.run('test.fail', null)
    await expect(failure).rejects.toThrow('bad input')
    await expect(failure).rejects.toMatchObject({ name: 'TypeError' })
    expect(await runner.run('test.echo', { value: 2 })).toEqual({ value: 4 })
    runner.dispose()
  })

  it('fails the job of a worker that errors and starts a new one for the next', async () => {
    const { handlers, open } = harness()
    const { registry, created, ports } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const first = runner.run('test.gate', { gate: 'a' })
    await settle()
    ports[0]?.fail('script error')
    await expect(first).rejects.toThrow('script error')
    const second = runner.run('test.gate', { gate: 'b' })
    await open('b')
    expect(await second).toBe('b')
    expect(created).toHaveLength(2)
    runner.dispose()
  })

  it('transfers input buffers when asked and returns output buffers', async () => {
    const { handlers } = harness()
    const { registry } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const bytes = new Uint8Array([1, 2, 3]).buffer
    const output = await runner.run('test.bytes', { bytes }, { transfer: [bytes] })
    expect(bytes.byteLength).toBe(0)
    expect([...output.bytes]).toEqual([2, 3, 4])
    runner.dispose()
  })

  it('ends idle workers after idleMs', async () => {
    const { handlers } = harness()
    const { registry, terminatedCount } = fakeWorkers(handlers)
    vi.useFakeTimers()
    const runner = browserJobRunner({
      capabilities: WORKERS,
      registry,
      maxWorkers: 1,
      idleMs: 1000,
    })
    const done = runner.run('test.echo', { value: 1 })
    await settle()
    await done
    await tick(500)
    expect(terminatedCount()).toBe(0)
    await tick(500)
    expect(terminatedCount()).toBe(1)
    runner.dispose()
  })

  it('ends a worker at its kind’s jobsPerWorker and starts a fresh one for the next job', async () => {
    const { handlers } = harness()
    const { registry, created, terminatedCount } = fakeWorkers(handlers, 2)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const outputs = await Promise.all([1, 2, 3].map((value) => runner.run('test.echo', { value })))
    expect(outputs).toEqual([{ value: 2 }, { value: 4 }, { value: 6 }])
    expect(created).toEqual(['test.echo', 'test.echo'])
    expect(terminatedCount()).toBe(1)
    await runner.run('test.echo', { value: 4 })
    expect(created).toHaveLength(2)
    expect(terminatedCount()).toBe(2)
    runner.dispose()
  })

  it('rejects an unknown kind and runs a kind without a worker in process', async () => {
    const { handlers } = harness()
    const registry = new JobRegistry()
    registry.register('test.echo', { handler: () => handlers['test.echo'] as never })
    const runner = browserJobRunner({ capabilities: WORKERS, registry })
    expect(await runner.run('test.echo', { value: 5 })).toEqual({ value: 10 })
    await expect(runner.run('test.fail', null)).rejects.toThrow('No job kind "test.fail"')
    runner.dispose()
  })

  it('runs a kind on the main thread where its worker cannot run, without starting one', async () => {
    const { handlers } = harness()
    const { registry, created } = fakeWorkers(handlers)
    const fallback = inProcessJobRunner({ handlers, registry: new JobRegistry() })
    registry.register('test.echo', {
      worker: () => {
        throw new Error('no worker expected')
      },
      needs: { offscreenCanvas: true },
    })
    const noCanvas = browserJobRunner({
      capabilities: { worker: true, offscreenCanvas: false },
      registry,
      fallback,
    })
    const progress: number[] = []
    expect(
      await noCanvas.run('test.echo', { value: 4 }, { onProgress: (done) => progress.push(done) }),
    ).toEqual({ value: 8 })
    expect(progress).toEqual([1, 2])
    const noWorker = browserJobRunner({
      capabilities: { worker: false, offscreenCanvas: true },
      registry,
      fallback,
    })
    expect(await noWorker.run('test.bytes', { bytes: new Uint8Array([1]).buffer })).toEqual({
      bytes: new Uint8Array([2]),
    })
    expect(created).toEqual([])
    noCanvas.dispose()
    noWorker.dispose()
  })

  it('fails a job whose worker cannot be started with a JobWorkerError', async () => {
    const registry = new JobRegistry()
    registry.register('test.echo', {
      worker: () => {
        throw new Error('blocked')
      },
    })
    const runner = browserJobRunner({ capabilities: WORKERS, registry })
    await expect(runner.run('test.echo', { value: 1 })).rejects.toMatchObject({
      name: 'JobWorkerError',
      message: 'The worker of job kind "test.echo" failed: blocked',
    })
    runner.dispose()
  })

  it('rejects every waiting job on dispose', async () => {
    const { handlers } = harness()
    const { registry, terminatedCount } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const jobs = ['a', 'b'].map((gate) => runner.run('test.gate', { gate }))
    await settle()
    runner.dispose()
    for (const job of jobs) await expect(job).rejects.toSatisfy(isAbort)
    expect(terminatedCount()).toBe(1)
  })
})

describe('in-process job runner', () => {
  it('runs handlers with progress and clones like a worker', async () => {
    const { handlers } = harness()
    const runner = inProcessJobRunner({ handlers, registry: new JobRegistry() })
    const progress: [number, string | undefined][] = []
    expect(
      await runner.run(
        'test.echo',
        { value: 3 },
        { onProgress: (done, _total, detail) => progress.push([done, detail]) },
      ),
    ).toEqual({ value: 6 })
    expect(progress).toEqual([
      [1, undefined],
      [2, 'second'],
    ])
    const bytes = new Uint8Array([7]).buffer
    expect([...(await runner.run('test.bytes', { bytes }, { transfer: [bytes] })).bytes]).toEqual([
      8,
    ])
    expect(bytes.byteLength).toBe(0)
  })

  it('aborts the handler and rejects at once', async () => {
    const { handlers, aborted } = harness()
    const runner = inProcessJobRunner({ handlers, registry: new JobRegistry() })
    const controller = new AbortController()
    const job = runner.run('test.gate', { gate: 'a' }, { signal: controller.signal })
    await settle()
    controller.abort()
    await expect(job).rejects.toSatisfy(isAbort)
    expect(aborted).toEqual(['a'])
  })

  it('loads a registered handler and refuses an unknown kind', async () => {
    const { handlers } = harness()
    const registry = new JobRegistry()
    registry.register('test.echo', {
      handler: async () => handlers['test.echo'] as never,
    })
    const runner = inProcessJobRunner({ registry })
    expect(await runner.run('test.echo', { value: 1 })).toEqual({ value: 2 })
    await expect(runner.run('test.fail', null)).rejects.toThrow('No job kind')
  })
})

describe('job helpers', () => {
  it('runs a kind in its worker only where the page has Worker and what the kind needs', () => {
    const worker = () => ({}) as JobWorkerPort
    const all = { worker: true, offscreenCanvas: true }
    expect(runsInWorker({ worker }, all)).toBe(true)
    expect(runsInWorker({ worker, needs: { offscreenCanvas: true } }, all)).toBe(true)
    expect(runsInWorker({}, all)).toBe(false)
    expect(runsInWorker({ worker }, { ...all, worker: false })).toBe(false)
    expect(runsInWorker({ worker }, { ...all, offscreenCanvas: false })).toBe(true)
    expect(
      runsInWorker(
        { worker, needs: { offscreenCanvas: true } },
        { ...all, offscreenCanvas: false },
      ),
    ).toBe(false)
    expect(
      runsInWorker(
        { worker, needs: { offscreenCanvas: false } },
        { ...all, offscreenCanvas: false },
      ),
    ).toBe(true)
  })

  it('collects each buffer once, through views and nested values', () => {
    const buffer = new ArrayBuffer(4)
    const other = new ArrayBuffer(2)
    const found = collectTransferables({
      a: buffer,
      b: [new Uint8Array(buffer), new Map([['k', { c: other }]])],
      d: 'text',
    })
    expect(found).toEqual([buffer, other])
  })

  it('sizes the pool from the cores, leaving one to the page', () => {
    expect(jobWorkerLimit(1)).toBe(1)
    expect(jobWorkerLimit(2)).toBe(1)
    expect(jobWorkerLimit(4)).toBe(3)
    expect(jobWorkerLimit(16)).toBe(4)
    expect(jobWorkerLimit(undefined)).toBe(3)
  })
})

describe('job sessions (RIR-4)', () => {
  it('runs its jobs in order in one worker of its own that keeps their state', async () => {
    const { handlers, started, open } = harness()
    const { registry, created, terminatedCount } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry, maxWorkers: 1 })
    const session = runner.openSession('test.keep')
    // Started on the first job; a gate in the same session runs before the next job.
    const gate = session.run('test.gate', { gate: 'a' })
    const kept = session.run('test.keep', { value: 1 })
    await settle()
    expect(started).toEqual(['a'])
    // The pool stays free for other jobs while the session works.
    expect(await runner.run('test.echo', { value: 2 })).toEqual({ value: 4 })
    await open('a')
    expect(await gate).toBe('a')
    expect(await kept).toEqual([1])
    expect(await session.run('test.keep', { value: 2 })).toEqual([1, 2])
    expect(created.filter((kind) => kind === 'test.keep')).toHaveLength(1)
    // A run outside the session has no state.
    await expect(runner.run('test.keep', { value: 3 })).rejects.toThrow('No session.')
    // Closing terminates its worker (freeing what it kept) and refuses later runs.
    const before = terminatedCount()
    session.close()
    expect(session.closed).toBe(true)
    expect(terminatedCount()).toBe(before + 1)
    await expect(session.run('test.keep', { value: 4 })).rejects.toSatisfy(isAbort)
    // A new session starts with nothing kept.
    const next = runner.openSession('test.keep')
    expect(await next.run('test.keep', { value: 5 })).toEqual([5])
    runner.dispose()
    expect(next.closed).toBe(true)
  })

  it('keeps its worker and state when a job is cancelled; the next job waits for its answer', async () => {
    const { handlers, aborted } = harness()
    const { registry, terminatedCount } = fakeWorkers(handlers)
    vi.useFakeTimers()
    const runner = browserJobRunner({ capabilities: WORKERS, registry, abortGraceMs: 10 })
    const session = runner.openSession('test.keep')
    const first = session.run('test.keep', { value: 1 })
    await settle()
    expect(await first).toEqual([1])
    const controller = new AbortController()
    const gate = session.run('test.gate', { gate: 'a' }, { signal: controller.signal })
    const next = session.run('test.keep', { value: 2 })
    await settle()
    controller.abort()
    await expect(gate).rejects.toSatisfy(isAbort)
    // Past the pool's grace time: a session's worker is not terminated for it.
    await tick(100)
    expect(aborted).toEqual(['a'])
    expect(await next).toEqual([1, 2])
    expect(terminatedCount()).toBe(0)
    runner.dispose()
  })

  it('ends when its signal aborts or its worker dies, rejecting what waits', async () => {
    const { handlers } = harness()
    const { registry, ports } = fakeWorkers(handlers)
    const runner = browserJobRunner({ capabilities: WORKERS, registry })
    const controller = new AbortController()
    const session = runner.openSession('test.keep', { signal: controller.signal })
    const waiting = session.run('test.gate', { gate: 'a' })
    controller.abort()
    await expect(waiting).rejects.toSatisfy(isAbort)
    expect(session.closed).toBe(true)

    const dying = runner.openSession('test.keep')
    await dying.run('test.keep', { value: 1 })
    const running = dying.run('test.gate', { gate: 'b' })
    await settle()
    ports.at(-1)?.fail('out of memory')
    await expect(running).rejects.toMatchObject({ name: JOB_WORKER_ERROR })
    expect(dying.closed).toBe(true)
    await expect(dying.run('test.keep', { value: 2 })).rejects.toSatisfy(isAbort)
    runner.dispose()
  })

  it('runs in process where the worker cannot run, and in the in-process runner alike', async () => {
    const { handlers, open } = harness()
    const registry = new JobRegistry()
    registry.register('test.keep', { handler: () => handlers['test.keep']! })
    registry.register('test.gate', { handler: () => handlers['test.gate']! })
    const browser = browserJobRunner({
      capabilities: { worker: false, offscreenCanvas: false },
      registry,
    })
    for (const runner of [browser, inProcessJobRunner({ handlers })]) {
      const session = runner.openSession('test.keep')
      const gate = session.run('test.gate', { gate: 'g' })
      // In order, as in a worker: the second job waits for the first.
      const kept = session.run('test.keep', { value: 1 })
      await open('g')
      expect(await gate).toBe('g')
      expect(await kept).toEqual([1])
      expect(await session.run('test.keep', { value: 2 })).toEqual([1, 2])
      // A cancel rejects at once, also while waiting for the job before it.
      const controller = new AbortController()
      const blocked = session.run('test.gate', { gate: 'h' })
      const queued = session.run('test.keep', { value: 3 }, { signal: controller.signal })
      controller.abort()
      await expect(queued).rejects.toSatisfy(isAbort)
      await open('h')
      expect(await blocked).toBe('h')
      session.close()
      await expect(session.run('test.keep', { value: 4 })).rejects.toSatisfy(isAbort)
      // Closed: what it kept is gone.
      expect(await runner.openSession('test.keep').run('test.keep', { value: 5 })).toEqual([5])
    }
  })

  it('is reported as the runner is, and runs in process on a runner without sessions', async () => {
    const { handlers } = harness()
    const inner = inProcessJobRunner({ handlers })
    const reporting = reportingJobRunner(inner, { schedule: (run) => run() })
    const session = openJobSession(reporting, 'test.keep')
    expect(await session.run('test.keep', { value: 1 })).toEqual([1])
    expect(await session.run('test.keep', { value: 2 }, { activity: false })).toEqual([1, 2])
    // The fallback looks handlers up in the app's registry.
    jobRegistry.register('test.echo', { handler: () => handlers['test.echo']! })
    const plain: JobRunner = { run: inner.run }
    const fallback = openJobSession(plain, 'test.echo')
    expect(await fallback.run('test.echo', { value: 1 })).toEqual({ value: 2 })
  })
})

describe('a worker that ends without a word', () => {
  it('is told as an error, once it held its lock and not before', async () => {
    // One exclusive lock per name: the next asker waits until the holder is gone.
    const waiting = new Map<string, (() => unknown)[]>()
    const locks = {
      request: async (name: string, grant: () => unknown) => {
        const queue = waiting.get(name)
        if (queue) return void queue.push(grant)
        waiting.set(name, [])
        return grant()
      },
    } as unknown as Pick<LockManager, 'request'>
    const worker = watchedWorker(new EventTarget(), locks)
    const errors: Event[] = []
    worker.addEventListener('error', (event) => errors.push(event))
    const { 'test.echo': echo } = announcingEnd(
      { 'test.echo': async (input: { value: number }) => input },
      { postMessage: (data) => worker.dispatchEvent(new MessageEvent('message', { data })) },
      locks,
    )
    expect(await echo({ value: 1 })).toEqual({ value: 1 })
    expect(waiting.size).toBe(1)
    expect(errors).toHaveLength(0)
    for (const grant of [...waiting.values()].flat()) grant()
    expect(errors).toHaveLength(1)
  })
})
