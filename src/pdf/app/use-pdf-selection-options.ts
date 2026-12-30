import { useCallback, useMemo } from 'react'
import {
  PREFERENCE_DEFINITIONS,
  preference,
  resetPreference,
  setPreference,
} from '../../shell/preferences'
import { usePreference } from '../../shell/preferences/hooks'
import {
  type PdfPickGroupId,
  type PdfPickPreset,
  type PdfPickSkip,
  pdfPickSkip,
  pdfPresetExcluded,
  withPdfPickGroup,
} from '../interaction/pick-groups'

/**
 * The PDF app's Selection options: personal preferences of the registry, one setting for every
 * page, tab and tile of the PDF app (PSO1), never saved in a document or in undo history. Select
 * Multiple is session state and kept by its caller (PSO14).
 */

/** The stored switches Reset selection options puts back; the pick groups are apart (PSO11). */
export const PDF_SELECTION_SWITCH_IDS = [
  'selection.pdfSelectLocked',
  'selection.pdfDragOnSelection',
  'selection.pdfSelectGroupMembers',
] as const

export type PdfSelectionSwitchId = (typeof PDF_SELECTION_SWITCH_IDS)[number]

/** Whether a stored switch differs from its default (the row's override mark, PSO11). */
export const pdfSwitchDiffers = (id: PdfSelectionSwitchId, value: boolean): boolean =>
  value !== PREFERENCE_DEFINITIONS[id].default

/** Turns one pick group on or off (the Pickable checkboxes and `pdf-pick-group:<id>`, PSO16). */
export function setPdfPickGroupPickable(group: PdfPickGroupId, pickable: boolean): void {
  const excluded = preference('selection.pdfExcludedGroups', 'pdf')
  setPreference('selection.pdfExcludedGroups', withPdfPickGroup(excluded, group, pickable), 'pdf')
}

/** Whether a pick group is on now. */
export const pdfPickGroupPickable = (group: PdfPickGroupId): boolean =>
  !preference('selection.pdfExcludedGroups', 'pdf').includes(group)

/** Applies a preset (`pdf-pick-preset:<id>`, PSO16). */
export function setPdfPickPreset(preset: PdfPickPreset): void {
  setPreference('selection.pdfExcludedGroups', pdfPresetExcluded(preset), 'pdf')
}

/** Every pick group back on and every stored switch back to its default (PSO13, PSO16). */
export function resetPdfSelectionOptions(): void {
  resetPreference('selection.pdfExcludedGroups')
  for (const id of PDF_SELECTION_SWITCH_IDS) resetPreference(id)
}

/** The skip of the preferences now, for event handlers outside React state; null: nothing. */
export const currentPdfPickSkip = (): PdfPickSkip | null =>
  pdfPickSkip(
    preference('selection.pdfExcludedGroups', 'pdf'),
    preference('selection.pdfSelectLocked', 'pdf'),
  )

/** The PDF app's Selection options, live, with their setters and the Select tool's skip. */
export function usePdfSelectionOptions() {
  const excludedGroups = usePreference('selection.pdfExcludedGroups', 'pdf')
  const selectLocked = usePreference('selection.pdfSelectLocked', 'pdf')
  const dragOnSelection = usePreference('selection.pdfDragOnSelection', 'pdf')
  const selectGroupMembers = usePreference('selection.pdfSelectGroupMembers', 'pdf')
  const skip = useMemo(
    () => pdfPickSkip(excludedGroups, selectLocked),
    [excludedGroups, selectLocked],
  )
  const setExcludedGroups = useCallback(
    (next: readonly PdfPickGroupId[]) =>
      void setPreference('selection.pdfExcludedGroups', next, 'pdf'),
    [],
  )
  const setSelectLocked = useCallback(
    (next: boolean) => void setPreference('selection.pdfSelectLocked', next, 'pdf'),
    [],
  )
  const setDragOnSelection = useCallback(
    (next: boolean) => void setPreference('selection.pdfDragOnSelection', next, 'pdf'),
    [],
  )
  const setSelectGroupMembers = useCallback(
    (next: boolean) => void setPreference('selection.pdfSelectGroupMembers', next, 'pdf'),
    [],
  )
  return {
    excludedGroups,
    setExcludedGroups,
    selectLocked,
    setSelectLocked,
    dragOnSelection,
    setDragOnSelection,
    selectGroupMembers,
    setSelectGroupMembers,
    /** What clicks, hover, the marquee and Select All skip; null: nothing (PSO5). */
    skip,
  }
}
