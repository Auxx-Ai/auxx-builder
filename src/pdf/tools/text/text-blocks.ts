/**
 * The lines and paragraphs of a text selection, for Copy's text box: a range's page lines rejoined
 * into paragraphs, list markers read as list items, size and family from the runs; a rectangle one
 * paragraph per row, its columns at tab stops measured from the source columns. Pure.
 *
 * pdf.js gives a run its baseline, its up vector and sometimes a generic family, nothing on weight
 * or color: a paragraph's size is its lines' height (the up vector's length, roughly the font
 * size), and a paragraph clearly larger than the body is taken as bold.
 */
import {
  PAGE_TEXT_DESCENT,
  type PdfTextFontClass,
  type PdfTextRun,
  pdfTextFontClass,
} from '../../../integrations/pdf'
import { familyForFontName } from '../../../geometry/text-font-choice'
import { dot, type Point2, sub } from '../../../geometry/vec2'
import { type RichList, type RichListLevel, richTextWithTabStops } from '../../../model/rich-text'
import { MM_PER_POINT } from '../../../units/paper'
import type { PdfFontFamily, PdfQuad, PdfRichText } from '../../model/markup'
import {
  isRectSelection,
  type PdfPageTextSelection,
  spaceBetweenParts,
  type TextSelection,
  type TextSelectionPart,
} from './text-selection'

/** Adjustable thresholds of the paragraph analysis (the plan's "Lines and blocks"). */
export const TEXT_BLOCKS = Object.freeze({
  /** A line gap over this many median line pitches breaks the paragraph. */
  gapPitches: 1.5,
  /** A line whose height differs from the line before by more than this share breaks it. */
  heightChange: 0.15,
  /** A line ending `.` `:` `;` shorter than this share of the widest line ends its paragraph. */
  shortLine: 0.8,
  /** A paragraph at least this many times the body size is bold. */
  boldRatio: 1.2,
  /** Sizes are rounded to steps of this many points. */
  sizeStepPt: 0.5,
  /** The line pitch taken when a selection has one line per page, in line heights. */
  defaultPitch: 1.2,
  /** A line less than this many line heights below the one before starts again (a new column). */
  minLineDrop: 0.5,
  /**
   * A rectangle's cells whose starts lie within this many text heights of a column's first start
   * are in that column (Copy's column gap, `TAB_GAP` in `text-selection.ts`, is one text height).
   */
  columnSpread: 1,
})

/** The hyphen that shows only where a word is broken at a line end. */
const SOFT_HYPHEN = '­'

/**
 * The text box family of a page font that pdf.js names only by its generic family, by class: the
 * family with the widths of the commonest font of each on drawings (Arial or Helvetica, Times,
 * Courier), as the PDF import reads `/Helv`, `/TiRo` and `/Cour`.
 */
export const TEXT_BLOCK_FAMILIES: Readonly<Record<PdfTextFontClass, PdfFontFamily>> = Object.freeze(
  { sans: 'arimo', serif: 'tinos', mono: 'cousine' },
)

const GENERIC_FONT_NAMES = new Set(['sans-serif', 'serif', 'monospace'])

/**
 * The text box family of a run's font: a font's own name as the one mapping reads it (Arial as
 * Arimo, `familyForFontName`), a generic family or none by its class (`TEXT_BLOCK_FAMILIES`).
 */
export function textBlockFamily(fontFamily: string | undefined): PdfFontFamily {
  const name = fontFamily?.trim() ?? ''
  return !name || GENERIC_FONT_NAMES.has(name.toLowerCase())
    ? TEXT_BLOCK_FAMILIES[pdfTextFontClass(name)]
    : familyForFontName(name)
}

/** A stretch of a line's text from one part, with where it lies along the text direction. */
interface LinePiece {
  /** Characters `[from, to)` of the line's text. */
  from: number
  to: number
  /** Along the text direction, mm: the piece's start and end. */
  s0: number
  s1: number
}

