/**
 * Undo/Redo of one open PDF document: the shell's `DocumentHistory` with the PDF document as its
 * kind. Each edit is one atomic command (`runPdfCommand`): previewed on a copy, validated as a
 * whole, committed as one undo step.
 */
import {
  type CommitOptions,
  DocumentHistory,
  type DocumentHistoryKind,
  type HistoryCommitResult,
  type HistoryMutation,
} from '../../shell/history/document-history'
import { clonePdfDocument, newPdfId, type PdfDocument } from '../model/document'
import { validatePdfDocument } from '../model/validation'
import { dropEmptyOptionalLists } from '../live/optional-lists'
import { reconcilePdfDocument } from './reconcile'

/** Revision of the PDF app's command rules; a preview made under another is stale. */
export const PDF_COMMAND_POLICY_REVISION = 'pdf-1'

const PDF_HISTORY_KIND: DocumentHistoryKind<PdfDocument, object> = {
  clone: clonePdfDocument,
  validate: validatePdfDocument,
  newId: newPdfId,
  documentId: (document) => document.documentId,
  identityError: 'Commands cannot change the PDF document’s or revision’s identity.',
  defaultContext: { policyRevision: PDF_COMMAND_POLICY_REVISION, ruleRevision: 'none' },
  // The funnel's follow-up (`reconcile.ts`): imported markups edited, emptied groups pruned. A PDF
  // document has no relations to release. Live editing removes records by operation, so a list
  // saved only with records may be left empty: back to absent (`optional-lists.ts`).
  reconcile: (base, candidate) => {
    reconcilePdfDocument(base, candidate)
    dropEmptyOptionalLists(candidate)
  },
  release: () => {},
  refusalIds: () => undefined,
}

export class PdfHistory extends DocumentHistory<PdfDocument> {
  constructor(document: PdfDocument) {
    super(document, PDF_HISTORY_KIND)
  }
}

export type PdfCommandResult = HistoryCommitResult<PdfDocument>

/**
 * One atomic command: previews `mutate` and commits it as one undo step, or refuses it whole.
 * `options.mergeTag` joins a run of small edits into one step (the arrow-key nudge).
 */
export function runPdfCommand(
  history: PdfHistory,
  mutate: HistoryMutation<PdfDocument>,
  options?: CommitOptions,
): PdfCommandResult {
  const preview = history.preview(mutate)
  return options ? history.commit(preview, undefined, options) : history.commit(preview)
}
