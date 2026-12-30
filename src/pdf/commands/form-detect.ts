/**
 * Accepting Detect and Table fill proposals (`FA-i`): the kept proposals become fields in one
 * command (one undo step), adopting the file's form first when it is not yet owned (FA17). New
 * widgets go to the end of their page's Tab order in reading order (FA33).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { FormFieldProposal } from '../forms/detect'
import { formFieldsFromProposals } from '../forms/proposals'
import type { PdfDocument } from '../model/document'
import { newPdfId } from '../model/document'
import {
  adoptFormMutation,
  createFormFieldMutation,
  type FormAuthoringContext,
} from './form-authoring'
import { refuse } from './markups'

export const NO_PROPOSALS_MESSAGE = 'There are no proposed fields to add.'

/** Adds a field for each of `proposals` (radio buttons of one group as one field). */
export function acceptFormProposalsMutation(
  proposals: readonly FormFieldProposal[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!proposals.length) refuse(NO_PROPOSALS_MESSAGE)
    adoptFormMutation(context)(candidate, base)
    const taken = candidate.records.form?.fields.map((field) => field.name) ?? []
    const fields = formFieldsFromProposals(
      proposals,
      taken,
      context.newId ?? newPdfId,
      candidate.pages.map((page) => page.id),
    )
    for (const field of fields) createFormFieldMutation(field, context)(candidate, base)
  }
}
