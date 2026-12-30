/**
 * Text selection on a PDF page, for the text highlight tool (PDF-2 brief, P2-i) and the Select text
 * tool: carets, the characters between two carets in the page's reading order (pdf.js run order),
 * words and lines at a caret, a rectangle whatever the reading order, and the saved-nowhere
 * selection of a pane resolved to quads and text per page.
 *
 * pdf.js gives no per-character positions. A run's characters are placed by offsets along its
 * baseline: measured ones where a `TextMeasurer` is given (`createRunOffsets`), an even split by
 * character count otherwise (tests, workers). Pure; the canvas measurer lives in `text-measurer.ts`.
 */
import {
  PAGE_TEXT_ASCENT as TEXT_ASCENT,
  PAGE_TEXT_DESCENT as TEXT_DESCENT,
  type PdfBox,
  type PdfTextRun,
} from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfQuad } from '../../model/markup'

/** A place between characters: before character `char` of run `run` (`char` = length: after it). */
export interface TextCaret {
  run: number
  char: number
}

/** A span of a page's text between two carets, `start` before `end` in reading order. */
export interface TextRange {
  start: TextCaret
  end: TextCaret
}

// ---------------------------------------------------------------------------------------------
// Character offsets
// ---------------------------------------------------------------------------------------------

/**
 * Measures a text in a font family: the cumulative advance widths before each character and after
 * the last (length `text.length + 1`, starting at 0, in any unit), or null when it cannot measure.
 */
export type TextMeasurer = (
  text: string,
  fontFamily: string | undefined,
) => readonly number[] | null

/**
 * The character offsets of a run: fractions of its baseline from 0 to 1, one before each character
 * and one after the last (length `text.length + 1`), or null for the even split.
 */
export type RunOffsets = (run: PdfTextRun) => readonly number[] | null

/**
 * Cumulative advance widths scaled to fractions of the run's length, so the last is 1 whatever the
 * measuring font's width. Null when they do not fit `charCount` characters, are not finite, go
 * backwards or have no width.
 */
export function offsetFractions(
  advances: readonly number[] | null | undefined,
  charCount: number,
): number[] | null {
  if (!advances || charCount < 1 || advances.length !== charCount + 1) return null
  const first = advances[0]
  const total = advances[charCount] - first
  if (!Number.isFinite(first) || !Number.isFinite(total) || total <= 0) return null
  const out: number[] = []
  let prev = 0
  for (let i = 0; i <= charCount; i++) {
    const f = (advances[i] - first) / total
    if (!Number.isFinite(f) || f < prev - 1e-9) return null
    prev = Math.min(Math.max(f, prev), 1)
    out.push(prev)
  }
  out[charCount] = 1
  return out
}

/** A run's measured offsets (`measurer` in the run's font family), or null for the even split. */
export function measureRunOffsets(run: PdfTextRun, measurer: TextMeasurer): number[] | null {
  if (run.text.length === 0) return null
  return offsetFractions(measurer(run.text, run.fontFamily), run.text.length)
}

/**
 * Offsets measured once per run and kept while the run lives (a page's runs are the cache's keys).
 * Without a measurer every run answers null, the even split.
 */
export function createRunOffsets(measurer: TextMeasurer | null | undefined): RunOffsets {
  if (!measurer) return () => null
  const cache = new WeakMap<PdfTextRun, number[] | null>()
  return (run) => {
    const known = cache.get(run)
    if (known !== undefined) return known
    const measured = measureRunOffsets(run, measurer)
    cache.set(run, measured)
    return measured
  }
}

/** The fraction along the run's baseline of the place before character `index`. */
function fractionAt(run: PdfTextRun, index: number, offsets: RunOffsets | undefined): number {
  const n = run.text.length
  const measured = offsets?.(run)
  if (measured && measured.length === n + 1) return measured[Math.min(Math.max(index, 0), n)]
  return Math.min(Math.max(index, 0), n) / Math.max(n, 1)
}

/** The place between characters nearest the fraction `along` of the run's baseline. */
function charNearest(run: PdfTextRun, along: number, offsets: RunOffsets | undefined): number {
  const n = run.text.length
  const measured = offsets?.(run)
  if (!measured || measured.length !== n + 1) return Math.round(along * n)
  let best = 0
  for (let i = 1; i <= n; i++) {
    if (Math.abs(measured[i] - along) < Math.abs(measured[best] - along)) best = i
  }
  return best
}

