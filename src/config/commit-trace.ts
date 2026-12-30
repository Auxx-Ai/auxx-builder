/**
 * The commit trace: where the time of one edit goes, step by step, in the app as in the headless
 * harness. Spans (`traceStart` … `traceEnd`) name the steps of a commit (the action's checks, the
 * draft, the command, each reconciler, rooms and their sub-steps, validation, freezing, the history
 * step, the session's commit, Undo); counters (`traceCount`) count what a step reached (records
 * copied by the draft, levels derived, whole-collection scans) and are kept on the innermost open
 * span; notes (`traceNote`) say which path a step took and why. React's `Profiler` (`traceRender`,
 * in the profiling build) adds the render work of each editor subtree.
 *
 * Off by default: every call is one boolean test and allocates nothing, so a release build pays
 * nothing more. The app turns it on in development, the profiling build and under WebDriver
 * (`src/app/commit-trace-setup.ts`, which also sets `window.__auxxCommitTrace`); the commit-cost
 * harness turns it on around the runs it reads. Lives beside the history because the shell, the
 * commands, the model and persistence all mark steps in it, and the shell may import none of the
 * others. Plain TypeScript, no DOM: headless-neutral.
 */

import { bru } from './bru-profile'

/** An open span: what `traceStart` returns while tracing is on. */
export interface TraceFrame {
  readonly name: string
  readonly start: number
  /** Counters raised while this was the innermost open span. */
  counts: Record<string, number> | null
}

/** A finished span. `counts`: its own counters (not its children's). */
export interface TraceSpan {
  name: string
  start: number
  end: number
  counts?: Record<string, number>
}

/** A note (`traceNote`) or a mark (`traceMark`, no value): a point in time, in its innermost span. */
export interface TraceNote {
  name: string
  at: number
  step: string | null
  value?: string | number
}

/** One React `Profiler` callback (`traceRender`). */
export interface TraceRender {
  id: string
  phase: string
  actualMs: number
  start: number
  commitAt: number
}

/** What was recorded since the last `takeCommitTrace` (or `resetCommitTrace`). */
export interface CommitTraceLog {
  spans: TraceSpan[]
  notes: TraceNote[]
  renders: TraceRender[]
  /** Counters raised outside any span. */
  outside: Record<string, number>
}

/** One step name of a summary: every span of that name together. */
export interface TraceStep {
  name: string
  calls: number
  /** Wall time of the spans (their union: a span inside another of the same name counts once). */
  ms: number
  /** `ms` less the time of the spans directly inside them. */
  selfMs: number
  /**
   * Whether these spans were inside no other span (a top-level step). A name met both ways gives
   * two steps, the top-level ones and the nested ones.
   */
  top: boolean
  /** The counters raised directly inside these spans. */
  counts: Record<string, number>
  /** When the first of these spans started and the last ended (`performance.now()`). */
  firstStart: number
  lastEnd: number
}

export interface CommitTraceSummary {
  steps: TraceStep[]
  /** The time of the top-level spans together. */
  topMs: number
  /** Every counter, inside spans or not. */
  counts: Record<string, number>
  notes: TraceNote[]
  /** Per `Profiler` id: commits it rendered in, mounts among them, and their actual time. */
  react: { id: string; renders: number; mounts: number; actualMs: number }[]
  /** The first span's start and the last span's end (`performance.now()`), or null. */
  from: number | null
  to: number | null
}

/** The most spans, notes and renders kept: the oldest half is dropped beyond it. */
const MAX_ENTRIES = 200_000

let enabled = false
const stack: TraceFrame[] = []
let log: CommitTraceLog = { spans: [], notes: [], renders: [], outside: {} }

const now = (): number => performance.now()

/** Turns the trace on or off; off drops what was recorded and any open span. */
export function setCommitTracing(on: boolean): void {
  enabled = on
  if (!on) resetCommitTrace()
}

/** Whether the trace records. */
export function commitTracing(): boolean {
  return enabled
}

/** Opens span `name`; null (and nothing recorded) while tracing is off. */
export function traceStart(name: string): TraceFrame | null {
  if (!enabled) return null
  const frame: TraceFrame = { name, start: now(), counts: null }
  stack.push(frame)
  return frame
}

/**
 * Closes `frame` (from `traceStart`). A span left open inside it (a step that threw before its
 * own `traceEnd`) closes with it, so one missed end never nests every later span under it.
 */
export function traceEnd(frame: TraceFrame | null): void {
  if (!frame) return
  const end = now()
  const at = stack.lastIndexOf(frame)
  if (at < 0) return
  for (let i = stack.length - 1; i >= at; i--) {
    const open = stack[i]!
    if (bru && /^(command|draft[.]|reconcilers|validation|history[.])/.test(open.name)) {
      bru.time(open.name, end - open.start)
      bru.add(open.name)
    }
    push(log.spans, {
      name: open.name,
      start: open.start,
      end,
      ...(open.counts ? { counts: open.counts } : {}),
    })
  }
  stack.length = at
}

/** Adds `by` to counter `name` of the innermost open span. */
export function traceCount(name: string, by = 1): void {
  if (!enabled) return
  const top = stack[stack.length - 1]
  const counts = top ? (top.counts ??= {}) : log.outside
  counts[name] = (counts[name] ?? 0) + by
}

