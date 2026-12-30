/**
 * The checklist's links to markups: a link names the markup's real document, the one its page is
 * drawn from (`pageDocumentOf`: the PDF itself, a project's sheet file `sf-<sha256>`), never a
 * project's Sheets tab id, which matches nothing once saved. Links made before name the view (SG1:
 * left as they are) and still read as on it.
 */
import type { ChecklistMarkupRef } from '../../guides/project-state'
import type { PdfDocument } from '../model/document'
import { pageDocumentOf } from '../store/store-index'
import type { SheetStore } from '../store/types'

/** What the checklist asks of the view's store. */
export type ChecklistRefStore = Pick<SheetStore, 'refOf' | 'indexKeyOf'>

/** The document a link to markup `markupId` of `pdf` names: its page's own, else the view's. */
export function markupDocumentOf(
  pdf: PdfDocument,
  store: ChecklistRefStore | null | undefined,
  markupId: string,
): string {
  const markup = pdf.records.markups.find((candidate) => candidate.id === markupId)
  return (markup && pageDocumentOf(store, markup.pageId)) ?? pdf.documentId
}

/** The links to markups `markupIds` of `pdf`, each naming its markup's own document. */
export const markupRefsOf = (
  pdf: PdfDocument,
  store: ChecklistRefStore | null | undefined,
  markupIds: readonly string[],
): ChecklistMarkupRef[] =>
  markupIds.map((markupId) => ({ documentId: markupDocumentOf(pdf, store, markupId), markupId }))

/** Whether `ref` names a markup `pdf` shows: by its own document, or by the view's (older links). */
export function refOnView(
  pdf: PdfDocument,
  store: ChecklistRefStore | null | undefined,
  ref: ChecklistMarkupRef,
): boolean {
  if (ref.documentId === pdf.documentId) return true
  return (
    pdf.records.markups.some((markup) => markup.id === ref.markupId) &&
    markupDocumentOf(pdf, store, ref.markupId) === ref.documentId
  )
}
