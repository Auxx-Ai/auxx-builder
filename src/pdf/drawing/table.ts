/**
 * Tables on a sheet as rows and columns (improvement plan IM-6): column schedules, door schedules,
 * level and floor elevation lists. Pure: takes the page's text runs and straight lines
 * (`frame.ts`), page mm on the unrotated page.
 *
 * - **Ruled tables**: horizontal and vertical lines that cross each other form a lattice; its rule
 *   positions are the row and column boundaries, and the text in each cell is joined in reading
 *   order. A ruled row whose cells all hold the same few aligned lines is split into those rows
 *   (schedules ruled every few rows); a header whose cells hold different numbers of lines stays
 *   one row. Without a region, every lattice with text in at least two rows and two columns is a
 *   table (the sheet border and title block, which hold the page, are not).
 * - **Unruled tables** (a region): rows from the text baselines, columns from the gaps the rows
 *   with several cells share. Without a region, only under a title naming a schedule ("CONCRETE
 *   COLUMN SCHEDULE"), outside the ruled tables: the block of rows under it (`unruledSchedules`).
 * - **Turned text**: a table whose text is turned on the page (a sheet drawn turned, as Block 6's)
 *   is read in its text's frame, so its rows are the rows as drawn; boxes stay page mm.
 */
import { dot } from '../../geometry/vec2'
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'
import { type PdfTextLine, textLines } from '../jobs/text-lines'
import {
  boxCenter,
  boxContains,
  boxHeight,
  boxOfCorners,
  boxWidth,
  cleanText,
  type DrawingLine,
  type DrawingRotation,
  padBox,
  quarterTurnOf,
  rotationAxes,
  runDirection,
  runHeight,
  unionBox,
} from './frame'
import { parseElevationText } from './drawn-lengths'
import { dominantRotation } from './views'

export interface TableCell {
  row: number
  column: number
  text: string
  boxMm: PdfBox
}

export interface DrawingTable {
  /** A first row holding one text only ("STUD RAIL SCHEDULE"), taken out of `rows`; or null. */
  title: string | null
  boxMm: PdfBox
  /** Read from ruling lines, or from text alignment alone. */
  ruled: boolean
  rows: string[][]
  /** The cells with text, with their boxes (the text's, page mm). */
  cells: TableCell[]
  confidence: 'high' | 'medium' | 'low'
}

export interface TableInput {
  runs: readonly PdfTextRun[]
  lines: readonly DrawingLine[]
  widthMm: number
  heightMm: number
  /** Areas never read as tables (the title block). */
  excludeMm?: readonly PdfBox[]
}

/** Tuning, mm unless said otherwise. */
export const TABLE_SEARCH = {
  /** Lines this close to level or plumb count as rules. */
  axisTolerance: 0.2,
  /** Rules shorter than this are ticks, not rules. */
  minRule: 2,
  /** Rules this close across are one rule; pieces this close along join. */
  sameRule: 0.4,
  joinGap: 0.6,
  /** A crossing may miss by this much. */
  crossTolerance: 0.8,
  /** A lattice covering more than this share of the page is the sheet's frame. */
  maxPageShare: 0.5,
  /** Found without a region, a table has at least this many rows and cells with text… */
  minRows: 3,
  minCells: 6,
  /** …at least this share of its cells filled, and at most this share of its text across a rule. */
  minFilled: 0.15,
  maxCrossing: 0.15,
  /** …and at most this share of its cells holding several labels side by side. */
  maxCrowded: 0.15,
  /** …and at least this share of its rows of the usual height. */
  minRegularRows: 0.5,
} as const

interface Rule {
  /** y of a horizontal rule, x of a vertical one. */
  at: number
  from: number
  to: number
}

/** The level and plumb lines of `lines` inside `region`, clipped to it and joined where collinear. */
function rulesOf(
  lines: readonly DrawingLine[],
  region: PdfBox | null,
): { horizontal: Rule[]; vertical: Rule[] } {
  const horizontal: Rule[] = []
  const vertical: Rule[] = []
  for (const { a, b } of lines) {
    const dx = Math.abs(b.x - a.x)
    const dy = Math.abs(b.y - a.y)
    if (dy <= TABLE_SEARCH.axisTolerance && dx >= TABLE_SEARCH.minRule) {
      const rule = clip((a.y + b.y) / 2, Math.min(a.x, b.x), Math.max(a.x, b.x), region, 'h')
      if (rule) horizontal.push(rule)
    } else if (dx <= TABLE_SEARCH.axisTolerance && dy >= TABLE_SEARCH.minRule) {
      const rule = clip((a.x + b.x) / 2, Math.min(a.y, b.y), Math.max(a.y, b.y), region, 'v')
      if (rule) vertical.push(rule)
    }
  }
  return { horizontal: joinRules(horizontal), vertical: joinRules(vertical) }
}

