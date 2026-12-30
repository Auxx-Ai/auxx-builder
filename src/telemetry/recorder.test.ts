import { describe, expect, it } from 'vitest'
import { flushAsync } from '../test-support/async'
import { createFakeEnv, createMemoryStore, type FakeEnv } from './fake-env.fixture'
import { CLOSE_FALLBACK_MS, Recorder, SESSION_PUT_MS } from './recorder'
import { SpanRing } from './ring'
import { LAG_THRESHOLDS, RING_WINDOW_MS, type InputRecord } from './types'

const th = LAG_THRESHOLDS

function setup(options: { raf?: boolean; timeOrigin?: number } = {}) {
  const env = createFakeEnv(options)
  const recorder = new Recorder(env)
  return { env, recorder }
}

const spanNamed = (recorder: Recorder, name: string) => {
  const found = recorder.view().spans.find((s) => s.name === name)
  if (!found) throw new Error(`no span ${name}`)
  return found
}

/** Ends an interaction the way a page does: `end()`, a frame, then the macrotask after it. */
function closeAtPaint(env: FakeEnv, end: () => void) {
  end()
  env.frame()
  env.advance(0)
}

const slowInput = (start: number): InputRecord => ({
  name: 'pointerdown',
  start,
  inputDelay: th.inputDelayMs + 50,
  processing: 5,
  duration: th.inputDelayMs + 80,
})

describe('spans', () => {
  it('nest under the innermost open span with their times', () => {
    const { env, recorder } = setup()
    const result = recorder.span('outer', () => {
      env.advance(2)
      recorder.span('inner', () => env.advance(3))
      return 'done'
    })
    expect(result).toBe('done')
    const outer = spanNamed(recorder, 'outer')
    const inner = spanNamed(recorder, 'inner')
    expect(outer.parent).toBe(-1)
    expect(inner.parent).toBe(outer.id)
    expect(inner).toMatchObject({ start: 2, duration: 3, thread: 'main' })
    expect(outer).toMatchObject({ start: 0, duration: 5 })
  })

  it('end when a thrown function unwinds, leaving the stack clean', () => {
    const { recorder } = setup()
    expect(() =>
      recorder.span('fails', () => {
        throw new Error('boom')
      }),
    ).toThrow('boom')
    recorder.span('after', () => {})
    expect(spanNamed(recorder, 'after').parent).toBe(-1)
  })

  it('of a thenable end when it settles and parent nothing after the function returns', async () => {
    const { env, recorder } = setup()
    let resolve!: (value: number) => void
    const promise = new Promise<number>((r) => (resolve = r))
    expect(recorder.span('load', () => promise)).toBe(promise)
    recorder.span('meanwhile', () => {})
    env.advance(40)
    expect(recorder.view().spans.some((s) => s.name === 'load')).toBe(false)
    resolve(1)
    await flushAsync()
    expect(spanNamed(recorder, 'load').duration).toBe(40)
    expect(spanNamed(recorder, 'meanwhile').parent).toBe(-1)
  })

  it('begun by handle parent later spans and may end out of order', () => {
    const { env, recorder } = setup()
    const outer = recorder.beginSpan('outer')
    const middle = recorder.beginSpan('middle')
    outer.end()
    recorder.span('inner', () => env.advance(1))
    middle.end()
    middle.end()
    const ids = recorder.view().spans.map((s) => s.name)
    expect(ids.filter((n) => n === 'middle')).toHaveLength(1)
    expect(spanNamed(recorder, 'inner').parent).toBe(spanNamed(recorder, 'middle').id)
    expect(spanNamed(recorder, 'middle').parent).toBe(spanNamed(recorder, 'outer').id)
  })

  it('keep the ring window by time', () => {
    const { env, recorder } = setup()
    recorder.span('old', () => {})
    env.advance(RING_WINDOW_MS - 1)
    recorder.span('young', () => {})
    expect(recorder.view().spans.map((s) => s.name)).toEqual(['old', 'young'])
    env.advance(2)
    expect(recorder.view().spans.map((s) => s.name)).toEqual(['young'])
  })
})