// ---------------------------------------------------------------------------------------------
// Carets and the range between two
// ---------------------------------------------------------------------------------------------

interface RunFrame {
  start: Point2
  /** Unit direction of the baseline. */
  u: Point2
  /** Unit up direction. */
  v: Point2
  length: number
  height: number
}

function runFrame(run: PdfTextRun): RunFrame {
  const dx = run.endMm.x - run.startMm.x
  const dy = run.endMm.y - run.startMm.y
  const length = Math.hypot(dx, dy)
  const height = Math.hypot(run.upMm.x, run.upMm.y)
  const u = length > 0 ? { x: dx / length, y: dy / length } : { x: 1, y: 0 }
  const v = height > 0 ? { x: run.upMm.x / height, y: run.upMm.y / height } : { x: -u.y, y: u.x }
  return { start: run.startMm, u, v, length, height }
}

/** Where a point lies against one run's glyph band, in the run's own frame. */
interface RunPlace {
  index: number
  frame: RunFrame
  /** Distance beyond the band's ends along the baseline (0 beside the band). */
  outS: number
  /** Distance above or below the band (0 at its height): how far the point is from the line. */
  outT: number
  /** Distance to the band (0 inside). */
  distance: number
  /** The fraction along the baseline nearest the point. */
  along: number
}

function runPlace(index: number, frame: RunFrame, point: Point2): RunPlace {
  const px = point.x - frame.start.x
  const py = point.y - frame.start.y
  const s = px * frame.u.x + py * frame.u.y
  const t = px * frame.v.x + py * frame.v.y
  const outS = s < 0 ? -s : s > frame.length ? s - frame.length : 0
  const low = -TEXT_DESCENT * frame.height
  const high = TEXT_ASCENT * frame.height
  const outT = t < low ? low - t : t > high ? t - high : 0
  return {
    index,
    frame,
    outS,
    outT,
    distance: Math.hypot(outS, outT),
    along: frame.length > 0 ? Math.min(Math.max(s / frame.length, 0), 1) : 0,
  }
}

/** Whether a run holds any character to select. */
const selectable = (run: PdfTextRun) => run.text.trim().length > 0

/** Policy of the caret's line choice (`caretAt`). */
const CARET_LINE = Object.freeze({
  /** Distances closer than this are the same, mm. */
  epsilonMm: 1e-6,
  /** Runs whose baselines turn less than this against each other read as one text direction. */
  parallelCos: Math.cos((10 * Math.PI) / 180),
  /** A line's block: the lines before and after it within this many text heights of its baseline. */
  blockLines: 2.5,
  /** A block may lie this many text heights farther along than the nearest run and still be taken. */
  blockSlack: 0.5,
  /** Runs looked at on each side of a run for its block (pages whose runs end no line). */
  blockScan: 96,
})

const parallelFrames = (a: RunFrame, b: RunFrame) =>
  a.u.x * b.u.x + a.u.y * b.u.y >= CARET_LINE.parallelCos && a.v.x * b.v.x + a.v.y * b.v.y > 0

/**
 * How far `point` lies beyond the ends of a run's block, along its baseline. The block is the
 * run's own line and the lines before and after it in reading order, where they run parallel and
 * close to it and lie over or under it (their extents along the baseline meet, give or take a text
 * height): the paragraph or column around the line. 0 when one of those lines spans the point.
 */
function blockReach(runs: readonly PdfTextRun[], place: RunPlace, point: Point2): number {
  const { index, frame } = place
  const height = Math.max(frame.height, 1e-9)
  let lo = index
  for (let lines = 0; lo > 0 && index - lo < CARET_LINE.blockScan; lo--)
    if (runs[lo - 1].endsLine && ++lines > 1) break
  let hi = index
  for (let lines = 0; hi < runs.length - 1 && hi - index < CARET_LINE.blockScan; hi++)
    if (runs[hi].endsLine && ++lines > 1) break
  // Each line's extent along the run's baseline, measured from the run's start.
  type Extent = { from: number; to: number; own: boolean }
  const lines: Extent[] = []
  let line: Extent | null = null
  for (let i = lo; i <= hi; i++) {
    const run = runs[i]
    if (selectable(run)) {
      const other = i === index ? frame : runFrame(run)
      const dx = other.start.x - frame.start.x
      const dy = other.start.y - frame.start.y
      const near =
        i === index ||
        (parallelFrames(other, frame) &&
          Math.abs(dx * frame.v.x + dy * frame.v.y) <= CARET_LINE.blockLines * height)
      if (near) {
        const from = dx * frame.u.x + dy * frame.u.y
        const to = from + other.length
        line = line
          ? {
              from: Math.min(line.from, from),
              to: Math.max(line.to, to),
              own: line.own || i === index,
            }
          : { from, to, own: i === index }
      }
    }
    if ((run.endsLine || i === hi) && line) {
      lines.push(line)
      line = null
    }
  }
  const own = lines.find((candidate) => candidate.own)
  if (!own) return place.outS
  const along = (point.x - frame.start.x) * frame.u.x + (point.y - frame.start.y) * frame.u.y
  let reach = Number.POSITIVE_INFINITY
  for (const extent of lines) {
    const stacked = extent.to >= own.from - height && extent.from <= own.to + height
    if (extent !== own && !stacked) continue
    const out =
      along < extent.from ? extent.from - along : along > extent.to ? along - extent.to : 0
    reach = Math.min(reach, out)
  }
  return reach
}

