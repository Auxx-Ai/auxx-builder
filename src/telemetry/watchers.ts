/**
 * The browser side of the recorder: the environment of a page or worker, the always-on watchers a
 * page starts once, and a worker's batch posting. Every entry type and API is feature-detected;
 * where one is missing its watcher does nothing and nothing throws.
 *
 * Built-in names: the gauge `heap.usedMB` (`performance.memory`, Chromium), every `GAUGE_MS` while
 * the page is visible. Worker gauges arrive as `<thread>.<name>`.
 */
import type { Recorder, RecorderEnv } from './recorder'
import { buildInfoFrom, isWorkerBatch } from './rules'
import { TELEMETRY_CHANNEL, type InputRecord, type LongFrameRecord } from './types'

/** Gauges are sampled this often while the page is visible. */
export const GAUGE_MS = 2000
/** A worker posts what is new this often. */
export const WORKER_POST_MS = 1000
/** Event Timing's smallest threshold: every input at least this long is reported. */
const EVENT_THRESHOLD_MS = 16

type Global = typeof globalThis & {
  performance?: Performance & { memory?: { usedJSHeapSize?: number } }
  requestAnimationFrame?: (callback: (time: number) => void) => number
  PerformanceObserver?: typeof PerformanceObserver
  BroadcastChannel?: typeof BroadcastChannel
  document?: Document
  navigator?: Navigator
  devicePixelRatio?: number
  addEventListener?: (type: string, listener: () => void) => void
}

function viteEnv(): Readonly<Record<string, unknown>> | undefined {
  try {
    return import.meta.env as unknown as Readonly<Record<string, unknown>>
  } catch {
    return undefined
  }
}

/** The page's or worker's environment. */
export function createBrowserEnv(g: Global = globalThis as Global): RecorderEnv {
  const perf = g.performance
  const now = perf && typeof perf.now === 'function' ? () => perf.now() : () => Date.now()
  const raf = typeof g.requestAnimationFrame === 'function' ? g.requestAnimationFrame.bind(g) : null
  return {
    now,
    epochNow: () => Date.now(),
    timeOrigin: perf?.timeOrigin ?? Date.now() - now(),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    requestAnimationFrame: raf,
    measure:
      perf && typeof perf.measure === 'function'
        ? (name, start, duration) => void perf.measure(name, { start, duration })
        : null,
    randomId: () =>
      g.crypto?.randomUUID?.() ??
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    browser: () => ({
      userAgent: g.navigator?.userAgent ?? 'unknown',
      devicePixelRatio: g.devicePixelRatio ?? 1,
    }),
    build: buildInfoFrom(viteEnv()),
  }
}

interface LongFrameEntry {
  startTime: number
  duration: number
  blockingDuration?: number
  scripts?: readonly {
    invoker?: string
    sourceURL?: string
    sourceFunctionName?: string
    duration: number
  }[]
}

/** A `long-animation-frame` or `longtask` entry as the recorder keeps it. */
export function longFrameOf(entry: LongFrameEntry): LongFrameRecord {
  return {
    start: entry.startTime,
    duration: entry.duration,
    blockingDuration: entry.blockingDuration ?? Math.max(0, entry.duration - 50),
    scripts: (entry.scripts ?? []).map((script) => ({
      invoker: script.invoker ?? '',
      sourceURL: script.sourceURL ?? '',
      sourceFunctionName: script.sourceFunctionName ?? '',
      duration: script.duration,
    })),
  }
}

interface EventEntry {
  name: string
  startTime: number
  duration: number
  processingStart: number
  processingEnd: number
}

/** An Event Timing entry as the recorder keeps it. */
export function inputOf(entry: EventEntry): InputRecord {
  return {
    name: entry.name,
    start: entry.startTime,
    inputDelay: Math.max(0, entry.processingStart - entry.startTime),
    processing: Math.max(0, entry.processingEnd - entry.processingStart),
    duration: entry.duration,
  }
}

function observe(
  g: Global,
  type: string,
  options: Record<string, unknown>,
  onEntry: (entry: PerformanceEntry) => void,
): boolean {
  const Observer = g.PerformanceObserver
  if (!Observer || !(Observer.supportedEntryTypes ?? []).includes(type)) return false
  try {
    new Observer((list) => {
      for (const entry of list.getEntries()) onEntry(entry)
    }).observe({ type, buffered: true, ...options } as PerformanceObserverInit)
    return true
  } catch {
    // A browser that lists the type but refuses the options reports nothing for it.
    return false
  }
}

/** Starts the page's watchers (once per page; `startTelemetry` guards it). */
export function startPageWatchers(recorder: Recorder, g: Global = globalThis as Global): void {
  const addLongFrame = (entry: PerformanceEntry) =>
    recorder.addLongFrame(longFrameOf(entry as unknown as LongFrameEntry))
  if (observe(g, 'long-animation-frame', {}, addLongFrame))
    // A long task with no rendering update makes no long animation frame: watch tasks too.
    observe(g, 'longtask', {}, (entry) => recorder.addLongTask(entry.startTime, entry.duration))
  else observe(g, 'longtask', {}, addLongFrame)
  observe(g, 'event', { durationThreshold: EVENT_THRESHOLD_MS }, (entry) =>
    recorder.addInput(inputOf(entry as unknown as EventEntry)),
  )

  const doc = g.document
  if (doc) {
    recorder.setHidden(doc.visibilityState === 'hidden')
    doc.addEventListener?.('visibilitychange', () =>
      recorder.setHidden(doc.visibilityState === 'hidden'),
    )
  }
  g.addEventListener?.('pagehide', () => recorder.flushSession(true))

  recorder.env.setInterval(() => {
    if (recorder.isHidden) return
    const used = g.performance?.memory?.usedJSHeapSize
    if (typeof used === 'number') recorder.gauge('heap.usedMB', Math.round(used / 104_857.6) / 10)
    recorder.checkpointCounts()
    recorder.flushSession(false)
  }, GAUGE_MS)

  if (typeof g.BroadcastChannel === 'function') {
    try {
      new g.BroadcastChannel(TELEMETRY_CHANNEL).onmessage = (event: MessageEvent) => {
        if (isWorkerBatch(event.data)) recorder.addWorkerBatch(event.data)
      }
    } catch {
      // No channel, no worker spans; the page's own recording goes on.
    }
  }
}

/** In a worker: posts what is new on the telemetry channel every `WORKER_POST_MS`. */
export function startWorkerPosting(recorder: Recorder, g: Global = globalThis as Global): void {
  if (typeof g.BroadcastChannel !== 'function') return
  let channel: BroadcastChannel
  try {
    channel = new g.BroadcastChannel(TELEMETRY_CHANNEL)
  } catch {
    return
  }
  recorder.env.setInterval(() => {
    const batch = recorder.takeWorkerBatch()
    if (!batch) return
    try {
      channel.postMessage(batch)
    } catch {
      // A closed channel drops the batch.
    }
  }, WORKER_POST_MS)
}
