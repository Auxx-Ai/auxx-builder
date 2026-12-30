/**
 * A legend read as rows: each symbol drawn in a legend view's box, with the text written to its
 * right on its row as its description and its template for Visual Search. Pure, page mm on the
 * unrotated page, upright legends only (text turned on the sheet is left out).
 *
 * - **Symbols:** the solid strokes wholly inside the legend's box, joined end to end as
 *   `edgeClusters` joins them, then strokes whose boxes come within `mergeGapMm` merged (a circle
 *   and the bars across it). Level and plumb lines longer than a symbol are rules (the legend's
 *   frame, a table's lines), and short ones ending on a rule are the rule's too (cell walls). A
 *   lone straight stroke or a flat run of dashes is a line type, not a symbol to count.
 * - **Text in a symbol** ("D1" in a hexagon) is the symbol's tag, never its description.
 * - **Text symbols:** a mark of at most `textSymbolMaxChars` characters in a font other than its
 *   description's, or of no letters or digits, followed on its row by the description: a symbol
 *   matched through the text layer (`kind: 'text'`).
 * - **Rows without a table:** the line of text nearest right of the symbol whose height overlaps
 *   it, with no other symbol between; then the lines aligned under it (a wrapped description)
 *   down to the next row's line, and above it when no row claims them.
 * - **Rows of a table** (the tables pass found one in the box): the row whose band holds the
 *   symbol's middle, its cells right of the symbol joined.
 * - A description has at least `minDescriptionLetters` letters: a key's callout values ("132k",
 *   "5/S5.1") are no descriptions, and their symbols are listed as skipped.
 *
 * Rows are in reading order: columns of symbols left to right, each top to bottom. The view's title
 * (its bubble and title text) is left out when its box is given (`excludeMm`).
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import { type PdfTextLine, textLines } from '../jobs/text-lines'
import { EDGE_CLASS, edgeClusters } from '../drawing/edge-classes'
import { cleanText, padBox, runHeight, unionBox } from '../drawing/frame'
import { segmentIndex } from '../drawing/segment-index'
import type { DrawingTable } from '../drawing/table'
import { makeTemplate } from '../drawing/visual-match'
import { mergeTouching } from './symbol-groups'
import type { VisualTemplate } from './model'

export interface LegendInput {
  linework: PageLinework
  runs: readonly PdfTextRun[]
  /** The legend view's box (the drawing index's `IndexedView.boxMm`). */
  boxMm: PdfBox
  /** The tables pass's table in the box, when it found one; its rows are the legend's. */
  table?: DrawingTable | null
  /** Areas read as nothing: the view's title (its bubble and title text, `DrawingView.titleBoxMm`). */
  excludeMm?: readonly PdfBox[]
  documentId: string | null
  pageIndex: number
}

export interface LegendRow {
  /** `r1`, `r2`, … in reading order. */
  id: string
  description: string
  /** The symbol's box, page mm: what its template was made from. */
  boxMm: PdfBox
  /** Where the description was read. */
  descriptionBoxMm: PdfBox
  /** Null when the matcher could not make one (nothing it keeps in the box). */
  template: VisualTemplate | null
  /** Drawn, or a mark in a symbol font. */
  kind: 'vector' | 'text'
  /** Text inside the symbol, its tag ("D1"); null when none. */
  tag: string | null
}

export type LegendSkipReason = 'no-description' | 'no-template'

export interface LegendReading {
  rows: LegendRow[]
  /** Read from the tables pass's table, or from the rows of text. */
  source: 'table' | 'rows'
  /** Symbols found without a row. */
  skipped: { boxMm: PdfBox; reason: LegendSkipReason }[]
  /** The page was too dense to read its linework: only text symbols could be read. */
  tooDense: boolean
}

interface Symbol {
  box: PdfBox
  kind: 'vector' | 'text'
  /** Runs inside a drawn symbol (its tag), or the text symbol's own run. */
  runs: PdfTextRun[]
}

const P = PDF_VISUAL_SEARCH.legend
const width = (b: PdfBox) => b.maxX - b.minX
const height = (b: PdfBox) => b.maxY - b.minY
const middleY = (b: PdfBox) => (b.minY + b.maxY) / 2
const holds = (b: PdfBox, x: number, y: number, slack = 0) =>
  x >= b.minX - slack && x <= b.maxX + slack && y >= b.minY - slack && y <= b.maxY + slack
const centreIn = (b: PdfBox, inner: PdfBox, slack = 0) =>
  holds(b, (inner.minX + inner.maxX) / 2, (inner.minY + inner.maxY) / 2, slack)

