/**
 * Region-scoped local OCR and structured table/schedule extraction (ruled and unruled) to CSV,
 * clipboard TSV, and Markups List custom column rows. Pure functions only.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { boxCenter, boxContains, boxHeight, cleanText, type DrawingLine } from '../drawing/frame'
import { cleanupOcrRuns, mergeTiledRuns, mergeWithNativeRuns, partitionRegion } from './tiling'
import {
  OCR_POLICY,
  type OcrEngine,
  type OcrTileImage,
  type OcrTilePlan,
  type OcrTileRun,
} from './types'

const MIN_TILE_SIZE_PX = 64
const MIN_RULE_SPAN_SHARE = 0.4
const MIN_BAND_SIZE_MM = 0.5
const RULE_ANGLE_SLOPE_MAX = 0.05
const RULE_AXIS_DEV_MIN_MM = 0.5

/** Extracted schedule/table with headers, data rows, and column/row bounds in page mm. */
export interface OcrTable {
  headers: string[]
  rows: string[][]
  /** Column intervals `[minX, maxX]` in left-to-right order (page mm). */
  columnBoundsMm: readonly [number, number][]
  /** Row intervals `[minY, maxY]` in top-to-bottom reading order (page mm, header row first). */
  rowBoundsMm: readonly [number, number][]
}

export interface PlanRegionOcrTilesOptions {
  dpi?: number
  tileSizePx?: number
  overlapPx?: number
}

export interface OcrRegionInput {
  regionMm: PdfBox
  nativeRuns: readonly PdfTextRun[]
  renderTile: (plan: OcrTilePlan, signal?: AbortSignal) => Promise<OcrTileImage>
  engine: OcrEngine
  dpi?: number
  signal?: AbortSignal
}

export interface OcrRegionResult {
  runs: PdfTextRun[]
  text: string
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('OCR aborted', 'AbortError')
    : Object.assign(new Error('OCR aborted'), { name: 'AbortError' })
}

/**
 * Plans one or more pixel-bounded OCR tiles covering ONLY `regionMm` (clipped to valid positive
 * coordinates and dimensions). Returns an empty array when the clipped region has non-positive
 * width or height, or when `dpi` is non-positive.
 */
export function planRegionOcrTiles(
  regionMm: PdfBox,
  options: PlanRegionOcrTilesOptions = {},
): OcrTilePlan[] {
  const dpi = options.dpi ?? OCR_POLICY.defaultDpi
  if (
    !Number.isFinite(dpi) ||
    !(dpi > 0) ||
    !Number.isFinite(regionMm.minX) ||
    !Number.isFinite(regionMm.minY) ||
    !Number.isFinite(regionMm.maxX) ||
    !Number.isFinite(regionMm.maxY)
  ) {
    return []
  }

  const minX = Math.max(0, regionMm.minX)
  const minY = Math.max(0, regionMm.minY)
  const maxX = regionMm.maxX
  const maxY = regionMm.maxY
  const regionW = maxX - minX
  const regionH = maxY - minY
  if (!(regionW > 0) || !(regionH > 0)) return []

  const tileSizePx = Math.max(
    MIN_TILE_SIZE_PX,
    Math.floor(options.tileSizePx ?? OCR_POLICY.tileSizePx),
  )
  const overlapPx = Math.max(
    0,
    Math.min(Math.floor(options.overlapPx ?? OCR_POLICY.tileOverlapPx), Math.floor(tileSizePx / 2)),
  )

  return partitionRegion({ minX, minY, maxX, maxY }, dpi, tileSizePx, overlapPx)
}

