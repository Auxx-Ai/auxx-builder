/**
 * The recording API every app and worker calls. Each realm (the page, each worker) has one recorder
 * (`recorder.ts`); these functions write to it. The page's watchers start with `startTelemetry`, a
 * worker's posting with `startWorkerTelemetry` (`watchers.ts`).
 */
import { Recorder, type InteractionHandle, type SpanHandle } from './recorder'
import type {
  ContextProvider,
  InteractionContext,
  InteractionKind,
  RecorderView,
  TelemetryApp,
  TelemetryStore,
} from './types'
import { createBrowserEnv, startPageWatchers, startWorkerPosting } from './watchers'

export type { InteractionHandle, SpanHandle }

const recorder = new Recorder(createBrowserEnv())
recorder.userTiming = !!import.meta.env?.DEV

let pageStarted = false
let workerStarted = false

/** Times `fn` as a span named `name`; returns its result (a promise's span ends when it settles). */
export function span<T>(name: string, fn: () => T): T {
  return recorder.span(name, fn)
}

/** Starts a span; call `end()` once. Unended spans close with their interaction. */
export function beginSpan(name: string): SpanHandle {
  return recorder.beginSpan(name)
}

/** Adds `n` to the work counter `name` (always on; a Map write). */
export function count(name: string, n = 1): void {
  recorder.count(name, n)
}

/** Sets the latest value of `name` (heap, a queue length). */
export function gauge(name: string, value: number): void {
  recorder.gauge(name, value)
}

/**
 * Opens a user action. An open interaction of the same kind and `key` (a view for hover) is
 * returned again rather than nested. Context providers are read now and merged under `context`.
 */
export function interaction(
  kind: InteractionKind,
  context?: InteractionContext,
  key?: string,
): InteractionHandle {
  return recorder.interaction(kind, context, key)
}

/** The interaction open now (the innermost), or null. */
export function currentInteraction(): InteractionHandle | null {
  return recorder.currentInteraction()
}

/** A canvas drew a frame that took `cpuMs` of main-thread time (navigation quality, the scene). */
export function noteFrame(cpuMs: number): void {
  recorder.noteFrame(cpuMs)
}

/** Registers what an app knows about its context; returns the unregister. */
export function registerContextProvider(app: TelemetryApp, provider: ContextProvider): () => void {
  return recorder.registerContextProvider(app, provider)
}

export interface StartTelemetryOptions {
  app: TelemetryApp
  /** Where snapshots and summaries go; none keeps them in memory only (tests). */
  store?: TelemetryStore
  /**
   * The app's version where Vite defines none (`APP_VERSION` from `src/config/app-info.ts`): this
   * leaf cannot import `package.json` itself, since Node specs load it through shared modules.
   */
  version?: string
}

/**
 * Starts the recorder and its watchers on this page (TEL2). Idempotent: a second call only sets the
 * app (the shell switches apps in one page). Never throws where an entry type is missing.
 */
export function startTelemetry(options: StartTelemetryOptions): void {
  recorder.app = options.app
  if (pageStarted) return
  pageStarted = true
  recorder.store = options.store ?? null
  const build = recorder.env.build
  if (options.version && build.version === 'unknown') build.version = options.version
  ;(globalThis as { __auxxTelemetry?: unknown }).__auxxTelemetry = {
    recorderView,
    readCounts,
    resetCounts,
    setUserTiming,
  }
  try {
    startPageWatchers(recorder)
  } catch {
    // The watchers are feature-detected; anything left that throws leaves the API recording.
  }
}

/** The page's recorder for the Performance panel: a view of the ring buffer, and changes. */
export function recorderView(): RecorderView {
  return recorder.view()
}

/** Calls `listener` at most once a second while the recorder changes; returns the unsubscribe. */
export function subscribeRecorder(listener: () => void): () => void {
  return recorder.subscribe(listener)
}

/** Counts so far (all names), and a reset: the test and benchmark reads of `countRender` (TEL8). */
export function readCounts(): Record<string, number> {
  return recorder.readCounts()
}
export function resetCounts(): void {
  recorder.resetCounts()
}

/** Whether spans also go to User Timing (`performance.measure`): development, or while tracing. */
export function setUserTiming(on: boolean): void {
  recorder.userTiming = on
}

/** In a worker: posts its spans, counts and gauges on the telemetry channel once a second. */
export function startWorkerTelemetry(thread: string): void {
  recorder.thread = thread
  if (workerStarted) return
  workerStarted = true
  startWorkerPosting(recorder)
}
