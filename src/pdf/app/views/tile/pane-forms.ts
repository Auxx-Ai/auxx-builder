/**
 * The page pane's form props: the fields, Detect's proposals, a Set-linked field's write, the
 * highlight, the buttons and Edit form's preview port.
 */
import { toast } from '../../../../ui/components/sonner'
import { writeSetFormValue } from '../../../forms/set-values'
import { sharedSetEditor } from '../../../project/set-editor'
import { refuseOr } from '../../app-helpers'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneFormProps(tile: PdfTileView, input: PdfTileInput) {
  const { view, documentId, isActive, session } = tile
  const { formProposals } = input
  return {
    formFields: input.formFieldsOf(view),
    formReadOnly: !!session.viewOnly(documentId),
    ...(isActive && input.formRuns && formProposals.state.proposals.length
      ? {
          formProposals: {
            proposals: formProposals.state.proposals,
            selectedIds: formProposals.state.selectedIds,
            onSelect: (id: string, additive: boolean) => formProposals.select([id], additive),
            onAccept: (id: string) => {
              const picked = formProposals.state.proposals.filter((p) => p.id === id)
              const refusal = input.acceptFormProposals(picked)
              refuseOr(refusal, () => formProposals.drop([id]))
            },
            onDrop: (id: string) => formProposals.drop([id]),
          },
        }
      : {}),
    writeSetFormValue: (name, value) => {
      // A Set-linked field (form authoring FA36): one step of the Set's own history.
      const set = input.appSet.setSession.getState().set
      if (!set) return
      void writeSetFormValue(sharedSetEditor(input.library), set.documentId, name, value).then(
        (outcome) => {
          if (!outcome.ok) toast.error(outcome.reason)
        },
      )
    },
    formHighlight: input.frame.highlightFormFields,
    formButtons: input.formButtons,
    ...(isActive ? { formPreviewPort: input.formPreviewPort } : {}),
  } satisfies Partial<PdfPaneProps>
}
