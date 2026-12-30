/**
 * The flight recorder: spans, counts, gauges and interactions into the ring, frame pacing while an
 * interaction is open, lag detection and snapshots, the session summary, and worker batches.
 * Everything that touches the browser comes through `RecorderEnv`, so tests drive it with a fake
 * clock and timers; `watchers.ts` feeds it the browser's entries.
 *
 * Cost (TEL1): a span is two clock reads and writes into preallocated stacks and the ring. `span`
 * with a synchronous function allocates nothing; a thenable result adds one callback to end it when
 * it settles. Spans nest by the open stack of this thread: a thenable's span leaves the stack when
 * `fn` returns, so only the synchronous part of an async function parents other spans.
 */
import { SpanRing, TimedList } from './ring'
import {
  countsSince,
  findMergeTarget,
  frameStats,
  inputLag,
  isFrameLag,
  isTaskLag,
  mapWorkerSpans,
  mergeContext,
  summarizeKind,
  type KeptLagKey,
  type LagFinding,
} from './rules'
import {
  LAG_THRESHOLDS,
  SNAPSHOT_LOOKBACK_MS,
  type BuildInfo,
  type ContextProvider,
  type FrameRecord,
  type InputRecord,
  type InteractionContext,
  type InteractionKind,
  type InteractionRecord,
  type LagSnapshot,
  type LagThresholds,
  type LongFrameRecord,
  type RecorderView,
  type SessionSummary,
  type TelemetryApp,
  type TelemetryStore,
  type WorkerTelemetryBatch,
} from './types'

export interface SpanHandle {
  end(): void
}

export interface InteractionHandle {
  readonly id: number
  update(context: InteractionContext): void
  end(): void
}

/** What the recorder needs of its page or worker. */
export interface RecorderEnv {
  now(): number
  epochNow(): number
  /** `performance.timeOrigin` (epoch ms of `now() === 0`). */
  timeOrigin: number
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  /** Null where there is none (workers, tests without frames). */
  requestAnimationFrame: ((callback: (time: number) => void) => unknown) | null
  /** `performance.measure(name, { start, duration })`, or null where missing. */
  measure: ((name: string, start: number, duration: number) => void) | null
  randomId(): string
  browser(): { userAgent: string; devicePixelRatio: number }
  build: BuildInfo
}

/** How long after `end()` an interaction closes when no frame comes (no rAF, or one that stalls). */
export const CLOSE_FALLBACK_MS = 500
/** This session's kept lags held in memory (the store keeps more). */
export const SESSION_LAGS_CAP = 100
/** The session summary goes to the store at most this often (and on `pagehide`). */
export const SESSION_PUT_MS = 10_000
/** Duration samples kept per interaction kind for the percentiles (count and max stay exact). */
const KIND_SAMPLES_CAP = 1000
/** Spans a snapshot keeps at most (the latest). */
const SNAPSHOT_SPANS_CAP = 5000
/** How often subscribers hear of changes, at most. */
const NOTIFY_MS = 1000

const NOOP_INTERACTION: InteractionHandle = Object.freeze({
  id: -1,
  update() {},
  end() {},
})

interface InteractionEntry {
  record: InteractionRecord
  key: string | undefined
  /** Counts when it opened, for the snapshot's counts. */
  baseline: Map<string, number>
  handle: InteractionHandle
  /** `end()` called; closes at the next paint. */
  closing: boolean
  /** Bumped to cancel a pending close (the same kind and key opened again). */
  closeGeneration: number
}

interface KindSamples {
  samples: number[]
  next: number
  count: number
  max: number
}

interface AppSession {
  summary: SessionSummary
  kinds: Map<InteractionKind, KindSamples>
  dirty: boolean
}

interface CountsCheckpoint {
  at: number
  counts: Map<string, number>
}

export interface RecorderOptions {
  thresholds?: LagThresholds
  /** This thread's name in spans: `main`, or the worker's. */
  thread?: string
}

export class Recorder {
  readonly thresholds: LagThresholds
  thread: string
  app: TelemetryApp = 'shell'
  store: TelemetryStore | null = null
  userTiming = false
  /** Set on any write; cleared when subscribers are told. */
  private changed = false

  // Spans: the ring and this thread's open stack (parallel arrays, grown when deep).
  readonly ring = new SpanRing()
  private nextSpanId = 1
  private depth = 0
  private stackId = new Int32Array(64)
  private stackStart = new Float64Array(64)
  private stackParent = new Int32Array(64)
  private stackInteraction = new Int32Array(64)
  private stackHandle = new Uint8Array(64)
  private stackName: string[] = new Array<string>(64).fill('')

