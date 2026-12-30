/**
 * Real size and the grid in the page pastes of Paste Special (owner decisions PL2 to PL4 of October
 * 23). Pure helpers `pasteSpecialPlan` (`./paste-special`) calls:
 *
 * - **Real size at the cursor and in place** (PL4, `realSizePlacement`): when the copy's base point
 *   and the landing point are both calibrated (`scaleAt`: a scale region there, else the page
 *   scale) with different scales, the paste is scaled about the landing point by source ratio ÷
 *   target ratio, so a 10 m Linear from a 1/8" plan reads 10 m on a 1/4" one; what is sized on
 *   paper keeps its paper size (`paperSize: 'kept'`, PL3). No turn is inferred: there is no grid to
 *   tell it. A source PDF that is not open is read through the clipboard's recorded scale (version
 *   6). A paste that real size would make wider or taller than the target sheet keeps its paper
 *   size instead, with a note (a zone copied from a site plan landed 36 m across on a plan).
 * - **Aligned to selected pages through the grid** (PL2, `gridPageTransform`): between two pages
 *   with fitted plan views, the views' grid fit (`pageGridTransform`, `./paste-views`), on the
 *   pages' real documents (a sheet file's on a project's sheets tab). The caller tries a saved page
 *   alignment first and the page corners last; `alignedByNote` says which was used.
 */
import type { Point2 } from '../../geometry/vec2'
import type { LevelNavigation } from '../drawing-index/level-navigation'
import { COPY_TAKEOFF } from '../drawing-index/copy-takeoff'
import { formatScaleName } from '../measure/format'
import { scaleAt } from '../measure/scale'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfMarkupClipboard, PdfPastePlacement } from './clipboard'
import { type PageGridTransform, pageGridTransform, realSizeFactor } from './paste-views'

/** What the page pastes read besides the document (all optional: without them, as before `PL-3`). */
export interface PdfPastePlanContext {
  /** The project's level navigation (`usePdfLevels().nav`); null or absent: no grid fit. */
  nav?: Pick<LevelNavigation, 'fits' | 'links'> | null
  /**
   * The real document of a page of the pasting tab (`pageDocumentOf`; a sheet file's on a
   * project's sheets tab); absent: every page is the document's own.
   */
  pageDocument?: (pageId: string) => string | null
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** A scale's name without its region ("1/8″ = 1′-0″"). */
const scaleName = (calibration: PdfCalibration) => formatScaleName({ ...calibration, region: null })

/** The note on a real-size paste: "Scaled ×2 to keep real size (1/8″ = 1′-0″ → 1/4″ = 1′-0″)." */
export const realSizeNote = (factor: number, from: string, to: string): string =>
  `Scaled ×${Number(factor.toFixed(3))} to keep real size (${from} → ${to}).`

/** The note on a paste that real size would make larger than the sheet: it keeps its paper size. */
export const tooLargeNote = (factor: number, from: string, to: string): string =>
  `Kept its paper size: at real size (×${Number(factor.toFixed(3))}, ${from} → ${to}) it would be larger than the sheet.`

/** The paper extent of `markups` (what they draw), or null for none. */
function extentOf(markups: readonly PdfMarkup[]): { widthMm: number; heightMm: number } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const markup of markups) {
    const box = markupBounds(markup)
    if (!(box.maxX >= box.minX && box.maxY >= box.minY)) continue
    minX = Math.min(minX, box.minX)
    minY = Math.min(minY, box.minY)
    maxX = Math.max(maxX, box.maxX)
    maxY = Math.max(maxY, box.maxY)
  }
  return maxX >= minX ? { widthMm: maxX - minX, heightMm: maxY - minY } : null
}

/**
 * The placement of Place at cursor or Paste in place scaled to keep real size (PL4), with its note;
 * null when the paste keeps its paper size (either place uncalibrated, or the same scale). A
 * `placement` of null keeps the paper size with `note`: at real size the markups would be wider or
 * taller than the target sheet (where they land may still run past its edge, as a paste may).
 */
