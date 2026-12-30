/**
 * The activity indicator's long-task row (main-thread-responsiveness.md `UR-0` item 5, development
 * only): how many long tasks the main thread ran in the last `LONG_TASK_WINDOW_MS`, the longest one,
 * and the top script of the longest frame (Long Animation Frames `scripts`: invoker, source file,
 * function, duration), so a new freeze shows up when it is introduced.
 *
 * Off in production (`longTaskReadoutEnabled`: `import.meta.env.DEV`, or the
 * `__auxxLongTaskReadout` flag set on the page). When enabled, the page's readout starts observing
 * `longtask` and `long-animation-frame` when this module is first evaluated, which is when the app
 * frame (the status bar's slot imports it) loads, before any design opens; `buffered: true` adds the
 * entries the browser kept from before that. Starting from the popover instead would rely on the
 * browser's buffer, which is capped, and lose the opening of a design that ran long before anyone
 * looked. The observers only keep the entries and drop the ones older than the window; the summary
 * is worked out only while a surface subscribes (once a second, `LONG_TASK_SAMPLE_MS`).
 *
 * Browsers without these entry types (WebKit, Firefox) get an unsupported readout, never an error.
 */

/** How far back the row looks. */
export const LONG_TASK_WINDOW_MS = 10_000

/** How often the summary is worked out again while a surface subscribes. */
export const LONG_TASK_SAMPLE_MS = 1000

const LONG_TASK = 'longtask'
const LONG_FRAME = 'long-animation-frame'

/** The fields of a LoAF `PerformanceScriptTiming` the row reads. */
export interface LongFrameScript {
  readonly invoker?: string
  readonly sourceURL?: string
  readonly sourceFunctionName?: string
  readonly duration: number
}

/** The fields of a `longtask` or `long-animation-frame` entry the row reads. */
export interface LongTaskEntry {
  readonly entryType: string
  readonly startTime: number
  readonly duration: number
  /** Long animation frames only. */
  readonly scripts?: readonly LongFrameScript[]
}

export interface LongTaskTopScript {
  invoker: string
  /** The source file's last path segment, without query or hash ("object-layer.tsx"). */
  file: string
  functionName: string
  durationMs: number
}

export type LongTaskSummary =
  | { supported: false }
  | {
      supported: true
      /** Long tasks in the window (long frames where the browser reports no `longtask`). */
      count: number
      /** The longest task or frame in the window; 0 when there is none. */
      longestMs: number
      /** The longest script of the longest frame in the window. */
      topScript: LongTaskTopScript | null
    }

/** Starts observing the given entry types; returns those the browser supports. */
export type ObserveLongTasks = (
  types: readonly string[],
  onEntries: (entries: readonly LongTaskEntry[]) => void,
) => readonly string[]