/** Upright text: its baseline runs along +X. */
const upright = (run: PdfTextRun) => {
  const angle =
    run.angleDeg ??
    (Math.atan2(run.endMm.y - run.startMm.y, run.endMm.x - run.startMm.x) * 180) / Math.PI
  const a = ((angle % 360) + 360) % 360
  return a < 2 || a > 358
}

/** The drawn symbols in the box (see the file comment). */
function drawnSymbols(linework: PageLinework, box: PdfBox): { box: PdfBox }[] {
  if (linework.tooDense || !linework.segmentCount) return []
  const c = linework.coords
  const n = linework.segmentCount
  const classes = new Uint8Array(n)
  const inBox: number[] = []
  const rules: number[] = []
  const short: number[] = []
  const axis = (s: number) => {
    const dx = Math.abs(c[4 * s + 2] - c[4 * s])
    const dy = Math.abs(c[4 * s + 3] - c[4 * s + 1])
    return dx < 0.02 * Math.max(dy, 1e-9) || dy < 0.02 * Math.max(dx, 1e-9)
  }
  const index = segmentIndex(linework, { box, curves: true })
  for (const s of index.query(box)) {
    const long =
      Math.abs(c[4 * s + 2] - c[4 * s]) > P.maxSymbolMm ||
      Math.abs(c[4 * s + 3] - c[4 * s + 1]) > P.maxSymbolMm
    if (long && axis(s)) {
      rules.push(s)
      continue
    }
    if (linework.segmentFlags[s] & LINEWORK_HATCH) continue
    if (!holds(box, c[4 * s], c[4 * s + 1]) || !holds(box, c[4 * s + 2], c[4 * s + 3])) continue
    if (long) continue
    inBox.push(s)
    if (axis(s)) short.push(s)
  }
  // Cell walls: level and plumb strokes ending on a rule, and on those, a few steps out.
  const isRule = new Set(rules)
  const onSegment = (x: number, y: number, t: number) => {
    const ax = c[4 * t]
    const ay = c[4 * t + 1]
    const dx = c[4 * t + 2] - ax
    const dy = c[4 * t + 3] - ay
    const l2 = dx * dx + dy * dy
    const k = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
    return Math.hypot(ax + k * dx - x, ay + k * dy - y) <= P.ruleTouchMm
  }
  for (let step = 0, grew = true; grew && step < 4; step++) {
    grew = false
    for (const s of short) {
      if (isRule.has(s)) continue
      for (const e of [0, 2])
        if ([...isRule].some((t) => onSegment(c[4 * s + e], c[4 * s + e + 1], t))) {
          isRule.add(s)
          grew = true
          break
        }
    }
  }
  for (const s of inBox) if (!isRule.has(s)) classes[s] = EDGE_CLASS.line
  const { clusters } = edgeClusters(linework, index, classes, P.joinMm)
  const merged = mergeTouching(
    clusters.map((cluster) => ({ segments: cluster.segments, box: cluster.box })),
    P.mergeGapMm,
  )
  return merged.filter((group) => {
    const w = width(group.box)
    const h = height(group.box)
    if (Math.max(w, h) > P.maxSymbolMm || Math.max(w, h) < P.minSymbolMm) return false
    // A line type: a lone straight stroke, or dashes in a flat row.
    if (Math.min(w, h) < 0.3) return false
    if (group.segments.length === 1 && linework.segmentArcs[group.segments[0]] < 0) return false
    return true
  })
}

const isTextSymbolLike = (text: string) => text.length > 0 && text.length <= P.textSymbolMaxChars

/**
 * Text symbols: a short line followed on its row by a longer line in another font, or with no
 * letter or digit, at least `textSymbolGapHeights` away.
 */
function textSymbols(lines: readonly LineInfo[], drawn: readonly PdfBox[]): Symbol[] {
  const out: Symbol[] = []
  for (const line of lines) {
    const text = line.text.replace(/\s+/g, '')
    if (!isTextSymbolLike(text) || line.runs.length !== 1) continue
    if (drawn.some((box) => centreIn(padBox(box, 0.3), line.box))) continue
    const h = line.height
    const next = lines
      .filter(
        (other) =>
          other !== line &&
          other.box.minX - line.box.maxX >= P.textSymbolGapHeights * h &&
          other.box.minX - line.box.maxX <=
            Math.min(P.maxDescriptionGapHeights * h, P.maxDescriptionGapMm) &&
          Math.abs(middleY(other.box) - middleY(line.box)) <= P.rowToleranceHeights * h * 0.5,
      )
      .sort((a, b) => a.box.minX - b.box.minX)[0]
    if (!next || next.text.replace(/\s+/g, '').length <= text.length) continue
    const otherFont =
      !!line.runs[0].fontFamily &&
      !!next.runs[0]?.fontFamily &&
      line.runs[0].fontFamily !== next.runs[0].fontFamily
    if (otherFont || !/[\p{L}\p{N}]/u.test(text))
      out.push({ box: line.box, kind: 'text', runs: line.runs })
  }
  return out
}

