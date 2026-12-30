import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushMicrotasks } from '../test-support/async'
import {
  ANALYTICS_DEFAULT_BATCH_SIZE,
  ANALYTICS_DEFAULT_FLUSH_INTERVAL_MS,
  ANALYTICS_DEFAULT_MAX_QUEUE_SIZE,
  ANALYTICS_DEFAULT_SUMMARY_INTERVAL_MS,
  AnalyticsClient,
  flushAnalytics,
  recordAnalyticsCommand,
  setAnalyticsSignedIn,
  startAnalytics,
  stopAnalytics,
  trackAnalyticsEvent,
} from './client'
import { type AnalyticsBatch, analyticsBatchSchema } from './contract'
import {
  ANALYTICS_PREF_KEY,
  isAnalyticsEffective,
  readAnalyticsPreference,
  setAnalyticsPreference,
  subscribeAnalyticsPreference,
} from './preferences'
import { startUsageImport, trackDocumentCreated, trackFileSaved } from './usage'

interface SentCall {
  endpoint: string
  batch: AnalyticsBatch
  headers: Record<string, string>
}

function makeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, String(value))
    },
  }
}

function makeTransport(sent: SentCall[], shouldFail?: () => boolean) {
  return (endpoint: string, body: string, headers: Record<string, string>) => {
    if (shouldFail?.()) return Promise.reject(new Error('offline'))
    const parsed = analyticsBatchSchema.parse(JSON.parse(body))
    sent.push({ endpoint, batch: parsed, headers })
  }
}

let storage: Storage

beforeEach(() => {
  vi.useFakeTimers()
  storage = makeStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    webdriver: false,
    globalPrivacyControl: false,
  })
})

afterEach(() => {
  stopAnalytics()
  vi.useRealTimers()
})

describe('analytics preferences and privacy guards', () => {
  it('defaults to enabled (opt-out) and persists updates to subscribers', () => {
    expect(readAnalyticsPreference()).toBe(true)
    const listener = vi.fn()
    const unsub = subscribeAnalyticsPreference(listener)

    setAnalyticsPreference(false)
    expect(readAnalyticsPreference()).toBe(false)
    expect(storage.getItem(ANALYTICS_PREF_KEY)).toBe('0')
    expect(listener).toHaveBeenCalledTimes(1)

    setAnalyticsPreference(true)
    expect(readAnalyticsPreference()).toBe(true)
    expect(storage.getItem(ANALYTICS_PREF_KEY)).toBe('1')
    expect(listener).toHaveBeenCalledTimes(2)

    storage.setItem(ANALYTICS_PREF_KEY, 'false')
    expect(readAnalyticsPreference()).toBe(false)

    unsub()
    setAnalyticsPreference(true)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('blocks analytics for dev, webdriver, shopify, signed-out, GPC, and opt-out', () => {
    const allowed = { isDev: false, isWebdriver: false, target: 'web' as const, signedIn: true }
    expect(isAnalyticsEffective(allowed)).toBe(true)
    expect(isAnalyticsEffective({ ...allowed, isDev: true })).toBe(false)
    expect(isAnalyticsEffective({ ...allowed, isWebdriver: true })).toBe(false)
    expect(isAnalyticsEffective({ ...allowed, target: 'shopify' })).toBe(false)
    expect(isAnalyticsEffective({ ...allowed, signedIn: false })).toBe(false)

    setAnalyticsPreference(false)
    expect(isAnalyticsEffective(allowed)).toBe(false)
    setAnalyticsPreference(true)

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0',
      webdriver: false,
      globalPrivacyControl: true,
    })
    expect(isAnalyticsEffective(allowed)).toBe(false)
  })
})