describe('SpanRing', () => {
  it('grows while its oldest span is in the window and overwrites past its maximum', () => {
    const ring = new SpanRing(2, 4)
    for (let i = 0; i < 6; i++) ring.write(i, `s${i}`, i, 0, -1, -1, 'main', i)
    expect(ring.records(6).map((s) => s.id)).toEqual([2, 3, 4, 5])
    expect(ring.since(ring.written - 1, 6).map((s) => s.id)).toEqual([5])
  })
})

describe('interactions', () => {
  it('attach spans to the innermost open one and return the open one for the same kind and key', () => {
    const { recorder } = setup()
    const drag = recorder.interaction('gesture.drag')
    const hover = recorder.interaction('hover', undefined, 'plan-1')
    expect(recorder.interaction('hover', undefined, 'plan-1')).toBe(hover)
    expect(recorder.interaction('hover', undefined, 'iso-1').id).not.toBe(hover.id)
    expect(recorder.currentInteraction()?.id).not.toBe(drag.id)
    recorder.span('pick.hover', () => {})
    expect(spanNamed(recorder, 'pick.hover').interaction).toBe(recorder.currentInteraction()?.id)
  })

  it('close at the first paint after end(), and reopening before then keeps the same one', () => {
    const { env, recorder } = setup()
    const hover = recorder.interaction('hover', undefined, 'plan-1')
    hover.end()
    expect(recorder.interaction('hover', undefined, 'plan-1')).toBe(hover)
    env.frame()
    env.advance(0)
    expect(recorder.currentInteraction()).toBe(hover)

    env.advance(10)
    closeAtPaint(env, () => hover.end())
    expect(recorder.currentInteraction()).toBeNull()
    expect(recorder.view().interactions[0].end).toBe(10)
  })

  it('close on a fallback timer where there are no animation frames', () => {
    const { env, recorder } = setup({ raf: false })
    recorder.interaction('command.copy').end()
    env.advance(CLOSE_FALLBACK_MS)
    expect(recorder.currentInteraction()).toBeNull()
  })

  it('end their unended spans when they close', () => {
    const { env, recorder } = setup()
    const open = recorder.interaction('job.import')
    recorder.beginSpan('import.parse')
    env.advance(30)
    closeAtPaint(env, () => open.end())
    expect(spanNamed(recorder, 'import.parse')).toMatchObject({
      duration: 30,
      interaction: open.id,
    })
  })

  it("read the shell's and the current app's providers, under the explicit context", () => {
    const { recorder } = setup()
    recorder.app = 'pdf'
    recorder.registerContextProvider('shell', () => ({ extra: { theme: 'dark' } }))
    recorder.registerContextProvider('pdf', () => ({ view: 'pdf-page', tool: 'select' }))
    const off = recorder.registerContextProvider('builder', () => ({ view: 'plan' }))
    off()
    recorder.registerContextProvider('builder', () => ({ view: 'plan' }))
    recorder.interaction('command.rotate', { tool: 'rotate' })
    expect(recorder.view().interactions[0].context).toEqual({
      app: 'pdf',
      view: 'pdf-page',
      tool: 'rotate',
      extra: { theme: 'dark' },
    })
  })

  it('close when the page is hidden, and none opens or lags while hidden', () => {
    const { env, recorder } = setup()
    recorder.interaction('navigate.orbit')
    env.advance(5)
    recorder.setHidden(true)
    expect(recorder.currentInteraction()).toBeNull()
    expect(recorder.view().interactions[0].end).toBe(5)
    expect(recorder.interaction('navigate.pan').id).toBe(-1)
    recorder.addInput(slowInput(6))
    recorder.addLongFrame({ start: 6, duration: th.taskMs + 100, blockingDuration: 0, scripts: [] })
    recorder.setHidden(false)
    // Entries from before the page showed again are the hidden time's.
    recorder.addLongFrame({ start: 4, duration: th.taskMs + 100, blockingDuration: 0, scripts: [] })
    expect(recorder.view().lags).toEqual([])
  })
})

