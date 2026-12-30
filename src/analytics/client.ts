/**
 * Product analytics leaf client SDK. Leaf module: no React, no app imports; imports only its own
 * folder.
 *
 * - Batches up to 25 events or 30 s; drops oldest when offline queue exceeds 200 events.
 * - Coalesces tool and command counts into `session.summary` every 5 min and on page hide.
 * - Captures window `error`, `unhandledrejection`, and `webglcontextlost` with sanitized frames
 *   only (never raw error messages or file paths).
 * - Automatically no-ops whenever `isAnalyticsEffective(...)` is `false`.
 */
import {
  ANALYTICS_MAX_BATCH_EVENTS,
  ANALYTICS_MAX_COALESCED_KEYS,
  ANALYTICS_MAX_PAYLOAD_BYTES,
  type AnalyticsApp,
  type AnalyticsEvent,
  type AnalyticsTarget,
  analyticsEventSchema,
  sanitizeStackFrames,
} from './contract'
import { isAnalyticsEffective, subscribeAnalyticsPreference } from './preferences'

/** Sends a signed-out visitor's step (`web-visits.ts`), lent by the web app; none: not sent. */
type VisitStepTracker = (event: AnalyticsEventInput, app: AnalyticsApp, version?: string) => void
let visitSteps: VisitStepTracker | null = null

export function setVisitStepTracker(tracker: VisitStepTracker | null): void {
  visitSteps = tracker
}

export const ANALYTICS_DEFAULT_BATCH_SIZE = 25
export const ANALYTICS_DEFAULT_FLUSH_INTERVAL_MS = 30_000
export const ANALYTICS_DEFAULT_SUMMARY_INTERVAL_MS = 300_000
export const ANALYTICS_DEFAULT_MAX_QUEUE_SIZE = 200

const SHORT_TOKEN_RE = /^[a-zA-Z0-9._:/-]+$/

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export type AnalyticsEventInput = DistributiveOmit<
  AnalyticsEvent,
  'ts' | 'sessionId' | 'app' | 'target' | 'buildVersion' | 'buildCommit'
> & {
  app?: AnalyticsApp
}

export type AnalyticsTransport = (
  endpoint: string,
  body: string,
  headers: Record<string, string>,
) => Promise<void> | void

export interface AnalyticsClientOptions {
  endpoint?: string | null
  app?: AnalyticsApp
  target?: AnalyticsTarget
  buildVersion?: string
  buildCommit?: string
  signedIn?: boolean
  isDev?: boolean
  isWebdriver?: boolean
  getAuthHeader?: () => Record<string, string> | undefined
  transport?: AnalyticsTransport
  now?: () => number
  batchSize?: number
  flushIntervalMs?: number
  summaryIntervalMs?: number
  maxQueueSize?: number
  sessionId?: string
}

function generateSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    /* fall through */
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function sanitizeToken(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback
  const trimmed = raw.trim().slice(0, 64)
  if (trimmed && SHORT_TOKEN_RE.test(trimmed)) return trimmed
  const cleaned = trimmed
    .replace(/[^a-zA-Z0-9._:/-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
  return cleaned && SHORT_TOKEN_RE.test(cleaned) ? cleaned : fallback
}

function detectPlatform(): string {
  if (typeof navigator === 'undefined') return 'unknown'
  const ua = navigator.userAgent || ''
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  if (/Mac/i.test(ua)) return 'mac'
  if (/Win/i.test(ua)) return 'windows'
  if (/Linux/i.test(ua)) return 'linux'
  return 'other'
}

interface AnalyticsHostGlobal {
  readonly innerWidth?: number
  readonly devicePixelRatio?: number
  readonly addEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean,
  ) => void
  readonly removeEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean,
  ) => void
  readonly document?: {
    readonly visibilityState?: string
    readonly addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
    readonly removeEventListener?: (
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => void
  }
}

const hostGlobal = (): AnalyticsHostGlobal => {
  const g = globalThis as unknown as AnalyticsHostGlobal & { window?: AnalyticsHostGlobal }
  return g.window ?? g
}

function detectViewportBucket(): 'sm' | 'md' | 'lg' | 'xl' | undefined {
  const w = hostGlobal().innerWidth
  if (typeof w !== 'number') return undefined
  if (w < 768) return 'sm'
  if (w < 1280) return 'md'
  if (w < 1920) return 'lg'
  return 'xl'
}

function detectDpr(): number | undefined {
  const dpr = hostGlobal().devicePixelRatio
  if (typeof dpr !== 'number' || !Number.isFinite(dpr)) return undefined
  return Math.min(8, Math.max(0.5, Math.round(dpr * 100) / 100))
}

function defaultTransport(
  endpoint: string,
  body: string,
  headers: Record<string, string>,
): Promise<void> {
  return fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers,
    body,
  }).then((res) => {
    if (!res.ok) throw new Error(`Analytics ingest failed: ${res.status}`)
  })
}

