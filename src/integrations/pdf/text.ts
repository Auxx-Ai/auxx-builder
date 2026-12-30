/**
 * Text of PDF pages for search: pdf.js `getTextContent` items as runs with their place in page
 * millimetres, and a pure search over the pages' runs returning hits with their page and boxes (the
 * left panel's search).
 */
import {
  type PdfBox,
  type PdfPageFrame,
  type PdfPoint,
  mmPerUserUnit,
  userSpaceToPageMm,
} from './page-geometry'

/**
 * One run of text in page millimetres. The run lies along its baseline from `startMm` to `endMm`;
 * `upMm` is the font height across it (the text's up direction). `boxMm` bounds its glyphs.
 */
export interface PdfTextRun {
  text: string
  startMm: PdfPoint
  endMm: PdfPoint
  upMm: PdfPoint
  boxMm: PdfBox
  /** The run ends a line (pdf.js `hasEOL`). */
  endsLine: boolean
  /**
   * The baseline's direction, degrees counterclockwise from the page's x axis in [0, 360) (90 reads
   * upwards), from the text matrix, not from the run's box. Always set by `textRunsFromItems`; runs
   * made by hand may leave it out (then read it from start to end).
   */
  angleDeg?: number
  /**
   * The font family pdf.js names for the run in the text content's `styles`: mostly a generic
   * family (`sans-serif`, `serif`, `monospace`), sometimes the font's own name. Absent when the
   * styles do not name one.
   */
  fontFamily?: string
  /**
   * Where the run came from: absent or `'pdf'` for native PDF text, `'shx-annotation'` for an
   * AutoCAD SHX Text annotation, `'ocr'` for local OCR.
   */
  source?: 'pdf' | 'shx-annotation' | 'ocr'
  /** Recognition confidence in [0, 1] when `source === 'ocr'`. */
  confidence?: number
}

/** The three classes a page font falls back to when the browser does not have it. */
export type PdfTextFontClass = 'serif' | 'sans' | 'mono'

/** The class of a font family name; sans for a name that says nothing (the commonest on drawings). */
export function pdfTextFontClass(fontFamily: string | undefined): PdfTextFontClass {
  const name = (fontFamily ?? '').toLowerCase()
  if (/mono|courier|consol|menlo|typewriter|fixed/.test(name)) return 'mono'
  if (/sans|arial|helvet|verdana|tahoma|calibri|segoe|roboto|inter\b|gothic|grotesk/.test(name))
    return 'sans'
  if (/serif|times|georgia|garamond|palatino|cambria|roman|minion|bookman|century/.test(name))
    return 'serif'
  return 'sans'
}

/** The runs of one page. */
export interface PdfPageText {
  pageIndex: number
  runs: readonly PdfTextRun[]
}

/** A text item of pdf.js (only what is read here); marked-content items have no `str`. */
export interface PdfTextItemLike {
  str?: unknown
  transform?: readonly number[]
  width?: unknown
  hasEOL?: unknown
  /** The key of the item's font in the text content's `styles`. */
  fontName?: unknown
}

/** The `styles` of pdf.js text content (only what is read here), by an item's `fontName`. */
export type PdfTextStylesLike = Readonly<Record<string, { fontFamily?: unknown } | undefined>>

/**
 * Below the baseline and above it, as fractions of the font height: a typical Latin font, since a
 * page's own fonts give pdf.js no vertical metrics. Run boxes, search hits and the text highlight
 * tool's quads (`pdf/tools/text/text-selection.ts`) share them.
 */
export const PAGE_TEXT_DESCENT = 0.2
export const PAGE_TEXT_ASCENT = 0.8

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

