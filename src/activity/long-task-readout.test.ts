import { describe, expect, it } from 'vitest'
import {
  createLongTaskReadout,
  LONG_TASK_SAMPLE_MS,
  LONG_TASK_WINDOW_MS,
  longTaskReadoutText,
  observePerformanceLongTasks,
  sourceFileTail,
  type LongTaskEntry,
  type ObserveLongTasks,
} from './long-task-readout'

/** An observer the test feeds by hand, supporting the given types. */
function manualObserver(supports: readonly string[]) {
  let deliver: (entries: readonly LongTaskEntry[]) => void = () => {}
  const observe: ObserveLongTasks = (types, onEntries) => {
    deliver = onEntries
    return types.filter((type) => supports.includes(type))
  }
  return { observe, deliver: (...entries: LongTaskEntry[]) => deliver(entries) }
}

/** Interval timers the test runs by hand. */
function manualTimers() {
  const running = new Map<number, { callback: () => void; ms: number }>()
  let next = 0
  return {
    running,
    timers: {
      setInterval: (callback: () => void, ms: number) => {
        running.set(++next, { callback, ms })
        return next
      },
      clearInterval: (handle: unknown) => void running.delete(handle as number),
    },
    tick: () => [...running.values()].forEach(({ callback }) => callback()),
  }
}

const task = (startTime: number, duration: number): LongTaskEntry => ({
  entryType: 'longtask',
  startTime,
  duration,
})

const frame = (
  startTime: number,
  duration: number,
  scripts: LongTaskEntry['scripts'] = [],
): LongTaskEntry => ({ entryType: 'long-animation-frame', startTime, duration, scripts })

function setup(supports = ['longtask', 'long-animation-frame']) {
  let clock = 0
  const observer = manualObserver(supports)
  const timers = manualTimers()
  const readout = createLongTaskReadout({
    now: () => clock,
    observe: observer.observe,
    timers: timers.timers,
  })
  readout.start()
  return { readout, observer, timers, setClock: (ms: number) => (clock = ms) }
}

describe('createLongTaskReadout', () => {
  it('counts the tasks of the window and drops those that ended before it', () => {
    const { readout, observer, timers, setClock } = setup()
    observer.deliver(task(1000, 300), task(2000, 80))
    setClock(5000)
    readout.subscribe(() => {})
    expect(readout.snapshot()).toMatchObject({ supported: true, count: 2, longestMs: 300 })

    // The first task ended at 1300; once the window starts after that, only the second is left.
    setClock(1300 + LONG_TASK_WINDOW_MS + 1)
    timers.tick()
    expect(readout.snapshot()).toMatchObject({ count: 1, longestMs: 80 })
    setClock(2080 + LONG_TASK_WINDOW_MS + 1)
    timers.tick()
    expect(readout.snapshot()).toMatchObject({ count: 0, longestMs: 0 })
  })

  it('keeps entries delivered out of order until each one leaves the window', () => {
    const { readout, observer, setClock } = setup()
    observer.deliver(task(4000, 60), task(500, 90))
    setClock(500 + 90 + LONG_TASK_WINDOW_MS + 1)
    readout.subscribe(() => {})
    expect(readout.snapshot()).toMatchObject({ count: 1, longestMs: 60 })
  })

  it('names the longest script of the longest frame', () => {
    const { readout, observer, setClock } = setup()
    observer.deliver(
      frame(100, 120, [{ invoker: 'click', sourceURL: 'http://x/a.ts', duration: 110 }]),
      frame(400, 450, [
        { invoker: 'TimerHandler:setTimeout', sourceURL: 'http://x/small.ts', duration: 20 },
        {
          invoker: 'TimerHandler:setTimeout',
          sourceURL: 'http://localhost/src/scene/object-layer.tsx?t=17#x',
          sourceFunctionName: 'nextBaseEntry',
          duration: 400,
        },
      ]),
      task(400, 430),
    )
    setClock(1000)
    readout.subscribe(() => {})
    expect(readout.snapshot()).toMatchObject({
      count: 1,
      longestMs: 450,
      topScript: {
        invoker: 'TimerHandler:setTimeout',
        file: 'object-layer.tsx',
        functionName: 'nextBaseEntry',
        durationMs: 400,
      },
    })
  })

  it('counts frames where the browser reports no long tasks', () => {
    const { readout, observer } = setup(['long-animation-frame'])
    observer.deliver(frame(0, 70), frame(100, 90))
    readout.subscribe(() => {})
    expect(readout.snapshot()).toMatchObject({ supported: true, count: 2, topScript: null })
  })

  it('works the summary out only while subscribed, once per interval', () => {
    const { readout, observer, timers, setClock } = setup()
    expect(readout.snapshot()).toBeNull()
    observer.deliver(task(0, 60))
    expect(readout.snapshot()).toBeNull()
    let told = 0
    const stop = readout.subscribe(() => told++)
    const first = readout.snapshot()
    expect([...timers.running.values()].map(({ ms }) => ms)).toEqual([LONG_TASK_SAMPLE_MS])
    expect(readout.snapshot()).toBe(first)
    observer.deliver(task(100, 70))
    setClock(200)
    timers.tick()
    expect(told).toBe(1)
    expect(readout.snapshot()).toMatchObject({ count: 2 })
    stop()
    expect(timers.running.size).toBe(0)
  })

  it('reports unsupported where the browser has neither entry type', () => {
    const { readout } = setup([])
    readout.subscribe(() => {})
    expect(readout.snapshot()).toEqual({ supported: false })
  })

  it('reports unsupported, without throwing, when observing fails', () => {
    const readout = createLongTaskReadout({
      observe: () => {
        throw new Error('refused')
      },
      timers: manualTimers().timers,
    })
    expect(() => readout.subscribe(() => {})).not.toThrow()
    expect(readout.snapshot()).toEqual({ supported: false })
  })
})

describe('observePerformanceLongTasks', () => {
  it('starts nothing where PerformanceObserver does not list the types', () => {
    expect(observePerformanceLongTasks(['not-an-entry-type'], () => {})).toEqual([])
  })
})

describe('sourceFileTail', () => {
  it('keeps the last path segment without query or hash', () => {
    expect(sourceFileTail('https://h/assets/chunk-abc.js?v=1#l')).toBe('chunk-abc.js')
    expect(sourceFileTail(undefined)).toBe('')
  })
})

describe('longTaskReadoutText', () => {
  it('shows the count, the longest duration and the top script', () => {
    const text = longTaskReadoutText({
      supported: true,
      count: 3,
      longestMs: 412.4,
      topScript: {
        invoker: 'TimerHandler:setTimeout',
        file: 'object-layer.tsx',
        functionName: 'nextBaseEntry',
        durationMs: 380,
      },
    })
    expect(text).toMatch(/3\b.*412 ms.*object-layer\.tsx:nextBaseEntry.*380 ms/)
    expect(text).toContain('TimerHandler:setTimeout')
  })

  it('falls back to the invoker when the script has no source', () => {
    const text = longTaskReadoutText({
      supported: true,
      count: 1,
      longestMs: 90,
      topScript: { invoker: 'click', file: '', functionName: '', durationMs: 85 },
    })
    expect(text).toMatch(/click 85 ms/)
  })

  it('says when there are none, and when the browser reports none at all', () => {
    const none = longTaskReadoutText({ supported: true, count: 0, longestMs: 0, topScript: null })
    const unsupported = longTaskReadoutText({ supported: false })
    expect(none).not.toMatch(/\d+ ms/)
    expect(unsupported).not.toBe(none)
    expect(unsupported).not.toMatch(/\d/)
  })
})