/**
 * The caret at `point` (page mm), the line first and then the place along it, so a point in the
 * margin beside a short line stays on that line instead of jumping to a longer line next to it.
 *
 * The nearest glyph band gives the text the point is at. When the point is above or below that
 * band, a run of the same direction whose band is nearer in height (it holds the point's height, or
 * comes closer to it) is the point's line, provided it belongs there: its block (`blockReach`: its
 * own line and its neighbors in reading order) reaches the point along the baseline about as near
 * as the nearest run does. That keeps a line of another column, or a label elsewhere on a drawing
 * that happens to sit at the point's height, from taking it. Among such lines the nearest in
 * height wins, then the nearest along it, then the first in reading order. Along the chosen run the
 * caret is between the characters nearest the point (its start or end beside the run).
 *
 * Null without text, or when no band is within `maxDistanceMm`; only runs within that distance are
 * candidates.
 */
export function caretAt(
  runs: readonly PdfTextRun[],
  point: Point2,
  maxDistanceMm = Number.POSITIVE_INFINITY,
  offsets?: RunOffsets,
): TextCaret | null {
  const places: RunPlace[] = []
  let nearest: RunPlace | null = null
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index]
    if (!selectable(run)) continue
    const place = runPlace(index, runFrame(run), point)
    if (!(place.distance <= maxDistanceMm)) continue
    places.push(place)
    if (!nearest || place.distance < nearest.distance) nearest = place
  }
  if (!nearest) return null
  const chosen = lineAt(runs, places, nearest, point)
  return { run: chosen.index, char: charNearest(runs[chosen.index], chosen.along, offsets) }
}

/** The run of the point's line among `places` (see `caretAt`); `nearest` when no line is nearer. */
function lineAt(
  runs: readonly PdfTextRun[],
  places: readonly RunPlace[],
  nearest: RunPlace,
  point: Point2,
): RunPlace {
  const eps = CARET_LINE.epsilonMm
  if (nearest.outT <= eps) return nearest
  const limit = nearest.outS + CARET_LINE.blockSlack * nearest.frame.height
  let best: RunPlace | null = null
  for (const place of places) {
    if (place === nearest || place.outT >= nearest.outT - eps) continue
    const better =
      !best ||
      place.outT < best.outT - eps ||
      (place.outT <= best.outT + eps && place.outS < best.outS - eps)
    if (!better || !parallelFrames(place.frame, nearest.frame)) continue
    if (blockReach(runs, place, point) <= limit) best = place
  }
  return best ?? nearest
}

const before = (a: TextCaret, b: TextCaret) =>
  a.run < b.run || (a.run === b.run && a.char <= b.char)

/** Whether two carets are the same place. */
export const sameCaret = (a: TextCaret, b: TextCaret): boolean =>
  a.run === b.run && a.char === b.char

/** One run's selected part: its quad and its characters. */
export interface TextSelectionPart {
  run: number
  from: number
  to: number
  quad: PdfQuad
  text: string
}

/** What a drag selects: one part per run it touches, and the covered text (`/Contents`). */
export interface TextSelection {
  parts: TextSelectionPart[]
  quads: PdfQuad[]
  text: string
}

/** A selection of nothing (a new object each time, so callers may keep and change it). */
export const emptyTextSelection = (): TextSelection => ({ parts: [], quads: [], text: '' })

