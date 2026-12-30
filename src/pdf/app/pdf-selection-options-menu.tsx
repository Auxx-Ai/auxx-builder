import { Scan } from 'lucide-react'
import { memo } from 'react'
import {
  SelectionOptionsMenu,
  type SelectionOptionsToggle,
} from '../../shell/ui/selection-options-menu'
import {
  PDF_PICK_GROUPS,
  type PdfPickGroupId,
  pdfExcludedGroupsText,
  withPdfPickGroup,
} from '../interaction/pick-groups'
import {
  pdfSwitchDiffers,
  resetPdfSelectionOptions,
  usePdfSelectionOptions,
} from './use-pdf-selection-options'

/**
 * The lines of the PDF Selection options button's tooltip and accessible name: every state off its
 * default, one per line, in menu order; none with everything at its default.
 */
export function pdfSelectionOptionsStateLines(options: {
  selectMultiple?: boolean
  excludedGroups: readonly PdfPickGroupId[]
  selectLocked: boolean
  selectGroupMembers: boolean
  dragOnSelection: boolean
}): string[] {
  return [
    options.selectMultiple && 'Select Multiple on',
    options.excludedGroups.length > 0 &&
      `Not picking: ${pdfExcludedGroupsText(options.excludedGroups)}`,
    pdfSwitchDiffers('selection.pdfSelectLocked', options.selectLocked) &&
      'Locked markups not selectable',
    pdfSwitchDiffers('selection.pdfSelectGroupMembers', options.selectGroupMembers) &&
      'Select group members on',
    pdfSwitchDiffers('selection.pdfDragOnSelection', options.dragOnSelection) &&
      'Drag on selection off',
  ].filter((line): line is string => typeof line === 'string')
}

export interface PdfSelectionOptionsProps {
  /** Select Multiple (`SM`, PSO3), the session's switch kept by the app. */
  selectMultiple: SelectionOptionsToggle
  disabled?: boolean
}

/**
 * The PDF app's Selection options: the scene toolbar's button after Select text (PSO20) and its
 * menu, Select Multiple, the Pickable submenu, the behaviour switches of PSO15 and Reset, on the
 * builder's shared menu. The pick groups and switches are the person's preferences (PSO14), read
 * here.
 */
export const PdfSelectionOptionsButton = memo(function PdfSelectionOptionsButton({
  selectMultiple,
  disabled,
}: PdfSelectionOptionsProps) {
  const options = usePdfSelectionOptions()
  const excluded = options.excludedGroups
  const lines = pdfSelectionOptionsStateLines({
    selectMultiple: selectMultiple.on,
    excludedGroups: excluded,
    selectLocked: options.selectLocked,
    selectGroupMembers: options.selectGroupMembers,
    dragOnSelection: options.dragOnSelection,
  })
  return (
    <SelectionOptionsMenu<PdfPickGroupId>
      heading="Selection options"
      icon={<Scan />}
      stateLines={lines}
      disabled={disabled}
      selectMultiple={selectMultiple}
      pickGroups={{
        groups: PDF_PICK_GROUPS,
        excluded,
        explainId: 'selection.pdfExcludedGroups',
        onGroup: (id, pickable) =>
          options.setExcludedGroups(withPdfPickGroup(excluded, id, pickable)),
      }}
      switches={[
        {
          key: 'selection.pdfSelectLocked',
          explainId: 'selection.pdfSelectLocked',
          label: 'Allow selecting locked markups',
          option: { on: options.selectLocked, onChange: options.setSelectLocked },
          differs: pdfSwitchDiffers('selection.pdfSelectLocked', options.selectLocked),
          testId: 'select-locked-toggle',
          title: 'Off: locked markups are reached by Tab and the Markups List only',
        },
        {
          key: 'selection.pdfSelectGroupMembers',
          explainId: 'selection.pdfSelectGroupMembers',
          label: 'Select group members',
          option: { on: options.selectGroupMembers, onChange: options.setSelectGroupMembers },
          differs: pdfSwitchDiffers('selection.pdfSelectGroupMembers', options.selectGroupMembers),
          testId: 'select-group-members-toggle',
          title: 'A click on a markup of a group selects the markup, not the group',
        },
        {
          key: 'selection.pdfDragOnSelection',
          explainId: 'selection.pdfDragOnSelection',
          label: 'Drag on selection',
          option: { on: options.dragOnSelection, onChange: options.setDragOnSelection },
          differs: pdfSwitchDiffers('selection.pdfDragOnSelection', options.dragOnSelection),
          testId: 'drag-on-selection-toggle',
          title: 'Press and drag an unselected markup to move it; off: the drag starts a marquee',
        },
      ]}
      // PSO13: every group back on, the stored switches to their defaults, Select Multiple off.
      onReset={() => {
        resetPdfSelectionOptions()
        selectMultiple.onChange(false)
      }}
    />
  )
})
