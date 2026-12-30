/**
 * The Collections dropdown of the tab's filter: the Sheets section's chip row, the sheet bar and
 * the narrow bar's Filter. The choice is the tab's (`SheetsSectionState`). For who may
 * (`canEditCollections`) it adds New collection… and, with one on, Edit sheets…, Rename and Delete.
 * Delete is immediate and undoable; a refusal is a toast, as the section's other operations.
 *
 * Hooks, beyond `CollectionsDropdown`'s: `data-collection-new`, `data-collection-edit`,
 * `data-collection-rename`, `data-collection-delete`.
 */
import type { RecordPickerFooter } from '../../../ui/record-picker'
import { toastCollectionRefusal, useCollectionFlows } from './collection-flows'
import { CollectionsDropdown, type CollectionsHook } from './collections-dropdown'
import type { SheetsSectionState } from './use-sheets-section'

export function CollectionsMenu({
  section,
  hook,
}: {
  section: SheetsSectionState
  hook: CollectionsHook
}) {
  const flows = useCollectionFlows(section)
  const active = section.activeCollection
  const actions: readonly RecordPickerFooter[] = section.canEditCollections
    ? [
        {
          label: 'New collection…',
          itemProps: { 'data-collection-new': '' },
          onSelect: () => flows.newCollection(),
        },
        ...(active
          ? [
              {
                label: 'Edit sheets…',
                itemProps: { 'data-collection-edit': '' },
                onSelect: () => flows.editSheets(active.id),
              },
              {
                label: `Rename ${active.name}…`,
                itemProps: { 'data-collection-rename': '' },
                onSelect: () => flows.rename(active.id),
              },
              {
                label: `Delete ${active.name}`,
                itemProps: { 'data-collection-delete': '' },
                onSelect: () => void toastCollectionRefusal(section.deleteCollection(active.id)),
              },
            ]
          : []),
      ]
    : []
  return (
    <>
      <CollectionsDropdown
        collections={section.collections}
        active={active}
        onPick={section.pickCollection}
        hook={hook}
        {...(actions.length ? { actions } : {})}
      />
      {flows.element}
    </>
  )
}