/** One line of a selection as the paragraph analysis reads it. */
export interface TextBlockLine {
  /** The parts' text joined as Copy joins them, a soft hyphen at the end dropped. */
  text: string
  /** The line ended with a soft hyphen: its last word goes on in the next line. */
  hyphenated: boolean
  /** Along the page's text direction, mm: where the line begins and ends. */
  start: number
  end: number
  /** Across it (up the text), mm: the line's baseline. */
  baseline: number
  /** The text height (the length of the runs' up vector), mm. */
  heightMm: number
  family: PdfFontFamily
  pieces: readonly LinePiece[]
  /**
   * A rectangle's row: its cells (the stretches between Copy's tabs), each with its text and where
   * it starts along the text direction, mm. Absent for a range's line.
   */
  cells?: readonly TextBlockCell[]
}

/** A cell of a rectangle's row: its text and where it starts along the text direction, mm. */
export interface TextBlockCell {
  text: string
  start: number
}

/** A paragraph of the selection: its text on one line, its list, size, weight and family. */
export interface TextBlockParagraph {
  /** Empty: a blank paragraph (between pages). */
  text: string
  list?: RichList
  sizePt: number
  bold: boolean
  family: PdfFontFamily
  /**
   * A rectangle's row: its text by column, a skipped column empty, and the tab stops of the columns
   * after the first, mm from the hull's left edge (`textSelectionHull`). `text` is the cells joined
   * by tabs.
   */
  cells?: string[]
  tabStopsMm?: number[]
}

/** What a selection gives a text box: its paragraphs and the body's size and family. */
export interface TextSelectionBlocks {
  paragraphs: TextBlockParagraph[]
  /** The median line height, pt (in steps of `TEXT_BLOCKS.sizeStepPt`). */
  bodySizePt: number
  /** The family most of the characters are in. */
  family: PdfFontFamily
}

const median = (values: readonly number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** A height in mm as a font size: points, in steps of `TEXT_BLOCKS.sizeStepPt`, at least 1. */
export function textSizePt(heightMm: number): number {
  const step = TEXT_BLOCKS.sizeStepPt
  return Math.max(1, Math.round(heightMm / MM_PER_POINT / step) * step)
}

/** The text direction of a quad (its baseline, lower-left to lower-right) and the up across it. */
function quadFrame(quad: PdfQuad): { u: Point2; v: Point2 } {
  const dx = quad[1].x - quad[0].x
  const dy = quad[1].y - quad[0].y
  const length = Math.hypot(dx, dy)
  const u = length > 1e-9 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 }
  const across = { x: -u.y, y: u.x }
  const up = { x: quad[3].x - quad[0].x, y: quad[3].y - quad[0].y }
  const sign = dot(up, across) < 0 ? -1 : 1
  return { u, v: { x: across.x * sign, y: across.y * sign } }
}

/** The page's text direction: the first part's. */
const selectionFrame = (selection: TextSelection) =>
  selection.quads[0] ? quadFrame(selection.quads[0]) : { u: { x: 1, y: 0 }, v: { x: 0, y: 1 } }

const runHeight = (run: PdfTextRun | undefined) => (run ? Math.hypot(run.upMm.x, run.upMm.y) : 0)

/** Builds lines piece by piece: the text, where each piece lies, the height and family by length. */
class LineBuilder {
  private text = ''
  private pieces: LinePiece[] = []
  private parts: { part: TextSelectionPart; run: PdfTextRun | undefined }[] = []
  private cells: TextBlockCell[] = []

  constructor(private readonly frame: { u: Point2; v: Point2 }) {}

  get empty() {
    return this.parts.length === 0
  }

  add(part: TextSelectionPart, run: PdfTextRun | undefined, join: string) {
    if (!this.empty) this.text += join
    const from = this.text.length
    this.text += part.text
    const a = dot(part.quad[0], this.frame.u)
    const b = dot(part.quad[1], this.frame.u)
    this.pieces.push({
      from,
      to: this.text.length,
      s0: Math.min(a, b),
      s1: Math.max(a, b),
    })
    // A tab (a rectangle's column gap) starts a cell; a space or nothing goes on in the last one.
    const cell = this.cells.at(-1)
    if (cell && join !== '\t') cell.text += join + part.text
    else this.cells.push({ text: part.text, start: Math.min(a, b) })
    this.parts.push({ part, run })
  }