/** Notes `value` under `name` now, in the innermost open span (which path a step took, why). */
export function traceNote(name: string, value: string | number): void {
  if (!enabled) return
  push(log.notes, { name, at: now(), step: stack[stack.length - 1]?.name ?? null, value })
}

/** Marks a point in time (an action's start, before its checks). */
export function traceMark(name: string): void {
  if (!enabled) return
  push(log.notes, { name, at: now(), step: stack[stack.length - 1]?.name ?? null })
}

/** One React `Profiler` `onRender` call. */
export function traceRender(
  id: string,
  phase: string,
  actualMs: number,
  start: number,
  commitAt: number,
): void {
  if (!enabled) return
  push(log.renders, { id, phase, actualMs, start, commitAt })
}

function push<T>(list: T[], entry: T): void {
  if (list.length >= MAX_ENTRIES) list.splice(0, MAX_ENTRIES / 2)
  list.push(entry)
}

/** Drops what was recorded, and any span left open (a step that threw before its end). */
export function resetCommitTrace(): void {
  log = { spans: [], notes: [], renders: [], outside: {} }
  stack.length = 0
}

/** What was recorded since the last take or reset, which starts a new log (open spans stay). */
export function takeCommitTrace(): CommitTraceLog {
  const taken = log
  log = { spans: [], notes: [], renders: [], outside: {} }
  return taken
}

const addCounts = (into: Record<string, number>, from: Record<string, number> | undefined) => {
  if (from) for (const [name, n] of Object.entries(from)) into[name] = (into[name] ?? 0) + n
}

/**
 * The steps of `log` by name (top-level and nested apart), in the order they first started: calls,
 * time, self time (less the spans directly inside), and their counters; with every counter, the notes
 * and the React renders per `Profiler` id.
 */
export function summarizeCommitTrace(log: CommitTraceLog): CommitTraceSummary {
  const spans = [...log.spans].sort((a, b) => a.start - b.start || b.end - a.end)
  // A name's top-level spans and its spans inside others are two steps (a room step run inside
  // the commit and again after it, by a render, reads as two rows).
  const steps = new Map<string, TraceStep>()
  const stepOf = new Map<TraceSpan, TraceStep>()
  const intervals = new Map<TraceStep, [number, number][]>()
  const self = new Map<TraceSpan, number>()
  const open: TraceSpan[] = []
  let topMs = 0
  const counts: Record<string, number> = {}
  addCounts(counts, log.outside)
  for (const span of spans) {
    while (open.length && open[open.length - 1]!.end <= span.start) open.pop()
    const ms = span.end - span.start
    const parent = open[open.length - 1]
    if (parent) self.set(parent, (self.get(parent) ?? 0) - ms)
    else topMs += ms
    self.set(span, (self.get(span) ?? 0) + ms)
    const key = `${parent ? 'in' : 'top'}:${span.name}`
    let step = steps.get(key)
    if (!step)
      steps.set(
        key,
        (step = {
          name: span.name,
          calls: 0,
          ms: 0,
          selfMs: 0,
          top: !parent,
          counts: {},
          firstStart: span.start,
          lastEnd: span.end,
        }),
      )
    stepOf.set(span, step)
    step.lastEnd = Math.max(step.lastEnd, span.end)
    step.calls++
    let list = intervals.get(step)
    if (!list) intervals.set(step, (list = []))
    list.push([span.start, span.end])
    addCounts(step.counts, span.counts)
    addCounts(counts, span.counts)
    open.push(span)
  }
  // Wall time: the union of a step's spans (one inside another of its name counts once).
  for (const [step, list] of intervals) {
    let to = -Infinity
    for (const [from, until] of list) {
      if (until <= to) continue
      step.ms += until - Math.max(from, to)
      to = until
    }
  }
  for (const [span, ms] of self) stepOf.get(span)!.selfMs += ms
  const react = new Map<string, { id: string; renders: number; mounts: number; actualMs: number }>()
  for (const render of log.renders) {
    let entry = react.get(render.id)
    if (!entry)
      react.set(render.id, (entry = { id: render.id, renders: 0, mounts: 0, actualMs: 0 }))
    entry.renders++
    if (render.phase === 'mount') entry.mounts++
    entry.actualMs += render.actualMs
  }
  return {
    steps: [...steps.values()],
    topMs,
    counts,
    notes: log.notes,
    react: [...react.values()],
    from: spans.length ? spans[0]!.start : null,
    to: spans.length ? Math.max(...spans.map((span) => span.end)) : null,
  }
}

/** What `window.__auxxCommitTrace` offers the benchmark (`src/app/commit-trace-setup.ts`). */
export interface CommitTraceApi {
  /** Drops what was recorded. */
  reset(): void
  /** The log since the last take or reset, raw; starts a new one. */
  take(): CommitTraceLog
  /** The log since the last take or reset, summarized; starts a new one. */
  summary(): CommitTraceSummary
}

export const commitTraceApi: CommitTraceApi = {
  reset: resetCommitTrace,
  take: takeCommitTrace,
  summary: () => summarizeCommitTrace(takeCommitTrace()),
}