const CONTROL_CHARACTER = /(?![\t\n\r])\p{Cc}/gu
const BEFORE_HYPHEN = /[\p{L}\p{N}'"′″’”)]/u
const AFTER_HYPHEN = /[\p{L}\p{N}.(]/u

/**
 * A run's text with its control characters made plain. A font without a usable character map gives
 * its hyphen as one (`2'\x180"`, `PLAN \x18 LEVEL 1`): a hyphen where one fits, between two
 * characters or two words, else a space. One character for one character, so offsets and the
 * shares of a run's box stay right. Tabs and line breaks are left alone.
 */
export function plainControlCharacters(text: string): string {
  return text.replace(CONTROL_CHARACTER, (_control, at: number) => {
    const spaced = text[at - 1] === ' ' && text[at + 1] === ' '
    const reach = spaced ? 2 : 1
    const fits =
      BEFORE_HYPHEN.test(text[at - reach] ?? '') && AFTER_HYPHEN.test(text[at + reach] ?? '')
    return fits ? '-' : ' '
  })
}

/**
 * The page's text items as runs in page millimetres. Empty strings only end the previous line.
 * With the text content's `styles`, each run carries its font family.
 */
export function textRunsFromItems(
  items: readonly PdfTextItemLike[],
  frame: PdfPageFrame,
  styles?: PdfTextStylesLike,
): PdfTextRun[] {
  const mm = mmPerUserUnit(frame)
  const runs: PdfTextRun[] = []
  for (const item of items) {
    if (typeof item.str !== 'string' || !item.transform || item.transform.length < 6) continue
    const [a, b, c, d, e, f] = item.transform.map(num)
    const text = plainControlCharacters(item.str)
    if (text.trim().length === 0) {
      const last = runs.at(-1)
      if (last && item.hasEOL === true) last.endsLine = true
      else if (last && text.length > 0 && !last.text.endsWith(' ')) last.text += ' '
      continue
    }
    const along = Math.hypot(a, b)
    const across = Math.hypot(c, d)
    const ux = along > 0 ? a / along : 1
    const uy = along > 0 ? b / along : 0
    // Text whose y axis is degenerate reads as upright at a right angle to its baseline.
    const vx = across > 0 ? c / across : -uy
    const vy = across > 0 ? d / across : ux
    const height = (across > 0 ? across : along) * mm
    const width = runWidthMm(num(item.width) * mm, height, text, ux, uy)
    const startMm = userSpaceToPageMm(frame, { x: e, y: f })
    const endMm = { x: startMm.x + ux * width, y: startMm.y + uy * width }
    const upMm = { x: vx * height, y: vy * height }
    const run: PdfTextRun = {
      text,
      startMm,
      endMm,
      upMm,
      boxMm: runBox(startMm, endMm, upMm, 0, 1),
      endsLine: item.hasEOL === true,
      angleDeg: angleOf(ux, uy),
    }
    const family = typeof item.fontName === 'string' ? styles?.[item.fontName]?.fontFamily : null
    if (typeof family === 'string' && family.trim().length > 0) run.fontFamily = family.trim()
    runs.push(run)
  }
  return runs
}

/** A direction's angle, degrees counterclockwise in [0, 360) at 0.1°. */
function angleOf(ux: number, uy: number): number {
  const degrees = Math.round(((Math.atan2(uy, ux) * 180) / Math.PI) * 10) / 10
  return ((degrees % 360) + 360) % 360
}

/**
 * A run's length along its baseline: pdf.js's width, unless it cannot be the text's (none, or for a
 * turned run far wider than its letters can be), then an estimate from the font height and the
 * letters, so the box follows the run's turn: a rotated tag's box is tall, not wide.
 */
function runWidthMm(width: number, height: number, text: string, ux: number, uy: number): number {
  const letters = text.replace(/\s/g, '').length
  const estimate = 0.6 * height * letters
  if (!(width > 0.1 * estimate)) return estimate
  const turned = Math.abs(uy) > 0.02 && Math.abs(ux) < 0.9998
  return turned && width > 2.5 * height * Math.max(letters, 1) ? estimate : width
}

/** The box of the part of a run between fractions `from` and `to` of its length. */
function runBox(start: PdfPoint, end: PdfPoint, up: PdfPoint, from: number, to: number): PdfBox {
  const p = { x: start.x + (end.x - start.x) * from, y: start.y + (end.y - start.y) * from }
  const q = { x: start.x + (end.x - start.x) * to, y: start.y + (end.y - start.y) * to }
  const xs: number[] = []
  const ys: number[] = []
  for (const base of [p, q]) {
    for (const k of [-PAGE_TEXT_DESCENT, PAGE_TEXT_ASCENT]) {
      xs.push(base.x + up.x * k)
      ys.push(base.y + up.y * k)
    }
  }
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

/** A search hit: the page, where it starts in the page's text, its boxes (one per run it touches). */
export interface PdfSearchHit {
  pageIndex: number
  /** The hit's place in the page's joined text (`pageSearchText`), for ordering and context. */
  start: number
  end: number
  boxesMm: PdfBox[]
  /** The hit with some text around it, for the hit list. */
  context: string
}

export interface PdfSearchOptions {
  /** At most this many hits (default 1000). */
  limit?: number
  /** Characters of context on each side (default 30). */
  contextChars?: number
  /** Case must match (white space still matches any white space). */
  matchCase?: boolean
  /** Only hits with no letter or digit just before or after them. */
  wholeWord?: boolean
}

/** The page's runs joined into one string, with where each run starts in it. */
interface JoinedText {
  text: string
  /** For each character of `text`, the run it belongs to (`-1` for an inserted space). */
  runOf: number[]
  /** For each character, its index inside its run. */
  charOf: number[]
  /**
   * Where each run after the first starts a new piece of text (RY19): the inserted space before
   * it, else the white space it or the run before it ends on; runs that continue one another (a
   * word split in two) have none.
   */
  breaks: number[]
}

/** Whether a space separates two runs that pdf.js gives without one. */
function needsSpace(prev: PdfTextRun, next: PdfTextRun): boolean {
  if (prev.endsLine) return true
  if (/\s$/.test(prev.text) || /^\s/.test(next.text)) return false
  const height = Math.max(Math.hypot(prev.upMm.x, prev.upMm.y), 1e-9)
  // A run that does not continue the previous one's baseline starts a new word.
  const dx = next.startMm.x - prev.endMm.x
  const dy = next.startMm.y - prev.endMm.y
  const len = Math.hypot(prev.endMm.x - prev.startMm.x, prev.endMm.y - prev.startMm.y)
  const ux = len > 0 ? (prev.endMm.x - prev.startMm.x) / len : 1
  const uy = len > 0 ? (prev.endMm.y - prev.startMm.y) / len : 0
  const ahead = dx * ux + dy * uy
  const aside = Math.abs(-dx * uy + dy * ux)
  return aside > height * 0.5 || ahead > height * 0.25 || ahead < -height * 0.5
}

function joinRuns(runs: readonly PdfTextRun[]): JoinedText {
  let text = ''
  const runOf: number[] = []
  const charOf: number[] = []
  const breaks: number[] = []
  runs.forEach((run, r) => {
    if (r > 0 && needsSpace(runs[r - 1], run)) {
      breaks.push(text.length)
      text += ' '
      runOf.push(-1)
      charOf.push(0)
    } else if (r > 0 && /\s$/.test(runs[r - 1].text)) breaks.push(text.length - 1)
    else if (r > 0 && /^\s/.test(run.text)) breaks.push(text.length)
    for (let i = 0; i < run.text.length; i++) {
      text += run.text[i]
      runOf.push(r)
      charOf.push(i)
    }
  })
  return { text, runOf, charOf, breaks }
}

/** The page's runs as the text search reads it (runs joined, spaces between words). */
export function pageSearchText(page: PdfPageText): string {
  return joinRuns(page.runs).text
}

/**
 * The page's search text with a line break where each run starts a new piece of text (RY19), for
 * regular expressions with the `m` flag: `^` and `$` match at each run's start and end. Of the
 * same length as `pageSearchText`, so offsets are the same in both: only the white space between
 * runs is a line break here.
 */
function regexText(joined: JoinedText): string {
  // UTF-16 units, as the offsets count.
  const chars = joined.text.split('')
  for (const at of joined.breaks) chars[at] = '\n'
  return chars.join('')
}

/** `pageSearchText` with each run's start on a line of its own (`regexText`). */
export function pageRegexText(page: PdfPageText): string {
  return regexText(joinRuns(page.runs))
}

/**
 * The hits of the regular expression `pattern` (made global and multiline here, so `^` and `$`
 * match at each run's start and end, RY19) in the pages' text, in page order and then reading
 * order; offsets in `pageSearchText`, boxes and context as `searchText` gives them. A match of
 * white space only is no hit.
 */
export function searchRegex(
  pages: readonly PdfPageText[],
  pattern: RegExp,
  options: Pick<PdfSearchOptions, 'limit' | 'contextChars'> = {},
): PdfSearchHit[] {
  const flags = [...new Set(`${pattern.flags}gm`)].join('')
  const regex = new RegExp(pattern.source, flags)
  const limit = options.limit ?? 1000
  const contextChars = options.contextChars ?? 30
  const hits: PdfSearchHit[] = []
  const ordered = [...pages].sort((p, q) => p.pageIndex - q.pageIndex)
  for (const page of ordered) {
    const joined = joinRuns(page.runs)
    for (const match of regexText(joined).matchAll(regex)) {
      if (hits.length >= limit) return hits
      if (!match[0].trim()) continue
      const start = match.index
      const end = start + match[0].length
      hits.push({
        pageIndex: page.pageIndex,
        start,
        end,
        boxesMm: hitBoxes(page.runs, joined, start, end),
        context: context(joined.text, start, end, contextChars),
      })
    }
  }
  return hits
}

/**
 * Text folded for matching: lower case per character (a character whose lower case is longer
 * stays; with `matchCase` every character stays), every run of white space one space. `map[i]` is
 * the index in `text` of folded char `i`.
 */
function fold(text: string, matchCase = false): { folded: string; map: number[] } {
  let folded = ''
  const map: number[] = []
  let space = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      if (!space && folded.length > 0) {
        folded += ' '
        map.push(i)
      }
      space = true
      continue
    }
    space = false
    const lower = matchCase ? ch : ch.toLowerCase()
    folded += lower.length === 1 ? lower : ch
    map.push(i)
  }
  return { folded, map }
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u

/** Whether `text[start, end)` has no letter or digit just before or after it. */
export const isWholeWordAt = (text: string, start: number, end: number): boolean =>
  (start === 0 || !WORD_CHARACTER.test(text[start - 1] ?? '')) &&
  (end >= text.length || !WORD_CHARACTER.test(text[end] ?? ''))

/**
 * The hits of `query` in the pages' text, in page order and then reading order. Case is ignored
 * unless `matchCase`, and any white space matches any white space; a hit may span runs; with
 * `wholeWord` only hits standing as whole words. An empty query has no hits.
 */
export function searchText(
  pages: readonly PdfPageText[],
  query: string,
  options: PdfSearchOptions = {},
): PdfSearchHit[] {
  const matchCase = options.matchCase ?? false
  const needle = fold(query.trim(), matchCase).folded
  if (!needle) return []
  const limit = options.limit ?? 1000
  const contextChars = options.contextChars ?? 30
  const hits: PdfSearchHit[] = []
  const ordered = [...pages].sort((p, q) => p.pageIndex - q.pageIndex)
  for (const page of ordered) {
    const joined = joinRuns(page.runs)
    const { folded, map } = fold(joined.text, matchCase)
    let from = 0
    for (;;) {
      if (hits.length >= limit) return hits
      const at = folded.indexOf(needle, from)
      if (at < 0) break
      const start = map[at]
      const end = map[at + needle.length - 1] + 1
      if (options.wholeWord && !isWholeWordAt(joined.text, start, end)) {
        from = at + 1
        continue
      }
      hits.push({
        pageIndex: page.pageIndex,
        start,
        end,
        boxesMm: hitBoxes(page.runs, joined, start, end),
        context: context(joined.text, start, end, contextChars),
      })
      from = at + Math.max(needle.length, 1)
    }
  }
  return hits
}

/** One box per run the characters `[start, end)` touch, cut to the characters' share of the run. */
function hitBoxes(
  runs: readonly PdfTextRun[],
  joined: JoinedText,
  start: number,
  end: number,
): PdfBox[] {
  const spans = new Map<number, { first: number; last: number }>()
  for (let i = start; i < end; i++) {
    const r = joined.runOf[i]
    if (r < 0) continue
    const c = joined.charOf[i]
    const span = spans.get(r)
    if (span) span.last = c
    else spans.set(r, { first: c, last: c })
  }
  return [...spans].map(([r, { first, last }]) => {
    const run = runs[r]
    const n = Math.max(run.text.length, 1)
    return runBox(run.startMm, run.endMm, run.upMm, first / n, (last + 1) / n)
  })
}

function context(text: string, start: number, end: number, chars: number): string {
  const from = Math.max(0, start - chars)
  const to = Math.min(text.length, end + chars)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ')}${to < text.length ? '…' : ''}`
}