/** The point of the run's baseline before character `index`. */
function baselinePoint(run: PdfTextRun, index: number, offsets: RunOffsets | undefined): Point2 {
  const f = fractionAt(run, index, offsets)
  return {
    x: run.startMm.x + (run.endMm.x - run.startMm.x) * f,
    y: run.startMm.y + (run.endMm.y - run.startMm.y) * f,
  }
}

/**
 * The quad over characters `[from, to)` of a run (corners: lower-left, lower-right, upper-right,
 * upper-left), by the run's measured `offsets` or the even split.
 */
export function runQuad(run: PdfTextRun, from: number, to: number, offsets?: RunOffsets): PdfQuad {
  const p = baselinePoint(run, from, offsets)
  const q = baselinePoint(run, to, offsets)
  const shift = (base: Point2, k: number): Point2 => ({
    x: base.x + run.upMm.x * k,
    y: base.y + run.upMm.y * k,
  })
  return [
    shift(p, -TEXT_DESCENT),
    shift(q, -TEXT_DESCENT),
    shift(q, TEXT_ASCENT),
    shift(p, TEXT_ASCENT),
  ]
}

/** Whether a space separates two runs in the covered text (a new line or a word gap). */
function spaceBetween(prev: PdfTextRun, next: PdfTextRun): boolean {
  if (prev.endsLine) return true
  if (/\s$/.test(prev.text) || /^\s/.test(next.text)) return false
  const frame = runFrame(prev)
  const dx = next.startMm.x - prev.endMm.x
  const dy = next.startMm.y - prev.endMm.y
  const ahead = dx * frame.u.x + dy * frame.u.y
  const aside = Math.abs(dx * frame.v.x + dy * frame.v.y)
  const h = Math.max(frame.height, 1e-9)
  return aside > h * 0.5 || ahead > h * 0.25 || ahead < -h * 0.5
}

const isSpace = (ch: string | undefined) => ch !== undefined && /\s/.test(ch)

/** Whether white space next to a part was left out of it (a part never starts or ends with any). */
const trimmedAfter = (runs: readonly PdfTextRun[], part: TextSelectionPart) =>
  isSpace(runs[part.run]?.text[part.to])
const trimmedBefore = (runs: readonly PdfTextRun[], part: TextSelectionPart) =>
  part.from > 0 && isSpace(runs[part.run]?.text[part.from - 1])

/**
 * Whether a space separates two parts that follow each other in reading order: white space a part
 * left out at the boundary, or what separates their runs (a line end or a word gap).
 */
export function spaceBetweenParts(
  runs: readonly PdfTextRun[],
  prev: TextSelectionPart,
  next: TextSelectionPart,
): boolean {
  if (trimmedAfter(runs, prev) || trimmedBefore(runs, next)) return true
  const a = runs[prev.run]
  const b = runs[next.run]
  return a !== undefined && b !== undefined && spaceBetween(a, b)
}

/** Characters `[from, to)` of run `r` as a part, white space at its ends left out; null if empty. */
function runPart(
  runs: readonly PdfTextRun[],
  r: number,
  from: number,
  to: number,
  offsets: RunOffsets | undefined,
): TextSelectionPart | null {
  const run = runs[r]
  if (!run) return null
  let a = Math.max(from, 0)
  let b = Math.min(to, run.text.length)
  while (a < b && isSpace(run.text[a])) a++
  while (b > a && isSpace(run.text[b - 1])) b--
  if (b <= a) return null
  return { run: r, from: a, to: b, quad: runQuad(run, a, b, offsets), text: run.text.slice(a, b) }
}

/**
 * The characters between carets `a` and `b` (either order). Runs with nothing but white space in
 * the selected span give no quad; white space at either end of a span is left out of its quad.
 */
export function selectionBetween(
  runs: readonly PdfTextRun[],
  a: TextCaret,
  b: TextCaret,
  offsets?: RunOffsets,
): TextSelection {
  const [first, last] = before(a, b) ? [a, b] : [b, a]
  const parts: TextSelectionPart[] = []
  for (let r = Math.max(first.run, 0); r <= Math.min(last.run, runs.length - 1); r++) {
    const from = r === first.run ? first.char : 0
    const to = r === last.run ? last.char : runs[r].text.length
    const part = runPart(runs, r, from, to, offsets)
    if (part) parts.push(part)
  }
  let text = ''
  parts.forEach((part, i) => {
    if (i > 0 && spaceBetweenParts(runs, parts[i - 1], part)) text += ' '
    text += part.text
  })
  return { parts, quads: parts.map((part) => part.quad), text }
}

