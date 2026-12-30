/**
 * The document's markup statuses (plan decision 9; PDF-2 brief, decision 10): add, rename and
 * delete, each one atomic `PdfHistory` command. Bluebeam's five seeded statuses cannot be deleted
 * (they can be renamed); a status in use by a markup cannot be deleted. Names are trimmed, not
 * blank and unique regardless of case.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { DEFAULT_MARKUP_STATUSES, type PdfDocument } from '../model/document'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { findOrRefuse, type MarkupCommandOptions, markupCommandId, refuse } from './markups'
import { uniqueListName } from './unique-name'

/** True for the five statuses every document is seeded with. */
export const isSeededMarkupStatus = (id: string): boolean =>
  DEFAULT_MARKUP_STATUSES.some((status) => status.id === id)

/**
 * True when a markup of `document` has the status: the commands' check on the document they edit.
 * Panels ask the store (`query.usage({ kind: 'status', id })`), which counts every page.
 */
export const isMarkupStatusInUse = (document: PdfDocument, id: string): boolean =>
  document.records.markups.some((markup) => markup.statusId === id)

/**
 * Why the status cannot be deleted, or null when it can; `markups` is how many markups have it
 * (`isMarkupStatusInUse` inside a command, the store's usage in a panel).
 */
export function markupStatusDeleteRefusal(id: string, markups: number): string | null {
  if (isSeededMarkupStatus(id)) return 'Bluebeam’s default statuses cannot be deleted.'
  if (markups > 0) return 'A status in use by a markup cannot be deleted.'
  return null
}

export { uniqueListName }

export function addStatusMutation(
  name: string,
  options?: MarkupCommandOptions & { onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const unique = uniqueListName(candidate.markupStatuses, name, 'markup status')
    const id = markupCommandId(options)
    candidate.markupStatuses.push({ id, name: unique })
    options?.onAdded?.(id)
  }
}

/** Adds a status at the end of the list; returns its id when committed. */
export function addPdfMarkupStatus(
  history: PdfHistory,
  name: string,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; statusId: string | null } {
  let statusId: string | null = null
  const result = runPdfCommand(
    history,
    addStatusMutation(name, { ...options, onAdded: (id) => (statusId = id) }),
  )
  return { result, statusId: result.status === 'committed' ? statusId : null }
}

export function renameStatusMutation(id: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const status = findOrRefuse(candidate.markupStatuses, id, 'The markup status no longer exists.')
    status.name = uniqueListName(candidate.markupStatuses, name, 'markup status', id)
  }
}

export function renamePdfMarkupStatus(
  history: PdfHistory,
  id: string,
  name: string,
): PdfCommandResult {
  return runPdfCommand(history, renameStatusMutation(id, name))
}

export function deleteStatusMutation(id: string): HistoryMutation<PdfDocument> {
  return deleteStatusesMutation([id])
}

/** Deletes several statuses as one edit; refused as a whole when one of them cannot be deleted. */
export function deleteStatusesMutation(ids: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    for (const id of ids) {
      if (!candidate.markupStatuses.some((item) => item.id === id))
        refuse('The markup status no longer exists.')
      const refusal = markupStatusDeleteRefusal(id, Number(isMarkupStatusInUse(candidate, id)))
      if (refusal) refuse(refusal)
    }
    candidate.markupStatuses = candidate.markupStatuses.filter((item) => !ids.includes(item.id))
  }
}

export function deletePdfMarkupStatus(history: PdfHistory, id: string): PdfCommandResult {
  return runPdfCommand(history, deleteStatusMutation(id))
}
