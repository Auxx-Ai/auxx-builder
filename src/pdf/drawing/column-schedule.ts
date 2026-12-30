/**
 * A column schedule read as sizes per mark and level range (improvement log IL-48, `read_table {
 * interpret: 'column-schedule' }`). Pure: the rows of a table (`./table.ts`) in, segments out.
 *
 * The layout is the one Revit's concrete column schedules use: a header row of marks (C1 … C12),
 * a level column whose names sit on the boundaries between bands of rows, and an attribute column
 * (SIZE, REINF, TIES, SPLICE) naming each row of a band. Reading it:
 *
 * - **Bands:** each SIZE row is one band. Its top is the level named on or above that row, its
 *   bottom the next level named below it (the last band ends on the bottom name, FDN).
 * - **Sizes:** a size in a band starts a segment from the band's bottom to its top; a blank
 *   continues the size below up through the band (sizes are written only where they change); the
 *   same size in the next band up extends the segment. A mark with nothing at the bottom starts
 *   where its first size is written.
 * - Without an attribute column, every row holding a size in a mark's column is a band.
 * - **Reinforcement**: a REINF row of a band gives the band's bars; a blank continues the bars
 *   below, as sizes do, and a segment ends where its size or its bars change.
 */
import { parseDrawnLength } from './drawn-lengths'

export interface ColumnSegment {
  /** Optional source requested by Inspect; normal schedule outputs remain unchanged. */
  sourceCell?: { row: number; column: number }
  /** The bottom level of the range, as the schedule names it. */
  from: string
  /** The top level of the range. */
  to: string
  /** The size as written ("24"x48""). */
  size: string
  /** Its sides in mm (width first, as written), or a diameter; null when unreadable. */
  widthMm: number | null
  depthMm: number | null
  diameterMm?: number
  /** The bars as written ("(16) #8"), when the schedule has REINF rows and the band names them. */
  reinf?: string
}

export interface ColumnSchedule {
  marks: { mark: string; segments: ColumnSegment[] }[]
  /** The level names in the order the schedule lists them (top first). */
  levels: string[]
  /** The row the marks were read from, and the level and attribute columns (0-based). */
  headerRow: number
  levelColumn: number
  attributeColumn: number | null
}

/** A column mark in a header: C1, PC12, C-3, SC2A. */
const MARK = /^[A-Z]{1,3}-?\d{1,3}[A-Z]?$/
/** A size: 24"x48", 24 x 48, 600x600, 24"Ø, 24" DIA. */
const RECT_SIZE =
  /^\s*(\d+(?:[.\s]\d+(?:\/\d+)?)?\s*(?:"|''|in|mm)?)\s*[xX×]\s*(\d+(?:[.\s]\d+(?:\/\d+)?)?\s*(?:"|''|in|mm)?)\s*$/
