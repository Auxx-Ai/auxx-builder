/**
 * The exported lag report: a JSON Lines file an agent can read from the top and search, one short
 * object per line.
 *
 *   {"type":"report", …} the header: format, version, build, browser and a guide to the lines
 *   {"type":"lag", …} one per kept lag, worst first, keyed `L1`, `L2`, … {"type":"session", …} one
 *   per session summary, keyed `S1`, `S2`, … {"type":"span"|"longFrame"|"input", …} every record
 *   once per session, in start order; its `lags` lists the lags that include it, `repeats` how
 *   often when the browser reported the same record more than once
 *
 * Overlapping lags share their records instead of each carrying a copy, so searching the file for
 * `"L1"` finds a lag and everything that belongs to it. This module uses erasable TypeScript only:
 * `scripts/perf/lag.mjs` imports it under Node.
 */
import type {
  BuildInfo,
  InputRecord,
  LagReport,
  LagSnapshot,
  LongFrameRecord,
  SessionSummary,
  SpanRecord,
} from './types'

export const LAG_REPORT_FORMAT = 'auxx-lag-report'
export const LAG_REPORT_VERSION = 2

/** How many top spans and scripts a lag line names. */
const LAG_LINE_TOP = 3

const GUIDE =
  'One JSON object per line. "lag" lines come first, worst first, each with a key (L1, L2, …) and ' +
  'its top spans and scripts. "session" lines follow. Then every "span", "longFrame" and "input" ' +
  'once per session in start order; "lags" lists the lags that include it, so searching for "L1" ' +
  'finds a lag and all its records, and "repeats" says how often the browser reported the same ' +
  "record (a pointerenter per ancestor element). Times are milliseconds since the session's page loaded, " +
  'except "time" (epoch milliseconds) and "at". `pnpm perf:lag <file>` prints an overview, and ' +
  '`--lag L1` one lag.'

export function buildLagReport(
  build: BuildInfo,
  snapshots: readonly LagSnapshot[],
  sessions: readonly SessionSummary[],
): LagReport {
  return {
    format: LAG_REPORT_FORMAT,
    version: LAG_REPORT_VERSION,
    exported: new Date().toISOString(),
    build,
    snapshots: [...snapshots],
    sessions: [...sessions],
  }
}

/** The snapshots worst first (stable), the order of the file and of the `L` keys. */
export function worstFirst<T extends { value: number }>(snapshots: readonly T[]): T[] {
  return [...snapshots].sort((a, b) => b.value - a.value)
}

/** The key of the lag at `index` of the worst-first list. */
export const lagKey = (index: number): string => `L${index + 1}`

/** Times to 0.1 ms, all through a record: the digits past that are float noise. */
function rounded<T>(value: T): T {
  if (typeof value === 'number')
    return (Number.isInteger(value) ? value : Math.round(value * 10) / 10) as T
  if (Array.isArray(value)) return value.map(rounded) as T
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rounded(v)])) as T
  return value
}

/** The root spans' time per name, longest first. */
export function topSpans(
  spans: readonly SpanRecord[],
  top = LAG_LINE_TOP,
): { name: string; duration: number }[] {
  const ids = new Set(spans.map((span) => `${span.thread}\u0000${span.id}`))
  const byName = new Map<string, number>()
  for (const span of spans) {
    if (span.parent >= 0 && ids.has(`${span.thread}\u0000${span.parent}`)) continue
    byName.set(span.name, (byName.get(span.name) ?? 0) + span.duration)
  }
  return [...byName]
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([name, duration]) => ({ name, duration: rounded(duration) }))
}

