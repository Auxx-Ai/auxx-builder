import { describe, expect, it } from 'vitest'
import {
  buildInfoFrom,
  countsSince,
  findMergeTarget,
  frameStats,
  inputLag,
  isFrameLag,
  isTaskLag,
  mapWorkerSpans,
  mergeContext,
  percentile,
  summarizeKind,
  type KeptLagKey,
} from './rules'
import { LAG_THRESHOLDS, type InputRecord, type WorkerTelemetryBatch } from './types'

const th = LAG_THRESHOLDS
const input = (inputDelay: number, duration: number): InputRecord => ({
  name: 'pointerdown',
  start: 0,
  inputDelay,
  processing: 0,
  duration,
})

describe('lag rules', () => {
  it('finds an input delay over the handler threshold before a slow paint', () => {
    expect(inputLag(input(th.inputDelayMs, th.inputPaintMs), th)).toBeNull()
    expect(inputLag(input(th.inputDelayMs + 1, th.inputPaintMs + 50), th)).toEqual({
      reason: 'input-delay',
      value: th.inputDelayMs + 1,
    })
    expect(inputLag(input(0, th.inputPaintMs + 1), th)).toEqual({
      reason: 'input-paint',
      value: th.inputPaintMs + 1,
    })
  })

  it('counts a long frame only while an interaction is open, and a long task always', () => {
    expect(isFrameLag(th.frameMs + 1, false, th)).toBe(false)
    expect(isFrameLag(th.frameMs + 1, true, th)).toBe(true)
    expect(isFrameLag(th.frameMs, true, th)).toBe(false)
    expect(isTaskLag(th.taskMs + 1, th)).toBe(true)
    expect(isTaskLag(th.taskMs, th)).toBe(false)
  })
})

describe('findMergeTarget', () => {
  const key = (kind: string, at: number, view: string | null = null): KeptLagKey => ({
    kind,
    view,
    firstAt: at,
    lastAt: at,
  })

  it('merges into the newest lag of the same kind within the merge window', () => {
    const kept = [key('gesture.drag', 1000), key('command.copy', 900)]
    expect(findMergeTarget(kept, 'gesture.drag', null, 1000 + th.mergeMs, th)).toBe(0)
    expect(findMergeTarget(kept, 'command.copy', null, 1500, th)).toBe(1)
    expect(findMergeTarget(kept, 'gesture.drag', null, 1001 + th.mergeMs, th)).toBe(-1)
    expect(findMergeTarget(kept, 'navigate.orbit', null, 1000, th)).toBe(-1)
  })

  it('measures the merge window from the last merge, so a run of lags stays one', () => {
    const kept = [{ kind: '', view: null, firstAt: 0, lastAt: 5000 }]
    expect(findMergeTarget(kept, '', null, 5000 + th.mergeMs, th)).toBe(0)
  })

  it('keeps one hover lag per view per hover window, measured from its first', () => {
    const kept = [
      { kind: 'hover', view: 'plan-1', firstAt: 0, lastAt: 9000 },
      { kind: 'hover', view: 'iso-1', firstAt: 0, lastAt: 0 },
    ]
    expect(findMergeTarget(kept, 'hover', 'plan-1', th.hoverMs, th)).toBe(0)
    expect(findMergeTarget(kept, 'hover', 'iso-1', th.mergeMs * 3, th)).toBe(1)
    expect(findMergeTarget(kept, 'hover', 'plan-1', th.hoverMs + 1, th)).toBe(-1)
    expect(findMergeTarget(kept, 'hover', 'section-1', 10, th)).toBe(-1)
  })
})

describe('summaries', () => {
  it('takes nearest-rank percentiles', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(percentile(sorted, 0.5)).toBe(50)
    expect(percentile(sorted, 0.95)).toBe(95)
    expect(percentile([7], 0.95)).toBe(7)
    expect(percentile([], 0.5)).toBe(0)
  })

  it('summarizes a kind from unsorted samples with its exact count and max', () => {
    const samples = [40, 10, 30, 20]
    expect(summarizeKind(samples, 6, 90)).toEqual({ count: 6, p50: 20, p95: 40, max: 90 })
    expect(samples).toEqual([40, 10, 30, 20])
  })

  it('summarizes frame intervals', () => {
    expect(frameStats([16, 17, 120, 16])).toEqual({ count: 4, p50: 16, p95: 120, max: 120 })
    expect(frameStats([]).count).toBe(0)
  })
})

describe('mergeContext', () => {
  it('lets later parts win and merges document and extra by key', () => {
    expect(
      mergeContext([
        { app: 'builder', view: 'plan', document: { records: 10, levels: 2 } },
        undefined,
        { view: 'isometric', document: { records: 12 }, extra: { tiles: 2 } },
      ]),
    ).toEqual({
      app: 'builder',
      view: 'isometric',
      document: { records: 12, levels: 2 },
      extra: { tiles: 2 },
    })
  })
})

it('counts only what was added since the baseline', () => {
  const current = new Map([
    ['a', 5],
    ['b', 2],
    ['c', 1],
  ])
  expect(
    countsSince(
      current,
      new Map([
        ['a', 3],
        ['b', 2],
      ]),
    ),
  ).toEqual({ a: 2, c: 1 })
  expect(countsSince(current, null)).toEqual({ a: 5, b: 2, c: 1 })
})

it('maps worker span times to the page by the difference of time origins', () => {
  const batch: WorkerTelemetryBatch = {
    type: 'auxx-telemetry-batch',
    thread: 'family',
    timeOrigin: 1500,
    spans: [
      {
        id: 1,
        name: 'family.eval',
        start: 10,
        duration: 5,
        parent: -1,
        interaction: -1,
        thread: '',
      },
    ],
    counts: {},
    gauges: {},
  }
  expect(mapWorkerSpans(batch, 1000)).toEqual([
    {
      id: 1,
      name: 'family.eval',
      start: 510,
      duration: 5,
      parent: -1,
      interaction: -1,
      thread: 'family',
    },
  ])
})

it('reads the build from the Vite env, unknown where it is not defined', () => {
  expect(buildInfoFrom({ MODE: 'production', PROD: true })).toEqual({
    version: 'unknown',
    commit: 'unknown',
    mode: 'production',
  })
  expect(buildInfoFrom({ DEV: true, VITE_AUXX_VERSION: '2.1.0' })).toMatchObject({
    version: '2.1.0',
    mode: 'development',
  })
})