  /**
   * The line built so far, or null when empty; the builder starts a new line. `withCells`: the
   * line keeps its cells (a rectangle's row).
   */
  take(withCells = false): TextBlockLine | null {
    if (this.empty) return null
    // The height and the family of the part with the most characters.
    const lead = this.parts.reduce((best, item) =>
      item.part.text.length > best.part.text.length ? item : best,
    )
    const first = this.parts[0]
    const height =
      runHeight(first.run) || dot(sub(first.part.quad[3], first.part.quad[0]), this.frame.v)
    const leadHeight = runHeight(lead.run) || height
    // The quad's lower edge lies a descent below the baseline.
    const baseline = dot(first.part.quad[0], this.frame.v) + PAGE_TEXT_DESCENT * height
    const hyphenated = this.text.endsWith(SOFT_HYPHEN)
    const line: TextBlockLine = {
      text: hyphenated ? this.text.slice(0, -1) : this.text,
      hyphenated,
      start: Math.min(...this.pieces.map((piece) => piece.s0)),
      end: Math.max(...this.pieces.map((piece) => piece.s1)),
      baseline,
      heightMm: leadHeight,
      family: textBlockFamily(lead.run?.fontFamily),
      pieces: this.pieces,
      ...(withCells ? { cells: this.cells } : {}),
    }
    this.text = ''
    this.pieces = []
    this.parts = []
    this.cells = []
    return line
  }
}

/** Whether a line ends between two parts of a range (a run from the first up to the second ends one). */
function lineEndsBetween(runs: readonly PdfTextRun[], prevRun: number, nextRun: number): boolean {
  for (let r = prevRun; r < nextRun; r++) if (runs[r]?.endsLine) return true
  return false
}

/**
 * The lines of one page's resolved selection: a range's by the runs' line ends (as Copy breaks
 * them), a rectangle's by its rows (their columns joined by tabs, as Copy joins them, and kept as
 * the line's cells).
 */
export function selectionLines(
  selection: PdfPageTextSelection['selection'],
  runs: readonly PdfTextRun[],
): TextBlockLine[] {
  const builder = new LineBuilder(selectionFrame(selection))
  const lines: TextBlockLine[] = []
  const rect = isRectSelection(selection)
  const flush = () => {
    const line = builder.take(rect)
    if (line) lines.push(line)
  }
  if (rect) {
    for (const row of selection.rows) {
      row.parts.forEach((part, i) => builder.add(part, runs[part.run], row.joins[i] ?? ''))
      flush()
    }
    return lines
  }
  selection.parts.forEach((part, i) => {
    const prev = selection.parts[i - 1]
    if (prev && lineEndsBetween(runs, prev.run, part.run)) flush()
    const join = prev && spaceBetweenParts(runs, prev, part) ? ' ' : ''
    builder.add(part, runs[part.run], join)
  })
  flush()
  return lines
}

/** Where character `index` of a line lies along the text direction (between its pieces' ends). */
function alongAt(line: TextBlockLine, index: number): number {
  for (const piece of line.pieces) {
    if (index > piece.to) continue
    if (index <= piece.from) return piece.s0
    const share = (index - piece.from) / Math.max(piece.to - piece.from, 1)
    return piece.s0 + (piece.s1 - piece.s0) * share
  }
  return line.end
}

// ---------------------------------------------------------------------------------------------
// List markers
// ---------------------------------------------------------------------------------------------

/** How a numbered marker counts: digits, letters or roman numerals. */
type NumberStyle = 'digit' | 'letter' | 'roman'

/** A list marker at a line's start: its list kind, its number and the characters it takes. */
export interface TextListMarker {
  kind: 'bullet' | 'number'
  /** A numbered marker's number (`a` and `i` are 1); absent for a bullet. */
  number?: number
  /** A numbered marker's style; absent for a bullet. */
  style?: NumberStyle
  /** The marker and the white space after it. */
  length: number
}

