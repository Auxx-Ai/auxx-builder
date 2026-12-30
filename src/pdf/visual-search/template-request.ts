/**
 * Where a Visual Search template comes from: the box the Visual Search tool drew, or Find similar
 * on the right-click menu of one count (a box around its point) or one rectangle markup (its box).
 * The template is read from the page's linework (with its paths) and text as the set walk reads
 * pages, else boxed in gray.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { Point2 } from '../../geometry/vec2'
import { markupExtent } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { boxRasterTemplate, makeTemplate } from './matchers'
import type { VisualTemplate } from './model'
import { readPage, type VisualSearchSources } from './run'

export const FIND_SIMILAR_REASON = 'Select one count or one rectangle around a symbol.'
export const EMPTY_TEMPLATE_MESSAGE =
  'Nothing to search for in the box: draw it around one symbol, its lines wholly inside.'

/** Why Find similar is not offered for the selection; null when it is. */
export function findSimilarReason(selected: readonly PdfMarkup[]): string | null {
  if (selected.length !== 1) return FIND_SIMILAR_REASON
  const kind = selected[0].kind
  return kind === 'measure-count' || kind === 'rectangle' ? null : FIND_SIMILAR_REASON
}

/**
 * The box of Find similar: a rectangle's own box; for a count, a `findSimilarBoxMm` square around
 * its point nearest `near` (the right-click), else around its first point.
 */
export function findSimilarBox(
  markup: PdfMarkup,
  near: Point2 | null,
): { pageId: string; box: PdfBox } | null {
  if (markup.kind === 'rectangle') {
    const { minX, minY, maxX, maxY } = markupExtent(markup)
    return { pageId: markup.pageId, box: { minX, minY, maxX, maxY } }
  }
  if (markup.kind !== 'measure-count') return null
  const points = (markup.geometry as { points: Point2[] }).points
  if (!points.length) return null
  let at = points[0]
  if (near) {
    let best = Infinity
    for (const point of points) {
      const d = Math.hypot(point.x - near.x, point.y - near.y)
      if (d < best) {
        best = d
        at = point
      }
    }
  }
  const half = PDF_VISUAL_SEARCH.ui.findSimilarBoxMm / 2
  return {
    pageId: markup.pageId,
    box: { minX: at.x - half, minY: at.y - half, maxX: at.x + half, maxY: at.y + half },
  }
}

/** The template in `box` on `pageId`, or why there is none. */
export async function templateFromBox(input: {
  document: PdfDocument
  pageId: string
  box: PdfBox
  /** The set walk's sources: the template is read as the walk reads its pages (with paths). */
  sources: VisualSearchSources
  signal?: AbortSignal
}): Promise<VisualTemplate | string> {
  const { document, pageId, box, sources } = input
  const signal = input.signal ?? new AbortController().signal
  const pageIndex = document.pages.findIndex((item) => item.id === pageId)
  if (pageIndex < 0) return 'The page is not in this PDF.'
  const target = await sources.target(document.documentId).catch((error: unknown) => ({
    refusal: error instanceof Error ? error.message : String(error),
  }))
  if ('refusal' in target) return target.refusal
  const data = await readPage(target, pageId, signal)
  if (data.linework && !data.linework.tooDense) {
    const template = makeTemplate(
      { linework: data.linework, text: data.text },
      box,
      document.documentId,
      pageIndex,
    )
    if (template) return template
  }
  // A page too dense to read, a scan, or a symbol that is no linework: boxed in gray.
  const raster = sources.rasterPages ? await sources.rasterPages(target).catch(() => null) : null
  if (raster) {
    const template = await boxRasterTemplate(raster, document.documentId, pageIndex, box).catch(
      () => null,
    )
    if (template) return template
  }
  return data.linework?.tooDense
    ? 'The page is too dense to read its lines, and the box holds nothing to search for in its picture.'
    : EMPTY_TEMPLATE_MESSAGE
}
