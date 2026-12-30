/**
 * The Collections dropdown itself: a violet chip reading "Collections" or the active name, opening
 * a `RecordPicker` of All sheets and the collections as one choice, searchable, each with its live
 * count. Whoever renders it holds the choice: the tab's filter (`./collections-menu.tsx`, with
 * management as `actions`) or Go to sheet's and the picker's own state (SC16).
 *
 * Hooks: the surface's own (`hook`), `data-collections-trigger` and `data-on` on the button,
 * `data-collection-choice=<id>` (`all` for All sheets) on a row.
 *
 * The keys of the button and the list stop here. A portalled list's events still bubble through React:
 * Go to sheet's `Command` would take the Enter on a row as opening the selected sheet.
 */
import { ChevronDown } from 'lucide-react'
import { type KeyboardEvent, useMemo } from 'react'
import {
  RecordPicker,
  type RecordPickerFooter,
  type RecordPickerGroup,
} from '../../../ui/record-picker'
import type { SheetCollectionChoice } from '../../project/sheet-collections'
import { countText } from '../count'
import './collections-menu.css'

/** The surface's `data-*` hook on the button, as its discipline chips have theirs. */
export type CollectionsHook =
  | 'data-sheets-collections'
  | 'data-sheet-bar-collections'
  | 'data-go-to-sheet-collections'
  | 'data-sheet-picker-collections'

const stopKeys = (event: KeyboardEvent) => event.stopPropagation()

export function CollectionsDropdown({
  collections,
  active,
  onPick,
  hook,
  onCloseAutoFocus,
  actions,
}: {
  collections: readonly SheetCollectionChoice[]
  /** The collection on, or null: All sheets. */
  active: SheetCollectionChoice | null
  /** The collection picked, or null: All sheets. */
  onPick(id: string | null): void
  hook: CollectionsHook
  /** Where the focus goes when the list closes; default back to the button. */
  onCloseAutoFocus?: (event: Event) => void
  /** Under the list: the management actions. */
  actions?: readonly RecordPickerFooter[]
}) {
  const groups = useMemo(
    (): readonly RecordPickerGroup[] => [
      {
        id: 'all',
        options: [
          { value: '', title: 'All sheets', itemProps: { 'data-collection-choice': 'all' } },
        ],
      },
      {
        id: 'collections',
        options: collections.map((collection) => ({
          value: collection.id,
          title: collection.name,
          trailing: String(collection.count),
          itemProps: { title: collection.name, 'data-collection-choice': collection.id },
        })),
      },
    ],
    [collections],
  )
  return (
    <span className="contents" onKeyDown={stopKeys}>
      <RecordPicker
        aria-label="Collections"
        groups={groups}
        value={active?.id ?? ''}
        onValueChange={(id) => onPick(id === '' ? null : id)}
        searchPlaceholder="Search collections"
        emptyText="No collection matches"
        contentClassName="w-72"
        {...(actions ? { footer: actions } : {})}
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
        trigger={
          <button
            type="button"
            className="collection-trigger"
            aria-label={`Collections: ${active?.name ?? 'All sheets'}`}
            title={
              active
                ? `${active.name}: ${countText(active.count, 'sheet', 'sheets')}`
                : 'Collections'
            }
            data-collections-trigger
            data-on={!!active}
            {...{ [hook]: true }}
          >
            <span>{active?.name ?? 'Collections'}</span>
            <ChevronDown aria-hidden />
          </button>
        }
      />
    </span>
  )
}
