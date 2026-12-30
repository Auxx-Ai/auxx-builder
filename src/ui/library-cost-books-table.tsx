/**
 * The library's Cost books view: the books as a table like Bids, by trade with "No trade" last. The
 * rows come from `costBookGroups`; how a row's name opens or renames it and its menu are the
 * library's, for a local entry and a cloud document alike. A row is the `group/tree-row` of its
 * controls, as a `TreeRow` is: its ⋯ and its checkbox show on hover.
 */
import type { ReactNode } from 'react'
import { type RowCheckModifiers, RowLead } from './components/tree-row'
import { cn } from './lib/utils'
import { type CostBookGroup, libraryItemKey, type LibraryItem } from './library-places'

const count = (value: number | undefined) => (value === undefined ? '' : value.toLocaleString())

export function CostBooksTable({
  groups,
  locationOf,
  iconOf,
  nameCell,
  menuCell,
  modifiedOf,
  selection,
}: {
  groups: readonly CostBookGroup[]
  /** The Location column's words; absent: no such column (one location: the crumbs name it). */
  locationOf?: (item: LibraryItem) => string
  /** The icon the row's checkbox replaces on hover and while rows are checked. */
  iconOf: (item: LibraryItem) => ReactNode
  /** The first cell's text: the name that opens the book, or its rename field. */
  nameCell: (item: LibraryItem) => ReactNode
  /** The last cell: its ⋯ menu. */
  menuCell: (item: LibraryItem) => ReactNode
  modifiedOf: (item: LibraryItem) => string
  /** The library's checked rows, as its other lists (Shift-click for a range). */
  selection: {
    selecting: boolean
    disabled: boolean
    checked: (item: LibraryItem) => boolean
    renaming: (item: LibraryItem) => boolean
    onChange: (item: LibraryItem, on: boolean, modifiers: RowCheckModifiers) => void
  }
}) {
  const columns = locationOf ? 8 : 7
  return (
    <table className="library-cost-books w-full text-xs" aria-label="Cost books">
      <thead className="text-muted-foreground">
        <tr className="h-7 text-left">
          <th className="font-medium">Name</th>
          <th className="font-medium">Trade</th>
          <th className="text-right font-medium">Items</th>
          <th className="text-right font-medium">Assemblies</th>
          <th className="text-right font-medium">Used by</th>
          {locationOf && <th className="pl-3 font-medium">Location</th>}
          <th className="font-medium">Modified</th>
          <th>
            <span className="sr-only">Menu</span>
          </th>
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.trade ?? ''} data-library-cost-book-group={group.trade ?? 'No trade'}>
          <tr className="h-7 border-t">
            <th colSpan={columns} scope="rowgroup" className="text-left font-medium">
              {group.trade ?? 'No trade'}
              <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                {group.rows.length}
              </span>
            </th>
          </tr>
          {group.rows.map(({ item, summary, usedBy }) => {
            const location = locationOf?.(item)
            const name = item.source === 'local' ? item.entry.name : item.document.name
            const checked = selection.checked(item)
            return (
              <tr
                key={libraryItemKey(item)}
                className={cn(
                  'design-library-cost-book group/tree-row h-7 border-t hover:bg-accent',
                  checked && 'bg-accent',
                )}
                data-library-cost-book={name}
                data-library-cost-book-location={location}
                // While rows are checked a click checks the row, as a `TreeRow`'s does.
                onClick={(event) => {
                  if (selection.selecting && !selection.disabled && !selection.renaming(item))
                    selection.onChange(item, !checked, { shift: event.shiftKey })
                }}
              >
                <td className="max-w-56">
                  <div className="flex min-w-0 items-center">
                    <RowLead
                      compact
                      selectable
                      icon={iconOf(item)}
                      selecting={selection.selecting}
                      selected={checked}
                      disabled={selection.disabled}
                      selectionLabel={`Select ${name}`}
                      onSelectChange={(on, modifiers) => selection.onChange(item, on, modifiers)}
                    />
                    <div className="min-w-0 flex-1 truncate">{nameCell(item)}</div>
                  </div>
                </td>
                <td className="max-w-32 truncate">{summary?.trade ?? ''}</td>
                <td className="text-right tabular-nums">{count(summary?.items)}</td>
                <td className="text-right tabular-nums">{count(summary?.assemblies)}</td>
                <td className="text-right tabular-nums">{count(usedBy)}</td>
                {locationOf && <td className="max-w-32 truncate pl-3">{location}</td>}
                <td className="whitespace-nowrap tabular-nums">{modifiedOf(item)}</td>
                {/* The menu's clicks reach here through its portal: they do not check the row. */}
                <td className="w-8" onClick={(event) => event.stopPropagation()}>
                  {menuCell(item)}
                </td>
              </tr>
            )
          })}
        </tbody>
      ))}
    </table>
  )
}