describe('AnalyticsClient batching, queue cap, and coalescing', () => {
  const baseEpoch = 1_750_000_000_000

  it('flushes when batch size is reached and on the 30 s timer', async () => {
    const sent: SentCall[] = []
    let now = baseEpoch
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'builder',
      target: 'web',
      signedIn: true,
      isDev: false,
      isWebdriver: false,
      now: () => now,
      transport: makeTransport(sent),
      getAuthHeader: () => ({ Authorization: 'Bearer tok-1' }),
    })
    client.start()

    for (let i = 0; i < ANALYTICS_DEFAULT_BATCH_SIZE - 1; i++) {
      client.track({ name: 'onboarding.step', step: `step-${i}`, action: 'viewed' })
    }
    expect(sent).toHaveLength(0)

    // 25th event triggers an immediate flush.
    client.track({ name: 'onboarding.step', step: 'step-last', action: 'completed' })
    await flushMicrotasks(3)
    expect(sent).toHaveLength(1)
    expect(sent[0].batch.events).toHaveLength(ANALYTICS_DEFAULT_BATCH_SIZE)
    expect(sent[0].headers.Authorization).toBe('Bearer tok-1')

    // Another event waits until the 30 s flush interval.
    client.track({ name: 'document.created', kind: 'design', source: 'blank', storage: 'cloud' })
    expect(sent).toHaveLength(1)
    now += ANALYTICS_DEFAULT_FLUSH_INTERVAL_MS
    vi.advanceTimersByTime(ANALYTICS_DEFAULT_FLUSH_INTERVAL_MS)
    await flushMicrotasks(3)
    expect(sent).toHaveLength(2)
    expect(sent[1].batch.events).toHaveLength(1)

    client.stop()
  })

  it('drops the oldest events when the offline queue exceeds the 200-event cap', async () => {
    const sent: SentCall[] = []
    let offline = true
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'builder',
      target: 'web',
      signedIn: true,
      isDev: false,
      isWebdriver: false,
      now: () => baseEpoch,
      batchSize: 50,
      transport: makeTransport(sent, () => offline),
    })

    for (let i = 0; i < ANALYTICS_DEFAULT_MAX_QUEUE_SIZE + 35; i++) {
      client.track({ name: 'onboarding.step', step: `step-${i}`, action: 'viewed' })
      await flushMicrotasks(3)
    }
    expect(client.pendingCount()).toBe(ANALYTICS_DEFAULT_MAX_QUEUE_SIZE)

    offline = false
    await client.flush()
    expect(sent).toHaveLength(1)
    const first = sent[0].batch.events[0]
    expect(first.name).toBe('onboarding.step')
    if (first.name === 'onboarding.step') {
      expect(first.step).toBe('step-35')
    }
  })

  it('coalesces tool and command counts into session.summary on the 5 min timer', async () => {
    const sent: SentCall[] = []
    let now = baseEpoch
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'pdf',
      target: 'desktop',
      signedIn: true,
      isDev: false,
      isWebdriver: false,
      now: () => now,
      transport: makeTransport(sent),
    })
    client.start()

    client.recordTool('markup.line')
    client.recordTool('markup.line')
    client.recordTool('markup.area')
    client.recordCommand('edit.undo')
    client.recordCommand('edit.undo')
    client.recordCommand('edit.undo')
    // Freeform strings with spaces are ignored so PII cannot enter counter keys.
    client.recordCommand('Project Name With Spaces')

    now += ANALYTICS_DEFAULT_SUMMARY_INTERVAL_MS
    vi.advanceTimersByTime(ANALYTICS_DEFAULT_SUMMARY_INTERVAL_MS)
    await client.flush()

    const summary = sent.flatMap((c) => c.batch.events).find((e) => e.name === 'session.summary')
    expect(summary).toBeDefined()
    if (summary && summary.name === 'session.summary') {
      expect(summary.activeSeconds).toBe(300)
      expect(summary.toolCounts).toEqual({ 'markup.line': 2, 'markup.area': 1 })
      expect(summary.commandCounts).toEqual({ 'edit.undo': 3 })
    }

    client.stop()
  })

  it('queues and sends nothing when blocked by any privacy guard', async () => {
    const sent: SentCall[] = []
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'builder',
      target: 'web',
      signedIn: false,
      isDev: false,
      isWebdriver: false,
      now: () => baseEpoch,
      transport: makeTransport(sent),
    })
    client.start()
    expect(client.track({ name: 'session.start' })).toBe(false)
    client.recordCommand('wall')
    client.flushSummary()
    await client.flush()
    expect(client.pendingCount()).toBe(0)
    expect(sent).toHaveLength(0)

    // Signing in enables collection; opting out clears any queued events immediately.
    client.setSignedIn(true)
    expect(client.track({ name: 'session.start' })).toBe(true)
    expect(client.pendingCount()).toBe(1)
    setAnalyticsPreference(false)
    expect(client.pendingCount()).toBe(0)
    await client.flush()
    expect(sent).toHaveLength(0)

    client.stop()
  })
})

