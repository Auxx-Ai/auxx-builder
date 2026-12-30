/**
 * Guide lines as picks of the Select tool: the page view's markup pick provider asks these after
 * the markups, so a click, Tab and a marquee reach guide lines too, and the selection holds their
 * ids beside markup ids (ids never clash: both are random command ids). Pure.
 *
 * - A guide line is picked within the markups' pick tolerance of its line on the page (it is drawn
 *   only across its page: `guideLineSegment`). Its candidate ranks after markup edges and boxes and
 *   before markup fills (`GUIDE_LINE_PICK_PRIORITY`), so a markup drawn on a guide line wins.
 * - A crossing marquee takes a guide line whose drawn part meets it; a window one whose drawn part
 *   lies wholly inside it.
 * - With the Guide lines pick group off (the skip of `../interaction/picking.ts`) clicks and
 *   marquees pass through to what lies under the line and only Tab reaches it (the line still snaps
 *   and shows).
 */
import type { PdfBox } from '../../integrations/pdf'
import { type Point2, pointSegmentDistance } from '../../geometry/vec2'
import { boxContains } from '../drawing/frame'
import { type MarkupHitKind, segmentMeetsRect } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import { guideLineSegment, guideLinesOf, type PdfGuideLine } from '../model/guide-line'

/** What the Select tool can pick of the guide lines: those shown, by page. */
export interface PickableGuideLines {
  /** Guide lines by `pageId` (`guideLinesByPage`), only those shown. */
  byPage: ReadonlyMap<string, readonly PdfGuideLine[]>
}

/** Between markup edges and boxes (0) and markup fills (1) (`hits.ts`, `HIT_PRIORITY`). */
export const GUIDE_LINE_PICK_PRIORITY = 0.5

/** Pick candidates of guide lines, in the markup candidates' shape (`MarkupCandidate`). */
export interface GuideLineCandidate {
  kind: 'item'
  key: string
  itemId: string
  pageId: string
  hit: MarkupHitKind
  depth: number
  priority: number
  proximity: number
  point: Point2
  /** Reached by Tab only (the Guide lines pick group off, PSO5). */
  cycleOnly?: true
}

/** The guide lines grouped by page, in saved order. */
export function guideLinesByPage(lines: readonly PdfGuideLine[]): Map<string, PdfGuideLine[]> {
  const out = new Map<string, PdfGuideLine[]>()
  for (const line of lines) {
    const list = out.get(line.pageId)
    if (list) list.push(line)
    else out.set(line.pageId, [line])
  }
  return out
}

/** The guide lines among `ids`, in the document's order. */
export function selectedGuideLines(
  document: Pick<PdfDocument, 'records'>,
  ids: readonly string[],
): PdfGuideLine[] {
  if (!ids.length || !document.records.guideLines) return []
  const wanted = new Set(ids)
  return guideLinesOf(document).filter((line) => wanted.has(line.id))
}

/** Whether `id` names a guide line of the document. */
export const isGuideLineId = (document: Pick<PdfDocument, 'records'>, id: string): boolean =>
  !!document.records.guideLines?.some((line) => line.id === id)

/**
 * The candidates of the guide lines of one page under `cursor` (page mm) within `tolerance` mm;
 * `mmPerPixel` turns the distance into the candidate's proximity (CSS px).
 */
export function guideLineCandidatesOnPage(
  page: { id: string; widthMm: number; heightMm: number },
  lines: readonly PdfGuideLine[],
  cursor: Point2,
  tolerance: number,
  mmPerPixel: number,
): GuideLineCandidate[] {
  const hits: GuideLineCandidate[] = []
  lines.forEach((line, index) => {
    const segment = guideLineSegment(line, page)
    if (!segment) return
    const distance = pointSegmentDistance(cursor, segment.a, segment.b)
    if (distance > tolerance) return
    hits.push({
      kind: 'item',
      key: `guide-line:${line.id}`,
      itemId: line.id,
      pageId: page.id,
      hit: 'edge',
      // Below every markup of the page: guide lines are listed after them.
      depth: 1_000_000 + lines.length - 1 - index,
      priority: GUIDE_LINE_PICK_PRIORITY,
      proximity: distance / mmPerPixel,
      point: { x: cursor.x, y: cursor.y },
    })
  })
  return hits
}

/** Ids of the page's guide lines a marquee (page mm) selects, in saved order. */
export function guideLinesInMarquee(
  page: { widthMm: number; heightMm: number },
  lines: readonly PdfGuideLine[],
  rect: PdfBox,
  mode: 'window' | 'crossing',
): string[] {
  const ids: string[] = []
  for (const line of lines) {
    const segment = guideLineSegment(line, page)
    if (!segment) continue
    const taken =
      mode === 'window'
        ? boxContains(rect, segment.a) && boxContains(rect, segment.b)
        : segmentMeetsRect(segment.a, segment.b, rect)
    if (taken) ids.push(line.id)
  }
  return ids
}