interface LineInfo {
  text: string
  box: PdfBox
  height: number
  runs: PdfTextRun[]
}

const lineInfo = (line: PdfTextLine, runs: readonly PdfTextRun[]): LineInfo => {
  const own = line.spans.map((span) => runs[span.run])
  return {
    text: cleanText(line.text),
    box: line.boxMm,
    height: Math.max(...own.map((run) => runHeight(run)), 0.5),
    runs: own,
  }
}

/** A description read as written: separators at its start dropped, spaces folded. */
const descriptionOf = (parts: readonly string[]) =>
  cleanText(parts.join(' '))
    .replace(/^[\s\-–—=:.]+/, '')
    .trim()

/** The legend's rows (see the file comment). */
export function readLegend(input: LegendInput): LegendReading {
  const box = input.boxMm
  const excluded = (b: PdfBox) =>
    (input.excludeMm ?? []).some((area) => centreIn(padBox(area, 0.5), b))
  const runs = input.runs.filter(
    (run) => run.text.trim() && upright(run) && centreIn(box, run.boxMm) && !excluded(run.boxMm),
  )
  const drawn = drawnSymbols(input.linework, box).filter((symbol) => !excluded(symbol.box))
  // Text inside a drawn symbol is its tag.
  const symbols: Symbol[] = drawn.map((symbol) => ({
    box: symbol.box,
    kind: 'vector' as const,
    runs: runs.filter((run) => centreIn(padBox(symbol.box, 0.3), run.boxMm)),
  }))
  const tags = new Set(symbols.flatMap((symbol) => symbol.runs))
  const free = runs.filter((run) => !tags.has(run))
  const lines = textLines(free).map((line) => lineInfo(line, free))
  const texts = textSymbols(
    lines,
    drawn.map((symbol) => symbol.box),
  )
  symbols.push(...texts)
  const textRuns = new Set(texts.flatMap((symbol) => symbol.runs))
  const descriptionLines = lines.filter((line) => !line.runs.every((run) => textRuns.has(run)))

  const table = input.table && tableInBox(input.table, box) ? input.table : null
  const read = table ? tableRows(symbols, table) : textRows(symbols, descriptionLines)
  const rows: LegendRow[] = []
  const skipped: LegendReading['skipped'] = []
  for (const symbol of orderOf(symbols)) {
    const found = read.get(symbol)
    const letters = found?.description.match(/\p{L}/gu)?.length ?? 0
    if (!found?.description || letters < P.minDescriptionLetters) {
      skipped.push({ boxMm: symbol.box, reason: 'no-description' })
      continue
    }
    const templateBox = padBox(symbol.box, P.templatePadMm)
    const template = makeTemplate(
      { linework: input.linework, text: { pageIndex: input.pageIndex, runs: [...input.runs] } },
      templateBox,
      input.documentId,
      input.pageIndex,
    )
    if (!template) {
      skipped.push({ boxMm: symbol.box, reason: 'no-template' })
      continue
    }
    const tag = cleanText(
      symbol.kind === 'vector' ? symbol.runs.map((run) => run.text).join(' ') : '',
    )
    rows.push({
      id: `r${rows.length + 1}`,
      description: found.description,
      boxMm: templateBox,
      descriptionBoxMm: found.boxMm,
      template,
      kind: symbol.kind,
      tag: tag || null,
    })
  }
  return { rows, source: table ? 'table' : 'rows', skipped, tooDense: input.linework.tooDense }
}

/** A table that lies in the legend's box for the most part. */
function tableInBox(table: DrawingTable, box: PdfBox): boolean {
  const t = table.boxMm
  const w = Math.min(t.maxX, box.maxX) - Math.max(t.minX, box.minX)
  const h = Math.min(t.maxY, box.maxY) - Math.max(t.minY, box.minY)
  return w > 0 && h > 0 && w * h >= 0.5 * width(t) * height(t)
}

/** Columns of symbols left to right (starts within 10 mm), each top to bottom. */
function orderOf(symbols: readonly Symbol[]): Symbol[] {
  const byX = [...symbols].sort((a, b) => a.box.minX - b.box.minX)
  const columns: Symbol[][] = []
  for (const symbol of byX) {
    const column = columns.find((list) => Math.abs(list[0].box.minX - symbol.box.minX) <= 10)
    if (column) column.push(symbol)
    else columns.push([symbol])
  }
  return columns.flatMap((column) => column.sort((a, b) => b.box.maxY - a.box.maxY))
}

type RowRead = Map<Symbol, { description: string; boxMm: PdfBox }>