const BULLET_MARKER = /^[•·▪◦●■○‣–*-][ \t ]+(?=\S)/u
const NUMBER_MARKER =
  /^(?:\((\d{1,3}|[a-zA-Z]|[ivxlcIVXLC]{2,6})\)|(\d{1,3}|[a-zA-Z]|[ivxlcIVXLC]{2,6})[.)])[ \t ]+(?=\S)/u

const ROMAN: Readonly<Record<string, number>> = {
  i: 1,
  v: 5,
  x: 10,
  l: 50,
  c: 100,
}

/** A roman numeral's value, or null when the letters are not one. */
function romanValue(text: string): number | null {
  const letters = text.toLowerCase()
  let total = 0
  for (let i = 0; i < letters.length; i++) {
    const value = ROMAN[letters[i]]
    const next = ROMAN[letters[i + 1]] ?? 0
    if (!value) return null
    total += value < next ? -value : value
  }
  return total > 0 ? total : null
}

/**
 * The list marker a line starts with, or null: a bullet (`•`, `·`, `▪`, `–`, `-`, `*` and the like)
 * or a number (`1.`, `1)`, `(1)`, `a.`, `a)`, `A.`, `i.`, `iv.`), each followed by white space and
 * text. A single `i`, `v` or `x` counts as a roman numeral after a roman item (`romanBefore`) and
 * `i` when nothing comes before; otherwise a single letter is a letter.
 */
export function listMarkerOf(text: string, romanBefore = false): TextListMarker | null {
  const bullet = BULLET_MARKER.exec(text)
  if (bullet) return { kind: 'bullet', length: bullet[0].length }
  const numbered = NUMBER_MARKER.exec(text)
  if (!numbered) return null
  const label = numbered[1] ?? numbered[2]
  const length = numbered[0].length
  if (/^\d+$/.test(label)) return { kind: 'number', number: Number(label), style: 'digit', length }
  const single = label.length === 1
  const roman = romanValue(label)
  const asRoman = !single || (roman !== null && (romanBefore || label.toLowerCase() === 'i'))
  if (asRoman && roman !== null) return { kind: 'number', number: roman, style: 'roman', length }
  if (!single) return null
  return {
    kind: 'number',
    number: label.toLowerCase().charCodeAt(0) - 96,
    style: 'letter',
    length,
  }
}

// ---------------------------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------------------------

/** The selection's body metrics: median height, line pitch and character width, mm. */
interface BodyMetrics {
  heightMm: number
  pitchMm: number
  charMm: number
}

function bodyMetrics(pages: readonly (readonly TextBlockLine[])[]): BodyMetrics {
  const lines = pages.flat()
  const heightMm = median(lines.map((line) => line.heightMm).filter((h) => h > 0)) ?? 1
  const pitches = pages.flatMap((page) =>
    page
      .slice(1)
      .map((line, i) => page[i].baseline - line.baseline)
      .filter((gap) => gap > heightMm * TEXT_BLOCKS.minLineDrop),
  )
  const chars = lines
    .filter((line) => line.text.length > 0 && line.end > line.start)
    .map((line) => (line.end - line.start) / [...line.text].length)
  return {
    heightMm,
    pitchMm: median(pitches) ?? heightMm * TEXT_BLOCKS.defaultPitch,
    charMm: median(chars) ?? heightMm / 2,
  }
}

/** A paragraph being gathered from its lines. */
interface ParagraphDraft {
  lines: TextBlockLine[]
  text: string
  marker: TextListMarker | null
  /** Along the text direction: the marker's start and the text's start after it. */
  markerStart: number
  textStart: number
}

function startParagraph(line: TextBlockLine, romanBefore: boolean): ParagraphDraft {
  const marker = listMarkerOf(line.text, romanBefore)
  return {
    lines: [line],
    text: marker ? line.text.slice(marker.length) : line.text,
    marker,
    markerStart: line.start,
    textStart: marker ? alongAt(line, marker.length) : line.start,
  }
}

