/**
 * The shared types of the app telemetry (`TEL`): a local flight recorder for lags in the Builder,
 * Auxx PDF and Auxx Estimate. This folder is a leaf: it imports nothing from the apps (`model`,
 * `scene`, `pdf`, `estimator`, `ui`, `shell`), so every app and every worker loads it.
 *
 * Times are `performance.now()` milliseconds of the page (or worker) that recorded them, except
 * `LagSnapshot.time`, `SessionSummary.started` and `LagReport.exported`, which are epoch times.
 */

/** Which app recorded something. `shell` is work outside any one app (the home, the library). */
export type TelemetryApp = 'builder' | 'pdf' | 'estimate' | 'shell'

/**
 * A user action's kind, dotted (TEL3):
 * - `command.<action id>` — a ribbon, menu, keyboard or command-line action;
 * - `gesture.drag`, `gesture.marquee`, `gesture.grip`, `gesture.draw` — press to release on a canvas;
 * - `hover` — a rolling interaction per view while the pointer moves with no button held;
 * - `navigate.orbit`, `navigate.pan`, `navigate.zoom`, `navigate.walk`, `navigate.scroll`;
 * - `open.design`, `open.pdf`, `open.estimate`, `open.view`, `switch.tab`, `switch.sheet`;
 * - `job.<activity kind>` — an activity-store task (imports, exports, family evaluation, intake).
 */
export type InteractionKind = string

/** What an interaction happened in, read from the app's context providers when it opens (TEL3). */
export interface InteractionContext {
  app?: TelemetryApp
  /** The view kind or name kind (`plan`, `isometric`, `section`, `sheet`, `pdf-page`, `grid`). */
  view?: string
  /** The active tool's id. */
  tool?: string
  /** How many items are selected. */
  selection?: number
  /**
   * The document's size as counts only, never content: records, objects, levels and views for a
   * design; pages and markups for a PDF; rows for an estimate.
   */
  document?: Readonly<Record<string, number>>
  /** Anything else small the app adds (a view id, a tile count). Strings, numbers, booleans only. */
  extra?: Readonly<Record<string, string | number | boolean>>
}

/** Returns the parts of the context an app knows now; called when an interaction opens. */
export type ContextProvider = () => InteractionContext

/** One timed phase (`span`). */
export interface SpanRecord {
  /** Unique within its thread's session. */
  id: number
  name: string
  start: number
  duration: number
  /** The enclosing span's id, or -1. */
  parent: number
  /** The interaction open when it started, or -1. */
  interaction: number
  /** `main`, or the worker's name (`startWorkerTelemetry`). */
  thread: string
}

/** One user action (`interaction`). */
export interface InteractionRecord {
  id: number
  kind: InteractionKind
  start: number
  /** Set at the first paint after `end()`; null while open. */
  end: number | null
  context: InteractionContext
}

/** A frame drawn while an interaction was open: its interval and, where known, its CPU time. */
export interface FrameRecord {
  start: number
  /** Time since the previous frame. */
  interval: number
  /** Main-thread time a canvas reported for its draw (`noteFrame`), or -1. */
  cpu: number
}

/** A script of a long animation frame (LoAF `scripts`). */
export interface LongFrameScript {
  invoker: string
  sourceURL: string
  sourceFunctionName: string
  duration: number
}

/** A long animation frame, or a `longtask` where LoAF is missing (`scripts` empty). */
export interface LongFrameRecord {
  start: number
  duration: number
  blockingDuration: number
  scripts: LongFrameScript[]
}

/** An Event Timing entry: a click, key or pointer event and how long it waited. */
export interface InputRecord {
  name: string
  start: number
  /** `processingStart - startTime`: the wait before its handler ran. */
  inputDelay: number
  /** `processingEnd - processingStart`. */
  processing: number
  /** Until the next paint. */
  duration: number
}

/** Why a snapshot was kept. */
export type LagReason = 'input-delay' | 'input-paint' | 'frame' | 'task'

/** The thresholds a lag is measured against, in ms. */
export interface LagThresholds {
  /** Input waiting this long for its handler. */
  inputDelayMs: number
  /** Input waiting this long to paint. */
  inputPaintMs: number
  /** A frame this long during an interaction. */
  frameMs: number
  /** Any main-thread task this long, interaction or not. */
  taskMs: number
  /** Snapshots of the same interaction kind within this window merge. */
  mergeMs: number
  /** Hover keeps at most one snapshot per view per this window. */
  hoverMs: number
}