/** The long frames' scripts, the same script's time added up, longest first. */
export function topScripts(
  longFrames: readonly LongFrameRecord[],
  top = LAG_LINE_TOP,
): { name: string; source: string; invoker: string; duration: number }[] {
  const byScript = new Map<
    string,
    { name: string; source: string; invoker: string; duration: number }
  >()
  for (const frame of longFrames)
    for (const script of frame.scripts ?? []) {
      const name = script.sourceFunctionName || script.invoker || '(anonymous)'
      const key = `${name}\u0000${script.sourceURL}\u0000${script.invoker}`
      const entry = byScript.get(key) ?? {
        name,
        source: script.sourceURL ?? '',
        invoker: script.invoker ?? '',
        duration: 0,
      }
      entry.duration += script.duration
      byScript.set(key, entry)
    }
  return [...byScript.values()]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, top)
    .map((entry) => ({ ...entry, duration: rounded(entry.duration) }))
}

type RecordType = 'span' | 'longFrame' | 'input'
type AnyRecord = SpanRecord | LongFrameRecord | InputRecord

const RECORD_FIELDS: readonly (readonly [RecordType, 'spans' | 'longFrames' | 'inputs'])[] = [
  ['span', 'spans'],
  ['longFrame', 'longFrames'],
  ['input', 'inputs'],
]

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The report as the text of the exported file (JSON Lines). */
export function serializeLagReport(report: LagReport): string {
  const snapshots = worstFirst(report.snapshots)
  const browser = snapshots[0]?.browser

  const sessionKeys = new Map<string, string>()
  const sessionKey = (sessionId: string) => {
    let key = sessionKeys.get(sessionId)
    if (!key) sessionKeys.set(sessionId, (key = `S${sessionKeys.size + 1}`))
    return key
  }
  for (const session of report.sessions) sessionKey(session.sessionId)

  // Each record once per session; a record two lags hold names both.
  // The browser reports some events several times over with the same times (a `pointerenter` per
  // ancestor element), so a lag can hold a record more than once: `lags` counts them.
  type Line = { start: number; lags: Map<string, number>; body: AnyRecord; type: RecordType }
  const bySession = new Map<string, Map<string, Line>>()
  const lagLines: unknown[] = []

  snapshots.forEach((snapshot, index) => {
    const key = lagKey(index)
    const session = sessionKey(snapshot.sessionId)
    let records = bySession.get(session)
    if (!records) bySession.set(session, (records = new Map()))
    const own = {
      spans: rounded(snapshot.spans ?? []),
      longFrames: rounded(snapshot.longFrames ?? []),
      inputs: rounded(snapshot.inputs ?? []),
    }
    for (const [type, field] of RECORD_FIELDS)
      for (const body of own[field] as AnyRecord[]) {
        const id = `${type}\u0000${JSON.stringify(body)}`
        let line = records.get(id)
        if (!line) records.set(id, (line = { start: body.start, lags: new Map(), body, type }))
        line.lags.set(key, (line.lags.get(key) ?? 0) + 1)
      }

    lagLines.push({
      type: 'lag',
      key,
      id: snapshot.id,
      time: snapshot.time,
      ...(Number.isFinite(snapshot.time) ? { at: new Date(snapshot.time).toISOString() } : {}),
      app: snapshot.app,
      session,
      sessionId: snapshot.sessionId,
      reason: snapshot.reason,
      value: rounded(snapshot.value),
      merged: snapshot.merged,
      interaction: rounded(snapshot.interaction),
      topSpans: topSpans(own.spans),
      topScripts: topScripts(own.longFrames),
      records: {
        spans: own.spans.length,
        longFrames: own.longFrames.length,
        inputs: own.inputs.length,
      },
      frames: rounded(snapshot.frames),
      counts: snapshot.counts,
      gauges: snapshot.gauges,
      ...(same(snapshot.build, report.build) ? {} : { build: snapshot.build }),
      ...(same(snapshot.browser, browser) ? {} : { browser: snapshot.browser }),
    })
  })

  const lines: unknown[] = [
    {
      type: 'report',
      format: report.format,
      version: report.version,
      exported: report.exported,
      build: report.build,
      ...(browser ? { browser } : {}),
      lags: snapshots.length,
      sessions: report.sessions.length,
      guide: GUIDE,
    },
    ...lagLines,
    ...report.sessions.map((session) => ({
      type: 'session',
      key: sessionKey(session.sessionId),
      ...session,
    })),
  ]
  for (const [session, records] of bySession)
    for (const line of [...records.values()].sort((a, b) => a.start - b.start))
      for (const count of new Set(line.lags.values()))
        lines.push({
          type: line.type,
          session,
          lags: [...line.lags].filter(([, n]) => n === count).map(([key]) => key),
          ...(count > 1 ? { repeats: count } : {}),
          ...line.body,
        })

  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSnapshot = (value: unknown): boolean =>
  isObject(value) &&
  typeof value.id === 'string' &&
  typeof value.time === 'number' &&
  typeof value.reason === 'string' &&
  typeof value.value === 'number' &&
  Array.isArray(value.spans)

const isSession = (value: unknown): boolean =>
  isObject(value) && typeof value.sessionId === 'string' && isObject(value.kinds)

const isHeader = (value: Record<string, unknown>, version: number): boolean =>
  value.format === LAG_REPORT_FORMAT &&
  value.version === version &&
  typeof value.exported === 'string' &&
  isObject(value.build)

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** A version 1 file: one JSON value with whole snapshots. Read as the same report. */
function fromVersion1(value: unknown): LagReport | null {
  if (!isObject(value) || !isHeader(value, 1)) return null
  if (!Array.isArray(value.snapshots) || !value.snapshots.every(isSnapshot)) return null
  if (!Array.isArray(value.sessions) || !value.sessions.every(isSession)) return null
  return { ...value, version: LAG_REPORT_VERSION } as unknown as LagReport
}

const NO_BROWSER = { userAgent: '', devicePixelRatio: 1 }

/**
 * Reads a report file's text; null when it is not one: not JSON Lines, another format or version,
 * or a lag or session line of the wrong shape. Each lag gets its records back, in start order.
 * A version 1 file (one JSON value) reads as the same report. Lines of an unknown type are skipped.
 */
export function parseLagReport(text: string): LagReport | null {
  const rows = text.split('\n').filter((row) => row.trim() !== '')
  const header = parseJson(rows[0] ?? '')
  if (!isObject(header) || header.type !== 'report') return fromVersion1(parseJson(text))
  if (!isHeader(header, LAG_REPORT_VERSION)) return null

  const build = header.build as BuildInfo
  const browser = isObject(header.browser) ? header.browser : NO_BROWSER
  const snapshots: LagSnapshot[] = []
  const byKey = new Map<string, LagSnapshot>()
  const sessions: SessionSummary[] = []

  for (const row of rows.slice(1)) {
    const line = parseJson(row)
    if (!isObject(line)) return null
    if (line.type === 'lag') {
      const { type: _type, key, session: _session, at: _at, ...rest } = line
      const { topSpans: _spans, topScripts: _scripts, records: _records, ...fields } = rest
      const snapshot = {
        build,
        browser,
        ...fields,
        spans: [],
        longFrames: [],
        inputs: [],
      } as unknown as LagSnapshot
      if (typeof key !== 'string' || !isSnapshot(snapshot)) return null
      snapshots.push(snapshot)
      byKey.set(key, snapshot)
    } else if (line.type === 'session') {
      const { type: _type, key: _key, ...session } = line
      if (!isSession(session)) return null
      sessions.push(session as unknown as SessionSummary)
    } else {
      const field = RECORD_FIELDS.find(([type]) => type === line.type)?.[1]
      if (!field) continue
      const { type: _type, session: _session, lags, repeats, ...record } = line
      if (!Array.isArray(lags)) return null
      const times = typeof repeats === 'number' ? repeats : 1
      for (const key of lags) {
        const list = byKey.get(String(key))?.[field] as AnyRecord[] | undefined
        for (let n = 0; list && n < times; n++) list.push(record as unknown as AnyRecord)
      }
    }
  }

  return {
    format: LAG_REPORT_FORMAT,
    version: LAG_REPORT_VERSION,
    exported: header.exported as string,
    build,
    snapshots,
    sessions,
  }
}