/** Whether a line joining the one before goes on without a space (a broken word). */
const joinsWithoutSpace = (line: TextBlockLine) => line.hyphenated || /\p{L}-$/u.test(line.text)

/** Whether `next` begins a new paragraph after `prev`, the last line of `paragraph`. */
function breaksBetween(
  prev: TextBlockLine,
  next: TextBlockLine,
  paragraph: ParagraphDraft,
  body: BodyMetrics,
  widestMm: number,
): boolean {
  // A word broken with a soft hyphen goes on in the next line.
  if (prev.hyphenated) return false
  const drop = prev.baseline - next.baseline
  if (drop < body.heightMm * TEXT_BLOCKS.minLineDrop) return true
  if (drop > body.pitchMm * TEXT_BLOCKS.gapPitches) return true
  if (listMarkerOf(next.text)) return true
  const taller = Math.max(prev.heightMm, next.heightMm)
  if (Math.abs(prev.heightMm - next.heightMm) > taller * TEXT_BLOCKS.heightChange) return true
  // A list item's lines go on under its text (a hanging indent), other lines under the one before.
  const from = paragraph.marker ? paragraph.textStart : prev.start
  if (Math.abs(next.start - from) > body.charMm) return true
  return (
    /[.:;]$/.test(prev.text.trimEnd()) && prev.end - prev.start < widestMm * TEXT_BLOCKS.shortLine
  )
}

/** A paragraph's size, family and weight from its lines (the median height; most characters). */
function finishParagraph(
  paragraph: ParagraphDraft,
  level: RichListLevel,
): Omit<TextBlockParagraph, 'bold'> {
  const sizePt = textSizePt(median(paragraph.lines.map((line) => line.heightMm)) ?? 0)
  return {
    text: paragraph.text.replaceAll(SOFT_HYPHEN, ''),
    ...(paragraph.marker ? { list: { kind: paragraph.marker.kind, level } } : {}),
    sizePt,
    family: majorityFamily(paragraph.lines),
  }
}

/** The family most of the lines' characters are in. */
function majorityFamily(lines: readonly TextBlockLine[]): PdfFontFamily {
  const counts = new Map<PdfFontFamily, number>()
  for (const line of lines)
    counts.set(line.family, (counts.get(line.family) ?? 0) + line.text.length)
  let best: PdfFontFamily = TEXT_BLOCK_FAMILIES.sans
  let most = -1
  for (const [family, count] of counts)
    if (count > most) {
      best = family
      most = count
    }
  return best
}

/**
 * The list levels of a page's list items by their markers' indent: the leftmost indent is level 0,
 * each indent further in by more than a character the next level, capped at 2.
 */
function listLevels(paragraphs: readonly ParagraphDraft[], charMm: number): RichListLevel[] {
  const steps: number[] = []
  for (const start of paragraphs
    .filter((p) => p.marker)
    .map((p) => p.markerStart)
    .sort((a, b) => a - b))
    if (!steps.length || start - steps[steps.length - 1] > charMm) steps.push(start)
  return paragraphs.map((p) => {
    if (!p.marker) return 0
    let level = 0
    while (level + 1 < steps.length && p.markerStart > steps[level + 1] - charMm) level++
    return Math.min(level, 2) as RichListLevel
  })
}

/** One page's range lines as paragraphs (with their markers, before numbering). */
function rangeParagraphs(
  lines: readonly TextBlockLine[],
  body: BodyMetrics,
): { drafts: ParagraphDraft[]; levels: RichListLevel[] } {
  const widestMm = Math.max(0, ...lines.map((line) => line.end - line.start))
  const drafts: ParagraphDraft[] = []
  let current: ParagraphDraft | null = null
  for (const line of lines) {
    const prev: TextBlockLine | undefined = current?.lines.at(-1)
    if (current && prev && !breaksBetween(prev, line, current, body, widestMm)) {
      current.text += (joinsWithoutSpace(prev) ? '' : ' ') + line.text
      current.lines.push(line)
      continue
    }
    current = startParagraph(line, current?.marker?.style === 'roman')
    drafts.push(current)
  }
  return { drafts, levels: listLevels(drafts, body.charMm) }
}

