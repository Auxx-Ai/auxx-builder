/**
 * The import at open as the app shows it: every open document not imported yet (no `importedAt`) is
 * imported once per tab (`PdfSession.importAnnotations`) while its pages show read-only; a progress
 * toast appears when the import takes a moment, and a summary toast names how many markups became
 * editable. A document imported before PDF-5 (no `linksImportedAt`) imports its links alone once;
 * its toast names only the links. Kept free of React and the toast library so it is unit-tested.
 */
import type { PdfImportSummary } from '../import'
import { missingConditionsMessage } from '../import/missing-conditions'
import type { PdfImportAtOpenResult, PdfSession } from '../session/pdf-session'

/** The progress toast waits this long, so a quick import shows only its summary. */
export const IMPORT_PROGRESS_DELAY_MS = 400

/** What the app shows (the toast of `sonner`, one per document by `key`). */
export interface ImportAtOpenNotifier {
  progress(key: string, message: string): void
  done(key: string, kind: 'success' | 'warning' | null, message: string): void
  failed(key: string, message: string): void
}

/**
 * The open documents to import now: not imported (or their links not, L4), not started in this tab,
 * file available.
 */
export function documentsToImport(
  session: Pick<PdfSession, 'openIds' | 'get'>,
  started: ReadonlySet<string>,
): string[] {
  return session.openIds.filter((id) => {
    const open = session.get(id)
    if (!open || open.file === 'missing' || started.has(id)) return false
    return !open.document.importedAt || !open.document.linksImportedAt
  })
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** The progress text: `Importing the markups of Plan.pdf… page 3 of 12`. */
export function importProgressMessage(name: string, done?: number, total?: number): string {
  const head = `Importing the markups of ${name}…`
  return total ? `${head} page ${Math.min(done ?? 0, total)} of ${total}` : head
}

/**
 * The summary toast: how many markups became editable, how many annotations stay drawn as part of
 * the page and how many measurements name conditions the file does not include (pdf-tab-
 * conflicts.md); null when the file had none (nothing to say).
 */
export function importSummaryMessage(name: string, summary: PdfImportSummary): string | null {
  const kept = summary.kept.reduce((sum, entry) => sum + entry.count, 0)
  if (!summary.markups && !kept) return null
  const parts = [
    summary.markups
      ? `${plural(summary.markups, 'markup')} of ${name} ${summary.markups === 1 ? 'is' : 'are'} now editable.`
      : `No markup of ${name} could be made editable.`,
  ]
  if (summary.groups) parts.push(`${plural(summary.groups, 'group')} kept.`)
  if (kept)
    parts.push(
      `${plural(kept, 'annotation')} ${kept === 1 ? 'stays' : 'stay'} drawn as part of the page.`,
    )
  const missing = summary.missingConditions
  if (missing?.conditions)
    parts.push(missingConditionsMessage(missing.measurements, missing.conditions))
  return parts.join(' ')
}

/**
 * The summary toast of a links-only import (L4): how many links became editable; null when none
 * did (links that stay drawn are not worth a toast on a document imported before).
 */
export function linkImportSummaryMessage(name: string, summary: PdfImportSummary): string | null {
  const links = summary.byKind.link ?? 0
  if (!links) return null
  return `${plural(links, 'link')} of ${name} ${links === 1 ? 'is' : 'are'} now editable.`
}

/** The toast key of a document's import. */
export const importToastKey = (documentId: string) => `pdf-import:${documentId}`

/**
 * Imports document `id` and tells the user: progress after `delayMs`, then the summary (success),
 * a warning when nothing could be made editable, or the failure. Resolves with the session's result.
 */
export async function importAtOpen(
  session: Pick<PdfSession, 'importAnnotations' | 'get'>,
  id: string,
  notify: ImportAtOpenNotifier,
  timing: {
    delayMs?: number
    setTimer?: (run: () => void, ms: number) => unknown
    clearTimer?: (timer: unknown) => void
  } = {},
): Promise<PdfImportAtOpenResult> {
  const {
    delayMs = IMPORT_PROGRESS_DELAY_MS,
    setTimer = (run, ms) => setTimeout(run, ms),
    clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  } = timing
  const key = importToastKey(id)
  const name = session.get(id)?.document.name || 'this PDF'
  let shown = false
  let latest = importProgressMessage(name)
  const timer = setTimer(() => {
    shown = true
    notify.progress(key, latest)
  }, delayMs)
  const result = await session.importAnnotations(id, {
    onProgress: (done, total) => {
      latest = importProgressMessage(name, done, total)
      if (shown) notify.progress(key, latest)
    },
  })
  clearTimer(timer)
  if (result.status === 'failed')
    notify.failed(key, `The markups of ${name} could not be imported: ${result.message}`)
  else if (result.status === 'imported') {
    const message = result.linksOnly
      ? linkImportSummaryMessage(name, result.summary)
      : importSummaryMessage(name, result.summary)
    const warn = !result.summary.markups || !!result.summary.missingConditions?.conditions
    if (message) notify.done(key, warn ? 'warning' : 'success', message)
    else if (shown) notify.done(key, null, '')
  } else if (shown) notify.done(key, null, '')
  return result
}