describe('frame sampler', () => {
  it('runs only while an interaction is open and keeps a frame lag', () => {
    const { env, recorder } = setup()
    expect(env.pendingFrames()).toBe(0)
    const orbit = recorder.interaction('navigate.orbit')
    env.frame()
    env.advance(16)
    recorder.noteFrame(4)
    env.frame()
    env.advance(th.frameMs + 20)
    env.frame()
    const frames = recorder.view().frames
    expect(frames.map((f) => f.interval)).toEqual([16, th.frameMs + 20])
    expect(frames[0].cpu).toBe(4)
    expect(frames[1].cpu).toBe(-1)
    expect(recorder.view().lags[0]).toMatchObject({ reason: 'frame', merged: 1 })
    expect(recorder.view().lags[0].interaction?.id).toBe(orbit.id)

    closeAtPaint(env, () => orbit.end())
    env.frame()
    expect(env.pendingFrames()).toBe(0)
  })
})

describe('lag snapshots', () => {
  it('hold the interaction, its spans, the counts since it began and the gauges, and go to the store', async () => {
    const { env, recorder } = setup()
    const memory = createMemoryStore()
    recorder.store = memory.store
    recorder.count('pick.visits', 5)
    recorder.span('before', () => {})
    env.advance(10)
    const drag = recorder.interaction('gesture.drag', { selection: 2000 })
    recorder.span('validate', () => env.advance(150))
    recorder.count('pick.visits', 3)
    recorder.gauge('heap.usedMB', 512)
    recorder.addInput(slowInput(env.now()))
    const [lag] = recorder.view().lags
    expect(lag.reason).toBe('input-delay')
    expect(lag.interaction).toMatchObject({ id: drag.id, kind: 'gesture.drag' })
    expect(lag.interaction?.context.selection).toBe(2000)
    expect(lag.spans.map((s) => s.name)).toEqual(['validate'])
    expect(lag.counts).toEqual({ 'pick.visits': 3 })
    expect(lag.gauges).toEqual({ 'heap.usedMB': 512 })
    expect(lag.inputs).toHaveLength(1)
    expect(lag.sessionId).toBe(recorder.sessionSummary().sessionId)
    await flushAsync()
    expect([...memory.snapshots.values()]).toEqual([lag])
  })

  it('without an interaction take the lookback', () => {
    const { env, recorder } = setup()
    recorder.span('stale', () => {})
    env.advance(15_000)
    recorder.span('recent', () => {})
    recorder.addLongFrame({
      start: env.now(),
      duration: th.taskMs + 1,
      blockingDuration: th.taskMs - 49,
      scripts: [],
    })
    const [lag] = recorder.view().lags
    expect(lag).toMatchObject({ reason: 'task', interaction: null })
    expect(lag.spans.map((s) => s.name)).toEqual(['recent'])
  })

  it('keep a long task that made no long animation frame, and its frame does not count it twice', () => {
    const { env, recorder } = setup()
    const start = env.now()
    recorder.addLongTask(start, th.taskMs + 200)
    expect(recorder.view().lags).toMatchObject([{ reason: 'task', merged: 1 }])
    recorder.addLongFrame({
      start,
      duration: th.taskMs + 210,
      blockingDuration: 0,
      scripts: [{ invoker: 'x', sourceURL: 'a.js', sourceFunctionName: 'f', duration: 700 }],
    })
    const lags = recorder.view().lags
    expect(lags).toHaveLength(1)
    expect(lags[0]).toMatchObject({ reason: 'task', value: th.taskMs + 210, merged: 1 })
    expect(lags[0].longFrames.flatMap((f) => f.scripts.map((x) => x.sourceFunctionName))).toEqual([
      'f',
    ])
  })

  it('of the same kind within the merge window merge, keeping the worse value', async () => {
    const { env, recorder } = setup()
    const memory = createMemoryStore()
    recorder.store = memory.store
    const task = (duration: number) =>
      recorder.addLongFrame({ start: env.now(), duration, blockingDuration: 0, scripts: [] })
    task(th.taskMs + 10)
    env.advance(th.mergeMs)
    task(th.taskMs + 300)
    expect(recorder.view().lags).toHaveLength(1)
    expect(recorder.view().lags[0]).toMatchObject({ merged: 2, value: th.taskMs + 300 })
    env.advance(th.mergeMs + 1)
    task(th.taskMs + 10)
    expect(recorder.view().lags.map((l) => l.merged)).toEqual([1, 2])
    await flushAsync()
    expect(memory.snapshots.size).toBe(2)
    expect(recorder.sessionSummary().lags).toBe(2)
  })

  it('of hover keep one per view per hover window', () => {
    const { env, recorder } = setup()
    const hoverLag = (view: string) => {
      const hover = recorder.interaction('hover', { view: 'plan' }, view)
      recorder.addInput(slowInput(env.now()))
      closeAtPaint(env, () => hover.end())
    }
    hoverLag('plan-1')
    env.advance(th.mergeMs * 3)
    hoverLag('plan-1')
    hoverLag('iso-1')
    expect(recorder.view().lags.map((l) => l.merged)).toEqual([1, 2])
    env.advance(th.hoverMs)
    hoverLag('plan-1')
    expect(recorder.view().lags).toHaveLength(3)
  })
})

