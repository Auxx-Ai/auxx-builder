/**
 * The preview of what a ⌘/Ctrl-click takes: while the key is held, from the end of the next Tab's
 * line, a dashed line along the rest of what ⌘/Ctrl-click would take, dots at its corners, a ring
 * on the run's first point where it closes or a short bar across the line where it stops at a fork
 * or dead end, and the bar's `⌘/Ctrl-click: 12′-4″, closes`.
 *
 * The lines come from `tools/detect/detect-take.ts`'s `walkedLoop`, the very walk a ⌘/Ctrl-click
 * commits, run once per drawing point and way on a copy of the state; this file only measures, words and draws them.
 */
import { PDF_DETECT_FOLLOW } from '../../../../config/pdf-policy'
import { distance, type Point2 } from '../../../../geometry/vec2'
import type { PdfDisplayUnits } from '../../../app/format'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkup, PdfMarkupStyle } from '../../../model/markup'
import { formatMeasureArea } from '../../../measure/format'
import { pdfLengthScaleAt } from '../../../measure/length-scale'
import { scaleAt } from '../../../measure/scale'
import { markupFromDraft } from '../../common'

/**
 * Where a ⌘/Ctrl-click's walk ends: on the run's first point, on a host's stop point (DF34), at a
 * fork, or where none goes on.
 */
export type LoopPreviewStop = 'closes' | 'open-end' | 'fork' | 'dead-end'

/** The preview while ⌘/Ctrl is held (DF31, DF39), page mm on `pageId`. */
export interface ChainLoopPreview {
  /** The drawing point, the way and line shown and the zoom (the cache). */
  key: string
  /** The drawing point and the way and line shown: what the preview belongs to. */
  place: string
  pageId: string
  /** The scale it was worked out at. */
  mmPerPixel: number
  /** Each line the ⌘/Ctrl-click takes, in order; the first is the helper's (the next Tab's). */
  lines: Point2[][]
  stop: LoopPreviewStop
  /** The bar's words. */
  text: string
}

/** Ids of the preview's drafts: the dashed line, its end marker, its corner dots (`-corner-<i>`). */
export const PDF_LOOP_PREVIEW_DRAFT = 'pdf-tool-loop-preview'
export const PDF_LOOP_PREVIEW_END_DRAFT = 'pdf-tool-loop-preview-end'
export const PDF_LOOP_PREVIEW_CORNER_DRAFT = 'pdf-tool-loop-preview-corner'

/** The lines as one path: each line's start is the one before's end. */
export function loopPreviewPath(lines: readonly (readonly Point2[])[]): Point2[] {
  const path: Point2[] = []
  for (const line of lines)
    for (const point of line) {
      const last = path.at(-1)
      if (!last || distance(last, point) > PDF_DETECT_FOLLOW.junctionMm) path.push(point)
    }
  return path
}

/** The length the lines add, page mm. */
export function loopPreviewLength(lines: readonly (readonly Point2[])[]): number {
  const path = loopPreviewPath(lines)
  let length = 0
  for (let i = 1; i < path.length; i++) length += distance(path[i - 1]!, path[i]!)
  return length
}

/** The area of a ring (no repeated first point), page mm². */
const ringArea = (ring: readonly Point2[]): number => {
  let twice = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    twice += a.x * b.y - b.x * a.y
  }
  return Math.abs(twice) / 2
}

/**
 * The bar's words (DF31): what the ⌘/Ctrl-click adds, in the scale's format under the run's first
 * point as other measure prompts, and where it ends; an outline it closes also says its area when
 * the page is calibrated.
 */
