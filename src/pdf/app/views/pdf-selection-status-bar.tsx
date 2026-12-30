/**
 * The selection's action bar, in its two uses: inside Edit group (`editGroup`: the group's name and
 * how it finishes; no drag grip) or on an ordinary selection (`drag`: the grip that drags its
 * takeoff objects onto a condition).
 */
import { PdfSelectionStatus, type PdfSelectionStatusProps } from '../../selection-bar'
import { usePdfAppRuntime } from '../runtime/react/use-pdf-app'
import { pdfResultsOf } from '../runtime/results'

export interface PdfSelectionStatusBarProps
  extends Omit<PdfSelectionStatusProps, 'editGroup' | 'drag'> {
  /** Edit group runs: the group's name ('' when it has none) and its Finish. */
  editGroup?: { name: string; finish: () => void }
  drag?: PdfSelectionStatusProps['drag']
}

export function PdfSelectionStatusBar({ editGroup, drag, ...status }: PdfSelectionStatusBarProps) {
  const {
    selectionKinds,
    selectionDeletion,
    deleteSelection,
    toggleSelection,
    onlySelection,
    clearSelection,
  } = pdfResultsOf(usePdfAppRuntime()).read('selectionEditingSelectionBar')
  const shared: PdfSelectionStatusProps = {
    selectionKinds,
    deletion: selectionDeletion,
    onDeleteSelection: deleteSelection,
    onToggleSelection: toggleSelection,
    onOnlySelection: onlySelection,
    onClearSelection: clearSelection,
    ...status,
  }
  if (editGroup)
    return (
      <PdfSelectionStatus
        {...shared}
        editGroup={{
          title: editGroup.name ? `Edit group: ${editGroup.name}` : 'Edit group',
          description:
            "Only this group's markups can be selected; the others are dimmed. Escape or a click outside the group finishes.",
          finish: editGroup.finish,
        }}
      />
    )
  return <PdfSelectionStatus {...shared} drag={drag} />
}