/**
 * Each numbered item's `start` where its number is not the one the list would count to anyway, so
 * the text box shows the source's numbers (counted as `listMarkers` counts them).
 */
function numberLists(paragraphs: TextBlockParagraph[], numbers: (number | null)[]): void {
  const counts: (number | undefined)[] = [undefined, undefined, undefined]
  const kinds: (string | undefined)[] = [undefined, undefined, undefined]
  paragraphs.forEach((paragraph, i) => {
    const list = paragraph.list
    if (!list) {
      counts.fill(undefined)
      kinds.fill(undefined)
      return
    }
    for (let level = list.level + 1; level < counts.length; level++) {
      counts[level] = undefined
      kinds[level] = undefined
    }
    if (list.kind === 'bullet') {
      counts[list.level] = undefined
      kinds[list.level] = undefined
      return
    }
    // Another counted kind at this level restarts the count, as `listMarkers` does.
    const previous = kinds[list.level] === list.kind ? counts[list.level] : undefined
    const counted = (previous ?? 0) + 1
    const number = numbers[i] ?? counted
    if (number !== counted) list.start = number
    counts[list.level] = number
    kinds[list.level] = list.kind
  })
}

// ---------------------------------------------------------------------------------------------
// A rectangle's columns
// ---------------------------------------------------------------------------------------------

/** A rectangle's rows set in columns: each row's text by column, and the columns' tab stops. */
export interface TextBlockColumns {
  /** Per row, its cells by column; a column the row skips is empty, trailing ones left out. */
  rows: string[][]
  /** Where each column after the first starts, mm from `originMm`. */
  stopsMm: number[]
}

/**
 * A rectangle's rows in columns: every cell's start gathered into columns, a column taking the
 * cells that start within `TEXT_BLOCKS.columnSpread` text heights (`heightMm`) of its first, at the
 * leftmost of them (a left tab stop); each row's cells set in the column they start in, a skipped
 * column left empty. A cell that would fall in a column already taken in its row goes in the next
 * one, past the last it joins the cell before with a space. The stops are the columns after the
 * first, from `originMm` along the text direction.
 */
export function rectColumns(
  lines: readonly Pick<TextBlockLine, 'cells'>[],
  originMm: number,
  heightMm: number,
): TextBlockColumns {
  const starts = lines.flatMap((line) => (line.cells ?? []).map((cell) => cell.start))
  starts.sort((a, b) => a - b)
  const spread = TEXT_BLOCKS.columnSpread * heightMm
  const columns: { from: number; to: number }[] = []
  for (const start of starts) {
    const last = columns.at(-1)
    if (last && start - last.from <= spread) last.to = start
    else columns.push({ from: start, to: start })
  }
  // The last column starting at or before the cell (the first for a cell before every column).
  const columnOf = (start: number) => {
    let at = 0
    columns.forEach((column, i) => {
      if (column.from <= start) at = i
    })
    return at
  }
  const rows = lines.map((line) => {
    const row: string[] = []
    for (const cell of line.cells ?? []) {
      const text = cell.text.replaceAll(SOFT_HYPHEN, '')
      const at = Math.max(columnOf(cell.start), row.length)
      if (at >= columns.length && row.length) row[row.length - 1] += ` ${text}`
      else {
        while (row.length < at) row.push('')
        row.push(text)
      }
    }
    return row
  })
  return { rows, stopsMm: columns.slice(1).map((column) => column.from - originMm) }
}

/** Whether a paragraph's text ends a sentence (a page break after it is a paragraph break). */
const endsSentence = (text: string) => /[.:;!?)]$/.test(text.trimEnd())

