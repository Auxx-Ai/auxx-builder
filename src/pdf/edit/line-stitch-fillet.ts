/**
 * Fillet and Chamfer across a seam: with Stitch on, a corner of a linked item is read on its pieces
 * joined in grid mm (a corner at the seam is a corner there), rounded or cut, and the item is cut
 * again in the same step (`./line-stitch`). The radius or distance is given in the pick's page mm
 * and read in the frame page's. Without Stitch, or where nothing needs it, this is `pdfFilletEdit`.
 */
import { SketchEditError } from '../../geometry/sketch'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { type PdfFilletMode, pdfFilletEdit } from './fillet'
import type { PdfLinePick } from './line-pick'
import { type LineStitchContext, stitchedLineEdit } from './line-stitch'

export function pdfStitchedFilletEdit(
  context: LineStitchContext,
  pick: PdfLinePick,
  mode: PdfFilletMode,
  sizeMm: number,
): { mutation: HistoryMutation<PdfDocument>; selectIds: string[] } | { error: string } {
  if (pick.kind === 'markup' && context.stitch) {
    try {
      const stitched = stitchedLineEdit(context, [pick.markupId], [pick], (plan) => {
        const edit = pdfFilletEdit(
          plan.context.document,
          plan.pick(pick),
          mode,
          sizeMm * plan.scale(pick.pageId),
          context.commandOptions,
        )
        if ('error' in edit) throw new SketchEditError(edit.error)
        return edit
      })
      if (stitched) return stitched
    } catch (error) {
      if (error instanceof Error && error.message) return { error: error.message }
      throw error
    }
  }
  return pdfFilletEdit(context.document, pick, mode, sizeMm, context.commandOptions)
}
