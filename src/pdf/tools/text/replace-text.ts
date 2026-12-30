/**
 * Replace text on a text selection: masks over the selected text, filled with the page's background
 * color, and Copy's text box in place over them (`textSelectionTextBoxDraft`, no fill), committed
 * by the app as one group named "Replaced text" in one undo step. A markup cover, not a change to
 * the file: the PDF's own text stays under the masks, where search, Select text, Copy and other
 * viewers still find it.
 *
 * The background is sampled from the rendered page on a ring just outside the masks, the most
 * common color, white when no color is clearly the most common. Pure: the app renders the page
 * part (`replaceTextPlan`'s `regionMm`) and reads its pixels.
 */
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { boxToPage, pageToBox } from '../../markups/geometry/box'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  type PdfMarkupBox,
  type PdfMarkupStyle,
} from '../../model/markup'
import type { PdfMarkupDraft } from '../common'
import { textSelectionTextBoxDraft } from './selection-commands'
import { boxFromTopLeft } from './shared'
import { type TextSelectionHull, textSelectionLineHulls } from './text-blocks'
import type { PdfPageTextSelection } from './text-selection'

/** Adjustable values of Replace text. */
export const REPLACE_TEXT = Object.freeze({
  /** The group's default name: it says what the group is (a cover over the page's text). */
  groupName: 'Replaced text',
  /** A mask reaches this share of the text height past the text on every side. */
  maskMarginShare: 0.15,
  /** The background is sampled this share of the text height outside the masks. */
  sampleGapShare: 0.25,
  /** Samples lie this far apart along the ring, mm. */
  sampleStepMm: 0.5,
  /** The page part sampled is drawn at this many pixels per mm (about 100 dpi). */
  samplePxPerMm: 4,
  /** Colors are counted in steps of this many levels per channel (8: 32 steps). */
  colorStep: 8,
  /** The most common color is taken when at least this share of the samples have it. */
  minShare: 0.4,
  /** Fewer samples than this are too few to tell: white. */
  minSamples: 8,
})

/** The white a mask takes when the background cannot be told. */
export const REPLACE_TEXT_WHITE = '#ffffff'

export const REPLACE_TEXT_MESSAGES = Object.freeze({
  pages: 'Replace text works on one page at a time. Select text on one page.',
  nothing: 'The selection covers no text to replace.',
})

/** What Replace text covers, before the background is known. */
export interface ReplaceTextPlan {
  pageId: string
  /** The masks: one per line of a range, one over a rectangle's rows. */
  masks: PdfMarkupBox[]
  /** Where the background is sampled, page mm: a ring around each mask, outside every mask. */
  samples: Point2[]
  /** The page part holding the samples, page mm (Y up), for the app to draw. */
  regionMm: { minX: number; minY: number; maxX: number; maxY: number }
}

/** The text height of a selection: its first part's quad, lower edge to upper. */
function textHeightMm(pages: readonly PdfPageTextSelection[]): number {
  const quad = pages[0]?.selection.quads[0]
  return quad ? Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y) : 0
}

/** A hull grown by `marginMm` on every side, as a box turned with the text. */
function grownBox(hull: TextSelectionHull, marginMm: number): PdfMarkupBox {
  const turned = { center: hull.topLeft, widthMm: 0, heightMm: 0, rotationDeg: hull.rotationDeg }
  return boxFromTopLeft(
    boxToPage(turned, { x: -marginMm, y: marginMm }),
    hull.widthMm + 2 * marginMm,
    hull.heightMm + 2 * marginMm,
    hull.rotationDeg,
  )
}

/** Whether a page point lies in a box (its edge included). */
function inBox(box: PdfMarkupBox, point: Point2): boolean {
  const local = pageToBox(box, point)
  return Math.abs(local.x) <= box.widthMm / 2 && Math.abs(local.y) <= box.heightMm / 2
}

/** Points along a box's outline grown by `gapMm`, about `stepMm` apart, corners included. */
export function boxRingPoints(box: PdfMarkupBox, gapMm: number, stepMm: number): Point2[] {
  const w = box.widthMm / 2 + gapMm
  const h = box.heightMm / 2 + gapMm
  const corners = [
    { x: -w, y: -h },
    { x: w, y: -h },
    { x: w, y: h },
    { x: -w, y: h },
  ]
  const points: Point2[] = []
  corners.forEach((from, i) => {
    const to = corners[(i + 1) % 4]
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / stepMm))
    for (let k = 0; k < steps; k++)
      points.push(
        boxToPage(box, {
          x: from.x + ((to.x - from.x) * k) / steps,
          y: from.y + ((to.y - from.y) * k) / steps,
        }),
      )
  })
  return points
}