function median(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

interface RowCluster {
  runs: PdfTextRun[]
  minY: number
  maxY: number
  sumCy: number
}

/**
 * Groups runs into visual horizontal lines ordered top-to-bottom (descending PDF Y), with each
 * line's runs ordered left-to-right (ascending X).
 */
function groupRunsIntoLines(runs: readonly PdfTextRun[]): RowCluster[] {
  if (runs.length === 0) return []
  const heights = runs.map((r) => Math.max(0.5, boxHeight(r.boxMm)))
  const medH = median(heights, 3)

  const byY = [...runs].sort((a, b) => {
    const cyDiff = boxCenter(b.boxMm).y - boxCenter(a.boxMm).y
    if (Math.abs(cyDiff) > 1e-6) return cyDiff
    return a.boxMm.minX - b.boxMm.minX
  })

  const clusters: RowCluster[] = []
  for (const run of byY) {
    const cy = boxCenter(run.boxMm).y
    const runH = Math.max(0.5, boxHeight(run.boxMm))
    let best: RowCluster | null = null
    let bestDist = Infinity

    for (const cluster of clusters) {
      const clusterH = Math.max(0.5, cluster.maxY - cluster.minY)
      const overlap =
        Math.min(run.boxMm.maxY, cluster.maxY) - Math.max(run.boxMm.minY, cluster.minY)
      const meanCy = cluster.sumCy / cluster.runs.length
      const dist = Math.abs(cy - meanCy)
      const overlapsEnough = overlap >= 0.3 * Math.min(runH, clusterH)
      const withinBaseline = dist <= 0.5 * Math.max(medH, Math.min(runH, clusterH))
      if ((overlapsEnough || withinBaseline) && dist < bestDist) {
        best = cluster
        bestDist = dist
      }
    }

    if (best) {
      best.runs.push(run)
      best.minY = Math.min(best.minY, run.boxMm.minY)
      best.maxY = Math.max(best.maxY, run.boxMm.maxY)
      best.sumCy += cy
    } else {
      clusters.push({
        runs: [run],
        minY: run.boxMm.minY,
        maxY: run.boxMm.maxY,
        sumCy: cy,
      })
    }
  }

  clusters.sort((a, b) => b.sumCy / b.runs.length - a.sumCy / a.runs.length)
  for (const cluster of clusters) {
    cluster.runs.sort((a, b) => a.boxMm.minX - b.boxMm.minX)
  }
  return clusters
}

function formatRunsReadingOrder(
  runs: readonly PdfTextRun[],
  lineJoin: string,
): {
  sorted: PdfTextRun[]
  text: string
} {
  const clusters = groupRunsIntoLines(runs)
  const sorted: PdfTextRun[] = []
  const lineTexts: string[] = []
  for (const cluster of clusters) {
    const parts: string[] = []
    for (const run of cluster.runs) {
      sorted.push(run)
      const cleaned = cleanText(run.text)
      if (cleaned) parts.push(cleaned)
    }
    if (parts.length > 0) lineTexts.push(parts.join(' '))
  }
  return { sorted, text: lineTexts.join(lineJoin) }
}

/**
 * Runs local OCR scoped to `regionMm`: plans tiles covering only the region, renders and recognizes
 * them, deduplicates tile overlaps, cleans up drawing text, filters runs to those whose center lies
 * inside `regionMm`, merges with native runs inside `regionMm`, and returns runs sorted in reading
 * order along with joined plain text.
 */
export async function ocrRegion(input: OcrRegionInput): Promise<OcrRegionResult> {
  const plans = planRegionOcrTiles(input.regionMm, { dpi: input.dpi })
  if (plans.length === 0) return { runs: [], text: '' }

  const rawRuns: OcrTileRun[] = []
  for (const plan of plans) {
    if (input.signal?.aborted) throw abortError()
    const tile = await input.renderTile(plan, input.signal)
    if (input.signal?.aborted) throw abortError()
    const recognized = await input.engine.recognizeTile(
      { ...tile, overlapPx: plan.overlapPx },
      input.signal,
    )
    for (const run of recognized) rawRuns.push(run)
  }

  const deduped = mergeTiledRuns(rawRuns)
  const cleaned = cleanupOcrRuns(deduped)
  const regionOcr = cleaned.filter((run) => boxContains(input.regionMm, boxCenter(run.boxMm)))
  const regionNative = input.nativeRuns.filter(
    (run) => run.text.trim().length > 0 && boxContains(input.regionMm, boxCenter(run.boxMm)),
  )
  const merged = mergeWithNativeRuns(regionNative, regionOcr)
  const { sorted, text } = formatRunsReadingOrder(merged, '\n')
  return { runs: sorted, text }
}

interface AxisSegment {
  coord: number
  start: number
  end: number
}

/** Computes the total covered length of a list of 1D intervals `[start, end]`. */
function mergedIntervalLength(intervals: readonly [number, number][]): number {
  if (intervals.length === 0) return 0
  const sorted = [...intervals].sort((a, b) => a[0] - b[0])
  let total = 0
  let curStart = sorted[0]![0]
  let curEnd = sorted[0]![1]
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i]!
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e
    } else {
      total += curEnd - curStart
      curStart = s
      curEnd = e
    }
  }
  total += curEnd - curStart
  return total
}