/** Each symbol's row in the text (see the file comment). */
function textRows(symbols: readonly Symbol[], lines: readonly LineInfo[]): RowRead {
  const starts = new Map<Symbol, LineInfo>()
  for (const symbol of symbols) {
    const s = symbol.box
    const candidates = lines.filter((line) => {
      const h = line.height
      const gap = line.box.minX - s.maxX
      if (gap < -0.5 || gap > Math.min(P.maxDescriptionGapHeights * h, P.maxDescriptionGapMm))
        return false
      const slack = P.rowToleranceHeights * h * 0.5
      if (line.box.maxY < s.minY - slack || line.box.minY > s.maxY + slack) return false
      // No other symbol between the symbol and the line on the row.
      return !symbols.some(
        (other) =>
          other !== symbol &&
          other.box.minX >= s.maxX - 0.1 &&
          other.box.maxX <= line.box.minX + 0.1 &&
          other.box.maxY >= line.box.minY &&
          other.box.minY <= line.box.maxY,
      )
    })
    const best = candidates.sort(
      (a, b) =>
        a.box.minX - b.box.minX ||
        Math.abs(middleY(a.box) - middleY(s)) - Math.abs(middleY(b.box) - middleY(s)),
    )[0]
    if (best) starts.set(symbol, best)
  }
  const startLines = new Set(starts.values())
  const claimed = new Set<LineInfo>(startLines)
  const blocks = new Map<Symbol, LineInfo[]>()
  const nextFrom = (line: LineInfo, down: boolean) =>
    lines
      .filter(
        (other) =>
          !claimed.has(other) &&
          Math.abs(other.box.minX - line.box.minX) <= P.wrapAlignMm &&
          (down
            ? line.box.minY - other.box.maxY >= -0.1 &&
              line.box.minY - other.box.minY <= P.wrapSpacingHeights * line.height
            : other.box.minY - line.box.maxY >= -0.1 &&
              other.box.maxY - line.box.maxY <= P.wrapSpacingHeights * line.height),
      )
      .sort((a, b) => (down ? b.box.maxY - a.box.maxY : a.box.minY - b.box.minY))[0]
  // Wrapped lines below each row's first line, then above it where no row took them.
  for (const [symbol, start] of starts) {
    const block = [start]
    for (let line = nextFrom(start, true); line; line = nextFrom(line, true)) {
      claimed.add(line)
      block.push(line)
    }
    blocks.set(symbol, block)
  }
  for (const [symbol, block] of blocks)
    for (let line = nextFrom(block[0], false); line; line = nextFrom(line, false)) {
      // Only lines level with the symbol: a heading above the legend is no description.
      if (line.box.minY > symbol.box.maxY) break
      claimed.add(line)
      block.unshift(line)
    }
  const out: RowRead = new Map()
  for (const [symbol, block] of blocks)
    out.set(symbol, {
      description: descriptionOf(block.map((line) => line.text)),
      boxMm: unionBox(block.map((line) => line.box))!,
    })
  return out
}

/** Each symbol's row of the table: the row whose band holds its middle. */
function tableRows(symbols: readonly Symbol[], table: DrawingTable): RowRead {
  const bands = new Map<number, PdfBox>()
  for (const cell of table.cells) {
    const band = bands.get(cell.row)
    bands.set(cell.row, band ? unionBox([band, cell.boxMm])! : { ...cell.boxMm })
  }
  const ordered = [...bands.entries()].sort((a, b) => b[1].maxY - a[1].maxY)
  // Each band reaches halfway to its neighbours.
  const reach = ordered.map(([row, band], i) => {
    const above = ordered[i - 1]?.[1]
    const below = ordered[i + 1]?.[1]
    return {
      row,
      top: above ? (above.minY + band.maxY) / 2 : table.boxMm.maxY,
      bottom: below ? (band.minY + below.maxY) / 2 : table.boxMm.minY,
    }
  })
  const out: RowRead = new Map()
  for (const symbol of symbols) {
    const y = middleY(symbol.box)
    const band = reach.find((item) => y <= item.top && y >= item.bottom)
    if (!band) continue
    const own = new Set(symbol.runs.map((run) => run.text.trim()))
    const cells = table.cells
      .filter(
        (cell) =>
          cell.row === band.row &&
          !centreIn(padBox(symbol.box, 0.3), cell.boxMm) &&
          !(symbol.kind === 'text' && own.has(cell.text.trim())),
      )
      .sort((a, b) => a.column - b.column)
    const right = cells.filter((cell) => cell.boxMm.minX >= symbol.box.maxX - 0.5)
    const chosen = right.length ? right : cells
    if (!chosen.length) continue
    out.set(symbol, {
      description: descriptionOf(chosen.map((cell) => cell.text)),
      boxMm: unionBox(chosen.map((cell) => cell.boxMm))!,
    })
  }
  return out
}
