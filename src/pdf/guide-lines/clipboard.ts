/**
 * Guide lines on the markup clipboard and copied to other levels (guide lines on the clipboard and
 * copied to levels; `SGL-1` follow-up).
 *
 * - **Copy and Cut** put the selected guide lines on the markup clipboard beside the selected
 *   markups (`PdfMarkupClipboard.guideLines`, an optional field: no clipboard version step; a build
 *   before it reads a clipboard of markups and guide lines as markups only, and one of guide lines
 *   only as empty).
 * - **Paste and Paste Special** place them through the same placements as the markups
 *   (`PdfPastePlacement`: at the cursor, in place, Aligned to same and selected pages, the level
 *   rows through each plan view's grid fit): a line goes where the transform takes it, at real size
 *   (a line has no size). A transform that leaves it off horizontal and vertical (views turned by
 *   other than a quarter turn) skips it with a note; a quarter turn turns it. A line already on the
 *   target page is not pasted twice.
 * - **Copy guide lines to level above / below** (`copyGuideLinesToLevel`) is a paste of the
 *   selected guide lines (else every one of the current page) on the level row's view, one step.
 *
 * The edits run through the store's `run`, so on project Sheets the lines go to the session store
 * (SG1) and in a single PDF they are saved. Pure.
 */
import type { Point2 } from '../../geometry/vec2'
import { applyPoint } from '../../editor/actions/transform'
import type { PdfPastePlacement } from '../clipboard/clipboard'
import { markupCommandId, type MarkupCommandOptions } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import {
  guideLineAlong,
  guideLineSegment,
  guideLinesOf,
  normalizedGuideLine,
  type PdfGuideLine,
  sameGuideLine,
} from '../model/guide-line'

/** How far off a quarter turn a pasted line may come and still be snapped to one, degrees. */
export const GUIDE_LINE_PASTE_TOLERANCE_DEG = 0.5

/** The note on guide lines left out of a paste (turned off horizontal and vertical). */
export const guideLinesSkippedNote = (count: number): string =>
  count === 1
    ? '1 guide line was left out: the target view is turned by other than a quarter turn.'
    : `${count} guide lines were left out: the target view is turned by other than a quarter turn.`

/**
 * The centre of the guide lines' extent on their page (each line cut to its page), page mm: the
 * clipboard's default base point when no markup is copied.
 */
export function guideLinesCentre(
  document: Pick<PdfDocument, 'pages'>,
  lines: readonly PdfGuideLine[],
): Point2 {
  const points: Point2[] = []
  for (const line of lines) {
    const page = document.pages.find((item) => item.id === line.pageId)
    const segment = page ? guideLineSegment(line, page) : null
    if (segment) points.push(segment.a, segment.b)
    else points.push(line.point)
  }
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
}

/**
 * `line` copied onto `pageId` through `transform` (any similarity: a line has no size), a new id,
 * unlocked; null when the transform leaves it off horizontal and vertical.
 */
export function pastedGuideLine(
  line: PdfGuideLine,
  transform: PdfPastePlacement['transform'],
  pageId: string,
  id: string,
): PdfGuideLine | null {
  const along = guideLineAlong(line.direction)
  const point = applyPoint(transform, line.point)
  const further = applyPoint(transform, { x: line.point.x + along.x, y: line.point.y + along.y })
  const angle = (Math.atan2(further.y - point.y, further.x - point.x) * 180) / Math.PI
  if (!Number.isFinite(angle) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  const turns = Math.round(angle / 90)
  if (Math.abs(angle - turns * 90) > GUIDE_LINE_PASTE_TOLERANCE_DEG) return null
  return normalizedGuideLine({
    ...structuredClone(line),
    id,
    pageId,
    point,
    locked: false,
    direction: turns % 2 === 0 ? 'horizontal' : 'vertical',
  })
}

/**
 * The guide lines one placement adds: the clipboard's (of `placement.sourcePageIds` and
 * `placement.markupIds`, ids shared with the markups') onto `placement.pageId`, without those
 * already on the page; `skipped` counts the ones turned off horizontal and vertical.
 */
export function pastedGuideLinesOnPage(
  document: Pick<PdfDocument, 'pages' | 'records'>,
  lines: readonly PdfGuideLine[] | undefined,
  placement: Pick<PdfPastePlacement, 'pageId' | 'transform' | 'sourcePageIds' | 'markupIds'>,
  options?: MarkupCommandOptions,
): { lines: PdfGuideLine[]; skipped: number } {
  if (!lines?.length || !document.pages.some((page) => page.id === placement.pageId))
    return { lines: [], skipped: 0 }
  const pages = placement.sourcePageIds ? new Set(placement.sourcePageIds) : null
  const ids = placement.markupIds ? new Set(placement.markupIds) : null
  const there = guideLinesOf(document).filter((line) => line.pageId === placement.pageId)
  const out: PdfGuideLine[] = []
  let skipped = 0
  for (const line of lines) {
    if ((pages && !pages.has(line.pageId)) || (ids && !ids.has(line.id))) continue
    const copy = pastedGuideLine(
      line,
      placement.transform,
      placement.pageId,
      markupCommandId(options),
    )
    if (!copy) {
      skipped++
      continue
    }
    if ([...there, ...out].some((other) => sameGuideLine(other, copy))) continue
    out.push(copy)
  }
  return { lines: out, skipped }
}