  // Counts and gauges.
  private readonly counts = new Map<string, number>()
  private readonly gauges = new Map<string, number>()
  private gaugesChanged = false
  private readonly checkpoints = new TimedList<CountsCheckpoint>((c) => c.at)

  // Interactions.
  private nextInteractionId = 1
  private readonly open: InteractionEntry[] = []
  private readonly interactions = new TimedList<InteractionEntry>(
    (e) => e.record.end ?? Number.POSITIVE_INFINITY,
  )
  private readonly providers = new Map<TelemetryApp, Set<ContextProvider>>()

  // Frames, long frames, inputs.
  private readonly frames = new TimedList<FrameRecord>((f) => f.start + f.interval)
  private readonly longFrames = new TimedList<LongFrameRecord>((f) => f.start + f.duration)
  private readonly inputs = new TimedList<InputRecord>((i) => i.start + i.duration)
  private sampling = false
  private lastTick = -1
  private pendingCpu = -1

  // Visibility.
  private hidden = false
  private visibleSince = Number.NEGATIVE_INFINITY

  // Lags and session.
  private readonly lags: LagSnapshot[] = []
  private readonly lagKeys: KeptLagKey[] = []
  readonly pageSessionId: string
  private readonly sessions = new Map<TelemetryApp, AppSession>()
  private lastSessionPut = Number.NEGATIVE_INFINITY

  // Subscribers and worker posting.
  private readonly listeners = new Set<() => void>()
  private notifyTimer: unknown = null
  private postedSeq = 0
  private postedCounts = new Map<string, number>()

  constructor(
    readonly env: RecorderEnv,
    options: RecorderOptions = {},
  ) {
    this.thresholds = options.thresholds ?? LAG_THRESHOLDS
    this.thread = options.thread ?? 'main'
    this.pageSessionId = env.randomId()
  }

  // --- Spans -----------------------------------------------------------------------------------

  span<T>(name: string, fn: () => T): T {
    // By id, not index: `fn` may end a span begun below this one, which shifts the stack.
    const id = this.stackId[this.push(name, 0)]
    let result: T
    try {
      result = fn()
    } catch (error) {
      this.endById(id)
      throw error
    }
    const then = (result as { then?: unknown } | null | undefined)?.then
    if (typeof then !== 'function') {
      this.endById(id)
      return result
    }
    const index = this.indexOf(id)
    const start = this.stackStart[index]
    const parent = this.stackParent[index]
    const interaction = this.stackInteraction[index]
    this.remove(index)
    const done = () =>
      this.writeSpan(id, name, start, this.env.now() - start, parent, interaction, this.thread)
    ;(then as (ok: () => void, fail: () => void) => unknown).call(result, done, done)
    return result
  }

  beginSpan(name: string): SpanHandle {
    const id = this.stackId[this.push(name, 1)]
    return {
      end: () => this.endById(id),
    }
  }

  private push(name: string, handle: number): number {
    if (this.depth === this.stackId.length) this.growStack()
    const index = this.depth++
    this.stackId[index] = this.nextSpanId++
    this.stackName[index] = name
    this.stackParent[index] = index > 0 ? this.stackId[index - 1] : -1
    this.stackInteraction[index] = this.open.length ? this.open[this.open.length - 1].record.id : -1
    this.stackHandle[index] = handle
    this.stackStart[index] = this.env.now()
    return index
  }

  private endById(id: number): void {
    const index = this.indexOf(id)
    if (index >= 0) this.endAt(index, this.env.now())
  }

  private indexOf(id: number): number {
    for (let i = this.depth - 1; i >= 0; i--) if (this.stackId[i] === id) return i
    return -1
  }

  private endAt(index: number, end: number): void {
    const start = this.stackStart[index]
    this.writeSpan(
      this.stackId[index],
      this.stackName[index],
      start,
      end - start,
      this.stackParent[index],
      this.stackInteraction[index],
      this.thread,
    )
    this.remove(index)
  }

  private remove(index: number): void {
    this.depth--
    for (let i = index; i < this.depth; i++) {
      this.stackId[i] = this.stackId[i + 1]
      this.stackName[i] = this.stackName[i + 1]
      this.stackParent[i] = this.stackParent[i + 1]
      this.stackInteraction[i] = this.stackInteraction[i + 1]
      this.stackHandle[i] = this.stackHandle[i + 1]
      this.stackStart[i] = this.stackStart[i + 1]
    }
    this.stackName[this.depth] = ''
  }

