/**
 * Move to condition's question: the Count condition picked items go to, in the Inspector's
 * Condition picker. A pick is the answer.
 */
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../../ui/document-dialog-parts'
import { PdfTypePickerField } from '../inspector/type-picker-field'

export function PdfCountConditionDialog({
  items,
  options,
  onPick,
  onCancel,
}: {
  /** How many items go. */
  items: number
  options: readonly { value: string; label: string }[]
  onPick: (typeId: string) => void
  onCancel: () => void
}) {
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title="Move to condition"
      description={`The condition the ${items === 1 ? 'picked item goes' : `${items} picked items go`} to.`}
    >
      <DocumentDialogBody>
        <PdfTypePickerField
          label="Condition"
          noun="condition"
          state={{ value: undefined, mixed: false }}
          options={options}
          onCommit={(typeId) => {
            onPick(typeId)
            return null
          }}
        />
      </DocumentDialogBody>
      <DocumentDialogActions cancelLabel="Cancel" onCancel={onCancel} />
    </DocumentDialog>
  )
}