export const LAG_THRESHOLDS: Readonly<LagThresholds> = Object.freeze({
  inputDelayMs: 100,
  inputPaintMs: 200,
  frameMs: 100,
  taskMs: 500,
  mergeMs: 2000,
  hoverMs: 10_000,
})

/** How long the ring buffer keeps, and how much of it a snapshot takes (TEL4). */
export const RING_WINDOW_MS = 30_000
export const SNAPSHOT_LOOKBACK_MS = 10_000

/** The build a record came from. */
export interface BuildInfo {
  version: string
  commit: string
  mode: 'development' | 'production'
}

/** One kept lag (TEL4). */
export interface LagSnapshot {
  /** Unique (random). */
  id: string
  /** Epoch ms when it was kept. */
  time: number
  app: TelemetryApp
  sessionId: string
  reason: LagReason
  /** The measured value that crossed the threshold, ms. */
  value: number
  /** The interaction open at the lag (or the one the input belonged to), or null. */
  interaction: InteractionRecord | null
  /** The interaction's spans (main and workers), else the lookback's. */
  spans: SpanRecord[]
  /** Counts added during the interaction (else the lookback). */
  counts: Record<string, number>
  /** The latest value of each gauge. */
  gauges: Record<string, number>
  longFrames: LongFrameRecord[]
  inputs: InputRecord[]
  frames: { count: number; p50: number; p95: number; max: number }
  build: BuildInfo
  browser: { userAgent: string; devicePixelRatio: number }
  /** How many lags merged into this one (TEL-D4 `mergeMs`). 1 for itself alone. */
  merged: number
}

/** Per interaction kind over a session. */
export interface KindSummary {
  count: number
  p50: number
  p95: number
  max: number
}

/** A session's summary (TEL5): kept per page load and app, updated as it goes. */
export interface SessionSummary {
  sessionId: string
  app: TelemetryApp
  /** Epoch ms. */
  started: number
  /** Epoch ms of the last update. */
  updated: number
  build: BuildInfo
  /** A short document key (its id) when the session had one open, so summaries group per document. */
  documentKey?: string
  kinds: Record<InteractionKind, KindSummary>
  lags: number
}

/** The local store's limits. */
export const STORE_LIMITS = Object.freeze({
  maxSnapshots: 500,
  maxBytes: 50 * 1024 * 1024,
  sessionDays: 30,
})

/** Where snapshots and summaries are kept (TEL5): IndexedDB `auxx-telemetry`, web and desktop. */
export interface TelemetryStore {
  putSnapshot(snapshot: LagSnapshot): Promise<void>
  listSnapshots(): Promise<LagSnapshot[]>
  putSession(summary: SessionSummary): Promise<void>
  listSessions(): Promise<SessionSummary[]>
  clear(): Promise<void>
}

/**
 * The exported report (TEL6 Export, read by `pnpm perf:lag`, TEL7). The file is JSON Lines, each
 * record once per session (TEL12): `serializeLagReport` and `parseLagReport` in `report.ts`.
 */
export interface LagReport {
  format: 'auxx-lag-report'
  version: 2
  /** ISO time of the export. */
  exported: string
  build: BuildInfo
  snapshots: LagSnapshot[]
  sessions: SessionSummary[]
}

/** A live view of the recorder's ring buffer, for the Performance panel (TEL6). */
export interface RecorderView {
  now: number
  interactions: readonly InteractionRecord[]
  spans: readonly SpanRecord[]
  frames: readonly FrameRecord[]
  longFrames: readonly LongFrameRecord[]
  inputs: readonly InputRecord[]
  gauges: Readonly<Record<string, number>>
  /** This session's kept lags, newest first. */
  lags: readonly LagSnapshot[]
  session: SessionSummary | null
}

/** A batch a worker posts on the `auxx-telemetry` BroadcastChannel. */
export interface WorkerTelemetryBatch {
  type: 'auxx-telemetry-batch'
  thread: string
  /** `performance.timeOrigin` of the worker, so its times map to the page's. */
  timeOrigin: number
  spans: SpanRecord[]
  counts: Record<string, number>
  gauges: Record<string, number>
}

export const TELEMETRY_CHANNEL = 'auxx-telemetry'