/** What a drag from `from` to `to` (page mm) selects; empty without text. */
export function selectTextBetween(
  runs: readonly PdfTextRun[],
  from: Point2,
  to: Point2,
  offsets?: RunOffsets,
): TextSelection {
  const a = caretAt(runs, from, Number.POSITIVE_INFINITY, offsets)
  const b = caretAt(runs, to, Number.POSITIVE_INFINITY, offsets)
  if (!a || !b) return emptyTextSelection()
  return selectionBetween(runs, a, b, offsets)
}

/** Whether a page's runs hold any text to mark up. */
export const pageHasText = (runs: readonly PdfTextRun[]): boolean => runs.some(selectable)

// ---------------------------------------------------------------------------------------------
// Words, lines and the whole page
// ---------------------------------------------------------------------------------------------

/**
 * Letters, digits and the marks drawings join them with, so `A-201`, `3/4"` and `2'-6"` are one
 * word each. The typographic quotes and primes count as their straight forms.
 */
const WORD_CHAR = /[\p{L}\p{N}\-/.'"#’”′″]/u

/** Whether a character belongs to a word (see `WORD_CHAR`). */
export const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && WORD_CHAR.test(ch)

/** A character's place: character `char` of run `run`. */
interface CharAt {
  run: number
  char: number
}

/**
 * The character after a caret: the next of its run, or the first of the next run when the two runs
 * touch without a space. Null at a line end, a word gap or the end of the text.
 */
function charAfter(runs: readonly PdfTextRun[], caret: TextCaret): CharAt | null {
  const run = runs[caret.run]
  if (!run) return null
  if (caret.char < run.text.length) return { run: caret.run, char: Math.max(caret.char, 0) }
  const next = runs[caret.run + 1]
  if (!next || next.text.length === 0 || spaceBetween(run, next)) return null
  return { run: caret.run + 1, char: 0 }
}

/** The character before a caret, across a run boundary as `charAfter`. */
function charBefore(runs: readonly PdfTextRun[], caret: TextCaret): CharAt | null {
  const run = runs[caret.run]
  if (!run) return null
  if (caret.char > 0) return { run: caret.run, char: Math.min(caret.char, run.text.length) - 1 }
  const prev = runs[caret.run - 1]
  if (!prev || prev.text.length === 0 || spaceBetween(prev, run)) return null
  return { run: caret.run - 1, char: prev.text.length - 1 }
}

const charOf = (runs: readonly PdfTextRun[], at: CharAt | null) =>
  at ? runs[at.run]?.text[at.char] : undefined

/**
 * The word at a caret: the word the character after it belongs to, else the one before it (so a
 * caret at either end of a word gives the word). A caret beside a mark that is no word character
 * (a comma, a bracket) gives that one character; a caret between white space gives an empty range.
 * A word continues across runs that touch without a space.
 */
export function wordRangeAt(runs: readonly PdfTextRun[], caret: TextCaret): TextRange {
  const after = charAfter(runs, caret)
  const prior = charBefore(runs, caret)
  const seed = isWordChar(charOf(runs, after))
    ? after
    : isWordChar(charOf(runs, prior))
      ? prior
      : null
  if (!seed) {
    const mark = [after, prior].find((at) => at && !isSpace(charOf(runs, at)))
    if (mark) return { start: { ...mark }, end: { run: mark.run, char: mark.char + 1 } }
    return { start: { ...caret }, end: { ...caret } }
  }
  let first = seed
  for (;;) {
    const prev = charBefore(runs, first)
    if (!prev || !isWordChar(charOf(runs, prev))) break
    first = prev
  }
  let last = seed
  for (;;) {
    const next = charAfter(runs, { run: last.run, char: last.char + 1 })
    if (!next || !isWordChar(charOf(runs, next))) break
    last = next
  }
  return { start: { ...first }, end: { run: last.run, char: last.char + 1 } }
}

/**
 * The line at a caret: from the run after the previous line end up to and including the run that
 * `endsLine` (the last run when none does).
 */
export function lineRangeAt(runs: readonly PdfTextRun[], caret: TextCaret): TextRange {
  if (runs.length === 0) return { start: { ...caret }, end: { ...caret } }
  const at = Math.min(Math.max(caret.run, 0), runs.length - 1)
  let first = at
  while (first > 0 && !runs[first - 1].endsLine) first--
  let last = at
  while (last < runs.length - 1 && !runs[last].endsLine) last++
  return { start: { run: first, char: 0 }, end: { run: last, char: runs[last].text.length } }
}

/**
 * A drag that extends by words (after a double-click): the anchor's word and the word at `focus`
 * and everything between, as the two ends of a range selection. The anchor end is the far end of
 * the anchor's word, so the word stays selected whichever way the drag goes.
 */
export function extendRangeByWords(
  runs: readonly PdfTextRun[],
  anchorWord: TextRange,
  focus: TextCaret,
): { anchor: TextCaret; focus: TextCaret } {
  return extendRange(anchorWord, wordRangeAt(runs, focus))
}

/** As `extendRangeByWords` by lines (a drag after a triple-click). */
export function extendRangeByLines(
  runs: readonly PdfTextRun[],
  anchorLine: TextRange,
  focus: TextCaret,
): { anchor: TextCaret; focus: TextCaret } {
  return extendRange(anchorLine, lineRangeAt(runs, focus))
}

function extendRange(anchor: TextRange, focus: TextRange): { anchor: TextCaret; focus: TextCaret } {
  return before(anchor.start, focus.start)
    ? { anchor: anchor.start, focus: before(anchor.end, focus.end) ? focus.end : anchor.end }
    : { anchor: anchor.end, focus: focus.start }
}

/** All text of a page as a range (first selectable run to the last); null without text. */
export function pageTextRange(runs: readonly PdfTextRun[]): TextRange | null {
  const first = runs.findIndex(selectable)
  if (first < 0) return null
  let last = runs.length - 1
  while (!selectable(runs[last])) last--
  return { start: { run: first, char: 0 }, end: { run: last, char: runs[last].text.length } }
}

/** The selection of all text of a page's runs; empty without text. */
export function selectAllText(runs: readonly PdfTextRun[], offsets?: RunOffsets): TextSelection {
  const range = pageTextRange(runs)
  return range ? selectionBetween(runs, range.start, range.end, offsets) : emptyTextSelection()
}

// ---------------------------------------------------------------------------------------------
// Rectangle selection
// ---------------------------------------------------------------------------------------------

/** What joins a part of a row to the one before it; the first part of a row has `''`. */
export type TextRowJoin = '' | ' ' | '\t'

/** One row of a rectangle selection: its parts along the row and what joins each to the previous. */
export interface TextSelectionRow {
  parts: TextSelectionPart[]
  /** `joins[i]` stands before `parts[i]`: a tab over a gap of more than one text height. */
  joins: TextRowJoin[]
}

/**
 * A rectangle's selection: `parts` and `quads` row by row and along each row, `text` with a space
 * where a row or a gap separates parts, and the rows themselves for Copy.
 */
export interface TextRectSelection extends TextSelection {
  rows: TextSelectionRow[]
}

/** Whether a resolved selection is a rectangle's (it has rows). */
export const isRectSelection = (
  selection: TextSelection | TextRectSelection,
): selection is TextRectSelection => 'rows' in selection

/** Rows gather parts whose baselines differ by at most this share of a text height. */
const ROW_TOLERANCE = 0.5
/** A gap along a row wider than this many text heights is a column gap (a tab in Copy). */
const TAB_GAP = 1
/** A gap wider than this share of a text height is a word gap (`spaceBetween` uses the same). */
const WORD_GAP = 0.25
/** Text directions are gathered in steps of this many degrees to find the dominant one. */
const DIRECTION_STEP_DEG = 5

const boxesMeet = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY

/** A part with where it lies, for sorting into rows. */
interface PlacedPart {
  part: TextSelectionPart
  /** Baseline ends of the part. */
  from: Point2
  to: Point2
  frame: RunFrame
  /** Along the dominant direction (its near and far end) and across it (the baseline). */
  s0: number
  s1: number
  t: number
}

/**
 * The characters whose centers lie inside `box` (page mm), whatever the reading order: per run the
 * span of them (white space at its ends left out), sorted into rows by baseline (within half a text
 * height, across the dominant text direction of the parts) and then along the row.
 */
export function selectTextInBox(
  runs: readonly PdfTextRun[],
  box: PdfBox,
  offsets?: RunOffsets,
): TextRectSelection {
  const area: PdfBox = {
    minX: Math.min(box.minX, box.maxX),
    minY: Math.min(box.minY, box.maxY),
    maxX: Math.max(box.minX, box.maxX),
    maxY: Math.max(box.minY, box.maxY),
  }
  const placed: PlacedPart[] = []
  runs.forEach((run, r) => {
    if (!selectable(run) || !boxesMeet(run.boxMm, area)) return
    const mid = (TEXT_ASCENT - TEXT_DESCENT) / 2
    let first = -1
    let last = -1
    for (let i = 0; i < run.text.length; i++) {
      const p = baselinePoint(run, i, offsets)
      const q = baselinePoint(run, i + 1, offsets)
      const x = (p.x + q.x) / 2 + run.upMm.x * mid
      const y = (p.y + q.y) / 2 + run.upMm.y * mid
      if (x < area.minX || x > area.maxX || y < area.minY || y > area.maxY) continue
      if (first < 0) first = i
      last = i
    }
    if (first < 0) return
    // The centers lie on one line and the box is convex, so the characters inside are one span.
    const part = runPart(runs, r, first, last + 1, offsets)
    if (!part) return
    placed.push({
      part,
      from: baselinePoint(run, part.from, offsets),
      to: baselinePoint(run, part.to, offsets),
      frame: runFrame(run),
      s0: 0,
      s1: 0,
      t: 0,
    })
  })
  if (placed.length === 0) return { ...emptyTextSelection(), rows: [] }

  const { u, v } = dominantDirection(placed)
  for (const item of placed) {
    const a = item.from.x * u.x + item.from.y * u.y
    const b = item.to.x * u.x + item.to.y * u.y
    item.s0 = Math.min(a, b)
    item.s1 = Math.max(a, b)
    item.t = ((item.from.x + item.to.x) * v.x + (item.from.y + item.to.y) * v.y) / 2
  }
  // Rows from the top (highest along the text's up direction); a row keeps its first baseline.
  const byBaseline = [...placed].sort((a, b) => b.t - a.t || a.s0 - b.s0)
  const groups: PlacedPart[][] = []
  for (const item of byBaseline) {
    const row = groups.at(-1)
    const lead = row?.[0]
    if (row && lead && lead.t - item.t <= ROW_TOLERANCE * Math.max(lead.frame.height, 1e-9))
      row.push(item)
    else groups.push([item])
  }
  const rows: TextSelectionRow[] = groups.map((group) => {
    const along = [...group].sort((a, b) => a.s0 - b.s0 || a.part.run - b.part.run)
    return {
      parts: along.map((item) => item.part),
      joins: along.map((item, i) => (i === 0 ? '' : rowJoin(runs, along[i - 1], item))),
    }
  })
  const parts = rows.flatMap((row) => row.parts)
  const text = rows
    .map((row) => row.parts.map((part, i) => (row.joins[i] === '' ? '' : ' ') + part.text).join(''))
    .join(' ')
  return { parts, quads: parts.map((part) => part.quad), text, rows }
}

/** What joins two neighbors of a row: a tab over a column gap, a space over a word gap. */
function rowJoin(runs: readonly PdfTextRun[], prev: PlacedPart, next: PlacedPart): TextRowJoin {
  const height = Math.max(prev.frame.height, next.frame.height, 1e-9)
  const gap = next.s0 - prev.s1
  if (gap > TAB_GAP * height) return '\t'
  if (gap > WORD_GAP * height) return ' '
  return trimmedAfter(runs, prev.part) || trimmedBefore(runs, next.part) ? ' ' : ''
}

/**
 * The direction most of the parts' text runs along (by baseline length, directions gathered in
 * steps of `DIRECTION_STEP_DEG`) and the up direction across it.
 */
function dominantDirection(placed: readonly PlacedPart[]): { u: Point2; v: Point2 } {
  const steps = Math.round(360 / DIRECTION_STEP_DEG)
  const sums = new Map<number, { weight: number; u: Point2; up: Point2 }>()
  let best: { weight: number; u: Point2; up: Point2 } | null = null
  for (const { from, to, frame } of placed) {
    const weight = Math.max(Math.hypot(to.x - from.x, to.y - from.y), 1e-9)
    const angle = (Math.atan2(frame.u.y, frame.u.x) * 180) / Math.PI
    const key = ((Math.round(angle / DIRECTION_STEP_DEG) % steps) + steps) % steps
    const sum = sums.get(key) ?? { weight: 0, u: { x: 0, y: 0 }, up: { x: 0, y: 0 } }
    sum.weight += weight
    sum.u = { x: sum.u.x + frame.u.x * weight, y: sum.u.y + frame.u.y * weight }
    sum.up = { x: sum.up.x + frame.v.x * weight, y: sum.up.y + frame.v.y * weight }
    sums.set(key, sum)
    if (!best || sum.weight > best.weight) best = sum
  }
  const length = best ? Math.hypot(best.u.x, best.u.y) : 0
  const u = best && length > 0 ? { x: best.u.x / length, y: best.u.y / length } : { x: 1, y: 0 }
  const across = { x: -u.y, y: u.x }
  const sign = best && across.x * best.up.x + across.y * best.up.y < 0 ? -1 : 1
  return { u, v: { x: across.x * sign, y: across.y * sign } }
}

// ---------------------------------------------------------------------------------------------
// The pane's text selection
// ---------------------------------------------------------------------------------------------

/** A caret on a page of the document. */
export type PdfPageCaret = TextCaret & { pageId: string }

/**
 * The text selection of a pane (view state: not saved, not in undo). A range runs from `anchor` to
 * `focus` in reading order, over the pages between when they differ; a rectangle selects the
 * characters whose centers lie in `box` (page mm).
 */
export type PdfTextSelection =
  | { kind: 'range'; anchor: PdfPageCaret; focus: PdfPageCaret }
  | { kind: 'rect'; pageId: string; box: PdfBox }

/**
 * Whether every page a selection lies on is shown (`shown`: the pages the pane lays out; in Single
 * Page and Side by Side the shown row). A range is asked for its two ends: the pages between them
 * are between them in the pane as well. A selection with a page that is no longer shown is cleared
 * by the app, so no command acts on a page out of sight.
 */
export function textSelectionShown(
  selection: PdfTextSelection,
  shown: (pageId: string) => boolean,
): boolean {
  return selection.kind === 'rect'
    ? shown(selection.pageId)
    : shown(selection.anchor.pageId) && shown(selection.focus.pageId)
}

/** What a text selection covers on one page. A rectangle's `selection` has rows. */
export interface PdfPageTextSelection {
  pageId: string
  selection: TextSelection | TextRectSelection
}

/**
 * A text selection as parts, quads and text per page, in page order; pages with nothing selected
 * are left out. A range across pages selects the pages between whole (`pageOrder` decides which
 * end comes first). A page whose runs are null (still loading) contributes nothing, as does a
 * range with an end on a page that `pageOrder` does not hold.
 */
export function resolveTextSelection(
  selection: PdfTextSelection,
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
  pageOrder: readonly string[],
  offsets?: RunOffsets,
): PdfPageTextSelection[] {
  const out: PdfPageTextSelection[] = []
  const add = (pageId: string, resolved: TextSelection | TextRectSelection) => {
    if (resolved.parts.length > 0) out.push({ pageId, selection: resolved })
  }
  if (selection.kind === 'rect') {
    const runs = runsOf(selection.pageId)
    if (runs) add(selection.pageId, selectTextInBox(runs, selection.box, offsets))
    return out
  }
  const { anchor, focus } = selection
  if (anchor.pageId === focus.pageId) {
    const runs = runsOf(anchor.pageId)
    if (runs) add(anchor.pageId, selectionBetween(runs, anchor, focus, offsets))
    return out
  }
  const a = pageOrder.indexOf(anchor.pageId)
  const f = pageOrder.indexOf(focus.pageId)
  if (a < 0 || f < 0) return out
  const [first, last, from, to] = a < f ? [anchor, focus, a, f] : [focus, anchor, f, a]
  for (let i = from; i <= to; i++) {
    const pageId = pageOrder[i]
    const runs = runsOf(pageId)
    if (!runs) continue
    const range = pageTextRange(runs)
    if (!range) continue
    const start = i === from ? first : range.start
    const end = i === to ? last : range.end
    // An end caret outside the page's text (before its first run on the last page) selects nothing.
    if (!before(start, end)) continue
    add(pageId, selectionBetween(runs, start, end, offsets))
  }
  return out
}

/**
 * The number of characters a resolved selection covers, for the bar's title ("Text · n
 * characters"): the characters of its text, the spaces between words and runs included, a
 * character outside the basic plane counted once.
 */
export function textSelectionCharCount(pages: readonly PdfPageTextSelection[]): number {
  return pages.reduce((count, { selection }) => count + [...selection.text].length, 0)
}