const ROUND_SIZE = /^\s*(\d+(?:\.\d+)?\s*(?:"|''|in|mm)?)\s*(?:Ø|ø|DIA\.?|DIAM\.?|ROUND)\s*$/i
const LEVEL_HEADER = /\b(LEVEL|FLOOR|STOR(EY|Y))\b/i
const SIZE_ATTRIBUTE = /^SIZE$/i
const REINF_ATTRIBUTE = /^(REINF\.?|REINFORCING|REINFORCEMENT|VERT\.? (BARS|REINF\.?)|BARS)$/i

const clean = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim()

/** A side as written, in mm (to 0.001): inches when marked or when the other side is, mm for large bare numbers. */
function sideMm(text: string, imperial: boolean): number | null {
  const mm = sideMmRaw(text, imperial)
  return mm === null ? null : Math.round(mm * 1000) / 1000
}

function sideMmRaw(text: string, imperial: boolean): number | null {
  const t = text.replace(/''/g, '"').trim()
  if (/mm$/i.test(t)) return Number(t.replace(/mm$/i, '')) || null
  if (/"|in$/i.test(t)) return parseDrawnLength(t.replace(/in$/i, '"'))
  const value = Number(t)
  if (!Number.isFinite(value) || value <= 0) return null
  return imperial || value < 100 ? value * 25.4 : value
}

/** A size cell read; null when the cell is no size. */
export function parseColumnSize(
  text: string,
): Pick<ColumnSegment, 'widthMm' | 'depthMm' | 'diameterMm'> | null {
  const rect = RECT_SIZE.exec(text)
  if (rect) {
    const imperial = /"|''|in/i.test(text)
    return { widthMm: sideMm(rect[1], imperial), depthMm: sideMm(rect[2], imperial) }
  }
  const round = ROUND_SIZE.exec(text)
  if (round) {
    const d = sideMm(round[1], /"|''|in/i.test(text))
    return { widthMm: d, depthMm: d, ...(d ? { diameterMm: d } : {}) }
  }
  return null
}

/** The schedule read from `rows` (see the module comment), or null when it has no such layout. */
export function readColumnSchedule(
  rows: readonly (readonly string[])[],
  sourceCells = false,
): ColumnSchedule | null {
  const headerRow = rows.findIndex(
    (row) => row.filter((cell) => MARK.test(clean(cell).toUpperCase())).length >= 2,
  )
  if (headerRow < 0) return null
  const header = rows[headerRow]
  const markColumns = header
    .map((cell, column) => ({ mark: clean(cell).toUpperCase(), column }))
    .filter((m) => MARK.test(m.mark))
  const firstMark = Math.min(...markColumns.map((m) => m.column))
  const data = rows.slice(headerRow + 1)
  const before = Array.from({ length: firstMark }, (_, column) => column)
  if (before.length === 0) return null
  const attributeColumn =
    before.find((column) => data.some((row) => SIZE_ATTRIBUTE.test(clean(row[column])))) ?? null
  const candidates = before.filter((column) => column !== attributeColumn)
  const levelColumn =
    candidates.find((column) => LEVEL_HEADER.test(clean(header[column]))) ??
    candidates
      .map((column) => ({ column, filled: data.filter((row) => clean(row[column])).length }))
      .sort((a, b) => b.filled - a.filled)[0]?.column
  if (levelColumn === undefined) return null
  const labels = data
    .map((row, index) => ({ index, name: clean(row[levelColumn]) }))
    .filter((label) => label.name)
  if (labels.length < 2) return null
  const bandOf = (index: number) => {
    const top = [...labels].reverse().find((label) => label.index <= index)
    const bottom = labels.find((label) => label.index > index)
    return top && bottom ? { top: top.name, bottom: bottom.name } : null
  }
  // Bands, top first: SIZE rows, or (no attribute column) every row with a size in it.
  const bandRows = data
    .map((row, index) => ({ row, index }))
    .filter(({ row }) =>
      attributeColumn !== null
        ? SIZE_ATTRIBUTE.test(clean(row[attributeColumn]))
        : markColumns.some((m) => parseColumnSize(clean(row[m.column]))),
    )
  const sameBand = (a: { top: string; bottom: string } | null, b: typeof a) =>
    !!a && !!b && a.top === b.top && a.bottom === b.bottom
  /** The REINF row of the band a SIZE row at `index` opens: the next one in the same band. */
  const reinfRowOf = (index: number) => {
    if (attributeColumn === null) return null
    const band = bandOf(index)
    for (let k = index + 1; k < data.length; k++) {
      if (SIZE_ATTRIBUTE.test(clean(data[k][attributeColumn]))) return null
      if (!sameBand(bandOf(k), band)) return null
      if (REINF_ATTRIBUTE.test(clean(data[k][attributeColumn]))) return data[k]
    }
    return null
  }
  const bands = bandRows
    .map(({ row, index }) => ({ row, band: bandOf(index), reinf: reinfRowOf(index) }))
    .filter(
      (
        b,
      ): b is {
        row: readonly string[]
        band: { top: string; bottom: string }
        reinf: readonly string[] | null
      } => !!b.band,
    )
  if (bands.length === 0) return null
  const marks = markColumns.map(({ mark, column }) => {
    const segments: ColumnSegment[] = []
    let current: ColumnSegment | null = null
    // Bottom up: a size starts or extends a segment, a blank continues the one below.
    for (const { row, band, reinf: reinfRow } of [...bands].reverse()) {
      const text = clean(row[column])
      const size = text ? parseColumnSize(text) : null
      const bars = reinfRow ? clean(reinfRow[column]) : ''
      const continues =
        !!current &&
        current.to === band.bottom &&
        (!bars || !current.reinf || bars === current.reinf)
      if (text && size) {
        if (current && continues && current.size === text) {
          current.to = band.top
          if (bars && !current.reinf) current.reinf = bars
        } else {
          const below: ColumnSegment | null = current
          const reinf: string | undefined =
            bars || (below && below.to === band.bottom ? below.reinf : undefined)
          const next: ColumnSegment = {
            from: band.bottom,
            to: band.top,
            size: text,
            ...(sourceCells ? { sourceCell: { row: rows.indexOf(row), column } } : {}),
            ...size,
            ...(reinf ? { reinf } : {}),
          }
          current = next
          segments.push(next)
        }
      } else if (current && current.to === band.bottom) {
        if (continues) {
          current.to = band.top
          if (bars && !current.reinf) current.reinf = bars
        } else {
          // The same size with other bars: a new segment.
          const below: ColumnSegment = current
          const next: ColumnSegment = { ...below, from: band.bottom, to: band.top, reinf: bars }
          current = next
          segments.push(next)
        }
      }
    }
    return { mark, segments }
  })
  return {
    marks: marks.filter((m) => m.segments.length > 0),
    levels: labels.map((label) => label.name),
    headerRow,
    levelColumn,
    attributeColumn,
  }
}
