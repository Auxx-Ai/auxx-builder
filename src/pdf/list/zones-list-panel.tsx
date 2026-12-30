/**
 * The Zones view of the Markups List (zones set fields since takeoff-fields.md F12;
 * `zones-table.ts`): every zone, each with its label and a column per field the zones set, choice
 * or number, edited in place on the grid engine. A row click selects its zone (and shows it, as a
 * markup's row does; ⌘/Ctrl toggles, Shift extends), and each zone's row has a Go to zone button in
 * the grid's gutter (`rowAction`, ⌘/Ctrl+Enter too) that does the same; a grid edit (typed, pasted,
 * filled, cleared) is one undo step, an inline edit on one of several selected rows writing them
 * all.
 */
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { DataGrid } from '../../ui/grid/data-grid'
import { GridToolbar } from '../../ui/grid/grid-toolbar'
import { rowActionOnce } from '../../ui/grid/row-action'
import type { GridAdapter } from '../../ui/grid/types'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfSelectionModifier } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { markupsListActivation } from './selection'
import { zonesListEditMutation, zonesListTable } from './zones-table'

const LIST_CLASS = 'markups-list absolute inset-0 flex flex-col bg-background text-sm'

export interface ZonesListViewProps {
  /** The followed document: its fields and page units, and the target of edits. */
  document: PdfDocument
  /** Every zone and page (`PS-1` step 2): the store's query, never a view of some pages. */
  query: SheetQuery
  selectedIds: readonly string[]
  run: PdfRunCommand
  onSelect: (ids: readonly string[], modifier: PdfSelectionModifier) => void
  onGoTo: (markupId: string) => void
  /** ⌘Z and ⇧⌘Z in the list: the document's undo and redo. */
  onUndo?: () => void
  onRedo?: () => void
  onMessage?: (message: string) => void
  /** The Markups / Zones switch, first among the controls. */
  viewSwitch: ReactNode
}

export function ZonesListView({
  document,
  query,
  selectedIds,
  run,
  onSelect,
  onGoTo,
  onUndo,
  onRedo,
  onMessage,
  viewSwitch,
}: ZonesListViewProps) {
  const [search, setSearch] = useState('')
  const anchor = useRef<string | null>(null)
  // The Go to zone button runs as a plain click, which goes already: the go-to runs once.
  const [goToOnce] = useState(rowActionOnce)
  const table = useMemo(() => zonesListTable(query, document, search), [query, document, search])
  const latest = useRef({ document, table, selectedIds, run, onUndo, onRedo })
  latest.current = { document, table, selectedIds, run, onUndo, onRedo }
  const adapter = useMemo<GridAdapter>(
    () => ({
      isEditable: (row, columnId) =>
        row.kind === 'line' &&
        latest.current.table.columns.some((column) => column.id === columnId && column.editable),
      applyEdit: (edit) => {
        const now = latest.current
        const made = zonesListEditMutation(now.document, edit, now.table.itemIds, now.selectedIds)
        const refusal = typeof made === 'string' ? made : now.run(made)
        return refusal ? { ok: false, reason: refusal } : { ok: true }
      },
      undo: () => latest.current.onUndo?.(),
      redo: () => latest.current.onRedo?.(),
    }),
    [],
  )
  const controls = <>{viewSwitch}</>
  return (
    <div className={LIST_CLASS} data-testid="markups-list-zones">
      <GridToolbar
        title="Zones"
        label="Zones"
        controls={controls}
        search={{ value: search, onChange: setSearch, placeholder: 'Search zones' }}
      />
      <DataGrid
        // Clear of the floating toolbar at the tile's bottom (was the schedule view's `pb-24`).
        bottomInset={96}
        label="Zones"
        className="flex-1"
        rows={table.rows}
        columns={table.columns}
        adapter={adapter}
        frozenColumns={1}
        // Click to edit, as the old inline inputs and selects.
        editOnClick
        // Going to a zone has a button of its own.
        rowAction={{
          label: 'Go to zone',
          has: (row) => row.kind === 'line',
          onActivate: (row) => goToOnce.run(row.id, () => onGoTo(row.id)),
        }}
        sortOnHeaderClick={false}
        emptyText={
          !table.rows.length
            ? search
              ? 'No zones match the search.'
              : 'No zones yet. Draw a zone with Takeoff › Draw zone.'
            : undefined
        }
        onMessage={onMessage}
        rowSelection={{
          selectedRowIds: selectedIds,
          onActivateRow: (row, modifiers) => {
            if (row.kind !== 'line') return
            const activation = markupsListActivation(
              table.itemIds,
              anchor.current,
              row.id,
              modifiers,
            )
            anchor.current = activation.anchorId
            onSelect(activation.ids, activation.modifier)
            if (activation.goTo) {
              onGoTo(activation.goTo)
              goToOnce.did(row.id)
            }
          },
          revealRowId: selectedIds[0] ?? null,
        }}
        onRowContextMenu={(row) => {
          // The tile's markup menu serves a zone's row, as it serves a markup's.
          if (row.kind !== 'line') return false
          if (!selectedIds.includes(row.id)) onSelect([row.id], 'replace')
          anchor.current = row.id
          return true
        }}
      />
    </div>
  )
}