export function realSizePlacement(
  document: PdfDocument,
  clipboard: Pick<PdfMarkupClipboard, 'documentId' | 'basePoint' | 'sourceView'> & {
    markups?: readonly PdfMarkup[]
  },
  target: { pageId: string; point: Point2 },
  documents: (documentId: string) => PdfDocument | null = () => null,
): { placement: PdfPastePlacement | null; note: string } | null {
  const base = clipboard.basePoint
  const sourceDocument =
    clipboard.documentId === document.documentId ? document : documents(clipboard.documentId)
  const targetCalibration = scaleAt(document, target.pageId, target.point)
  if (!targetCalibration) return null
  let factor: number
  let from: string
  if (sourceDocument) {
    const real = realSizeFactor(
      { document: sourceDocument, pageId: base.pageId, point: base.point },
      { document, pageId: target.pageId, point: target.point },
    )
    const sourceCalibration = scaleAt(sourceDocument, base.pageId, base.point)
    if (!real || !sourceCalibration) return null
    factor = real.factor
    from = scaleName(sourceCalibration)
  } else {
    // The source PDF is closed: the scale the clipboard recorded at the base point (version 6).
    const ratio = clipboard.sourceView?.scale
    if (!ratio) return null
    const raw = ratio / targetCalibration.ratio
    factor = Math.abs(raw - 1) <= COPY_TAKEOFF.scaleTolerance ? 1 : raw
    from = scaleName({ ...targetCalibration, ratio })
  }
  if (factor === 1) return null
  const page = document.pages.find((entry) => entry.id === target.pageId)
  const extent = extentOf(clipboard.markups ?? [])
  if (page && extent) {
    const side = Math.max(page.widthMm, page.heightMm)
    const other = Math.min(page.widthMm, page.heightMm)
    const long = factor * Math.max(extent.widthMm, extent.heightMm)
    const short = factor * Math.min(extent.widthMm, extent.heightMm)
    // Larger than the sheet either way it is turned.
    if (long > side || short > other)
      return { placement: null, note: tooLargeNote(factor, from, scaleName(targetCalibration)) }
  }
  const at = target.point
  return {
    placement: {
      pageId: target.pageId,
      // Scaled by `factor` about the landing point, the base point onto it.
      transform: {
        a: factor,
        b: 0,
        c: 0,
        d: factor,
        tx: at.x - factor * base.point.x,
        ty: at.y - factor * base.point.y,
      },
      paperSize: 'kept',
    },
    note: realSizeNote(factor, from, scaleName(targetCalibration)),
  }
}

/**
 * The grid transform from the copy's page to `targetPageId` of `document` (PL2), on the pages'
 * real documents; null without a project or where the fits do not join the pages' views.
 */
export function gridPageTransform(
  document: PdfDocument,
  clipboard: Pick<PdfMarkupClipboard, 'documentId' | 'basePoint' | 'sourceView'>,
  sourcePageId: string,
  targetPageId: string,
  context: PdfPastePlanContext,
): PageGridTransform | null {
  if (!context.nav) return null
  const own = (pageId: string) => context.pageDocument?.(pageId) ?? document.documentId
  const sourceDocumentId =
    clipboard.sourceView?.documentId ??
    (clipboard.documentId === document.documentId ? own(sourcePageId) : clipboard.documentId)
  const point =
    clipboard.basePoint.pageId === sourcePageId ? clipboard.basePoint.point : { x: 0, y: 0 }
  return pageGridTransform(
    context.nav,
    { documentId: sourceDocumentId, pageId: sourcePageId, point },
    { documentId: own(targetPageId), pageId: targetPageId },
  )
}

/**
 * Which alignment Aligned to selected pages used (PL2): "Aligned by the grid on 6 pages, by the
 * page corners on 2."; null when the grid was used on no page (the note of before `PL-3`).
 */
export function alignedByNote(counts: {
  saved: number
  grid: number
  corners: number
}): string | null {
  if (!counts.grid) return null
  const parts = (
    [
      ['the saved alignment', counts.saved],
      ['the grid', counts.grid],
      ['the page corners', counts.corners],
    ] as const
  ).filter(([, count]) => count > 0)
  const words = parts.map(([what, count], i) =>
    i === 0 ? `by ${what} on ${plural(count, 'page', 'pages')}` : `by ${what} on ${count}`,
  )
  return `Aligned ${words.join(', ')}.`
}