export class AnalyticsClient {
  private readonly endpoint: string | null
  private app: AnalyticsApp
  private readonly target: AnalyticsTarget
  private readonly buildVersion?: string
  private readonly buildCommit?: string
  private signedIn: boolean | undefined
  private readonly isDev: boolean | undefined
  private readonly isWebdriver: boolean | undefined
  private readonly getAuthHeader?: () => Record<string, string> | undefined
  private readonly transport: AnalyticsTransport
  private readonly hasCustomTransport: boolean
  private readonly now: () => number
  private readonly batchSize: number
  private readonly flushIntervalMs: number
  private readonly summaryIntervalMs: number
  private readonly maxQueueSize: number
  private readonly sessionId: string

  private queue: AnalyticsEvent[] = []
  private toolCounts: Record<string, number> = {}
  private commandCounts: Record<string, number> = {}
  private summaryStartedAt: number
  private flushTimer: ReturnType<typeof setInterval> | null = null
  private summaryTimer: ReturnType<typeof setInterval> | null = null
  private started = false
  private hiddenSinceVisible = false
  private unsubscribePref: (() => void) | null = null
  private readonly beforeHideCallbacks = new Set<() => void>()

  private readonly onWindowError = (event: ErrorEvent): void => {
    if (!this.isEffective()) return
    const err = event.error
    const rawName =
      err instanceof Error
        ? err.name
        : typeof err === 'object' && err !== null && 'name' in err && typeof err.name === 'string'
          ? err.name
          : 'Error'
    const errorName = sanitizeToken(rawName, 'Error')
    const rawStack =
      err instanceof Error
        ? err.stack
        : typeof err === 'object' && err !== null && 'stack' in err && typeof err.stack === 'string'
          ? err.stack
          : event.filename
            ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}`
            : undefined
    this.track({
      name: 'error.uncaught',
      boundary: 'window',
      errorName,
      topFrames: sanitizeStackFrames(rawStack),
    })
  }

  private readonly onUnhandledRejection = (event: PromiseRejectionEvent): void => {
    if (!this.isEffective()) return
    const reason = event.reason
    const rawName =
      reason instanceof Error
        ? reason.name
        : typeof reason === 'object' &&
            reason !== null &&
            'name' in reason &&
            typeof (reason as { name?: unknown }).name === 'string'
          ? (reason as { name: string }).name
          : 'UnhandledRejection'
    const rawStack =
      reason instanceof Error
        ? reason.stack
        : typeof reason === 'object' &&
            reason !== null &&
            'stack' in reason &&
            typeof (reason as { stack?: unknown }).stack === 'string'
          ? (reason as { stack: string }).stack
          : undefined
    this.track({
      name: 'error.uncaught',
      boundary: 'unhandledrejection',
      errorName: sanitizeToken(rawName, 'UnhandledRejection'),
      topFrames: sanitizeStackFrames(rawStack),
    })
  }

  private readonly onWebglContextLost = (): void => {
    if (!this.isEffective()) return
    this.track({
      name: 'error.uncaught',
      boundary: 'webgl_lost',
      errorName: 'WebGLContextLost',
      topFrames: [],
    })
  }

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return
    if (document.visibilityState === 'hidden') {
      this.handlePageHide()
    } else if (document.visibilityState === 'visible') {
      this.hiddenSinceVisible = false
      this.summaryStartedAt = this.now()
    }
  }

  private readonly onPageHide = (): void => {
    this.handlePageHide()
  }

  constructor(options: AnalyticsClientOptions = {}) {
    this.endpoint = options.endpoint ?? null
    this.app = options.app ?? 'home'
    this.target = options.target ?? 'web'
    this.buildVersion = options.buildVersion
      ? sanitizeToken(options.buildVersion, '') || undefined
      : undefined
    this.buildCommit = options.buildCommit
      ? sanitizeToken(options.buildCommit, '') || undefined
      : undefined
    this.signedIn = options.signedIn
    this.isDev = options.isDev
    this.isWebdriver = options.isWebdriver
    this.getAuthHeader = options.getAuthHeader
    this.hasCustomTransport = Boolean(options.transport)
    this.transport = options.transport ?? defaultTransport
    this.now = options.now ?? (() => Date.now())
    this.batchSize = Math.max(
      1,
      Math.min(ANALYTICS_MAX_BATCH_EVENTS, options.batchSize ?? ANALYTICS_DEFAULT_BATCH_SIZE),
    )
    this.flushIntervalMs = options.flushIntervalMs ?? ANALYTICS_DEFAULT_FLUSH_INTERVAL_MS
    this.summaryIntervalMs = options.summaryIntervalMs ?? ANALYTICS_DEFAULT_SUMMARY_INTERVAL_MS
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? ANALYTICS_DEFAULT_MAX_QUEUE_SIZE)
    this.sessionId = sanitizeToken(options.sessionId, generateSessionId())
    this.summaryStartedAt = this.now()
  }

  isEffective(): boolean {
    return isAnalyticsEffective({
      isDev: this.isDev,
      isWebdriver: this.isWebdriver,
      target: this.target,
      signedIn: this.signedIn,
    })
  }

  setApp(app: AnalyticsApp): void {
    this.app = app
  }

  setSignedIn(signedIn: boolean): void {
    this.signedIn = signedIn
    if (!signedIn) this.clearPending()
  }

  /** Signed out, nothing is recorded here: a visitor's step goes out cookieless. */
  noteVisitStep(event: AnalyticsEventInput): void {
    if (this.signedIn !== false || this.target !== 'web') return
    visitSteps?.(event, event.app ?? this.app, this.buildVersion)
  }

  /** Registers a callback invoked right before summary + queue flush on page hide. */
  onBeforeHide(callback: () => void): () => void {
    this.beforeHideCallbacks.add(callback)
    return () => {
      this.beforeHideCallbacks.delete(callback)
    }
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.summaryStartedAt = this.now()
    this.hiddenSinceVisible = false

    this.unsubscribePref = subscribeAnalyticsPreference(() => {
      if (!this.isEffective()) this.clearPending()
    })

    if (this.flushIntervalMs > 0) {
      this.flushTimer = setInterval(() => {
        if (this.queue.length > 0) void this.flush()
      }, this.flushIntervalMs)
    }
    if (this.summaryIntervalMs > 0) {
      this.summaryTimer = setInterval(() => {
        this.flushSummary()
      }, this.summaryIntervalMs)
    }

    const host = hostGlobal()
    if (typeof host.addEventListener === 'function') {
      host.addEventListener('error', this.onWindowError as EventListener)
      host.addEventListener('unhandledrejection', this.onUnhandledRejection as EventListener)
      // `webglcontextlost` is dispatched on <canvas> and does not bubble; capture phase catches it.
      host.addEventListener('webglcontextlost', this.onWebglContextLost as EventListener, true)
      host.addEventListener('pagehide', this.onPageHide as EventListener)
    }
    const doc = host.document ?? (globalThis as unknown as AnalyticsHostGlobal).document
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', this.onVisibilityChange as EventListener)
    }
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer)
      this.flushTimer = null
    }
    if (this.summaryTimer !== null) {
      clearInterval(this.summaryTimer)
      this.summaryTimer = null
    }
    this.unsubscribePref?.()
    this.unsubscribePref = null

    const host = hostGlobal()
    if (typeof host.removeEventListener === 'function') {
      host.removeEventListener('error', this.onWindowError as EventListener)
      host.removeEventListener('unhandledrejection', this.onUnhandledRejection as EventListener)
      host.removeEventListener('webglcontextlost', this.onWebglContextLost as EventListener, true)
      host.removeEventListener('pagehide', this.onPageHide as EventListener)
    }
    const doc = host.document ?? (globalThis as unknown as AnalyticsHostGlobal).document
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', this.onVisibilityChange as EventListener)
    }
    this.clearPending()
  }

  /** Enqueues a single analytics event when effective; drops invalid or disallowed events. */
  track(input: AnalyticsEventInput): boolean {
    if (!this.isEffective()) return false
    const candidate: Record<string, unknown> = {
      ...input,
      ts: Math.round(this.now()),
      sessionId: this.sessionId,
      app: input.app ?? this.app,
      target: this.target,
    }
    if (this.buildVersion) candidate.buildVersion = this.buildVersion
    if (this.buildCommit) candidate.buildCommit = this.buildCommit

    const parsed = analyticsEventSchema.safeParse(candidate)
    if (!parsed.success) return false

    this.queue.push(parsed.data)
    if (this.queue.length > this.maxQueueSize) {
      this.queue.splice(0, this.queue.length - this.maxQueueSize)
    }
    if (this.queue.length >= this.batchSize) {
      void this.flush()
    }
    return true
  }

  trackSessionStart(): boolean {
    return this.track({
      name: 'session.start',
      platform: detectPlatform(),
      dpr: detectDpr(),
      viewportBucket: detectViewportBucket(),
    })
  }

  trackAppSwitch(fromApp: AnalyticsApp, toApp: AnalyticsApp): boolean {
    this.app = toApp
    if (fromApp === toApp) return false
    return this.track({
      name: 'session.app_switch',
      fromApp,
      toApp,
      app: toApp,
    })
  }

  recordCommand(name: string): void {
    if (!this.isEffective()) return
    this.incrementCounter(this.commandCounts, name)
  }

  recordTool(name: string): void {
    if (!this.isEffective()) return
    this.incrementCounter(this.toolCounts, name)
  }

  flushSummary(): void {
    const now = this.now()
    if (!this.isEffective()) {
      this.toolCounts = {}
      this.commandCounts = {}
      this.summaryStartedAt = now
      return
    }
    const toolCounts = this.toolCounts
    const commandCounts = this.commandCounts
    const activeSeconds = Math.max(
      0,
      Math.min(86_400, Math.round((now - this.summaryStartedAt) / 1000)),
    )
    const hasCounts = Object.keys(toolCounts).length > 0 || Object.keys(commandCounts).length > 0
    this.toolCounts = {}
    this.commandCounts = {}
    this.summaryStartedAt = now
    if (!hasCounts && activeSeconds <= 0) return
    this.track({
      name: 'session.summary',
      activeSeconds,
      toolCounts,
      commandCounts,
    })
  }

  async flush(): Promise<void> {
    if (!this.isEffective()) {
      this.clearPending()
      return
    }
    if (this.queue.length === 0) return
    if (!this.endpoint && !this.hasCustomTransport) return

    const batch = this.takeBatch()
    if (batch.length === 0) return

    const body = JSON.stringify({ events: batch })
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.getAuthHeader?.() ?? {}),
    }
    const targetEndpoint = this.endpoint ?? '/v1/analytics/events'

    try {
      await this.transport(targetEndpoint, body, headers)
    } catch {
      // Re-queue failed batch at the front, dropping oldest if queue cap is exceeded.
      this.queue = [...batch, ...this.queue]
      if (this.queue.length > this.maxQueueSize) {
        this.queue.splice(0, this.queue.length - this.maxQueueSize)
      }
    }
  }

  /** Number of events currently buffered in memory (for diagnostics and tests). */
  pendingCount(): number {
    return this.queue.length
  }

  private handlePageHide(): void {
    if (!this.isEffective()) return
    if (!this.hiddenSinceVisible) {
      this.hiddenSinceVisible = true
      for (const cb of this.beforeHideCallbacks) {
        try {
          cb()
        } catch {
          /* never let a hook stop pagehide flush */
        }
      }
    }
    this.flushSummary()
    void this.flush()
  }

  private incrementCounter(map: Record<string, number>, rawName: string): void {
    const key = rawName.trim()
    if (!key || key.length > 64 || !SHORT_TOKEN_RE.test(key)) return
    if (!(key in map) && Object.keys(map).length >= ANALYTICS_MAX_COALESCED_KEYS) return
    const next = (map[key] ?? 0) + 1
    if (next <= 1_000_000) map[key] = next
  }

  private takeBatch(): AnalyticsEvent[] {
    const limit = Math.min(this.batchSize, ANALYTICS_MAX_BATCH_EVENTS, this.queue.length)
    const batch: AnalyticsEvent[] = []
    let bytes = 13 // '{"events":[]}'
    for (let i = 0; i < limit; i++) {
      const event = this.queue[i]
      const size = JSON.stringify(event).length + (batch.length > 0 ? 1 : 0)
      if (batch.length > 0 && bytes + size > ANALYTICS_MAX_PAYLOAD_BYTES) break
      batch.push(event)
      bytes += size
    }
    this.queue.splice(0, batch.length)
    return batch
  }

  private clearPending(): void {
    this.queue.length = 0
    this.toolCounts = {}
    this.commandCounts = {}
  }
}

let singleton: AnalyticsClient | null = null

export function startAnalytics(options: AnalyticsClientOptions = {}): AnalyticsClient {
  if (singleton) {
    if (options.app) singleton.setApp(options.app)
    if (options.signedIn !== undefined) singleton.setSignedIn(options.signedIn)
    return singleton
  }
  const client = new AnalyticsClient(options)
  client.start()
  singleton = client
  return client
}

export function stopAnalytics(): void {
  if (!singleton) return
  singleton.stop()
  singleton = null
}

export function setAnalyticsApp(app: AnalyticsApp): void {
  singleton?.setApp(app)
}

export function setAnalyticsSignedIn(signedIn: boolean): void {
  singleton?.setSignedIn(signedIn)
}

export function trackAnalyticsEvent(event: AnalyticsEventInput): boolean {
  if (!singleton) return false
  singleton.noteVisitStep(event)
  return singleton.track(event)
}

export function trackSessionStart(): boolean {
  return singleton?.trackSessionStart() ?? false
}

export function trackAppSwitch(fromApp: AnalyticsApp, toApp: AnalyticsApp): boolean {
  return singleton?.trackAppSwitch(fromApp, toApp) ?? false
}

export function recordAnalyticsCommand(name: string): void {
  singleton?.recordCommand(name)
}

export function recordAnalyticsTool(name: string): void {
  singleton?.recordTool(name)
}

export function flushAnalytics(): Promise<void> {
  return singleton?.flush() ?? Promise.resolve()
}

export function onAnalyticsBeforeHide(callback: () => void): () => void {
  return singleton?.onBeforeHide(callback) ?? (() => {})
}