/**
 * Clusters axis-aligned segments by their perpendicular coordinate and keeps clusters whose
 * covered span meets `minSpanMm`.
 */
function detectAxisSeparators(
  segments: readonly AxisSegment[],
  clusterTolMm: number,
  minSpanMm: number,
): number[] {
  if (segments.length === 0) return []
  const sorted = [...segments].sort((a, b) => a.coord - b.coord)
  const clusters: { sumCoord: number; count: number; intervals: [number, number][] }[] = []

  for (const seg of sorted) {
    const last = clusters[clusters.length - 1]
    if (last && Math.abs(seg.coord - last.sumCoord / last.count) <= clusterTolMm) {
      last.sumCoord += seg.coord
      last.count += 1
      last.intervals.push([seg.start, seg.end])
    } else {
      clusters.push({
        sumCoord: seg.coord,
        count: 1,
        intervals: [[seg.start, seg.end]],
      })
    }
  }

  const coords: number[] = []
  for (const cluster of clusters) {
    if (mergedIntervalLength(cluster.intervals) >= minSpanMm) {
      coords.push(cluster.sumCoord / cluster.count)
    }
  }
  return coords
}

/** Converts sorted separator positions into cell bands, adding outer region edges only when runs lie outside. */
function bandsFromSeparators(
  separators: readonly number[],
  minEdge: number,
  maxEdge: number,
  runCenters: readonly number[],
  descending: boolean,
): [number, number][] | null {
  if (separators.length === 0) return null
  const pts = [...separators].sort((a, b) => a - b)
  const hasBefore = runCenters.some((c) => c < pts[0]! - 0.1)
  const hasAfter = runCenters.some((c) => c > pts[pts.length - 1]! + 0.1)
  if (hasBefore) pts.unshift(minEdge)
  if (hasAfter) pts.push(maxEdge)

  const bands: [number, number][] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const lo = pts[i]!
    const hi = pts[i + 1]!
    if (hi - lo > MIN_BAND_SIZE_MM) {
      bands.push([lo, hi])
    }
  }
  // A single separator along one outer edge produces only 1 band and does not define a grid.
  if (bands.length === 0 || (bands.length < 2 && separators.length < 2)) return null
  if (descending) bands.reverse()
  return bands
}

