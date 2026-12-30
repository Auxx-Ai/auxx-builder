/**
 * How the PDF Inspector, the statuses dialog and the markup layers group edit the open document:
 * one atomic command on the open document (`PdfSession.run`), answered with the refusal text or
 * null once committed or when nothing changed.
 *
 * WIRING for `P2-m`: `run={(mutate) => pdfCommandRefusal(session.run(activeId, mutate))}`.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import type { PdfDocument } from '../model/document'

export type PdfRunCommand = (mutate: HistoryMutation<PdfDocument>) => string | null

/** The refusal of a command result, or null (committed, nothing to change). */
export function pdfCommandRefusal(result: PdfCommandResult): string | null {
  if (result.status === 'rejected') return result.errors[0] ?? 'The edit was refused.'
  if (result.status === 'stale') return 'The PDF changed. Try again.'
  return null
}
