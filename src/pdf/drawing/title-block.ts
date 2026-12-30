/**
 * The sheet index of a drawing set (improvement plan IM-6): each page's sheet number, title and
 * scale read from its title block. Pure: takes every page's text runs (page mm, unrotated page).
 *
 * The title block is found once per page size: the text that repeats at the same place on most
 * pages (labels such as SHEET NUMBER, the firm, the project) lies in it, so its box is the cluster
 * of repeated text along one edge of the page, extended to that edge. A page set too small to show
 * repetition falls back to the title-block labels themselves. A given region replaces the search.
 *
 * On every page the text in that box that does not repeat holds the fields:
 * - **sheet number**: the largest line shaped like a sheet number (`A2.20`, `S2.B8MB`), preferring
 *   the one beside a "SHEET NUMBER" label;
 * - **scale**: the line nearest the "SCALE" label that names a scale (`scale-text.ts`) or says
 *   "As indicated", "NTS" and the like (repeated text counts here, since a set drawn at one scale
 *   repeats it);
 * - **title**: the largest remaining line, with the lines of the same size stacked with it.
 *
 * Each value comes with its box and the text it was read from; the confidence says whether the
 * number and title were found in the size most pages use for them.
 */
import { dot } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { UnitFamily } from '../../units/length'
import { type PdfTextLine, textLines } from '../jobs/text-lines'
import { repairScaleHyphens, scalesInLine } from '../measure/scale-text'
import {
  boxCenter,
  boxContains,
  boxHeight,
  boxWidth,
  cleanText,
  padBox,
  runDirection,
  runHeight,
  unionBox,
} from './frame'

/** One page's text as the sheet index reads it. */
export interface SheetPageText {
  pageId: string
  /** The page's number from 1 in document order. */
  number: number
  widthMm: number
  heightMm: number
  runs: readonly PdfTextRun[]
}

/** A value read from a page: the text, and its box in page mm. */
export interface SheetField {
  text: string
  boxMm: PdfBox
}

/** A scale read from text: its ratio (real mm per paper mm) when it names one. */
export interface ScaleRead {
  /** The text as written ("1/8\" = 1'-0\"", "As indicated"), a garbled hyphen put back. */
  text: string
  /** Real mm per paper mm; null for "As indicated", "NTS" and the like. */
  ratio: number | null
  family: UnitFamily | null
  /** The scale's name ("1/8″ = 1′-0″"), null without a ratio. */
  label: string | null
}

export type ReadConfidence = 'high' | 'medium' | 'low' | 'none'

export interface SheetRead {
  pageId: string
  number: number
  sheetNumber: SheetField | null
  title: SheetField | null
  scale: (SheetField & ScaleRead) | null
  confidence: ReadConfidence
  /** The title block read, page mm; null when none was found for the page's size. */
  titleBlockMm: PdfBox | null
  /**
   * The title block's issue line ("ISSUE 1 10/20/26 100% DD"; RY14), the latest by its date when
   * it lists several; null or absent when none reads as one (entries of sheet pass 1 have none).
   */
  issue?: SheetField | null
}

/** How a title block was found. */
export type TitleBlockSource = 'repeated' | 'labels' | 'given'

export interface TitleBlockLayout {
  widthMm: number
  heightMm: number
  boxMm: PdfBox
  source: TitleBlockSource
  /** The pages of this size. */
  pageCount: number
  /** Keys (`textKey`) of the runs that repeat on most pages of this size. */
  repeated: ReadonlySet<string>
}

/** A region given for the title block, on a page of the given size. */
export interface TitleBlockRegion {
  boxMm: PdfBox
  widthMm: number
  heightMm: number
}

/** Optional controls for title-block discovery. */
export interface TitleBlockOptions {
  /**
   * Page IDs flagged as needing OCR where title-block OCR has not produced text yet:
   * when no repeated title-block layout is found, skip the weak label-only fallback on
   * these pages so a flattened review stamp is not mistaken for a title block.
   */
  skipWeakLabelFallback?: ReadonlySet<string>
}

