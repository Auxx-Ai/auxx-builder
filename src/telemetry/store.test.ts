import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTelemetryStore,
  sessionsToDrop,
  snapshotBytes,
  snapshotsToDrop,
  type TelemetryStoreOptions,
} from './store'
import type { LagSnapshot, SessionSummary } from './types'

const DAY_MS = 24 * 60 * 60 * 1000

const snapshot = (id: string, time: number, padding = 0): LagSnapshot => ({
  id,
  time,
  app: 'builder',
  sessionId: 's',
  reason: 'frame',
  value: 150,
  interaction: null,
  spans: [],
  counts: padding ? { pad: padding, ['x'.repeat(padding)]: 1 } : {},
  gauges: {},
  longFrames: [],
  inputs: [],
  frames: { count: 1, p50: 150, p95: 150, max: 150 },
  build: { version: '1', commit: 'abc', mode: 'development' },
  browser: { userAgent: 'test', devicePixelRatio: 1 },
  merged: 1,
})

const session = (sessionId: string, started: number, updated = started): SessionSummary => ({
  sessionId,
  app: 'builder',
  started,
  updated,
  build: { version: '1', commit: 'abc', mode: 'development' },
  kinds: {},
  lags: 0,
})

describe('snapshotsToDrop', () => {
  const limits = { maxSnapshots: 2, maxBytes: 100 }

  it('drops the oldest past the count', () => {
    const entries = [
      { id: 'b', time: 2, bytes: 1 },
      { id: 'a', time: 1, bytes: 1 },
      { id: 'c', time: 3, bytes: 1 },
    ]
    expect(snapshotsToDrop(entries, limits)).toEqual(['a'])
  })

  it('drops the oldest past the bytes, and everything older than the first dropped', () => {
    const entries = [
      { id: 'new', time: 3, bytes: 60 },
      { id: 'mid', time: 2, bytes: 50 },
      { id: 'old', time: 1, bytes: 10 },
    ]
    expect(snapshotsToDrop(entries, { maxSnapshots: 10, maxBytes: 100 }).sort()).toEqual([
      'mid',
      'old',
    ])
  })

  it('keeps the newest even alone over the bytes', () => {
    expect(snapshotsToDrop([{ id: 'big', time: 1, bytes: 500 }], limits)).toEqual([])
  })
})

describe('sessionsToDrop', () => {
  it('drops the sessions not updated within the retention', () => {
    const now = 100 * DAY_MS
    const sessions = [
      { sessionId: 'stale', updated: now - 31 * DAY_MS },
      { sessionId: 'started-long-ago-but-active', updated: now - DAY_MS },
    ]
    expect(sessionsToDrop(sessions, now, 30)).toEqual(['stale'])
  })
})

const makers: [string, () => IDBFactory | null][] = [
  ['memory', () => null],
  ['IndexedDB', () => new IDBFactory()],
]

describe.each(makers)('the telemetry store on %s', (_name, factory) => {
  const make = (options: Omit<TelemetryStoreOptions, 'factory'> = {}, idb = factory()) =>
    createTelemetryStore('auxx-telemetry', { factory: idb, ...options })

  it('upserts snapshots and lists them newest first', async () => {
    const store = make()
    await store.putSnapshot(snapshot('a', 1))
    await store.putSnapshot(snapshot('b', 3))
    await store.putSnapshot({ ...snapshot('a', 2), merged: 2 })
    const listed = await store.listSnapshots()
    expect(listed.map((s) => s.id)).toEqual(['b', 'a'])
    expect(listed[1].merged).toBe(2)
  })

  it('keeps at most maxSnapshots, dropping the oldest', async () => {
    const store = make({ limits: { maxSnapshots: 2 } })
    for (const [id, time] of [
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ] as const)
      await store.putSnapshot(snapshot(id, time))
    expect((await store.listSnapshots()).map((s) => s.id)).toEqual(['c', 'b'])
  })

  it('keeps about maxBytes, dropping the oldest', async () => {
    const one = snapshotBytes(snapshot('a', 1, 200))
    const store = make({ limits: { maxBytes: Math.floor(one * 2.5) } })
    for (const [id, time] of [
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ] as const)
      await store.putSnapshot(snapshot(id, time, 200))
    expect((await store.listSnapshots()).map((s) => s.id)).toEqual(['c', 'b'])
  })

  it('upserts sessions, lists them newest first, and drops the stale ones on put', async () => {
    const now = 100 * DAY_MS
    const store = make({ now: () => now })
    await store.putSession(session('old', now - 40 * DAY_MS))
    await store.putSession(session('a', now - 2 * DAY_MS))
    await store.putSession(session('b', now - DAY_MS))
    await store.putSession({ ...session('a', now - 2 * DAY_MS), lags: 3 })
    const listed = await store.listSessions()
    expect(listed.map((s) => s.sessionId)).toEqual(['b', 'a'])
    expect(listed[1].lags).toBe(3)
  })

  it('clear empties both', async () => {
    const store = make()
    await store.putSnapshot(snapshot('a', 1))
    await store.putSession(session('s', Date.now()))
    await store.clear()
    expect(await store.listSnapshots()).toEqual([])
    expect(await store.listSessions()).toEqual([])
  })
})

describe('the telemetry store on IndexedDB', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('keeps what was stored across opens, and drops stale sessions on open', async () => {
    const idb = new IDBFactory()
    let now = 10 * DAY_MS
    const first = createTelemetryStore('t', { factory: idb, now: () => now })
    await first.putSnapshot(snapshot('a', 1))
    await first.putSession(session('s', now))
    now += 31 * DAY_MS
    const second = createTelemetryStore('t', { factory: idb, now: () => now })
    expect((await second.listSnapshots()).map((s) => s.id)).toEqual(['a'])
    expect(await second.listSessions()).toEqual([])
  })

  it('goes on in memory and warns once when the database cannot be opened', async () => {
    const idb = new IDBFactory()
    vi.spyOn(idb, 'open').mockImplementation(() => {
      throw new Error('denied')
    })
    const store = createTelemetryStore('t', { factory: idb })
    await store.putSnapshot(snapshot('a', 1))
    await store.putSession(session('s', Date.now()))
    expect((await store.listSnapshots()).map((s) => s.id)).toEqual(['a'])
    expect(console.warn).toHaveBeenCalledTimes(1)
  })
})
