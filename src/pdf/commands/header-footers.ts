/**
 * Document › Headers and footers…: OK writes the dialog's whole list of setups in one undo step
 * ("Edit headers and footers"); the history validates it whole.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfHeaderFooter } from '../model/header-footer'

export function setHeaderFootersMutation(
  setups: readonly PdfHeaderFooter[],
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    candidate.records.headerFooters = structuredClone([...setups])
  }
}