export function loopPreviewText(input: {
  /** The run closes as an outline, so a calibrated close says its area. */
  outline: boolean
  lines: readonly (readonly Point2[])[]
  stop: LoopPreviewStop
  /** The running line's points before the ⌘/Ctrl-click, page mm. */
  placed: readonly Point2[]
  document: PdfDocument
  pageId: string
  paperUnits?: PdfDisplayUnits
}): string {
  const { outline, lines, stop, placed, document, pageId } = input
  const first = placed[0] ?? lines[0]?.[0] ?? { x: 0, y: 0 }
  const scale = pdfLengthScaleAt(document, pageId, first, input.paperUnits ?? 'mm')
  const length = scale.format(loopPreviewLength(lines))
  if (stop === 'fork') return `⌘/Ctrl-click: ${length} to a fork.`
  if (stop === 'dead-end') return `⌘/Ctrl-click: ${length} to a dead end.`
  if (stop === 'open-end') return `⌘/Ctrl-click: ${length} to an open end.`
  const calibration = outline ? scaleAt(document, pageId, first) : null
  if (!calibration) return `⌘/Ctrl-click: ${length}, closes.`
  const ring = loopPreviewPath([placed, ...lines])
  if (ring.length > 1 && distance(ring[0]!, ring.at(-1)!) <= PDF_DETECT_FOLLOW.junctionMm)
    ring.pop()
  const area = ringArea(ring) * calibration.ratio * calibration.ratio
  return `⌘/Ctrl-click: ${length}, closes, ${formatMeasureArea(area, calibration.format)}.`
}

/** A ring of `n` points round `at`. */
const circle = (at: Point2, radius: number, n = 20): Point2[] =>
  Array.from({ length: n }, (_, i) => ({
    x: at.x + radius * Math.cos((2 * Math.PI * i) / n),
    y: at.y + radius * Math.sin((2 * Math.PI * i) / n),
  }))

/**
 * The preview's drafts (DF31), in the helper's color: the dashed line from the end of the first
 * line on at a lower weight, a dot at each of its corners, and the end marker: a ring on the run's
 * first point where it closes (or a stop point, DF34), a short bar across the line where it stops.
 */
export function loopPreviewDrafts(preview: ChainLoopPreview, style: PdfMarkupStyle): PdfMarkup[] {
  const { pageId, lines, mmPerPixel } = preview
  const rest = loopPreviewPath(lines.slice(1))
  const all = loopPreviewPath(lines)
  const end = all.at(-1)
  if (!end) return []
  const color = PDF_DETECT_FOLLOW.routeColor
  const opacity = PDF_DETECT_FOLLOW.previewOpacity
  const weight = PDF_DETECT_FOLLOW.routeWidthMm * PDF_DETECT_FOLLOW.previewWidthShare
  const draft = (
    id: string,
    points: Point2[],
    closed: boolean,
    look: Partial<PdfMarkupStyle> = {},
  ): PdfMarkup =>
    markupFromDraft(
      {
        kind: closed ? 'polygon' : 'polyline',
        pageId,
        style: {
          ...style,
          strokeColor: color,
          fillColor: null,
          lineWidthMm: weight,
          opacity,
          fillOpacity: opacity,
          linePattern: 'solid',
          ...look,
        },
        geometry: { points },
      },
      { id, author: '', now: '' },
    )
  const drafts: PdfMarkup[] = []
  if (rest.length >= 2)
    drafts.push(draft(PDF_LOOP_PREVIEW_DRAFT, rest, false, { linePattern: 'dashed' }))
  // A dot at each corner the dashed line turns at, its start (the next Tab's end) included.
  const corners = rest.slice(0, -1)
  corners.forEach((corner, i) =>
    drafts.push(
      draft(
        `${PDF_LOOP_PREVIEW_CORNER_DRAFT}-${i}`,
        circle(corner, PDF_DETECT_FOLLOW.previewDotPx * mmPerPixel, 10),
        true,
        { fillColor: color, lineWidthMm: 0 },
      ),
    ),
  )
  if (preview.stop === 'closes' || preview.stop === 'open-end')
    drafts.push(
      draft(
        PDF_LOOP_PREVIEW_END_DRAFT,
        circle(end, PDF_DETECT_FOLLOW.previewRingPx * mmPerPixel),
        true,
      ),
    )
  else {
    const before = all.at(-2) ?? end
    const length = distance(before, end) || 1
    const half = PDF_DETECT_FOLLOW.previewBarPx * mmPerPixel
    const across = {
      x: (-(end.y - before.y) / length) * half,
      y: ((end.x - before.x) / length) * half,
    }
    drafts.push(
      draft(
        PDF_LOOP_PREVIEW_END_DRAFT,
        [
          { x: end.x - across.x, y: end.y - across.y },
          { x: end.x + across.x, y: end.y + across.y },
        ],
        false,
        { lineWidthMm: 2 * mmPerPixel },
      ),
    )
  }
  return drafts
}