export interface LongTaskReadoutTimers {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

export interface LongTaskReadoutOptions {
  now?: () => number
  observe?: ObserveLongTasks
  timers?: LongTaskReadoutTimers
}

export interface LongTaskReadout {
  /** Starts the observers (once; later calls do nothing). */
  start(): void
  /** The last summary (null before the first subscriber); the same object until the next sample. */
  snapshot(): LongTaskSummary | null
  /** Works the summary out now and every `LONG_TASK_SAMPLE_MS` while a listener is subscribed. */
  subscribe(listener: () => void): () => void
}

/** Whether the long-task row shows: development builds, or the page flag. */
export function longTaskReadoutEnabled(): boolean {
  return (
    !!import.meta.env?.DEV ||
    (globalThis as { __auxxLongTaskReadout?: unknown }).__auxxLongTaskReadout === true
  )
}

/** `PerformanceObserver`, one per supported type, buffered; nothing where it is missing. */
export const observePerformanceLongTasks: ObserveLongTasks = (types, onEntries) => {
  const Observer = (globalThis as { PerformanceObserver?: typeof PerformanceObserver })
    .PerformanceObserver
  const known = Observer?.supportedEntryTypes ?? []
  const started: string[] = []
  if (!Observer) return started
  for (const type of types) {
    if (!known.includes(type)) continue
    try {
      new Observer((list) => onEntries(list.getEntries() as unknown as LongTaskEntry[])).observe({
        type,
        buffered: true,
      })
      started.push(type)
    } catch {
      // A browser that lists the type but refuses it reports nothing for it.
    }
  }
  return started
}

/** The last path segment of a script URL, without query or hash. */
export function sourceFileTail(url: string | undefined): string {
  if (!url) return ''
  const path = url.split(/[?#]/, 1)[0]
  return path.slice(path.lastIndexOf('/') + 1)
}

const byEnd = (a: LongTaskEntry, b: LongTaskEntry) =>
  a.startTime + a.duration - (b.startTime + b.duration)

function topScriptOf(frame: LongTaskEntry): LongTaskTopScript | null {
  let top: LongFrameScript | null = null
  for (const script of frame.scripts ?? []) if (!top || script.duration > top.duration) top = script
  if (!top) return null
  return {
    invoker: top.invoker ?? '',
    file: sourceFileTail(top.sourceURL),
    functionName: top.sourceFunctionName ?? '',
    durationMs: top.duration,
  }
}

/** A readout for `useSyncExternalStore`; tests pass their clock, observer and timers. */
export function createLongTaskReadout({
  now = () => globalThis.performance?.now() ?? Date.now(),
  observe = observePerformanceLongTasks,
  timers = {
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  },
}: LongTaskReadoutOptions = {}): LongTaskReadout {
  // The entries themselves, oldest end first: no copies beyond the browser's objects.
  const tasks: LongTaskEntry[] = []
  const frames: LongTaskEntry[] = []
  let supported: readonly string[] | null = null
  const listeners = new Set<() => void>()
  let last: LongTaskSummary | null = null
  let handle: unknown

  const drop = (entries: LongTaskEntry[], from: number) => {
    let old = 0
    while (old < entries.length && entries[old].startTime + entries[old].duration < from) old++
    if (old) entries.splice(0, old)
  }
  const record = (entries: readonly LongTaskEntry[]) => {
    for (const entry of entries) {
      if (entry.entryType === LONG_TASK) tasks.push(entry)
      else if (entry.entryType === LONG_FRAME) frames.push(entry)
    }
    // Buffered entries can arrive out of order; the window drops by end time (sorting an
    // almost sorted array is linear).
    tasks.sort(byEnd)
    frames.sort(byEnd)
    const from = now() - LONG_TASK_WINDOW_MS
    drop(tasks, from)
    drop(frames, from)
  }
  const summarize = (): LongTaskSummary => {
    if (!supported?.length) return { supported: false }
    const from = now() - LONG_TASK_WINDOW_MS
    drop(tasks, from)
    drop(frames, from)
    let longestMs = 0
    for (const task of tasks) longestMs = Math.max(longestMs, task.duration)
    let longestFrame: LongTaskEntry | null = null
    for (const frame of frames) {
      longestMs = Math.max(longestMs, frame.duration)
      if (!longestFrame || frame.duration > longestFrame.duration) longestFrame = frame
    }
    return {
      supported: true,
      count: supported.includes(LONG_TASK) ? tasks.length : frames.length,
      longestMs,
      topScript: longestFrame ? topScriptOf(longestFrame) : null,
    }
  }
  const tick = () => {
    last = summarize()
    for (const listener of [...listeners]) listener()
  }

  const readout: LongTaskReadout = {
    start() {
      if (supported) return
      supported = []
      try {
        supported = observe([LONG_TASK, LONG_FRAME], record)
      } catch {
        supported = []
      }
    },
    snapshot: () => last,
    subscribe(listener) {
      readout.start()
      listeners.add(listener)
      if (listeners.size === 1) {
        last = summarize()
        handle = timers.setInterval(tick, LONG_TASK_SAMPLE_MS)
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size) return
        timers.clearInterval(handle)
        handle = undefined
      }
    },
  }
  return readout
}

const milliseconds = (ms: number) => `${Math.round(ms)} ms`

/** The row's text (development only, not translated). */
export function longTaskReadoutText(summary: LongTaskSummary): string {
  if (!summary.supported) return 'Long tasks: not reported by this browser'
  const window = `Long tasks (${LONG_TASK_WINDOW_MS / 1000} s)`
  if (summary.count === 0 && summary.longestMs === 0) return `${window}: none`
  const head = `${window}: ${summary.count}, longest ${milliseconds(summary.longestMs)}`
  const script = summary.topScript
  if (!script) return head
  const where = [script.file, script.functionName].filter(Boolean).join(':')
  const name = where || script.invoker || 'unknown script'
  const via = where && script.invoker ? ` (${script.invoker})` : ''
  return `${head} — ${name} ${milliseconds(script.durationMs)}${via}`
}

/** The page's readout (the status slot's popover shows it when `longTaskReadoutEnabled()`). */
export const longTaskReadout: LongTaskReadout = createLongTaskReadout()

if (longTaskReadoutEnabled()) longTaskReadout.start()