describe('session summary', () => {
  it('summarizes interaction durations per kind and goes to the store at most every 10 s', async () => {
    const { env, recorder } = setup()
    const memory = createMemoryStore()
    recorder.store = memory.store
    for (const ms of [10, 30, 20]) {
      const open = recorder.interaction('command.copy')
      env.advance(ms)
      closeAtPaint(env, () => open.end())
    }
    expect(recorder.sessionSummary().kinds['command.copy']).toEqual({
      count: 3,
      p50: 20,
      p95: 30,
      max: 30,
    })
    recorder.flushSession(false)
    recorder.flushSession(false)
    await flushAsync()
    expect(memory.sessionPuts()).toBe(1)
    recorder.interaction('command.paste')
    closeAtPaint(env, () => recorder.currentInteraction()?.end())
    recorder.flushSession(false)
    env.advance(SESSION_PUT_MS)
    recorder.flushSession(false)
    recorder.flushSession(true)
    await flushAsync()
    expect(memory.sessionPuts()).toBe(2)
  })

  it('swallows store errors', async () => {
    const { env, recorder } = setup()
    recorder.store = {
      ...createMemoryStore().store,
      putSnapshot: () => Promise.reject(new Error('quota')),
      putSession: () => {
        throw new Error('closed')
      },
    }
    recorder.addLongFrame({
      start: env.now(),
      duration: th.taskMs + 1,
      blockingDuration: 0,
      scripts: [],
    })
    recorder.flushSession(true)
    await flushAsync()
    expect(recorder.view().lags).toHaveLength(1)
  })
})

describe('workers', () => {
  it('post what is new, and the page maps it to its time and its interaction', () => {
    const worker = setup({ timeOrigin: 1_000_200 })
    worker.recorder.thread = 'family'
    expect(worker.recorder.takeWorkerBatch()).toBeNull()
    worker.env.advance(50)
    worker.recorder.span('family.eval', () => worker.env.advance(20))
    worker.recorder.count('family.solves', 2)
    worker.recorder.gauge('queue', 3)
    const batch = worker.recorder.takeWorkerBatch()
    expect(batch).toMatchObject({
      thread: 'family',
      counts: { 'family.solves': 2 },
      gauges: { queue: 3 },
    })
    expect(worker.recorder.takeWorkerBatch()).toBeNull()

    const page = setup({ timeOrigin: 1_000_000 })
    page.env.advance(240)
    const open = page.recorder.interaction('command.family-edit')
    page.env.advance(100)
    page.recorder.addWorkerBatch(batch!)
    const span = spanNamed(page.recorder, 'family.eval')
    expect(span).toMatchObject({ start: 250, duration: 20, thread: 'family', interaction: open.id })
    expect(page.recorder.readCounts()).toEqual({ 'family.solves': 2 })
    expect(page.recorder.view().gauges).toEqual({ 'family.queue': 3 })
  })
})

describe('counts', () => {
  it('add up and reset', () => {
    const { recorder } = setup()
    recorder.count('a', 1)
    recorder.count('a', 2)
    expect(recorder.readCounts()).toEqual({ a: 3 })
    recorder.resetCounts()
    expect(recorder.readCounts()).toEqual({})
  })
})

describe('subscribers', () => {
  it('hear of changes at most once a second, and the timer stops with the last one', () => {
    const { env, recorder } = setup()
    let calls = 0
    const off = recorder.subscribe(() => calls++)
    recorder.count('a', 1)
    recorder.count('a', 1)
    env.advance(1000)
    env.advance(1000)
    expect(calls).toBe(1)
    off()
    recorder.count('a', 1)
    env.advance(5000)
    expect(calls).toBe(1)
  })
})