function detectRuledBands(
  lines: readonly DrawingLine[],
  regionMm: PdfBox,
  runCentersX: readonly number[],
  runCentersY: readonly number[],
  medianHeight: number,
): { rowBounds: [number, number][] | null; colBounds: [number, number][] | null } {
  const regionW = regionMm.maxX - regionMm.minX
  const regionH = regionMm.maxY - regionMm.minY
  if (!(regionW > 0) || !(regionH > 0) || lines.length === 0) {
    return { rowBounds: null, colBounds: null }
  }

  const edgeTol = Math.max(1.0, medianHeight * 0.5)
  const clusterTol = Math.max(0.8, medianHeight * 0.35)
  const hSegments: AxisSegment[] = []
  const vSegments: AxisSegment[] = []

  for (const line of lines) {
    const dx = Math.abs(line.a.x - line.b.x)
    const dy = Math.abs(line.a.y - line.b.y)

    if (dx > MIN_BAND_SIZE_MM && dy <= Math.max(RULE_AXIS_DEV_MIN_MM, dx * RULE_ANGLE_SLOPE_MAX)) {
      const y = (line.a.y + line.b.y) / 2
      if (y >= regionMm.minY - edgeTol && y <= regionMm.maxY + edgeTol) {
        const start = Math.max(regionMm.minX, Math.min(line.a.x, line.b.x))
        const end = Math.min(regionMm.maxX, Math.max(line.a.x, line.b.x))
        if (end > start) hSegments.push({ coord: y, start, end })
      }
    } else if (
      dy > MIN_BAND_SIZE_MM &&
      dx <= Math.max(RULE_AXIS_DEV_MIN_MM, dy * RULE_ANGLE_SLOPE_MAX)
    ) {
      const x = (line.a.x + line.b.x) / 2
      if (x >= regionMm.minX - edgeTol && x <= regionMm.maxX + edgeTol) {
        const start = Math.max(regionMm.minY, Math.min(line.a.y, line.b.y))
        const end = Math.min(regionMm.maxY, Math.max(line.a.y, line.b.y))
        if (end > start) vSegments.push({ coord: x, start, end })
      }
    }
  }

  const hSeps = detectAxisSeparators(hSegments, clusterTol, regionW * MIN_RULE_SPAN_SHARE)
  const vSeps = detectAxisSeparators(vSegments, clusterTol, regionH * MIN_RULE_SPAN_SHARE)

  return {
    rowBounds: bandsFromSeparators(hSeps, regionMm.minY, regionMm.maxY, runCentersY, true),
    colBounds: bandsFromSeparators(vSeps, regionMm.minX, regionMm.maxX, runCentersX, false),
  }
}

/** Clusters runs into columns by X projection gaps when vertical ruling lines are absent. */
function clusterColumnsByProjection(
  runs: readonly PdfTextRun[],
  medianHeight: number,
): [number, number][] {
  if (runs.length === 0) return []
  const minGapMm = Math.max(1.0, medianHeight * 0.7)
  const intervals: [number, number][] = runs
    .map((r): [number, number] => [r.boxMm.minX, r.boxMm.maxX])
    .sort((a, b) => a[0] - b[0])

  const merged: [number, number][] = [intervals[0]!]
  for (let i = 1; i < intervals.length; i++) {
    const [start, end] = intervals[i]!
    const cur = merged[merged.length - 1]!
    if (start - cur[1] < minGapMm) {
      if (end > cur[1]) cur[1] = end
    } else {
      merged.push([start, end])
    }
  }
  return merged
}

/** Finds the band containing `value`, or the nearest band when `value` lies outside or between bands. */
function findBandIndex(value: number, bands: readonly [number, number][]): number {
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < bands.length; i++) {
    const [lo, hi] = bands[i]!
    if (value >= lo && value <= hi) {
      const centerDist = Math.abs(value - (lo + hi) / 2)
      if (
        bestDist > 0 ||
        centerDist < Math.abs(value - (bands[bestIdx]![0] + bands[bestIdx]![1]) / 2)
      ) {
        bestIdx = i
        bestDist = 0
      }
    } else if (bestDist > 0) {
      const dist = value < lo ? lo - value : value - hi
      if (dist < bestDist) {
        bestIdx = i
        bestDist = dist
      }
    }
  }
  return bestIdx
}

/**
 * Extracts a structured table/schedule from `runs` inside `regionMm`.
 * When `lines` provides horizontal or vertical ruling lines spanning at least 40% of `regionMm`,
 * those separators define the row/column grid; otherwise rows are clustered by Y overlap / baseline
 * tolerance and columns by X projection gaps.
 */
