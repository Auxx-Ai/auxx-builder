import { describe, expect, it } from 'vitest'
import { buildLagReport, parseLagReport, serializeLagReport } from './report'
import type { InputRecord, LagSnapshot, SessionSummary, SpanRecord } from './types'

const build = { version: '1', commit: 'abc', mode: 'production' } as const

const span = (id: number, name: string, start: number, duration: number, parent = -1) =>
  ({ id, name, start, duration, parent, interaction: 1, thread: 'main' }) satisfies SpanRecord

const input = (name: string, start: number): InputRecord => ({
  name,
  start,
  inputDelay: 120,
  processing: 4,
  duration: 160,
})

const snapshot = (id: string, value: number, extra: Partial<LagSnapshot> = {}): LagSnapshot => ({
  id,
  time: 1,
  app: 'pdf',
  sessionId: 's',
  reason: 'input-delay',
  value,
  interaction: null,
  spans: [],
  counts: {},
  gauges: {},
  longFrames: [],
  inputs: [],
  frames: { count: 0, p50: 0, p95: 0, max: 0 },
  build,
  browser: { userAgent: 'test', devicePixelRatio: 1.25 },
  merged: 1,
  ...extra,
})

const session: SessionSummary = {
  sessionId: 's',
  app: 'pdf',
  started: 1,
  updated: 2,
  build,
  kinds: { 'navigate.zoom': { count: 3, p50: 10, p95: 40, max: 50 } },
  lags: 1,
}

const shared = span(1, 'pdf.page.raster', 10, 300)
const frame = {
  start: 12,
  duration: 310,
  blockingDuration: 260,
  scripts: [{ invoker: 'click', sourceURL: 'a.js', sourceFunctionName: 'draw', duration: 250 }],
}
const worst = snapshot('worst', 900, {
  spans: [shared, span(2, 'pdf.text', 20, 40, 1)],
  longFrames: [frame],
  // The browser reports one `pointerenter` per ancestor element, all with the same times.
  inputs: [input('pointerenter', 5), input('pointerenter', 5), input('click', 8)],
  build: { ...build, version: '0.9' },
})
const mild = snapshot('mild', 120, { spans: [shared], counts: { renders: 4 } })

const lines = (text: string) =>
  text
    .trimEnd()
    .split('\n')
    .map((row) => JSON.parse(row) as Record<string, unknown>)

describe('the exported lag report', () => {
  it('reads back what was exported, the lags worst first', () => {
    const report = buildLagReport(build, [mild, worst], [session])
    expect(parseLagReport(serializeLagReport(report))).toEqual({
      ...report,
      snapshots: [worst, mild],
    })
  })

  it('writes one object per line: the header, the lags, the sessions, then the records', () => {
    const rows = lines(serializeLagReport(buildLagReport(build, [mild, worst], [session])))
    const types = rows.map((row) => row.type)
    expect(types[0]).toBe('report')
    expect(types.lastIndexOf('lag')).toBeLessThan(types.indexOf('session'))
    expect(types.indexOf('session')).toBeLessThan(types.indexOf('span'))
    expect(rows.filter((row) => row.type === 'lag').map((row) => row.id)).toEqual(['worst', 'mild'])
  })

  it('writes a record two lags share once, naming both', () => {
    const rows = lines(serializeLagReport(buildLagReport(build, [mild, worst], [session])))
    const rasters = rows.filter((row) => row.type === 'span' && row.name === shared.name)
    expect(rasters).toHaveLength(1)
    expect(rasters[0].lags).toEqual(['L1', 'L2'])
  })

  it('counts a record a lag holds more than once instead of repeating it', () => {
    const rows = lines(serializeLagReport(buildLagReport(build, [worst], [])))
    const enters = rows.filter((row) => row.type === 'input' && row.name === 'pointerenter')
    expect(enters).toHaveLength(1)
    expect(enters[0].repeats).toBe(2)
  })

  it('names what took the time on the lag line', () => {
    const rows = lines(serializeLagReport(buildLagReport(build, [worst], [])))
    const lag = rows.find((row) => row.type === 'lag')!
    // The child span is inside the root's time, so only the root is named.
    expect(lag.topSpans).toEqual([{ name: shared.name, duration: shared.duration }])
    expect(lag.topScripts).toEqual([
      { name: 'draw', source: 'a.js', invoker: 'click', duration: 250 },
    ])
  })

  it('rounds times to a tenth of a millisecond, and leaves other numbers alone', () => {
    const noisy = snapshot('noisy', 250.30000001192, {
      spans: [span(1, 'pdf.text', 20025.30000001192, 5.899999976158142)],
      gauges: { 'heap.usedMB': 12.345 },
    })
    const [read] = parseLagReport(serializeLagReport(buildLagReport(build, [noisy], [])))!.snapshots
    expect(read.value).toBe(250.3)
    expect(read.spans[0]).toMatchObject({ start: 20025.3, duration: 5.9 })
    expect(read.gauges).toEqual(noisy.gauges)
    expect(read.browser).toEqual(noisy.browser)
  })

  it('reads a version 1 export, one JSON value with whole snapshots', () => {
    const report = buildLagReport(build, [worst, mild], [session])
    expect(parseLagReport(JSON.stringify({ ...report, version: 1 }, null, 2))).toEqual(report)
  })

  it('refuses text that is not a lag report', () => {
    const text = serializeLagReport(buildLagReport(build, [worst], [session]))
    const [header, ...rest] = text.trimEnd().split('\n')
    const withHeader = (change: Record<string, unknown>) =>
      [JSON.stringify({ ...JSON.parse(header), ...change }), ...rest].join('\n')
    const withLine = (type: string, change: Record<string, unknown>) =>
      [
        header,
        ...rest.map((row) =>
          JSON.parse(row).type === type ? JSON.stringify({ ...JSON.parse(row), ...change }) : row,
        ),
      ].join('\n')
    const report = parseLagReport(text)!
    const variants = [
      withHeader({ format: 'other' }),
      withHeader({ version: report.version + 1 }),
      withHeader({ build: undefined }),
      withLine('lag', { id: 7 }),
      withLine('session', { kinds: 'none' }),
      `${text}{not json\n`,
      JSON.stringify([report]),
      '{not json',
      '',
    ]
    for (const variant of variants) expect(parseLagReport(variant)).toBeNull()
  })
})