/**
 * The paragraphs of a resolved selection (`resolveTextSelection`), in page order. A range: its
 * lines rejoined into paragraphs, split where the line gap, the indent or the height changes, where
 * a line starts with a list marker and after a short line ending `.` `:` `;`; list markers dropped
 * into list items, their level from the indent; a page break joins the paragraphs on either side
 * when the text goes on mid-sentence, else leaves a blank paragraph between. A rectangle: a
 * paragraph per row, its cells set in columns (`rectColumns`) with the columns' tab stops. Every
 * paragraph has its size; one at least
 * `TEXT_BLOCKS.boldRatio` times the body size is bold. A page whose runs are null gives its covered
 * text as one paragraph.
 */
export function textSelectionBlocks(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): TextSelectionBlocks {
  const pageLines = pages.map(({ pageId, selection }) => {
    const runs = runsOf(pageId)
    return { selection, lines: runs ? selectionLines(selection, runs) : null }
  })
  const body = bodyMetrics(pageLines.flatMap(({ lines }) => (lines ? [lines] : [])))
  const bodySizePt = textSizePt(body.heightMm)
  const fallback = (text: string): TextBlockParagraph => ({
    text,
    sizePt: bodySizePt,
    bold: false,
    family: TEXT_BLOCK_FAMILIES.sans,
  })
  const paragraphs: TextBlockParagraph[] = []
  const numbers: (number | null)[] = []
  const add = (paragraph: TextBlockParagraph, number: number | null = null) => {
    paragraphs.push(paragraph)
    numbers.push(number)
  }
  for (const { selection, lines } of pageLines) {
    const prev = paragraphs.at(-1)
    let page: { paragraph: TextBlockParagraph; number: number | null }[]
    if (!lines) page = selection.text ? [{ paragraph: fallback(selection.text), number: null }] : []
    else if (isRectSelection(selection)) {
      // The columns from the hull's left edge, where the text box's content starts.
      const { u } = selectionFrame(selection)
      const origin = Math.min(...selection.quads.flat().map((p) => dot(p, u)))
      const { rows, stopsMm } = rectColumns(lines, origin, body.heightMm)
      page = lines.map((line, i) => ({
        paragraph: {
          text: rows[i].join('\t'),
          sizePt: textSizePt(line.heightMm),
          bold: false,
          family: line.family,
          cells: rows[i],
          tabStopsMm: stopsMm,
        },
        number: null,
      }))
    } else {
      const { drafts, levels } = rangeParagraphs(lines, body)
      page = drafts.map((draft, i) => ({
        paragraph: { ...finishParagraph(draft, levels[i]), bold: false },
        number: draft.marker?.number ?? null,
      }))
    }
    const first = page[0]
    if (prev && first) {
      // Pages: the text going on mid-sentence joins across the break, else a blank line between.
      const goesOn =
        prev.text.length > 0 &&
        !endsSentence(prev.text) &&
        !first.paragraph.list &&
        first.paragraph.sizePt === prev.sizePt
      if (goesOn) {
        prev.text += (/\p{L}-$/u.test(prev.text) ? '' : ' ') + first.paragraph.text
        page.shift()
      } else add({ ...fallback(''), sizePt: prev.sizePt, family: prev.family })
    }
    for (const { paragraph, number } of page) add(paragraph, number)
  }
  for (const paragraph of paragraphs)
    paragraph.bold =
      paragraph.text.length > 0 && paragraph.sizePt >= bodySizePt * TEXT_BLOCKS.boldRatio
  numberLists(paragraphs, numbers)
  return {
    paragraphs,
    bodySizePt,
    family: majorityFamily(pageLines.flatMap(({ lines }) => lines ?? [])),
  }
}

/**
 * The blocks as a text box's rich text: a paragraph per block (a list item with its list), one run
 * each; a rectangle's row its cells joined by tabs, with its tab stops (`richTextWithTabStops`).
 * The body's size and family are the box's font (`textSelectionTextBoxDraft`), so a run carries no
 * family and only a paragraph of another size than the body's (a heading) carries its size and
 * weight: a markup type's font then takes effect on the box.
 */