export function extractOcrTable(
  runs: readonly PdfTextRun[],
  regionMm: PdfBox,
  lines?: readonly DrawingLine[],
): OcrTable {
  const regionRuns = runs.filter(
    (run) => run.text.trim().length > 0 && boxContains(regionMm, boxCenter(run.boxMm)),
  )
  if (regionRuns.length === 0) {
    return { headers: [], rows: [], columnBoundsMm: [], rowBoundsMm: [] }
  }

  const medianHeight = median(
    regionRuns.map((r) => Math.max(0.5, boxHeight(r.boxMm))),
    3,
  )
  const centers = regionRuns.map((r) => boxCenter(r.boxMm))
  const centersX = centers.map((p) => p.x)
  const centersY = centers.map((p) => p.y)

  const ruled =
    lines && lines.length > 0
      ? detectRuledBands(lines, regionMm, centersX, centersY, medianHeight)
      : { rowBounds: null, colBounds: null }

  const rowBounds: [number, number][] =
    ruled.rowBounds ??
    groupRunsIntoLines(regionRuns).map((cluster): [number, number] => [cluster.minY, cluster.maxY])

  const colBounds: [number, number][] =
    ruled.colBounds ?? clusterColumnsByProjection(regionRuns, medianHeight)

  const grid: PdfTextRun[][][] = Array.from({ length: rowBounds.length }, () =>
    Array.from({ length: colBounds.length }, () => []),
  )

  for (let i = 0; i < regionRuns.length; i++) {
    const run = regionRuns[i]!
    const center = centers[i]!
    const r = findBandIndex(center.y, rowBounds)
    const c = findBandIndex(center.x, colBounds)
    grid[r]![c]!.push(run)
  }

  const cellRows: string[][] = grid.map((row) =>
    row.map((cellRuns) =>
      cellRuns.length === 0 ? '' : formatRunsReadingOrder(cellRuns, ' ').text,
    ),
  )

  const headerIdx = cellRows.findIndex((row) => row.some((cell) => cell.length > 0))
  if (headerIdx === -1) {
    return { headers: [], rows: [], columnBoundsMm: [], rowBoundsMm: [] }
  }

  return {
    headers: cellRows[headerIdx]!,
    rows: cellRows.slice(headerIdx + 1),
    columnBoundsMm: colBounds,
    rowBoundsMm: rowBounds.slice(headerIdx),
  }
}

function escapeCsvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Formats an `OcrTable` as RFC-4180 CSV (CRLF line endings; quotes fields with `,`, `"`, or newlines). */
export function ocrTableToCsv(table: OcrTable): string {
  if (table.headers.length === 0 && table.rows.length === 0) return ''
  const allRows: readonly (readonly string[])[] =
    table.headers.length > 0 ? [table.headers, ...table.rows] : table.rows
  return allRows.map((row) => row.map(escapeCsvField).join(',')).join('\r\n')
}

function escapeTsvField(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ')
}

/** Formats an `OcrTable` as tab-separated text for pasting into Excel or Google Sheets. */
export function ocrTableToTsv(table: OcrTable): string {
  if (table.headers.length === 0 && table.rows.length === 0) return ''
  const allRows: readonly (readonly string[])[] =
    table.headers.length > 0 ? [table.headers, ...table.rows] : table.rows
  return allRows.map((row) => row.map(escapeTsvField).join('\t')).join('\n')
}

/**
 * Converts `table.rows` into records keyed by `table.headers` for Markups List custom columns,
 * generating `Column N` (1-based) for blank headers and disambiguating duplicate header names.
 */
export function ocrTableToCustomColumnRows(table: OcrTable): Record<string, string>[] {
  if (table.rows.length === 0) return []
  const maxCols = Math.max(table.headers.length, ...table.rows.map((row) => row.length))
  const seen = new Map<string, number>()
  const keys: string[] = []
  for (let i = 0; i < maxCols; i++) {
    const raw = (table.headers[i] ?? '').trim()
    const base = raw.length > 0 ? raw : `Column ${i + 1}`
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    keys.push(count === 1 ? base : `${base} (${count})`)
  }

  return table.rows.map((row) => {
    const record: Record<string, string> = {}
    for (let i = 0; i < keys.length; i++) {
      record[keys[i]!] = row[i] ?? ''
    }
    return record
  })
}
