/**
 * The recorder's pure rules: what is a lag, which kept lag a new one merges into, session
 * percentiles, frame statistics, context merging and the mapping of worker times. No clocks or
 * browser APIs, so each is tested alone.
 */
import type {
  BuildInfo,
  InputRecord,
  InteractionContext,
  KindSummary,
  LagReason,
  LagThresholds,
  SpanRecord,
  WorkerTelemetryBatch,
} from './types'

export interface LagFinding {
  reason: LagReason
  value: number
}

/** An input over the handler threshold is an `input-delay` lag, else one over the paint threshold an `input-paint` lag. */
export function inputLag(input: InputRecord, thresholds: LagThresholds): LagFinding | null {
  if (input.inputDelay > thresholds.inputDelayMs)
    return { reason: 'input-delay', value: input.inputDelay }
  if (input.duration > thresholds.inputPaintMs)
    return { reason: 'input-paint', value: input.duration }
  return null
}

/** A frame interval is a lag only while an interaction is open. */
export function isFrameLag(
  interval: number,
  interactionOpen: boolean,
  thresholds: LagThresholds,
): boolean {
  return interactionOpen && interval > thresholds.frameMs
}

/** Any long frame or task over the task threshold is a lag, interaction or not. */
export function isTaskLag(duration: number, thresholds: LagThresholds): boolean {
  return duration > thresholds.taskMs
}

/** What the merge rule knows of a kept lag. */
export interface KeptLagKey {
  /** The interaction kind, '' for none. */
  kind: string
  /** For `hover`, the view (the interaction's key, else `context.view`); null otherwise. */
  view: string | null
  /** `performance.now()` when it was first kept, and when a lag last merged into it. */
  firstAt: number
  lastAt: number
}

/**
 * Which kept lag (newest first) a new lag of `kind` at `at` merges into, or -1 for a new snapshot:
 * hover keeps one per view per `hoverMs` from its first; any other kind merges into the newest of
 * the same kind that last took a lag within `mergeMs`.
 */
export function findMergeTarget(
  kept: readonly KeptLagKey[],
  kind: string,
  view: string | null,
  at: number,
  thresholds: LagThresholds,
): number {
  for (let i = 0; i < kept.length; i++) {
    const lag = kept[i]
    if (lag.kind !== kind) continue
    if (kind === 'hover') {
      if (lag.view === view && at - lag.firstAt <= thresholds.hoverMs) return i
      continue
    }
    return at - lag.lastAt <= thresholds.mergeMs ? i : -1
  }
  return -1
}

/** Nearest-rank percentile `p` (0..1) of ascending `sorted`; 0 when empty. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const rank = Math.ceil(p * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

/**
 * A kind's summary from its kept duration samples (the latest ones when capped) and its exact count
 * and maximum over the whole session.
 */
export function summarizeKind(samples: readonly number[], count: number, max: number): KindSummary {
  const sorted = [...samples].sort((a, b) => a - b)
  return { count, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max }
}

/** Count, p50, p95 and maximum of frame intervals. */
export function frameStats(intervals: readonly number[]): {
  count: number
  p50: number
  p95: number
  max: number
} {
  const sorted = [...intervals].sort((a, b) => a - b)
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted.length ? sorted[sorted.length - 1] : 0,
  }
}

/**
 * Merges context parts in order, later parts winning; `document` and `extra` merge by key. Parts
 * that are missing are skipped.
 */
export function mergeContext(
  parts: readonly (InteractionContext | null | undefined)[],
): InteractionContext {
  const out: InteractionContext = {}
  for (const part of parts) {
    if (!part) continue
    const { document, extra, ...rest } = part
    Object.assign(out, rest)
    if (document) out.document = { ...out.document, ...document }
    if (extra) out.extra = { ...out.extra, ...extra }
  }
  return out
}

/** The counts added since `baseline` (all of `current` with no baseline); only positive changes. */
export function countsSince(
  current: ReadonlyMap<string, number>,
  baseline: ReadonlyMap<string, number> | null,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [name, value] of current) {
    const added = value - (baseline?.get(name) ?? 0)
    if (added > 0) out[name] = added
  }
  return out
}

/** A worker's spans in the page's time: shifted by the difference of the two time origins. */
export function mapWorkerSpans(batch: WorkerTelemetryBatch, pageTimeOrigin: number): SpanRecord[] {
  const offset = batch.timeOrigin - pageTimeOrigin
  return batch.spans.map((span) => ({ ...span, start: span.start + offset, thread: batch.thread }))
}

/** Whether a message on the telemetry channel is a worker batch this recorder can read. */
export function isWorkerBatch(data: unknown): data is WorkerTelemetryBatch {
  const batch = data as Partial<WorkerTelemetryBatch> | null
  return (
    !!batch &&
    batch.type === 'auxx-telemetry-batch' &&
    typeof batch.thread === 'string' &&
    typeof batch.timeOrigin === 'number' &&
    Array.isArray(batch.spans)
  )
}

/** The build from Vite's env: production unless a development build; version and commit where defined. */
export function buildInfoFrom(env: Readonly<Record<string, unknown>> | undefined): BuildInfo {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : 'unknown')
  return {
    version: text(env?.VITE_AUXX_VERSION),
    commit: text(env?.VITE_AUXX_COMMIT),
    mode: env?.MODE === 'development' || env?.DEV === true ? 'development' : 'production',
  }
}
