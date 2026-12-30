/**
 * Markup group commands on the selection (PDF-4 brief, P4-f), for the app's menus and keys (`P4-k`:
 * Edit › Group › Group ⌘/Ctrl G, Ungroup ⇧ ⌘/Ctrl G, Edit group, Finish group edit). Each runs
 * through the `PdfRunCommand` port like the Edit commands (`./commands`) and answers with the
 * refusal text, or null when it was done.
 *
 * - **Group** groups the selection (`groupMarkupsMutation`) and keeps it selected (now one unit).
 * - **Ungroup** dissolves the groups the selection holds whole, one level; the markups stay selected.
 * - **Edit group** opens the selected group (or the group of `markupId`, a double-click) so its
 *   members select one by one; **Finish** leaves one level, selecting the edited group.
 */
import {
  selectedGroupId,
  selectionUnitGroup,
  selectionUnitIds,
  wholeGroupsOf,
} from '../commands/group-rules'
import { groupMarkupsMutation, ungroupMarkupsMutation } from '../commands/groups'
import type { PdfDocument } from '../model/document'
import type { MarkupEditInput } from './commands'
import { selectedMarkups } from './modify-target'

export const GROUP_EDIT_REFUSALS = Object.freeze({
  nothingSelected: 'Select markups first.',
  noGroup: 'Select a group to edit.',
  notEditing: 'No group is being edited.',
})

const selectedIds = (input: Pick<MarkupEditInput, 'document' | 'selection'>) =>
  selectedMarkups(input.document, input.selection.get().ids).map((markup) => markup.id)

/** Group (⌘/Ctrl G): the selection becomes one group, still selected. */
export function groupSelectedMarkups(input: MarkupEditInput): string | null {
  const ids = selectedIds(input)
  if (!ids.length) return GROUP_EDIT_REFUSALS.nothingSelected
  return input.run(groupMarkupsMutation(ids, input.commandOptions))
}

/** Ungroup (⇧ ⌘/Ctrl G): the groups the selection holds whole are dissolved one level. */
export function ungroupSelectedMarkups(input: MarkupEditInput): string | null {
  const ids = selectedIds(input)
  if (!ids.length) return GROUP_EDIT_REFUSALS.nothingSelected
  return input.run(ungroupMarkupsMutation(ids))
}

/** Why Group or Ungroup is not offered for the selection now, or null (menu state). */
export function groupCommandReason(
  document: PdfDocument,
  ids: readonly string[],
  command: 'group' | 'ungroup',
): string | null {
  const markups = selectedMarkups(document, ids)
  if (!markups.length) return GROUP_EDIT_REFUSALS.nothingSelected
  if (command === 'ungroup')
    return wholeGroupsOf(document.records, ids).groupIds.length
      ? null
      : 'The selection holds no group.'
  if (markups.some((markup) => markup.pageId !== markups[0].pageId))
    return 'Markups on different pages cannot be grouped.'
  return null
}

/**
 * Edit group: opens the group a pick of `markupId` selects (a double-click), or the selected group,
 * with the clicked markup's unit inside it selected (nothing for the menu command).
 */
export function editMarkupGroup(
  input: Pick<MarkupEditInput, 'document' | 'selection'>,
  markupId?: string,
): string | null {
  const records = input.document.records
  const current = input.selection.get().editGroupId ?? null
  const groupId = markupId
    ? selectionUnitGroup(records, markupId, current)
    : selectedGroupId(records, input.selection.get().ids)
  if (!groupId) return GROUP_EDIT_REFUSALS.noGroup
  input.selection.editGroup(groupId, markupId ? selectionUnitIds(records, markupId, groupId) : [])
  return null
}

/**
 * Finish group edit (Escape with nothing selected, a click outside the group): leaves Edit group
 * one level, the edited group selected (`PdfSelectionStore.leaveEditGroup`).
 */
export function finishMarkupGroupEdit(input: Pick<MarkupEditInput, 'selection'>): string | null {
  return input.selection.leaveEditGroup() ? null : GROUP_EDIT_REFUSALS.notEditing
}