export interface SheetIndex {
  layouts: TitleBlockLayout[]
  sheets: SheetRead[]
}

/** Tuning of the title-block search. */
export const TITLE_BLOCK = {
  /** Pages of sizes within this (mm) share a layout. */
  sizeToleranceMm: 1,
  /** A run repeats when it is at the same place on at least this share of the pages. */
  repeatShare: 0.6,
  /** The share of the page's width or height an edge strip spans. */
  stripShare: 0.3,
  /** Repeated runs closer than this share of the page diagonal are one cluster. */
  clusterShare: 0.08,
  /** A cluster within this share of the page from a corner reaches the corner. */
  cornerShare: 0.2,
  /** Padding around the cluster, mm. */
  padMm: 2,
} as const

const LABEL =
  /\b(sheet\s*(no\.?|number|#|title|name)|drawing\s*(no\.?|number|title)|dwg\.?\s*(no\.?|#)|scale|project\s*(no\.?|number)?|drawn\s*by|checked\s*by|date|title|revision)\b/i
const NUMBER_LABEL = /sheet\s*(no\b|no\.|number|#)|dwg\.?\s*(no|#)|drawing\s*(no\b|no\.|number)/i
const SCALE_LABEL = /^\s*scale\b/i
const TITLE_LABEL = /sheet\s*(title|name)|drawing\s*(title|name)|^\s*title\b|^\s*drawing\s*:?$/i
const FIELD_LABEL_ONLY =
  /^\s*(?:project|date|drawn\s*by|checked\s*by|approved\s*by|client|job)\s*(?:no\.?|number)?\s*:?$/i
/** A sheet number: letters then a digit (`S2.09`, `M2.1A`), at most 14 characters. */
const SHEET_NUMBER = /^[A-Z]{1,4}[-.]?\s?\d[0-9A-Z]*(?:[.\-_][0-9A-Z]+)*$/i
const DIGITS_ONLY_NUMBER = /^\d{1,4}(?:[.\-]\d{1,3})?[A-Z]?$/i
const DATE = /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/
/**
 * An issue or revision line of a title block (RY14): a phase written out or as a percent ("100% DD",
 * "50% CD", "SCHEMATIC DESIGN", "ISSUED FOR CONSTRUCTION", "IFC", "ADDENDUM 2"), or an ISSUE, REV,
 * SUBMITTAL or SET line naming SD, DD or CD.
 */
const ISSUE_LINE =
  /\b(?:\d{2,3}\s?%\s*(?:SD|DD|CDS?)\b|SCHEMATIC\s+DESIGN|DESIGN\s+DEVELOPMENT|CONSTRUCTION\s+DOCUMENTS?|ISSUED?\s+FOR\s+CONSTRUCTION|IFC\b|ADDENDUM)|^(?:ISSUE|REV(?:ISION)?|SUBMITTAL|SET)\b.*\b(?:SD|DD|CDS?)\b/i
/** A line holding only a label ("ISSUE", "REVISIONS"), no issue of its own. */
const ISSUE_LABEL_ONLY = /^(?:ISSUES?|REVISIONS?|REV\.?|SUBMITTALS?|ISSUE\s+DATE)\s*:?$/i

/** Scale text that names no ratio. */
const SCALE_WORDS =
  /^(?:scale\s*:?\s*)?(as\s+indicated|as\s+noted|as\s+shown|varies|n\.?\s?t\.?\s?s\.?|not\s+to\s+scale|none|noted)$/i

/** The key of a run for repetition: its text and its start to the millimetre. */
export const textKey = (run: PdfTextRun): string =>
  `${cleanText(run.text)}|${Math.round(run.startMm.x)}|${Math.round(run.startMm.y)}`

/** The scale `text` names, or null when it names none. */
export function scaleOfText(text: string): ScaleRead | null {
  const clean = repairScaleHyphens(cleanText(text))
  if (!clean) return null
  const match = scalesInLine(/scale/i.test(clean) ? clean : `SCALE ${clean}`)[0]
  if (match) return { text: clean, ratio: match.ratio, family: match.family, label: match.label }
  if (SCALE_WORDS.test(clean)) return { text: clean, ratio: null, family: null, label: null }
  return null
}

const sameSize = (a: { widthMm: number; heightMm: number }, b: typeof a) =>
  Math.abs(a.widthMm - b.widthMm) <= TITLE_BLOCK.sizeToleranceMm &&
  Math.abs(a.heightMm - b.heightMm) <= TITLE_BLOCK.sizeToleranceMm

/** The region given for one page size on a page of another: kept at the same distance from the nearer edges. */
export function regionOnSize(region: TitleBlockRegion, widthMm: number, heightMm: number): PdfBox {
  const { boxMm: box } = region
  const dx = boxCenter(box).x > region.widthMm / 2 ? widthMm - region.widthMm : 0
  const dy = boxCenter(box).y > region.heightMm / 2 ? heightMm - region.heightMm : 0
  return { minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy }
}

const runCenter = (run: PdfTextRun) => boxCenter(run.boxMm)

/** The keys of runs at the same place on most of `pages` (none for a single page). */
function repeatedKeys(pages: readonly SheetPageText[]): Set<string> {
  if (pages.length < 2) return new Set()
  const counts = new Map<string, number>()
  for (const page of pages) {
    const seen = new Set<string>()
    for (const run of page.runs) {
      if (!run.text.trim()) continue
      const key = textKey(run)
      if (seen.has(key)) continue
      seen.add(key)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const needed = Math.max(2, Math.ceil(TITLE_BLOCK.repeatShare * pages.length))
  return new Set([...counts].filter(([, count]) => count >= needed).map(([key]) => key))
}

type Edge = 'right' | 'bottom' | 'left' | 'top'

/** The title block of pages of one size: the cluster of anchors along one edge, out to that edge. */
function titleBlockBox(
  anchors: readonly { box: PdfBox; label: boolean }[],
  widthMm: number,
  heightMm: number,
): PdfBox | null {
  const strips: Record<Edge, (box: PdfBox) => boolean> = {
    right: (box) => box.minX >= widthMm * (1 - TITLE_BLOCK.stripShare),
    bottom: (box) => box.maxY <= heightMm * TITLE_BLOCK.stripShare,
    left: (box) => box.maxX <= widthMm * TITLE_BLOCK.stripShare,
    top: (box) => box.minY >= heightMm * (1 - TITLE_BLOCK.stripShare),
  }
  const score = (items: readonly { label: boolean }[]) =>
    items.reduce((sum, item) => sum + (item.label ? 5 : 1), 0)
  let best: { edge: Edge; box: PdfBox; score: number } | null = null
  const reach = Math.hypot(widthMm, heightMm) * TITLE_BLOCK.clusterShare
  for (const edge of Object.keys(strips) as Edge[]) {
    const inStrip = anchors.filter((anchor) => strips[edge](anchor.box))
    for (const cluster of clusters(inStrip, reach)) {
      const value = score(cluster)
      const box = unionBox(cluster.map((item) => item.box))
      if (box && (!best || value > best.score)) best = { edge, box, score: value }
    }
  }
  if (!best || best.score < 3) return null
  const box = padBox(best.box, TITLE_BLOCK.padMm)
  // A title block running most of its edge runs all of it (the logo above the text, say), and
  // one near a corner reaches it (fields under the last label).
  const corner = TITLE_BLOCK.cornerShare
  if (best.edge === 'right' || best.edge === 'left') {
    const most = boxHeight(box) > heightMm / 2
    if (most || box.minY < corner * heightMm) box.minY = 0
    if (most || box.maxY > (1 - corner) * heightMm) box.maxY = heightMm
  } else {
    const most = boxWidth(box) > widthMm / 2
    if (most || box.minX < corner * widthMm) box.minX = 0
    if (most || box.maxX > (1 - corner) * widthMm) box.maxX = widthMm
  }
  if (best.edge === 'right') box.maxX = widthMm
  if (best.edge === 'bottom') box.minY = 0
  if (best.edge === 'left') box.minX = 0
  if (best.edge === 'top') box.maxY = heightMm
  return {
    minX: Math.max(0, box.minX),
    minY: Math.max(0, box.minY),
    maxX: Math.min(widthMm, box.maxX),
    maxY: Math.min(heightMm, box.maxY),
  }
}

/** Single-linkage clusters of items whose boxes lie within `reach` of each other. */
function clusters<T extends { box: PdfBox }>(items: readonly T[], reach: number): T[][] {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i].box
      const b = items[j].box
      const gapX = Math.max(0, a.minX - b.maxX, b.minX - a.maxX)
      const gapY = Math.max(0, a.minY - b.maxY, b.minY - a.maxY)
      if (Math.hypot(gapX, gapY) <= reach) parent[find(i)] = find(j)
    }
  const groups = new Map<number, T[]>()
  items.forEach((item, i) => {
    const root = find(i)
    const group = groups.get(root)
    if (group) group.push(item)
    else groups.set(root, [item])
  })
  return [...groups.values()]
}

/** The title block of `pages` (all of one size), or null when none can be told. */
export function findTitleBlock(
  pages: readonly SheetPageText[],
  region?: TitleBlockRegion,
  options?: TitleBlockOptions,
): TitleBlockLayout | null {
  const first = pages[0]
  if (!first) return null
  const { widthMm, heightMm } = first
  const repeated = repeatedKeys(pages)
  const layout = (boxMm: PdfBox, source: TitleBlockSource): TitleBlockLayout => ({
    widthMm,
    heightMm,
    boxMm,
    source,
    pageCount: pages.length,
    repeated,
  })
  if (region) return layout(regionOnSize(region, widthMm, heightMm), 'given')
  // Repeated runs, each once (from the first page that has it).
  const anchors: { box: PdfBox; label: boolean }[] = []
  const placed = new Set<string>()
  for (const page of pages)
    for (const run of page.runs) {
      const key = textKey(run)
      if (!repeated.has(key) || placed.has(key)) continue
      placed.add(key)
      anchors.push({ box: run.boxMm, label: LABEL.test(run.text) })
    }
  const fromRepeated = anchors.length >= 3 ? titleBlockBox(anchors, widthMm, heightMm) : null
  if (fromRepeated) return layout(fromRepeated, 'repeated')
  // Too few pages to repeat: the labels of the first pages.
  const skip = options?.skipWeakLabelFallback
  const labelPages = skip?.size ? pages.filter((page) => !skip.has(page.pageId)) : pages
  if (!labelPages.length) return null
  const labels = labelPages
    .slice(0, 3)
    .flatMap((page) => page.runs.filter((run) => LABEL.test(run.text)))
    .map((run) => ({ box: run.boxMm, label: true }))
  const fromLabels = titleBlockBox(labels, widthMm, heightMm)
  return fromLabels ? layout(fromLabels, 'labels') : null
}

interface LineFrame {
  line: PdfTextLine
  text: string
  height: number
  along: { x: number; y: number }
  up: { x: number; y: number }
}

const frameOf = (line: PdfTextLine): LineFrame => {
  const along = runDirection(line)
  return {
    line,
    text: cleanText(line.text),
    height: Math.max(runHeight(line), 1e-6),
    along,
    up: { x: -along.y, y: along.x },
  }
}

/** The gap between two boxes, mm (0 when they touch or overlap). */
const boxGap = (a: PdfBox, b: PdfBox) =>
  Math.hypot(
    Math.max(0, a.minX - b.maxX, b.minX - a.maxX),
    Math.max(0, a.minY - b.maxY, b.minY - a.maxY),
  )

/** What one page's title block holds before the set's sizes are compared. */
interface PageFields {
  number: LineFrame | null
  title: { text: string; boxMm: PdfBox; height: number } | null
  scale: (SheetField & ScaleRead) | null
  issue: SheetField | null
}

function readFields(page: SheetPageText, layout: TitleBlockLayout): PageFields {
  const inside = page.runs.filter((run) => boxContains(layout.boxMm, runCenter(run)))
  const fixed = inside.filter((run) => layout.repeated.has(textKey(run)))
  const varying = inside.filter((run) => !layout.repeated.has(textKey(run)))
  const labels = textLines(fixed).map(frameOf)
  const allLines = textLines(inside).map(frameOf)
  const lines = textLines(varying)
    .map(frameOf)
    .filter((line) => line.text)
  const numberLabel = labels.find((line) => NUMBER_LABEL.test(line.text))
  const scaleLabel = labels.find((line) => SCALE_LABEL.test(line.text))
  const titleLabel =
    labels.find((line) => TITLE_LABEL.test(line.text)) ??
    allLines.find((line) => TITLE_LABEL.test(line.text))
  const near = (line: LineFrame, label: LineFrame | undefined, reach = 5) =>
    !!label && boxGap(line.line.boxMm, label.line.boxMm) <= reach * label.height

  // Sheet number: the largest line shaped like one, beside its label first.
  let number: LineFrame | null = null
  let numberScore = 0
  for (const line of lines) {
    const compact = line.text.replace(/\s+/g, '')
    if (compact.length > 14 || DATE.test(line.text) || scaleOfText(line.text)) continue
    const besideLabel = near(line, numberLabel)
    if (!SHEET_NUMBER.test(line.text) && !(besideLabel && DIGITS_ONLY_NUMBER.test(compact)))
      continue
    const score = line.height * (besideLabel ? 1.5 : 1)
    if (score > numberScore) {
      number = line
      numberScore = score
    }
  }

  // Scale: the scale text nearest its label (repeated text included).
  let scale: PageFields['scale'] = null
  let scaleGap = Number.POSITIVE_INFINITY
  allLines.forEach((line, index) => {
    let read = scaleOfText(line.text)
    let box = line.line.boxMm
    if (!read && line.text.includes('=')) {
      // A scale broken over two lines ("1 1/2\" =" above "1'-0\"").
      const next = allLines[index + 1]
      if (next && boxGap(line.line.boxMm, next.line.boxMm) <= 1.5 * line.height) {
        read = scaleOfText(`${line.text} ${next.text}`)
        box = unionBox([box, next.line.boxMm]) ?? box
      }
    }
    if (!read) return
    const gap = scaleLabel ? boxGap(box, scaleLabel.line.boxMm) : 0
    if (gap < scaleGap) {
      scale = { ...read, boxMm: box }
      scaleGap = gap
    }
  })

  // Title: the largest remaining line, beside its label when there is one, stacked with its kind.
  const isTitleCandidate = (line: LineFrame) =>
    line !== number &&
    (!number || boxGap(line.line.boxMm, number.line.boxMm) > 0.1) &&
    /[A-Z]{2}/i.test(line.text) &&
    !DATE.test(line.text) &&
    !scaleOfText(line.text) &&
    (!scale || boxGap(line.line.boxMm, (scale as SheetField).boxMm) > 0.1)
  const pickTitle = (items: readonly LineFrame[]): PageFields['title'] => {
    const top = items.reduce<LineFrame | null>((a, b) => (!a || b.height > a.height ? b : a), null)
    if (!top) return null
    const stack = stackOf(top, items)
    return {
      text: stack.map((line) => line.text).join(' '),
      boxMm: unionBox(stack.map((line) => line.line.boxMm)) ?? top.line.boxMm,
      height: top.height,
    }
  }
  const candidates = lines.filter(isTitleCandidate)
  const labelled = titleLabel ? candidates.filter((line) => near(line, titleLabel, 8)) : []
  const pool = labelled.length ? labelled : candidates
  let title: PageFields['title'] = pickTitle(pool)
  // Shop drawing sets often repeat the same title across every sheet; if non-repeated text only
  // yielded nothing or 2-letter OCR jitter, allow inline "Drawing: SHEAR WALLS" or repeated lines
  // directly beside a title label.
  if (!title || !/[a-z]{3}/i.test(title.text)) {
    const inlineMatch = allLines.find((line) =>
      /^\s*(?:sheet\s*(?:title|name)|drawing\s*(?:title|name)|title|drawing)\s*:\s*\S.{2,}$/i.test(
        line.text,
      ),
    )
    if (inlineMatch) {
      const value = inlineMatch.text
        .replace(
          /^\s*(?:sheet\s*(?:title|name)|drawing\s*(?:title|name)|title|drawing)\s*:\s*/i,
          '',
        )
        .trim()
      if (/[a-z]{3}/i.test(value)) {
        title = { text: value, boxMm: inlineMatch.line.boxMm, height: inlineMatch.height }
      }
    }
    if ((!title || !/[a-z]{3}/i.test(title.text)) && titleLabel) {
      const repeatedLabelled = allLines.filter(
        (line) =>
          !TITLE_LABEL.test(line.text) &&
          !NUMBER_LABEL.test(line.text) &&
          !SCALE_LABEL.test(line.text) &&
          !ISSUE_LABEL_ONLY.test(line.text) &&
          !FIELD_LABEL_ONLY.test(line.text) &&
          /[a-z]{3}/i.test(line.text) &&
          isTitleCandidate(line) &&
          near(line, titleLabel, 8),
      )
      const fallback = pickTitle(repeatedLabelled)
      if (fallback) title = fallback
    }
  }
  return { number, title, scale, issue: issueLine(allLines, number) }
}

/** A date's day number for comparing (m/d/yy or m/d/yyyy), or null. */
function dateDay(text: string): number | null {
  const hit = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/.exec(text)
  if (!hit) return null
  const year = Number(hit[3]) < 100 ? 2000 + Number(hit[3]) : Number(hit[3])
  return year * 400 + Number(hit[1]) * 32 + Number(hit[2])
}

/**
 * The title block's issue line (RY14, `ISSUE_LINE`; repeated text included, since every sheet of an
 * issue carries the same one): the latest by its date when several are listed (a revision table),
 * else the first in reading order; null when none.
 */
function issueLine(lines: readonly LineFrame[], number: LineFrame | null): SheetField | null {
  let best: { line: LineFrame; day: number | null } | null = null
  for (const line of lines) {
    if (line === number || !ISSUE_LINE.test(line.text) || ISSUE_LABEL_ONLY.test(line.text)) continue
    // A stamp ("NOT FOR CONSTRUCTION") is no issue.
    if (/\bNOT\s+FOR\b/i.test(line.text)) continue
    if (line.text.length > 80) continue
    const day = dateDay(line.text)
    if (!best || (day !== null && (best.day === null || day > best.day))) best = { line, day }
  }
  return best ? { text: best.line.text, boxMm: best.line.line.boxMm } : null
}

/** `line` with the lines of its size above and below it, aligned with it, top to bottom. */
function stackOf(line: LineFrame, pool: readonly LineFrame[]): LineFrame[] {
  const across = (item: LineFrame) => dot(item.line.startMm, line.up)
  const start = (item: LineFrame) => dot(item.line.startMm, line.along)
  const end = (item: LineFrame) => dot(item.line.endMm, line.along)
  const mates = pool.filter(
    (item) =>
      Math.abs(item.height - line.height) <= 0.15 * line.height &&
      1 - dot(item.along, line.along) < 1e-3 &&
      (Math.abs(start(item) - start(line)) <= 0.6 * line.height ||
        Math.abs((start(item) + end(item)) / 2 - (start(line) + end(line)) / 2) <=
          0.6 * line.height),
  )
  mates.sort((a, b) => across(b) - across(a))
  const at = mates.indexOf(line)
  let from = at
  let to = at
  while (from > 0 && across(mates[from - 1]) - across(mates[from]) <= 1.9 * line.height) from--
  while (to < mates.length - 1 && across(mates[to]) - across(mates[to + 1]) <= 1.9 * line.height)
    to++
  return mates.slice(from, to + 1)
}

/** The most common of `values` rounded to 0.1, or null. */
function modeOf(values: readonly number[]): number | null {
  const counts = new Map<number, number>()
  for (const value of values) {
    const key = Math.round(value * 10) / 10
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best: number | null = null
  let bestCount = 0
  for (const [key, count] of counts)
    if (count > bestCount) {
      best = key
      bestCount = count
    }
  return best
}

const near10 = (value: number, mode: number | null) =>
  mode !== null && Math.abs(value - mode) <= 0.1 * mode

/**
 * The sheet index of `pages` (document order kept): the title block of each page size, then each
 * page's sheet number, title and scale. `region` replaces the search for every size.
 */
export function listSheets(
  pages: readonly SheetPageText[],
  region?: TitleBlockRegion,
  options?: TitleBlockOptions,
): SheetIndex {
  const groups: SheetPageText[][] = []
  for (const page of pages) {
    const group = groups.find((items) => sameSize(items[0], page))
    if (group) group.push(page)
    else groups.push([page])
  }
  const layouts: TitleBlockLayout[] = []
  const byPage = new Map<string, SheetRead>()
  for (const group of groups) {
    const layout = findTitleBlock(group, region, options)
    if (layout) layouts.push(layout)
    const fields = group.map((page) => (layout ? readFields(page, layout) : null))
    const numberMode = modeOf(
      fields.flatMap((field) => (field?.number ? [field.number.height] : [])),
    )
    const titleMode = modeOf(fields.flatMap((field) => (field?.title ? [field.title.height] : [])))
    // A long number set smaller to fit still stands where the others do.
    const centers = fields.flatMap((field) =>
      field?.number ? [boxCenter(field.number.line.boxMm)] : [],
    )
    const centerX = modeOf(centers.map((p) => p.x))
    const centerY = modeOf(centers.map((p) => p.y))
    const typicalPlace = (box: PdfBox) =>
      centerX !== null &&
      centerY !== null &&
      Math.hypot(boxCenter(box).x - centerX, boxCenter(box).y - centerY) <= 0.4 * (numberMode ?? 0)
    group.forEach((page, index) => {
      const field = fields[index]
      const number = field?.number ?? null
      const title = field?.title ?? null
      const typicalNumber =
        !!number && (near10(number.height, numberMode) || typicalPlace(number.line.boxMm))
      const typicalTitle = !!title && near10(title.height, titleMode)
      const confidence: ReadConfidence =
        number && title
          ? typicalNumber && typicalTitle
            ? 'high'
            : 'medium'
          : number
            ? typicalNumber
              ? 'medium'
              : 'low'
            : title
              ? 'low'
              : 'none'
      byPage.set(page.pageId, {
        pageId: page.pageId,
        number: page.number,
        sheetNumber: number
          ? { text: number.text.replace(/\s+/g, ''), boxMm: number.line.boxMm }
          : null,
        title: title ? { text: title.text, boxMm: title.boxMm } : null,
        scale: field?.scale ?? null,
        confidence,
        titleBlockMm: layout?.boxMm ?? null,
        issue: field?.issue ?? null,
      })
    })
  }
  return { layouts, sheets: pages.map((page) => byPage.get(page.pageId)!) }
}

/** Sheet numbers compared without case, spaces, dots, dashes (hyphen, en and em) and underscores. */
export const foldSheetNumber = (text: string): string =>
  text.toUpperCase().replace(/[\s.\-–—_]/g, '')
