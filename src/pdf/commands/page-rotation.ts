/**
 * Rotate pages (the Pages section's page menu): turns pages clockwise by a quarter, a half or three
 * quarters in one undo step. The turn is the page's `/Rotate` (`PdfPage.rotation`, clockwise, as
 * the PDF's own); the page's content and its markups turn together, since markups, scale regions
 * and calibrations are saved on the unrotated page and stay where they are on it. Export writes the
 * new `/Rotate` (`export-pdf.ts`).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import type { PdfDocument, PdfPageRotation } from '../model/document'
import { refuse } from './markups'
import { PAGE_REFUSALS } from './pages'

/** A clockwise turn in degrees. */
export type PdfPageTurn = 90 | 180 | 270

export const PDF_PAGE_TURNS: readonly PdfPageTurn[] = [90, 180, 270]

/** Clockwise and counterclockwise, as the page menu offers them. */
export const ROTATE_CLOCKWISE: PdfPageTurn = 90
export const ROTATE_COUNTERCLOCKWISE: PdfPageTurn = 270

/** `rotation` turned clockwise by `by` degrees. */
export const turnedRotation = (rotation: PdfPageRotation, by: PdfPageTurn): PdfPageRotation =>
  normalizeRotation(rotation + by) as PdfPageRotation

/** Turns the pages `ids` clockwise by `by` degrees (each from its own rotation). */
export function rotatePagesMutation(
  ids: readonly string[],
  by: PdfPageTurn,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!ids.length) refuse(PAGE_REFUSALS.noPages)
    if (!PDF_PAGE_TURNS.includes(by)) refuse('Turn pages by 90, 180 or 270 degrees.')
    const turning = new Set(ids)
    if (!ids.every((id) => candidate.pages.some((page) => page.id === id)))
      refuse(PAGE_REFUSALS.gone)
    for (const page of candidate.pages)
      if (turning.has(page.id)) page.rotation = turnedRotation(page.rotation, by)
  }
}