function clip(at: number, from: number, to: number, region: PdfBox | null, axis: 'h' | 'v') {
  if (!region) return { at, from, to }
  const [lo, hi, atLo, atHi] =
    axis === 'h'
      ? [region.minX, region.maxX, region.minY, region.maxY]
      : [region.minY, region.maxY, region.minX, region.maxX]
  if (at < atLo || at > atHi) return null
  const clipped = { at, from: Math.max(from, lo), to: Math.min(to, hi) }
  return clipped.to - clipped.from >= TABLE_SEARCH.minRule ? clipped : null
}

function joinRules(rules: Rule[]): Rule[] {
  rules.sort((p, q) => p.at - q.at || p.from - q.from)
  const out: Rule[] = []
  for (const rule of rules) {
    const same = out.filter((kept) => Math.abs(kept.at - rule.at) <= TABLE_SEARCH.sameRule)
    const touching = same.find(
      (kept) =>
        rule.from <= kept.to + TABLE_SEARCH.joinGap && rule.to >= kept.from - TABLE_SEARCH.joinGap,
    )
    if (touching) {
      touching.from = Math.min(touching.from, rule.from)
      touching.to = Math.max(touching.to, rule.to)
    } else out.push({ ...rule })
  }
  return out
}

/** Groups of rules connected by crossings. */
function lattices(horizontal: Rule[], vertical: Rule[]): { h: Rule[]; v: Rule[] }[] {
  const parent = new Int32Array(horizontal.length + vertical.length).map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const t = TABLE_SEARCH.crossTolerance
  const byY = horizontal
    .map((rule, index) => ({ rule, index }))
    .sort((p, q) => p.rule.at - q.rule.at)
  const ys = byY.map((item) => item.rule.at)
  vertical.forEach((v, vi) => {
    let lo = lowerBound(ys, v.from - t)
    for (; lo < byY.length && byY[lo].rule.at <= v.to + t; lo++) {
      const h = byY[lo].rule
      if (v.at >= h.from - t && v.at <= h.to + t)
        parent[find(horizontal.length + vi)] = find(byY[lo].index)
    }
  })
  const groups = new Map<number, { h: Rule[]; v: Rule[] }>()
  const group = (i: number) => {
    const root = find(i)
    let found = groups.get(root)
    if (!found) groups.set(root, (found = { h: [], v: [] }))
    return found
  }
  horizontal.forEach((rule, i) => group(i).h.push(rule))
  vertical.forEach((rule, i) => group(horizontal.length + i).v.push(rule))
  return [...groups.values()].filter((item) => item.h.length >= 2 && item.v.length >= 2)
}