  private growStack(): void {
    const n = this.stackId.length * 2
    const grow = <A extends Int32Array | Float64Array | Uint8Array>(from: A, to: A): A => {
      to.set(from)
      return to
    }
    this.stackId = grow(this.stackId, new Int32Array(n))
    this.stackStart = grow(this.stackStart, new Float64Array(n))
    this.stackParent = grow(this.stackParent, new Int32Array(n))
    this.stackInteraction = grow(this.stackInteraction, new Int32Array(n))
    this.stackHandle = grow(this.stackHandle, new Uint8Array(n))
    this.stackName.length = n
    this.stackName.fill('', this.depth)
  }

  private writeSpan(
    id: number,
    name: string,
    start: number,
    duration: number,
    parent: number,
    interaction: number,
    thread: string,
  ): void {
    this.ring.write(id, name, start, duration, parent, interaction, thread, start + duration)
    this.changed = true
    if (this.userTiming && this.env.measure) {
      try {
        this.env.measure(name, start, duration)
      } catch {
        // User Timing is a convenience; a refused measure loses nothing of the recorder's.
      }
    }
  }

  // --- Counts and gauges -----------------------------------------------------------------------

  count(name: string, n: number): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + n)
    this.changed = true
  }

  gauge(name: string, value: number): void {
    this.gauges.set(name, value)
    this.gaugesChanged = true
    this.changed = true
  }

  readCounts(): Record<string, number> {
    return Object.fromEntries(this.counts)
  }

  resetCounts(): void {
    this.counts.clear()
    this.postedCounts = new Map()
    this.changed = true
  }

  /** Keeps the counts as they are now, for a snapshot's lookback (the gauge tick, every 2 s). */
  checkpointCounts(): void {
    const now = this.env.now()
    this.checkpoints.push({ at: now, counts: new Map(this.counts) }, now)
  }

  // --- Interactions ----------------------------------------------------------------------------

  registerContextProvider(app: TelemetryApp, provider: ContextProvider): () => void {
    let set = this.providers.get(app)
    if (!set) this.providers.set(app, (set = new Set()))
    set.add(provider)
    return () => {
      set.delete(provider)
    }
  }

  private readContext(explicit: InteractionContext | undefined): InteractionContext {
    const parts: (InteractionContext | undefined)[] = [{ app: this.app }]
    const apps: TelemetryApp[] = this.app === 'shell' ? ['shell'] : ['shell', this.app]
    for (const app of apps)
      for (const provider of this.providers.get(app) ?? []) {
        try {
          parts.push(provider())
        } catch {
          // A provider that fails leaves its part out.
        }
      }
    parts.push(explicit)
    return mergeContext(parts)
  }

  interaction(
    kind: InteractionKind,
    context?: InteractionContext,
    key?: string,
  ): InteractionHandle {
    for (let i = this.open.length - 1; i >= 0; i--) {
      const entry = this.open[i]
      if (entry.record.kind !== kind || entry.key !== key) continue
      if (entry.closing) {
        entry.closing = false
        entry.closeGeneration++
      }
      return entry.handle
    }
    if (this.hidden) return NOOP_INTERACTION
    const now = this.env.now()
    const record: InteractionRecord = {
      id: this.nextInteractionId++,
      kind,
      start: now,
      end: null,
      context: this.readContext(context),
    }
    const entry: InteractionEntry = {
      record,
      key,
      baseline: new Map(this.counts),
      closing: false,
      closeGeneration: 0,
      handle: {
        id: record.id,
        update: (more) => {
          record.context = mergeContext([record.context, more])
          this.changed = true
        },
        end: () => this.scheduleClose(entry),
      },
    }
    this.open.push(entry)
    this.interactions.push(entry, now)
    this.changed = true
    this.startSampler()
    return entry.handle
  }

  currentInteraction(): InteractionHandle | null {
    return this.open.length ? this.open[this.open.length - 1].handle : null
  }

  /** `end()`: closes at the first paint after it (rAF, then a macrotask), or a fallback timer. */
  private scheduleClose(entry: InteractionEntry): void {
    if (entry.closing || entry.record.end !== null) return
    entry.closing = true
    const generation = ++entry.closeGeneration
    let fallback: unknown = null
    const close = () => {
      if (fallback !== null) this.env.clearTimeout(fallback)
      if (entry.closing && entry.closeGeneration === generation)
        this.closeInteraction(entry, this.env.now())
    }
    fallback = this.env.setTimeout(close, CLOSE_FALLBACK_MS)
    this.env.requestAnimationFrame?.(() => this.env.setTimeout(close, 0))
  }

  private closeInteraction(entry: InteractionEntry, end: number): void {
    const index = this.open.indexOf(entry)
    if (index < 0) return
    this.open.splice(index, 1)
    entry.closing = false
    entry.closeGeneration++
    // Spans begun in it and never ended close with it.
    for (let i = this.depth - 1; i >= 0; i--)
      if (this.stackHandle[i] === 1 && this.stackInteraction[i] === entry.record.id)
        this.endAt(i, end)
    entry.record.end = end
    // The gap until the next interaction is no frame of it, even when the pending tick resumes.
    if (this.open.length === 0) this.lastTick = -1
    this.addSessionSample(entry.record, end - entry.record.start)
    this.changed = true
  }

  /** The newest interaction whose time covers `time`, or null. */
  private interactionAt(time: number): InteractionEntry | null {
    return this.interactions.findLast(
      (e) => e.record.start <= time && (e.record.end === null || e.record.end >= time),
    )
  }

  // --- Frames, long frames, inputs, visibility -------------------------------------------------

  private startSampler(): void {
    if (this.sampling || this.hidden || !this.env.requestAnimationFrame) return
    this.sampling = true
    this.lastTick = -1
    this.pendingCpu = -1
    this.env.requestAnimationFrame(this.tick)
  }

  private readonly tick = (time: number): void => {
    if (this.hidden || this.open.length === 0) {
      this.sampling = false
      return
    }
    if (this.lastTick >= 0) this.addFrame(this.lastTick, time - this.lastTick, this.pendingCpu)
    this.lastTick = time
    this.pendingCpu = -1
    this.env.requestAnimationFrame?.(this.tick)
  }

  /** A frame while an interaction is open (the sampler, or a canvas's own frame timing). */
  addFrame(start: number, interval: number, cpu: number): void {
    if (this.hidden) return
    this.frames.push({ start, interval, cpu }, this.env.now())
    this.changed = true
    if (isFrameLag(interval, this.open.length > 0, this.thresholds))
      this.keepLag({ reason: 'frame', value: interval }, this.topEntry())
  }

  /** CPU time a canvas spent on its draw; it goes with the next sampled frame. */
  noteFrame(cpuMs: number): void {
    if (!this.sampling) return
    this.pendingCpu = (this.pendingCpu < 0 ? 0 : this.pendingCpu) + cpuMs
  }

  addLongFrame(frame: LongFrameRecord): void {
    if (this.hidden || frame.start < this.visibleSince) return
    this.longFrames.push(frame, this.env.now())
    this.changed = true
    if (isTaskLag(frame.duration, this.thresholds))
      this.keepLag(
        { reason: 'task', value: frame.duration },
        this.topEntry() ?? this.interactionAt(frame.start),
        // The same block already kept from its `longtask` entry: the snapshot takes this frame's
        // scripts, but the block is not counted twice.
        !this.coveredByTaskLag(frame.start, frame.duration),
      )
  }

  /**
   * A `longtask` entry where long animation frames are observed too: a task with no rendering
   * update has no long animation frame, so only this entry sees it. It keeps a `task` lag and is
   * not added to the long frames (the frame, when there is one, is).
   */
  addLongTask(start: number, duration: number): void {
    if (this.hidden || start < this.visibleSince) return
    if (!isTaskLag(duration, this.thresholds)) return
    this.taskLagSpans.push([start, start + duration])
    if (this.taskLagSpans.length > 8) this.taskLagSpans.shift()
    this.keepLag({ reason: 'task', value: duration }, this.topEntry() ?? this.interactionAt(start))
  }

  /** Recent `longtask` lags as [start, end], to tell the same block's long frame apart. */
  private readonly taskLagSpans: [number, number][] = []

  private coveredByTaskLag(start: number, duration: number): boolean {
    const end = start + duration
    return this.taskLagSpans.some(([a, b]) => a < end && start < b)
  }

  addInput(input: InputRecord): void {
    if (this.hidden || input.start < this.visibleSince) return
    this.inputs.push(input, this.env.now())
    this.changed = true
    const lag = inputLag(input, this.thresholds)
    if (lag) this.keepLag(lag, this.interactionAt(input.start) ?? this.topEntry())
  }

  /** A hidden page records nothing and closes its open interactions; a shown one starts afresh. */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return
    const now = this.env.now()
    this.hidden = hidden
    if (hidden) {
      for (const entry of [...this.open]) this.closeInteraction(entry, now)
      this.sampling = false
    } else this.visibleSince = now
    this.changed = true
  }

  get isHidden(): boolean {
    return this.hidden
  }

  private topEntry(): InteractionEntry | null {
    return this.open.length ? this.open[this.open.length - 1] : null
  }

  // --- Lags ------------------------------------------------------------------------------------

  private keepLag(finding: LagFinding, entry: InteractionEntry | null, counts = true): void {
    const now = this.env.now()
    const kind = entry?.record.kind ?? ''
    const view = kind === 'hover' ? (entry?.key ?? entry?.record.context.view ?? null) : null
    const target = findMergeTarget(this.lagKeys, kind, view, now, this.thresholds)
    let snapshot: LagSnapshot
    if (target >= 0) {
      const kept = this.lags[target]
      const worse = finding.value > kept.value
      snapshot = {
        ...this.buildSnapshot(worse ? finding : kept, entry, now),
        id: kept.id,
        time: kept.time,
        merged: kept.merged + (counts ? 1 : 0),
      }
      this.lags[target] = snapshot
      this.lagKeys[target].lastAt = now
    } else {
      snapshot = this.buildSnapshot(finding, entry, now)
      this.lags.unshift(snapshot)
      this.lagKeys.unshift({ kind, view, firstAt: now, lastAt: now })
      if (this.lags.length > SESSION_LAGS_CAP) {
        this.lags.length = SESSION_LAGS_CAP
        this.lagKeys.length = SESSION_LAGS_CAP
      }
      const session = this.sessionOf(snapshot.app)
      session.summary.lags++
      session.dirty = true
    }
    this.changed = true
    this.putSafely((store) => store.putSnapshot(snapshot))
    this.flushSession(false)
  }

  private buildSnapshot(
    finding: LagFinding,
    entry: InteractionEntry | null,
    now: number,
  ): LagSnapshot {
    const record = entry?.record ?? null
    const lookback = now - SNAPSHOT_LOOKBACK_MS
    const from = record ? Math.min(record.start, lookback) : lookback
    let spans = record
      ? this.ring.records(now, (s) => s.interaction === record.id)
      : this.ring.records(now, (s) => s.start + s.duration >= lookback)
    if (spans.length > SNAPSHOT_SPANS_CAP) spans = spans.slice(spans.length - SNAPSHOT_SPANS_CAP)
    const frameFrom = record ? record.start : lookback
    const app = record?.context.app ?? this.app
    return {
      id: this.env.randomId(),
      time: this.env.epochNow(),
      app,
      sessionId: this.sessionOf(app).summary.sessionId,
      reason: finding.reason,
      value: finding.value,
      interaction: record ? { ...record } : null,
      spans,
      counts: countsSince(this.counts, entry ? entry.baseline : this.lookbackCounts(lookback)),
      gauges: Object.fromEntries(this.gauges),
      longFrames: this.longFrames.list(now).filter((f) => f.start + f.duration >= from),
      inputs: this.inputs.list(now).filter((i) => i.start + i.duration >= from),
      frames: frameStats(
        this.frames
          .list(now)
          .filter((f) => f.start >= frameFrom)
          .map((f) => f.interval),
      ),
      build: this.env.build,
      browser: this.env.browser(),
      merged: 1,
    }
  }

  /** The counts at the latest checkpoint no later than `time`, else the oldest kept; null for none. */
  private lookbackCounts(time: number): Map<string, number> | null {
    const list = this.checkpoints.list(this.env.now())
    let best: CountsCheckpoint | null = list[0] ?? null
    for (const checkpoint of list) if (checkpoint.at <= time) best = checkpoint
    return best?.counts ?? null
  }

  private putSafely(put: (store: TelemetryStore) => Promise<void>): void {
    const store = this.store
    if (!store) return
    try {
      put(store).catch(() => {})
    } catch {
      // The store is best effort (TEL5): a failing store loses the record, never the page.
    }
  }

  // --- Session summary -------------------------------------------------------------------------

  private sessionOf(app: TelemetryApp): AppSession {
    let session = this.sessions.get(app)
    if (!session) {
      const epoch = this.env.epochNow()
      session = {
        summary: {
          sessionId: `${this.pageSessionId}:${app}`,
          app,
          started: epoch,
          updated: epoch,
          build: this.env.build,
          kinds: {},
          lags: 0,
        },
        kinds: new Map(),
        dirty: true,
      }
      this.sessions.set(app, session)
    }
    return session
  }

  private addSessionSample(record: InteractionRecord, duration: number): void {
    const session = this.sessionOf(record.context.app ?? this.app)
    let kind = session.kinds.get(record.kind)
    if (!kind) session.kinds.set(record.kind, (kind = { samples: [], next: 0, count: 0, max: 0 }))
    if (kind.samples.length < KIND_SAMPLES_CAP) kind.samples.push(duration)
    else kind.samples[kind.next] = duration
    kind.next = (kind.next + 1) % KIND_SAMPLES_CAP
    kind.count++
    if (duration > kind.max) kind.max = duration
    session.dirty = true
  }

  /** The app's summary now (a new object). */
  sessionSummary(app: TelemetryApp = this.app): SessionSummary {
    const session = this.sessionOf(app)
    const kinds: SessionSummary['kinds'] = {}
    for (const [name, kind] of session.kinds)
      kinds[name] = summarizeKind(kind.samples, kind.count, kind.max)
    return { ...session.summary, kinds, updated: this.env.epochNow() }
  }

  /** Puts changed summaries to the store, at most every `SESSION_PUT_MS` unless `force` (pagehide). */
  flushSession(force: boolean): void {
    if (!this.store) return
    const now = this.env.now()
    if (!force && now - this.lastSessionPut < SESSION_PUT_MS) return
    this.lastSessionPut = now
    for (const [app, session] of this.sessions) {
      if (!session.dirty) continue
      session.dirty = false
      const summary = this.sessionSummary(app)
      this.putSafely((store) => store.putSession(summary))
    }
  }

  // --- Workers ---------------------------------------------------------------------------------

  /** A worker's batch: its spans in this page's time, attached to the interaction they ran in. */
  addWorkerBatch(batch: WorkerTelemetryBatch): void {
    const now = this.env.now()
    for (const span of mapWorkerSpans(batch, this.env.timeOrigin)) {
      const interaction = this.interactionAt(span.start)?.record.id ?? -1
      this.ring.write(
        span.id,
        span.name,
        span.start,
        span.duration,
        span.parent,
        interaction,
        span.thread,
        now,
      )
    }
    for (const [name, n] of Object.entries(batch.counts ?? {})) this.count(name, n)
    for (const [name, value] of Object.entries(batch.gauges ?? {}))
      this.gauge(`${batch.thread}.${name}`, value)
    this.changed = true
  }

  /** In a worker: what is new since the last batch (spans, counts added, gauges if changed), or null. */
  takeWorkerBatch(): WorkerTelemetryBatch | null {
    const now = this.env.now()
    const spans = this.ring.since(this.postedSeq, now)
    this.postedSeq = this.ring.written
    const counts = countsSince(this.counts, this.postedCounts)
    this.postedCounts = new Map(this.counts)
    const gauges = this.gaugesChanged ? Object.fromEntries(this.gauges) : {}
    this.gaugesChanged = false
    if (spans.length === 0 && Object.keys(counts).length === 0 && Object.keys(gauges).length === 0)
      return null
    return {
      type: 'auxx-telemetry-batch',
      thread: this.thread,
      timeOrigin: this.env.timeOrigin,
      spans,
      counts,
      gauges,
    }
  }

  // --- Reading ---------------------------------------------------------------------------------

  view(): RecorderView {
    const now = this.env.now()
    return {
      now,
      interactions: this.interactions.list(now).map((e) => e.record),
      spans: this.ring.records(now),
      frames: this.frames.list(now),
      longFrames: this.longFrames.list(now),
      inputs: this.inputs.list(now),
      gauges: Object.fromEntries(this.gauges),
      lags: this.lags.slice(),
      session: this.sessionSummary(),
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    if (this.notifyTimer === null)
      this.notifyTimer = this.env.setInterval(() => {
        if (!this.changed) return
        this.changed = false
        for (const each of [...this.listeners]) {
          try {
            each()
          } catch {
            // One failing listener does not stop the others.
          }
        }
      }, NOTIFY_MS)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.notifyTimer !== null) {
        this.env.clearInterval(this.notifyTimer)
        this.notifyTimer = null
      }
    }
  }
}
