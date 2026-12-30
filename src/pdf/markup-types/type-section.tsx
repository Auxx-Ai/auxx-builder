/**
 * The Inspector's Type section of plain markups, laid out as the builder's Type row: the type
 * picker takes the whole row (the measurement Inspector's searchable list, "None" first, Edit type
 * below it) with the override mark in the slot before it while the selection has a type: faint
 * while the markups follow it, marked while a selected markup sets style values of its own, whose ↺
 * resets them to the type (Reset to type). Type from selection, in the section's header, makes a
 * type of the selection's look named after the kind and opens it in the Types dialog. Shown while
 * the selection is of one kind that takes types.
 */
import { Button } from '../../ui/components/button'
import { InspectorSection } from '../../ui/inspector-section'
import {
  freeMarkupTypeName,
  makeMarkupTypeFromSelectionMutation,
  otherMarkupTypeFollowers,
  resetMarkupsToTypeMutation,
  setMarkupsTypeMutation,
  updateMarkupTypeFromSelectionMutation,
} from '../commands/markup-types'
import { PdfTypePickerField } from '../inspector/type-picker-field'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { TYPED_MARKUP_KIND_LABELS } from '../model/markup-type'
import type { PdfMarkupTypeFieldStates } from './fields'
import { markupTypeOfFieldValue } from './tool-type'

/**
 * Make type from selection (MT4) on `ids`: a new type named after the kind; answers its id, or the
 * refusal.
 */
export function makeMarkupTypeFromSelection(
  document: Pick<PdfDocument, 'records'>,
  states: Pick<PdfMarkupTypeFieldStates, 'kind' | 'ids'>,
  run: PdfRunCommand,
): { typeId: string | null; refusal: string | null } {
  let typeId: string | null = null
  const name = freeMarkupTypeName(
    document,
    states.kind,
    `${TYPED_MARKUP_KIND_LABELS[states.kind]} type`,
  )
  const refusal = run(
    makeMarkupTypeFromSelectionMutation(states.ids, name, { onAdded: (id) => (typeId = id) }),
  )
  return { typeId: refusal ? null : typeId, refusal }
}

export function PdfMarkupTypeSection({
  document,
  states,
  run,
  onEditType,
}: {
  document: PdfDocument
  states: PdfMarkupTypeFieldStates
  run: PdfRunCommand
  /** Opens the Markup types dialog on a type; `NO_MARKUP_TYPE`: on the kind's list. */
  onEditType?: (typeId: string) => void
}) {
  const readOnly = states.anyLocked
  const typed = states.typeId.mixed || markupTypeOfFieldValue(states.typeId.value) !== null
  return (
    <InspectorSection
      title="Type"
      actions={
        <Button
          variant="ghost"
          size="xs"
          disabled={readOnly}
          title="A new type of this kind with the selection's look"
          onClick={() => {
            const { typeId } = makeMarkupTypeFromSelection(document, states, run)
            if (typeId) onEditType?.(typeId)
          }}
        >
          Type from selection
        </Button>
      }
    >
      <PdfTypePickerField
        label="Type"
        noun="type"
        description="The markup type: its style applies unless the markup sets its own."
        state={states.typeId}
        options={states.options}
        disabled={readOnly}
        hideLabel
        // The own style as the trigger's badge, Update, Save as new and Reset in the list.
        {...(typed
          ? {
              typeOverrides: {
                count: states.ownCount,
                others:
                  states.typeId.mixed || !states.typeId.value
                    ? 0
                    : otherMarkupTypeFollowers(document, states.typeId.value, states.ids),
                disabledReason: readOnly ? 'Unlock the selection first.' : null,
                onUpdate: () => run(updateMarkupTypeFromSelectionMutation(states.ids)),
                onSaveNew: () => {
                  const { typeId, refusal } = makeMarkupTypeFromSelection(document, states, run)
                  if (typeId) onEditType?.(typeId)
                  return refusal
                },
                onReset: () => run(resetMarkupsToTypeMutation(states.ids, 'all')),
              },
            }
          : {})}
        onCommit={(value) => run(setMarkupsTypeMutation(states.ids, markupTypeOfFieldValue(value)))}
        {...(onEditType ? { onEdit: onEditType } : {})}
      />
    </InspectorSection>
  )
}