describe('AnalyticsClient error, WebGL, and visibilitychange listeners', () => {
  const baseEpoch = 1_750_000_000_000

  function stubWindowAndDocument() {
    const winListeners = new Map<string, Set<EventListener>>()
    const docListeners = new Map<string, Set<EventListener>>()
    const doc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener(type: string, fn: EventListener) {
        let set = docListeners.get(type)
        if (!set) {
          set = new Set()
          docListeners.set(type, set)
        }
        set.add(fn)
      },
      removeEventListener(type: string, fn: EventListener) {
        docListeners.get(type)?.delete(fn)
      },
      dispatch(type: string) {
        for (const fn of docListeners.get(type) ?? []) fn({ type } as Event)
      },
    }
    const win = {
      innerWidth: 1440,
      devicePixelRatio: 2,
      addEventListener(type: string, fn: EventListener) {
        let set = winListeners.get(type)
        if (!set) {
          set = new Set()
          winListeners.set(type, set)
        }
        set.add(fn)
      },
      removeEventListener(type: string, fn: EventListener) {
        winListeners.get(type)?.delete(fn)
      },
      dispatch(type: string, event: unknown) {
        for (const fn of winListeners.get(type) ?? []) fn(event as Event)
      },
    }
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', doc)
    return { win, doc }
  }

  it('captures window error, unhandledrejection, and webglcontextlost with sanitized frames only', async () => {
    const { win } = stubWindowAndDocument()
    const sent: SentCall[] = []
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'builder',
      target: 'web',
      signedIn: true,
      isDev: false,
      isWebdriver: false,
      now: () => baseEpoch,
      transport: makeTransport(sent),
    })
    client.start()

    const err = new TypeError('Secret user path /Users/alice/MyProject.auxx failed')
    err.stack = [
      'TypeError: Secret user path /Users/alice/MyProject.auxx failed',
      '    at render (file:///Users/alice/dev/src/scene/canvas.tsx:91:12)',
    ].join('\n')
    win.dispatch('error', { error: err, message: err.message })

    const rejErr = new RangeError('Secret rejection message')
    rejErr.stack =
      'RangeError: Secret rejection\n    at load (https://builder.auxx.ai/assets/app.js?t=9:10:4)'
    win.dispatch('unhandledrejection', { reason: rejErr })

    win.dispatch('webglcontextlost', { type: 'webglcontextlost' })

    await client.flush()
    expect(sent).toHaveLength(1)
    const events = sent[0].batch.events
    expect(events).toHaveLength(3)
    expect(events[0]).toMatchObject({
      name: 'error.uncaught',
      boundary: 'window',
      errorName: 'TypeError',
      topFrames: ['canvas.tsx:91:12'],
    })
    expect(events[1]).toMatchObject({
      name: 'error.uncaught',
      boundary: 'unhandledrejection',
      errorName: 'RangeError',
      topFrames: ['app.js:10:4'],
    })
    expect(events[2]).toMatchObject({
      name: 'error.uncaught',
      boundary: 'webgl_lost',
      errorName: 'WebGLContextLost',
      topFrames: [],
    })

    const serialized = JSON.stringify(events)
    expect(serialized).not.toContain('alice')
    expect(serialized).not.toContain('MyProject')
    expect(serialized).not.toContain('Secret')

    client.stop()
  })

  it('flushes coalesced summary and queued events on visibilitychange hidden', async () => {
    const { doc } = stubWindowAndDocument()
    const sent: SentCall[] = []
    let now = baseEpoch
    const client = new AnalyticsClient({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'builder',
      target: 'web',
      signedIn: true,
      isDev: false,
      isWebdriver: false,
      now: () => now,
      transport: makeTransport(sent),
    })
    const beforeHide = vi.fn(() => {
      client.track({
        name: 'perf.session_summary',
        lagCount: 1,
        worstTaskMs: 120,
        interactionP95: { 'command.wall': 18 },
      })
    })
    client.onBeforeHide(beforeHide)
    client.start()

    client.recordCommand('wall')
    now += 15_000
    doc.visibilityState = 'hidden'
    doc.dispatch('visibilitychange')
    await flushMicrotasks(3)

    expect(beforeHide).toHaveBeenCalledTimes(1)
    expect(sent).toHaveLength(1)
    const names = sent[0].batch.events.map((e) => e.name)
    expect(names).toContain('perf.session_summary')
    expect(names).toContain('session.summary')

    client.stop()
  })

  it('exposes singleton helpers that wire start, record, sign-in, and flush', async () => {
    const sent: SentCall[] = []
    startAnalytics({
      endpoint: 'https://api.builder.auxx.ai/v1/analytics/events',
      app: 'estimate',
      target: 'web',
      signedIn: false,
      isDev: false,
      isWebdriver: false,
      now: () => baseEpoch,
      transport: makeTransport(sent),
    })

    expect(trackAnalyticsEvent({ name: 'billing.event', kind: 'trial_started' })).toBe(false)
    setAnalyticsSignedIn(true)
    expect(trackAnalyticsEvent({ name: 'billing.event', kind: 'trial_started' })).toBe(true)
    recordAnalyticsCommand('estimate.recalc')
    await flushAnalytics()
    expect(sent).toHaveLength(1)
    expect(sent[0].batch.events[0]).toMatchObject({
      name: 'billing.event',
      kind: 'trial_started',
      app: 'estimate',
    })
  })
})

describe('document, import and export events', () => {
  it('sends formats and buckets, never a file name, and one end per import', async () => {
    const sent: SentCall[] = []
    startAnalytics({ isDev: false, isWebdriver: false, transport: makeTransport(sent) })
    trackDocumentCreated('pdf', 'import')
    trackFileSaved('Smith Residence.v2.PDF')
    trackFileSaved('Smith settings.json')
    const usage = startUsageImport('rvt', 20 * 1024 * 1024)
    usage.done({ imported: 300, skipped: 2 })
    usage.failed()
    startUsageImport('dwg', 1).done(() => {
      throw new Error('a result without counts')
    })
    await flushAnalytics()

    const { events } = sent[0].batch
    expect(events.map((event) => event.name)).toEqual([
      'document.created',
      'export.completed',
      'import.completed',
    ])
    expect(events[1]).toMatchObject({ format: 'pdf' })
    expect(events[2]).toMatchObject({ format: 'rvt', fileSizeBucket: '10-50MB' })
    expect(JSON.stringify(sent)).not.toContain('Smith')
  })
})
