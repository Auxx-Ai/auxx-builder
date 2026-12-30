import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'

/** Renames the document to `name`, trimmed; refuses a blank name. */
export function renamePdfMutation(name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('A PDF document’s name cannot be blank.')
    candidate.name = trimmed
  }
}

export function renamePdfDocument(history: PdfHistory, name: string): PdfCommandResult {
  return runPdfCommand(history, renamePdfMutation(name))
}

/**
 * Renames a page's label (the name in the sidebar, the Inspector and Go to page), trimmed; refuses
 * a blank label and one another page already has (case aside), so Go to page stays unambiguous.
 * The exported file keeps the source's own page labels (export known limit).
 */
export function renamePageMutation(pageId: string, label: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const page = candidate.pages.find((item) => item.id === pageId)
    if (!page) throw new Error('The page no longer exists.')
    const trimmed = label.trim()
    if (!trimmed) throw new Error('A page label cannot be blank.')
    const folded = trimmed.toLowerCase()
    if (candidate.pages.some((item) => item.id !== pageId && item.label.toLowerCase() === folded))
      throw new Error(`Another page is already labeled “${trimmed}”.`)
    page.label = trimmed
    // A hand edit of what Auto-setup made: no longer Auto-setup's (AS10).
    delete page.autoSetup
  }
}

export function renamePdfPage(
  history: PdfHistory,
  pageId: string,
  label: string,
): PdfCommandResult {
  return runPdfCommand(history, renamePageMutation(pageId, label))
}

/**
 * Relabels several pages at once (page labels from a region): one undo step. Each label is trimmed;
 * refuses a blank label, a page that no longer exists, and a result in which two pages share a
 * label (case aside), as `renamePageMutation` does for one page.
 */
export function setPageLabelsMutation(
  changes: readonly { pageId: string; label: string }[],
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!changes.length) throw new Error('No page label to change.')
    for (const change of changes) {
      const page = candidate.pages.find((item) => item.id === change.pageId)
      if (!page) throw new Error('A page to relabel no longer exists.')
      const trimmed = change.label.trim()
      if (!trimmed) throw new Error('A page label cannot be blank.')
      page.label = trimmed
      // A hand edit of what Auto-setup made: no longer Auto-setup's (AS10); Auto-setup marks again.
      delete page.autoSetup
    }
    const seen = new Set<string>()
    for (const page of candidate.pages) {
      const folded = page.label.toLowerCase()
      if (seen.has(folded))
        throw new Error(`Two pages would be labeled “${page.label}”. Uncheck one of them.`)
      seen.add(folded)
    }
  }
}