/**
 * What Replace text covers on a selection on one page: a mask per line of a range (a rectangle's
 * one over its rows), each the text's hull grown by `REPLACE_TEXT.maskMarginShare` of the text
 * height and turned with it; the background samples on a ring a little outside each mask, those
 * inside another mask (the next line's text) left out; and the page part that holds them. Null
 * for a selection on more than one page or over no text.
 */
export function replaceTextPlan(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
): ReplaceTextPlan | null {
  if (pages.length !== 1) return null
  const hulls = textSelectionLineHulls(pages, runsOf)
  const height = textHeightMm(pages)
  if (!hulls.length || !(height > 0)) return null
  const masks = hulls.map((hull) => grownBox(hull, REPLACE_TEXT.maskMarginShare * height))
  const gap = REPLACE_TEXT.sampleGapShare * height
  const samples = masks
    .flatMap((mask) => boxRingPoints(mask, gap, REPLACE_TEXT.sampleStepMm))
    .filter((point) => !masks.some((mask) => inBox(mask, point)))
  // The ring's corners (one step per side) bound every sample.
  const corners = masks.flatMap((mask) => boxRingPoints(mask, gap, Number.POSITIVE_INFINITY))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  return {
    pageId: pages[0].pageId,
    masks,
    samples,
    regionMm: {
      minX: Math.min(...xs) - 1,
      minY: Math.min(...ys) - 1,
      maxX: Math.max(...xs) + 1,
      maxY: Math.max(...ys) + 1,
    },
  }
}

const hex2 = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, '0')

/**
 * The most common color of an RGBA picture (`rgba`, `widthPx` × `heightPx`, row by row) at
 * `pointsPx` (pixel coordinates, Y down; points off the picture skipped), as `#rrggbb`: the
 * samples counted in steps of `REPLACE_TEXT.colorStep` levels per channel, the most common step's
 * samples averaged. A pixel not fully opaque is taken over white. White when there are fewer than
 * `REPLACE_TEXT.minSamples` samples or the most common step holds less than
 * `REPLACE_TEXT.minShare` of them.
 */
export function backgroundColorOf(
  rgba: ArrayLike<number>,
  widthPx: number,
  heightPx: number,
  pointsPx: readonly Point2[],
): string {
  const step = REPLACE_TEXT.colorStep
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>()
  let total = 0
  for (const point of pointsPx) {
    const x = Math.floor(point.x)
    const y = Math.floor(point.y)
    if (!(x >= 0 && y >= 0 && x < widthPx && y < heightPx)) continue
    const at = (y * widthPx + x) * 4
    const alpha = (rgba[at + 3] ?? 255) / 255
    const over = (value: number) => value * alpha + 255 * (1 - alpha)
    const r = over(rgba[at])
    const g = over(rgba[at + 1])
    const b = over(rgba[at + 2])
    const key = (Math.floor(r / step) * 64 + Math.floor(g / step)) * 64 + Math.floor(b / step)
    const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
    bin.count++
    bin.r += r
    bin.g += g
    bin.b += b
    bins.set(key, bin)
    total++
  }
  let best: { count: number; r: number; g: number; b: number } | null = null
  for (const bin of bins.values()) if (!best || bin.count > best.count) best = bin
  if (!best || total < REPLACE_TEXT.minSamples || best.count < total * REPLACE_TEXT.minShare)
    return REPLACE_TEXT_WHITE
  return `#${hex2(best.r / best.count)}${hex2(best.g / best.count)}${hex2(best.b / best.count)}`
}

/** A mask's look: filled with the background, no line, opaque. */
export const maskStyle = (fillColor: string): PdfMarkupStyle => ({
  strokeColor: null,
  fillColor,
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: 0,
  linePattern: 'solid',
})

/**
 * Replace text's drafts, in draw order: the masks of `plan` (rectangles filled with `background`,
 * no line) and over them Copy's text box of the selection in place (`textSelectionTextBoxDraft`
 * in `textBoxStyle`, the text box tool's, with no fill), last. Null when the selection gives no
 * text box or lies on another page than the plan.
 */
export function replaceTextDrafts(
  pages: readonly PdfPageTextSelection[],
  runsOf: (pageId: string) => readonly PdfTextRun[] | null,
  plan: ReplaceTextPlan,
  background: string,
  textBoxStyle: PdfMarkupStyle,
): PdfMarkupDraft[] | null {
  const textBox = textSelectionTextBoxDraft(pages, runsOf, textBoxStyle)
  if (!textBox || textBox.pageId !== plan.pageId) return null
  const masks = plan.masks.map(
    (box): PdfMarkupDraft => ({
      kind: 'rectangle',
      pageId: plan.pageId,
      geometry: { box, cloudy: false, arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM },
      style: maskStyle(background),
    }),
  )
  // The new text stands in for the page's own: no fill and no border, only the text.
  const { fillPattern: _pattern, ...style } = textBox.style
  return [...masks, { ...textBox, style: { ...style, fillColor: null, lineWidthMm: 0 } }]
}