export function textBlocksContent(blocks: TextSelectionBlocks): PdfRichText {
  return {
    paragraphs: blocks.paragraphs.map((paragraph) => {
      const format = {
        ...(paragraph.sizePt !== blocks.bodySizePt ? { sizePt: paragraph.sizePt } : {}),
        ...(paragraph.bold ? { bold: true } : {}),
      }
      if (paragraph.cells)
        return richTextWithTabStops<PdfFontFamily>(
          [paragraph.cells],
          paragraph.tabStopsMm ?? [],
          format,
        ).paragraphs[0]
      return {
        ...(paragraph.list ? { list: { ...paragraph.list } } : {}),
        runs: paragraph.text ? [{ text: paragraph.text, ...format }] : [],
      }
    }),
  }
}

// ---------------------------------------------------------------------------------------------
// Where the text lies
// ---------------------------------------------------------------------------------------------

/** The hull of a selection's text on its first page, turned with the text. */
export interface TextSelectionHull {
  pageId: string
  /** The top-left corner as the text reads, page mm. */
  topLeft: Point2
  /** Along the text and across it, mm. */
  widthMm: number
  heightMm: number
  /** The text's turn: its baseline's direction, degrees counter-clockwise (0 for level text). */
  rotationDeg: number
}

/** A turn this near level reads as level, degrees. */
const LEVEL_TOLERANCE_DEG = 0.5

/** A turn as a box takes it: degrees in [0, 360), within `LEVEL_TOLERANCE_DEG` of level as 0. */
function boxTurnDeg(u: Point2): number {
  const deg = ((((Math.atan2(u.y, u.x) * 180) / Math.PI) % 360) + 360) % 360
  return deg < LEVEL_TOLERANCE_DEG || 360 - deg < LEVEL_TOLERANCE_DEG ? 0 : deg
}

/** The hull of `quads` in the frame of `frameQuad`'s text (along the baseline and up across it). */
function quadsHull(
  pageId: string,
  quads: readonly PdfQuad[],
  frameQuad: PdfQuad,
): TextSelectionHull {
  const { u, v } = quadFrame(frameQuad)
  const corners = quads.flat()
  const s = corners.map((p) => dot(p, u))
  const t = corners.map((p) => dot(p, v))
  const sMin = Math.min(...s)
  const tMax = Math.max(...t)
  return {
    pageId,
    topLeft: { x: u.x * sMin + v.x * tMax, y: u.y * sMin + v.y * tMax },
    widthMm: Math.max(...s) - sMin,
    heightMm: tMax - Math.min(...t),
    rotationDeg: boxTurnDeg(u),
  }
}

/**
 * The hull of the selection's quads on its first page, in the frame of its first part's text
 * (along the baseline and up across it). Null when it covers nothing.
 */
export function textSelectionHull(
  pages: readonly PdfPageTextSelection[],
): TextSelectionHull | null {
  const first = pages[0]
  const quads = first?.selection.quads ?? []
  if (!first || !quads.length) return null
  return quadsHull(first.pageId, quads, quads[0])
}

/**
 * The hulls of the selection's text on its first page, in the frame of its first part's text, as
 * `textSelectionHull`: a range's one per line (its parts between the runs' line ends, as Copy
 * breaks them), a rectangle's one over all its rows. A page whose runs are null gives one hull.
 * Empty when it covers nothing.
 */
export function textSelectionLineHulls(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): TextSelectionHull[] {
  const first = pages[0]
  const quads = first?.selection.quads ?? []
  if (!first || !quads.length) return []
  const { pageId, selection } = first
  const runs = runsOf(pageId)
  if (isRectSelection(selection) || !runs) return [quadsHull(pageId, quads, quads[0])]
  const lines: PdfQuad[][] = []
  selection.parts.forEach((part, i) => {
    const prev = selection.parts[i - 1]
    if (!prev || lineEndsBetween(runs, prev.run, part.run)) lines.push([])
    lines[lines.length - 1].push(part.quad)
  })
  return lines.map((line) => quadsHull(pageId, line, quads[0]))
}
