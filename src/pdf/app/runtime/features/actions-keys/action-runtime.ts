/**
 * The PDF action runtime of a render: every group's contribution, assembled in
 * `PDF_ACTION_SECTIONS` order. The root builds it once a render from that render's values
 * (`PdfActionRuntimeDeps`), as it built the object literal, so each handler closes over the render
 * it was made in.
 */
import type { PdfActionRuntime } from '../../../actions'
import type { PdfActionRuntimeDeps } from './action-deps'
import { assemblePdfActionRuntime, type PdfActionContribution } from './contributions'
import { pdfDocumentActions } from './document-actions'
import { pdfEditActions } from './edit-actions'
import { pdfFileActions } from './file-actions'
import { pdfMarkupActions } from './markup-actions'
import { pdfPanelActions } from './panel-actions'
import { pdfSelectionActions } from './selection-actions'
import { pdfToolActions } from './tool-actions'
import { pdfViewActions } from './view-actions'

/** Every section's contribution, grouped by the feature it belongs to. */
export function pdfActionContributions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  return [
    ...pdfSelectionActions(deps),
    ...pdfFileActions(deps),
    ...pdfViewActions(deps),
    ...pdfDocumentActions(deps),
    ...pdfToolActions(deps),
    ...pdfEditActions(deps),
    ...pdfMarkupActions(deps),
    ...pdfPanelActions(deps),
  ]
}

export const buildPdfActionRuntime = (deps: PdfActionRuntimeDeps): PdfActionRuntime =>
  assemblePdfActionRuntime(pdfActionContributions(deps))
