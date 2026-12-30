/**
 * The PDF document's lists that are saved only with at least one record, and absent otherwise
 * (`validatePdfDocument`: "a non-empty list, or none"). Live editing merges them record by record
 * (`PDF_LIVE_SPEC`), and removing the last record by operation leaves an empty list where the edit
 * that removed it left none; `dropEmptyOptionalLists` puts such a document back in its saved shape.
 * The PDF history's reconcile step runs it (a replayed edit, Undo and Redo in replay mode), and the
 * live controller runs it on every document the room numbered (`pdfReplayHistory`).
 *
 * No imports beyond types: `../commands/history.ts` uses it.
 */
import type { PdfDocument } from '../model/document'

/** Top-level lists absent when empty. */
export const PDF_OPTIONAL_DOCUMENT_LISTS = ['pageVersions', 'colorPalettes'] as const
/** Lists of `records` absent when empty. */
export const PDF_OPTIONAL_RECORD_LISTS = ['visualSearches', 'markupTypes', 'guideLines'] as const

const emptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0

/** Whether `document` holds an empty list that is saved only with at least one record. */
export function hasEmptyOptionalList(document: PdfDocument): boolean {
  const top = document as unknown as Record<string, unknown>
  const records = document.records as unknown as Record<string, unknown>
  return (
    PDF_OPTIONAL_DOCUMENT_LISTS.some((key) => emptyList(top[key])) ||
    PDF_OPTIONAL_RECORD_LISTS.some((key) => emptyList(records[key]))
  )
}

/** Removes, in place, every such list left empty (a candidate of the history: plain data). */
export function dropEmptyOptionalLists(document: PdfDocument): void {
  if (!hasEmptyOptionalList(document)) return
  const top = document as unknown as Record<string, unknown>
  for (const key of PDF_OPTIONAL_DOCUMENT_LISTS) if (emptyList(top[key])) delete top[key]
  const records = document.records as unknown as Record<string, unknown>
  for (const key of PDF_OPTIONAL_RECORD_LISTS) if (emptyList(records[key])) delete records[key]
}

/**
 * `document` without such empty lists: itself when it has none, else a copy sharing every other
 * object (a document the room numbered is shared with the session and never changed in place).
 */
export function withoutEmptyOptionalLists(document: PdfDocument): PdfDocument {
  if (!hasEmptyOptionalList(document)) return document
  const copy = { ...document, records: { ...document.records } }
  dropEmptyOptionalLists(copy)
  return copy
}