function lowerBound(values: readonly number[], value: number): number {
  let lo = 0
  let hi = values.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (values[mid] < value) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The positions of `rules` (those closer than `sameRule` as one) whose pieces cover at least half of `extent`. */
function longPositions(rules: readonly Rule[], extent: number): number[] {
  const sorted = [...rules].sort((p, q) => p.at - q.at)
  const out: number[] = []
  let group: Rule[] = []
  const flush = () => {
    if (!group.length) return
    const pieces = [...group].sort((p, q) => p.from - q.from)
    let covered = 0
    let reach = Number.NEGATIVE_INFINITY
    for (const piece of pieces) {
      if (piece.to <= reach) continue
      covered += piece.to - Math.max(piece.from, reach)
      reach = piece.to
    }
    if (covered >= 0.5 * extent) out.push(group[0].at)
    group = []
  }
  for (const rule of sorted) {
    if (group.length && rule.at - group[group.length - 1].at > TABLE_SEARCH.sameRule) flush()
    group.push(rule)
  }
  flush()
  return out
}

const cellText = (lines: readonly PdfTextLine[]) =>
  cleanText(lines.map((line) => line.text).join(' '))

/** The table a lattice holds, or null when its text fills fewer than two rows or columns. */
function ruledTable(
  lattice: { h: Rule[]; v: Rule[] },
  runs: readonly PdfTextRun[],
  region?: PdfBox,
): DrawingTable | null {
  // Rule positions covering half the table or more bound rows and columns (pieces of one rule
  // add up); shorter ones only split a header.
  const width = Math.max(...lattice.v.map((r) => r.at)) - Math.min(...lattice.v.map((r) => r.at))
  const height = Math.max(...lattice.h.map((r) => r.at)) - Math.min(...lattice.h.map((r) => r.at))
  const ys = longPositions(lattice.h, width).reverse()
  const xs = longPositions(lattice.v, height)
  if (ys.length < 2 || xs.length < 2) return null
  // In a region, its edges close a table whose outer rules are missing (or lie outside it).
  if (region) {
    if (region.minX < xs[0] - 1) xs.unshift(region.minX)
    if (region.maxX > xs[xs.length - 1] + 1) xs.push(region.maxX)
    if (region.maxY > ys[0] + 1) ys.unshift(region.maxY)
    if (region.minY < ys[ys.length - 1] - 1) ys.push(region.minY)
  }
  const box = { minX: xs[0], minY: ys[ys.length - 1], maxX: xs[xs.length - 1], maxY: ys[0] }
  const inside = runs.filter((run) => run.text.trim() && boxContains(box, boxCenter(run.boxMm)))
  if (inside.length < 2) return null
  const bands = new Map<number, Map<number, PdfTextRun[]>>()
  for (const run of inside) {
    const c = boxCenter(run.boxMm)
    const row = ys.findIndex((y, i) => i > 0 && c.y >= y) - 1
    const column = xs.findIndex((x, i) => i > 0 && c.x <= x) - 1
    if (row < 0 || column < 0) continue
    let cells = bands.get(row)
    if (!cells) bands.set(row, (cells = new Map()))
    const list = cells.get(column)
    if (list) list.push(run)
    else cells.set(column, [run])
  }
  const grid: GridRow[] = []
  for (const row of [...bands.keys()].sort((a, b) => a - b)) {
    // A band no inner rule crosses is one cell across the table (a title row).
    const middle = (ys[row] + ys[row + 1]) / 2
    const crossed = lattice.v.some(
      (rule) =>
        rule.at > xs[0] + 1 &&
        rule.at < xs[xs.length - 1] - 1 &&
        rule.from < middle &&
        rule.to > middle,
    )
    if (!crossed) {
      grid.push({
        cells: new Map([[0, textLines([...bands.get(row)!.values()].flat())]]),
        spanning: true,
      })
      continue
    }
    const cells = new Map([...bands.get(row)!].map(([column, list]) => [column, textLines(list)]))
    grid.push(...splitRow(cells))
  }
  return tableOf(grid, true)
}

/**
 * A ruled row whose cells hold the same aligned lines, split into one row per line; otherwise the
 * row as it is (a header with cells of one to four lines).
 */
function splitRow(cells: Map<number, PdfTextLine[]>): GridRow[] {
  const all = [...cells.values()].flat()
  const height = Math.max(...all.map((line) => runHeight(line)), 1e-6)
  const baselines: number[] = []
  for (const y of all.map((line) => line.startMm.y).sort((a, b) => b - a))
    if (!baselines.length || baselines[baselines.length - 1] - y > 0.5 * height) baselines.push(y)
  if (baselines.length < 2) return [{ cells }]
  const level = (line: PdfTextLine) =>
    baselines.findIndex((y) => Math.abs(line.startMm.y - y) <= 0.5 * height)
  const full = [...cells.values()].filter(
    (lines) => new Set(lines.map(level)).size === baselines.length,
  ).length
  if (cells.size < 2 || full < 0.6 * cells.size) return [{ cells }]
  return baselines.map((_, index) => ({
    cells: new Map(
      [...cells].map(([column, lines]) => [column, lines.filter((line) => level(line) === index)]),
    ),
  }))
}

/** A row of a table being read: its cells' lines by column; `spanning` for one cell across. */
interface GridRow {
  cells: Map<number, PdfTextLine[]>
  spanning?: boolean
}

function tableOf(grid: readonly GridRow[], ruled: boolean): DrawingTable | null {
  // Columns with no text anywhere are dropped.
  const used = [
    ...new Set(grid.flatMap((row) => [...row.cells].filter(([, l]) => l.length).map(([c]) => c))),
  ].sort((a, b) => a - b)
  const rows: string[][] = []
  let cells: TableCell[] = []
  let firstSpans = false
  for (const row of grid) {
    const texts = used.map((column) => cellText(row.cells.get(column) ?? []))
    if (!texts.some(Boolean)) continue
    const index = rows.length
    if (index === 0) firstSpans = !!row.spanning
    rows.push(texts)
    used.forEach((column, c) => {
      const lines = row.cells.get(column) ?? []
      if (!lines.length) return
      cells.push({
        row: index,
        column: c,
        text: texts[c],
        boxMm: unionBox(lines.map((line) => line.boxMm))!,
      })
    })
  }
  if (rows.length < 2 || used.length < 2) return null
  const boxMm = unionBox(cells.map((cell) => cell.boxMm))!
  let title: string | null = null
  const single = rows[0]?.filter(Boolean).length === 1
  if (rows.length >= 3 && single && (firstSpans || used.length >= 3)) {
    title = rows[0].find(Boolean)!
    rows.shift()
    cells = cells.filter((cell) => cell.row > 0).map((cell) => ({ ...cell, row: cell.row - 1 }))
  }
  return {
    title,
    boxMm,
    ruled,
    rows,
    cells,
    confidence: ruled ? 'high' : 'medium',
  }
}

/**
 * Text lines cut where their runs stand further apart than a word space (`LEVEL 10` and `101' - 0"`
 * are two cells, though close enough to read as one line).
 */
function phrases(runs: readonly PdfTextRun[]): PdfTextLine[] {
  const out: PdfTextLine[] = []
  for (const line of textLines(runs)) {
    const members = line.spans.map((span) => runs[span.run])
    const along = runDirection(line)
    const gapLimit = 0.6 * runHeight(line)
    let group: PdfTextRun[] = []
    members.forEach((run, i) => {
      const prev = members[i - 1]
      if (prev && dot(run.startMm, along) - dot(prev.endMm, along) > gapLimit) {
        out.push(...textLines(group))
        group = []
      }
      group.push(run)
    })
    out.push(...textLines(group))
  }
  return out
}

/** The text of `region` as a table from the alignment of its text alone. */
function unruledTable(runs: readonly PdfTextRun[]): DrawingTable | null {
  const lines = phrases(runs.filter((run) => run.text.trim())).filter((line) =>
    cleanText(line.text),
  )
  if (lines.length < 2) return null
  const { along, up } = rotationAxes(dominantRotation(runs))
  const items = lines.map((line) => ({
    line,
    from: dot(line.startMm, along),
    to: dot(line.endMm, along),
    across: dot(line.startMm, up),
    height: Math.max(runHeight(line), 1e-6),
  }))
  items.sort((a, b) => b.across - a.across)
  const rows: (typeof items)[] = []
  for (const item of items) {
    const row = rows[rows.length - 1]
    if (row && row[0].across - item.across <= 0.5 * row[0].height) row.push(item)
    else rows.push([item])
  }
  // Column bands: the extents of the cells of rows with several, merged where they overlap.
  const spans = rows
    .filter((row) => row.length >= 2)
    .flat()
    .map((item) => ({ from: item.from, to: item.to, pad: 0.3 * item.height }))
    .sort((a, b) => a.from - b.from)
  const bands: { from: number; to: number }[] = []
  for (const span of spans) {
    const last = bands[bands.length - 1]
    if (last && span.from <= last.to + span.pad) last.to = Math.max(last.to, span.to)
    else bands.push({ from: span.from, to: span.to })
  }
  if (bands.length < 2) return null
  const bandOf = (item: (typeof items)[number]) => {
    let best = 0
    let bestScore = Number.NEGATIVE_INFINITY
    bands.forEach((band, index) => {
      const overlap = Math.min(band.to, item.to) - Math.max(band.from, item.from)
      if (overlap > bestScore) {
        best = index
        bestScore = overlap
      }
    })
    return best
  }
  const grid = rows.map((row) => {
    const cells = new Map<number, PdfTextLine[]>()
    for (const item of [...row].sort((a, b) => a.from - b.from)) {
      const band = bandOf(item)
      const list = cells.get(band)
      if (list) list.push(item.line)
      else cells.set(band, [item.line])
    }
    return { cells }
  })
  return tableOf(grid, false)
}

/**
 * The table in `regionMm`: ruled when its lines form a lattice with text in it (the largest one),
 * otherwise from the alignment of its text. Null when the region holds no table.
 */
export function readTable(input: TableInput, regionMm: PdfBox): DrawingTable | null {
  const runs = input.runs.filter((run) => boxContains(regionMm, boxCenter(run.boxMm)))
  const { horizontal, vertical } = rulesOf(input.lines, regionMm)
  const found = lattices(horizontal, vertical)
  const ruled = found
    .map((lattice) => ruledTable(lattice, runs, regionMm))
    .filter((table): table is DrawingTable => !!table)
    .sort((a, b) => b.cells.length - a.cells.length)[0]
  return ruled ?? unruledTable(runs)
}

/** A label boxed in a tag stack (`C-A`, `SF-2A`). */
const STACK_LABEL = /^(?=.*[\d-])[A-Z]{1,3}-?[A-Z\d]{1,3}[A-Z]?$/i

/**
 * Whether one column's cells read as stacked tag boxes, not a table (RY7): each a label (`C-A`,
 * `F8`) or an elevation in feet and inches (`199'-6"`), with at least one of each.
 */
export function tagStackCells(texts: readonly string[]): boolean {
  const cells = texts.map((text) => cleanText(text)).filter(Boolean)
  const elevation = (text: string) => /\d\s*'/.test(text) && parseElevationText(text) !== null
  const elevations = cells.filter(elevation).length
  const labels = cells.filter((text) => STACK_LABEL.test(text)).length
  return elevations > 0 && labels > 0 && elevations + labels === cells.length
}

/**
 * Whether a lattice found without a region is a table and not a drawing (a plan's grid and
 * tendons, a detail's dimension lines): enough rows and filled cells, and text that keeps inside
 * its cells.
 */
function looksLikeTable(
  table: DrawingTable,
  lattice: { h: Rule[]; v: Rule[] },
  runs: readonly PdfTextRun[],
): boolean {
  const columns = table.rows[0]?.length ?? 0
  if (table.rows.length < TABLE_SEARCH.minRows || table.cells.length < TABLE_SEARCH.minCells)
    return false
  if (columns === 1 && tagStackCells(table.cells.map((cell) => cell.text))) return false
  if (table.cells.length < TABLE_SEARCH.minFilled * table.rows.length * columns) return false
  const inside = runs.filter(
    (run) => run.text.trim() && boxContains(table.boxMm, boxCenter(run.boxMm)),
  )
  const crossing = inside.filter((run) =>
    lattice.v.some(
      (rule) =>
        rule.at > run.boxMm.minX + 0.5 &&
        rule.at < run.boxMm.maxX - 0.5 &&
        rule.from < run.boxMm.maxY &&
        rule.to > run.boxMm.minY,
    ),
  ).length
  if (crossing > TABLE_SEARCH.maxCrossing * inside.length) return false
  // A drawing's cells hold scattered labels (a plan's dimensions); a table's one entry each.
  const crowded = table.cells.filter((cell) => {
    const lines = textLines(inside.filter((run) => boxContains(cell.boxMm, boxCenter(run.boxMm))))
    const baselines = new Set(lines.map((line) => Math.round(line.startMm.y)))
    return lines.length > baselines.size + 1 || lines.length > 4
  }).length
  if (crowded > TABLE_SEARCH.maxCrowded * table.cells.length) return false
  // A table's rows mostly share one height; a plan's grid bays do not.
  const width = Math.max(...lattice.v.map((r) => r.at)) - Math.min(...lattice.v.map((r) => r.at))
  const ys = longPositions(lattice.h, width)
  const heights = ys.slice(1).map((y, i) => y - ys[i])
  const typical = [...heights].sort((a, b) => a - b)[Math.floor(heights.length / 2)] ?? 0
  const regular = heights.filter((h) => Math.abs(h - typical) <= 0.1 * typical).length
  return regular >= TABLE_SEARCH.minRegularRows * heights.length
}

/** Every ruled table on the page, top to bottom then left to right. */
/**
 * The title written just above a table's frame ("DOOR SCHEDULE" over its ruled box, as schedules
 * are drawn): the nearest line of upright text whose bottom lies within twice its height (at least
 * 4 mm) above the box and whose middle lies over it, its runs joined; null when none.
 */
export function titleAbove(box: PdfBox, runs: readonly PdfTextRun[]): string | null {
  const candidates = runs.filter((run) => {
    if (!run.text.trim()) return false
    const height = runHeight(run)
    if (!(height > 0) || Math.abs(run.endMm.y - run.startMm.y) > 0.1 * height + 0.01) return false
    if (run.upMm.y <= 0) return false
    const gap = run.boxMm.minY - box.maxY
    const middle = (run.boxMm.minX + run.boxMm.maxX) / 2
    return gap >= -0.2 && gap <= Math.max(2 * height, 4) && middle >= box.minX && middle <= box.maxX
  })
  if (!candidates.length) return null
  const lowest = Math.min(...candidates.map((run) => run.boxMm.minY))
  const line = candidates
    .filter((run) => Math.abs(run.boxMm.minY - lowest) <= 0.3 * runHeight(run) + 0.2)
    .sort((a, b) => a.boxMm.minX - b.boxMm.minX)
  const text = cleanText(line.map((run) => run.text).join(' '))
  return /[A-Z]/i.test(text) && text.length <= 80 ? text : null
}

export function findTables(input: TableInput): DrawingTable[] {
  const pageArea = input.widthMm * input.heightMm
  const { horizontal, vertical } = rulesOf(input.lines, null)
  const tables: DrawingTable[] = []
  // The page's runs in the frame of text turned each quarter turn, made once when needed.
  const framed = new Map<DrawingRotation, PdfTextRun[]>()
  const runsIn = (rotation: DrawingRotation) => {
    let runs = framed.get(rotation)
    if (!runs) framed.set(rotation, (runs = input.runs.map((run) => runToFrame(run, rotation))))
    return runs
  }
  for (const lattice of lattices(horizontal, vertical)) {
    if (lattice.h.length < 3) continue
    const box = {
      minX: Math.min(...lattice.v.map((rule) => rule.at)),
      maxX: Math.max(...lattice.v.map((rule) => rule.at)),
      minY: Math.min(...lattice.h.map((rule) => rule.at)),
      maxY: Math.max(...lattice.h.map((rule) => rule.at)),
    }
    if (boxWidth(box) * boxHeight(box) > TABLE_SEARCH.maxPageShare * pageArea) continue
    if (input.excludeMm?.some((area) => boxContains(area, boxCenter(box)))) continue
    // A table of turned text (a sheet drawn turned on its page) is read in its text's frame.
    const rotation = dominantRotation(
      input.runs.filter((run) => run.text.trim() && boxContains(box, boxCenter(run.boxMm))),
    )
    const runs = rotation ? runsIn(rotation) : input.runs
    const frame = rotation ? latticeToFrame(lattice, rotation) : lattice
    const table = ruledTable(frame, runs)
    if (!table || !looksLikeTable(table, frame, runs)) continue
    const titled = table.title ? table : { ...table, title: titleAbove(table.boxMm, runs) }
    tables.push(rotation ? tableFromFrame(titled, rotation) : titled)
  }
  tables.push(...unruledSchedules(input, tables, runsIn))
  return tables.sort((a, b) =>
    Math.abs(a.boxMm.maxY - b.boxMm.maxY) > 5
      ? b.boxMm.maxY - a.boxMm.maxY
      : a.boxMm.minX - b.boxMm.minX,
  )
}

// ── Text turned on the page ──────────────────────────────────────────────────────────────────

/** A point (or vector) of the page in the frame of text turned `rotation`: along it +x, up +y. */
function toFrame(p: PdfPoint, rotation: DrawingRotation): PdfPoint {
  const { along, up } = rotationAxes(rotation)
  return { x: dot(p, along), y: dot(p, up) }
}

/** A point of the frame of text turned `rotation` back on the page. */
function fromFrame(p: PdfPoint, rotation: DrawingRotation): PdfPoint {
  const { along, up } = rotationAxes(rotation)
  return { x: along.x * p.x + up.x * p.y, y: along.y * p.x + up.y * p.y }
}

const boxToFrame = (box: PdfBox, rotation: DrawingRotation) =>
  boxOfCorners(
    toFrame({ x: box.minX, y: box.minY }, rotation),
    toFrame({ x: box.maxX, y: box.maxY }, rotation),
  )
const boxFromFrame = (box: PdfBox, rotation: DrawingRotation) =>
  boxOfCorners(
    fromFrame({ x: box.minX, y: box.minY }, rotation),
    fromFrame({ x: box.maxX, y: box.maxY }, rotation),
  )

const runToFrame = (run: PdfTextRun, rotation: DrawingRotation): PdfTextRun => ({
  ...run,
  startMm: toFrame(run.startMm, rotation),
  endMm: toFrame(run.endMm, rotation),
  upMm: toFrame(run.upMm, rotation),
  boxMm: boxToFrame(run.boxMm, rotation),
})

/** A lattice's rules in the frame of text turned `rotation` (a quarter turn swaps them). */
function latticeToFrame(
  lattice: { h: Rule[]; v: Rule[] },
  rotation: DrawingRotation,
): { h: Rule[]; v: Rule[] } {
  const out: { h: Rule[]; v: Rule[] } = { h: [], v: [] }
  const add = (a: PdfPoint, b: PdfPoint) => {
    const p = toFrame(a, rotation)
    const q = toFrame(b, rotation)
    if (Math.abs(p.y - q.y) < Math.abs(p.x - q.x))
      out.h.push({ at: p.y, from: Math.min(p.x, q.x), to: Math.max(p.x, q.x) })
    else out.v.push({ at: p.x, from: Math.min(p.y, q.y), to: Math.max(p.y, q.y) })
  }
  for (const rule of lattice.h) add({ x: rule.from, y: rule.at }, { x: rule.to, y: rule.at })
  for (const rule of lattice.v) add({ x: rule.at, y: rule.from }, { x: rule.at, y: rule.to })
  return out
}

/** A table read in a turned text's frame, its boxes back on the page. */
const tableFromFrame = (table: DrawingTable, rotation: DrawingRotation): DrawingTable => ({
  ...table,
  boxMm: boxFromFrame(table.boxMm, rotation),
  cells: table.cells.map((cell) => ({ ...cell, boxMm: boxFromFrame(cell.boxMm, rotation) })),
})

// ── Schedules without rules ──────────────────────────────────────────────────────────────────

/**
 * A schedule's title on its own line: words naming it ("CONCRETE COLUMN SCHEDULE", "DOOR SCHEDULE
 * - LEVEL 1"), not a note pointing at one ("SEE \"COLUMN SCHEDULE\" FOR SIZES").
 */
const SCHEDULE_TITLE = /^[A-Z0-9 &/().,'#-]{0,60}\bSCHEDULE\b[A-Z0-9 &/().,'#-]{0,40}$/
const NOT_A_TITLE = /^(AND|OR|&)\b|\b(SEE|REFER|PER|FOR|AS|WITH|ON|IN)\b|\b(AT|OF|TO|THE)$|["“”]/

/** Tuning of `unruledSchedules`, in text heights. */
export const UNRULED_SCHEDULE = {
  /** The first row lies at most this far under the title… */
  titleGap: 4,
  /**
   * …its cells at most this far apart along the row (or three times the row's usual gap); the rows
   * at most this far apart.
   */
  cellGap: 8,
  rowGap: 5,
  /** A schedule has at least this many rows, columns and cells with text. */
  minRows: 3,
  minColumns: 3,
  minCells: 8,
} as const

/**
 * Schedules drawn without rules (Block 6's column schedule is text only, on a sheet turned on its
 * page): under a title naming a schedule, outside the ruled tables found, in the title's frame: the
 * row nearest under the title and overlapping it, as far along as its cells stand close (and not
 * under another title beside it); then the rows under it while they follow closely. The text of
 * that block is read as a table from its alignment (`unruledTable`), unless rules cross it (a ruled
 * table the lattice reading left out is not read from its text).
 */
function unruledSchedules(
  input: TableInput,
  ruled: readonly DrawingTable[],
  runsIn: (rotation: DrawingRotation) => PdfTextRun[],
): DrawingTable[] {
  const free = (run: PdfTextRun) => {
    if (!run.text.trim()) return false
    const at = boxCenter(run.boxMm)
    return (
      !input.excludeMm?.some((area) => boxContains(area, at)) &&
      !ruled.some((table) => boxContains(padBox(table.boxMm, 2), at))
    )
  }
  // The free runs' indexes in the page's runs (a line's spans index the free runs).
  const freeIndexes = input.runs.flatMap((run, index) => (free(run) ? [index] : []))
  const titled = textLines(freeIndexes.map((index) => input.runs[index]))
    .filter((line) => {
      const text = cleanText(line.text)
      return SCHEDULE_TITLE.test(text) && !NOT_A_TITLE.test(text)
    })
    .map((line) => ({ line, runs: new Set(line.spans.map((span) => freeIndexes[span.run])) }))
  const out: DrawingTable[] = []
  const used = new Set<number>()
  for (const { line: title, runs: titleRuns } of titled) {
    const rotation = quarterTurnOf(runDirection(title))
    const page = runsIn(rotation)
    const runs = page
      .map((run, index) => ({ run, index }))
      .filter(
        ({ run, index }) =>
          !used.has(index) &&
          free(input.runs[index]) &&
          quarterTurnOf(runDirection(run)) === 0 &&
          !titleRuns.has(index),
      )
    const head = boxToFrame(title.boxMm, rotation)
    // The other titles in this frame: a schedule beside this one ends this one's rows.
    const beside = titled
      .filter((other) => other.line !== title)
      .filter((other) => quarterTurnOf(runDirection(other.line)) === rotation)
      .map((other) => boxToFrame(other.line.boxMm, rotation))
    const table = scheduleUnder(head, runHeight(title), runs, beside)
    if (!table) continue
    const found = tableFromFrame({ ...table.table, title: cleanText(title.text) }, rotation)
    // Ruled after all (rules the lattice reading did not take): left to the ruled reading.
    const rules = rulesOf(input.lines, padBox(found.boxMm, -1))
    if (rules.horizontal.length >= 3 && rules.vertical.length >= 2) continue
    for (const index of table.members) used.add(index)
    out.push(found)
  }
  return out
}

/** The schedule under a title box (`unruledSchedules`), upright: its table and the runs it took. */
function scheduleUnder(
  title: PdfBox,
  titleHeight: number,
  runs: readonly { run: PdfTextRun; index: number }[],
  beside: readonly PdfBox[] = [],
): { table: DrawingTable; members: number[] } | null {
  const cells = runs
    .filter(({ run }) => run.boxMm.maxY < title.minY)
    .map((item) => ({ ...item, height: Math.max(runHeight(item.run), 1e-6) }))
  // The first row: the nearest cell under the title overlapping it, and its row's neighbours.
  const under = cells.filter(
    ({ run }) =>
      run.boxMm.maxX >= title.minX &&
      run.boxMm.minX <= title.maxX &&
      title.minY - run.boxMm.maxY <= UNRULED_SCHEDULE.titleGap * titleHeight,
  )
  if (!under.length) return null
  const seed = under.reduce((a, b) => (b.run.startMm.y > a.run.startMm.y ? b : a))
  const height = seed.height
  const onRow = (y: number) => (item: (typeof cells)[number]) =>
    Math.abs(item.run.startMm.y - y) <= 0.5 * height
  const first = cells
    .filter(onRow(seed.run.startMm.y))
    .sort((a, b) => a.run.boxMm.minX - b.run.boxMm.minX)
  let lo = first.indexOf(seed)
  let hi = lo
  // Cells stand apart by about one column's width: the row's usual gap, three times over.
  const gaps = first
    .slice(1)
    .map((item, i) => item.run.boxMm.minX - first[i].run.boxMm.maxX)
    .sort((a, b) => a - b)
  const usual = gaps[Math.floor(gaps.length / 2)] ?? 0
  const gap = Math.max(UNRULED_SCHEDULE.cellGap * height, 3 * usual)
  // A cell under another title at this one's height is that schedule's.
  const level = (box: PdfBox) => Math.abs(box.minY - title.minY) <= 3 * titleHeight
  const another = (item: (typeof cells)[number]) =>
    beside.some(
      (box) => level(box) && item.run.boxMm.maxX >= box.minX && item.run.boxMm.minX <= box.maxX,
    )
  const joins = (a: (typeof cells)[number], b: (typeof cells)[number]) =>
    b.run.boxMm.minX - a.run.boxMm.maxX <= gap
  while (lo > 0 && joins(first[lo - 1], first[lo]) && !another(first[lo - 1])) lo--
  while (hi < first.length - 1 && joins(first[hi], first[hi + 1]) && !another(first[hi + 1])) hi++
  const from = first[lo].run.boxMm.minX - 2 * height
  const to = first[hi].run.boxMm.maxX + 2 * height
  // The rows under it, while they follow closely.
  const within = cells
    .filter(({ run }) => {
      const x = (run.boxMm.minX + run.boxMm.maxX) / 2
      return x >= from && x <= to && run.startMm.y <= seed.run.startMm.y + 0.5 * height
    })
    .sort((a, b) => b.run.startMm.y - a.run.startMm.y)
  const members: typeof cells = []
  let last = seed.run.startMm.y
  for (const item of within) {
    if (last - item.run.startMm.y > UNRULED_SCHEDULE.rowGap * height) break
    members.push(item)
    last = Math.min(last, item.run.startMm.y)
  }
  const table = unruledTable(members.map((item) => item.run))
  if (!table) return null
  const columns = table.rows[0]?.length ?? 0
  if (
    table.rows.length < UNRULED_SCHEDULE.minRows ||
    columns < UNRULED_SCHEDULE.minColumns ||
    table.cells.length < UNRULED_SCHEDULE.minCells
  )
    return null
  return { table, members: members.map((item) => item.index) }
}
