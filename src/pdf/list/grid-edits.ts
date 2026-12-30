/**
 * The Markups List's grid edits: one `GridEdit` (an inline edit, a paste, a fill, a clear or a
 * replace) becomes one mutation, so one undo step, over the markups it writes. An inline edit on
 * one of several selected rows writes every selected row shown (`markupsListEditIds`, Mixed editing
 * as before). Across a set the writes split into one command per member, each one undo step on that
 * document's history (`setListCommands`).
 *
 * The cells' values are the grid's (`fields.ts`); the commands take the text they always took:
 * Status and Layer an id (a name across a set), Subject and Label a text, a custom column its text,
 * number or choice (blank clears it).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PersonalGridLayout } from '../../ui/grid/layout'
import type { GridEdit, GridRow } from '../../ui/grid/types'
import type { PdfDocument } from '../model/document'
import {
  customColumnIdOf,
  isBuiltinListColumn,
  type PdfMarkupsListColumnKey,
  type PdfMarkupsListSetup,
} from '../model/markups-list'
import { isEditableColumn, isUnsavedListColumn } from './columns'
import {
  editMarkupsListCellMutation,
  editMarkupsListCustomCellMutation,
  setMarkupsListColumnOrderMutation,
  setMarkupsListColumnVisibleMutation,
  setMarkupsListColumnWidthMutation,
} from './commands'
import { customColumnOfKey } from './custom-columns'
import { markupsListEditIds } from './selection'
import {
  type MarkupsListSetMember,
  type SetListCommands,
  type SetListMemberCommand,
  setListCellCommands,
  setListCustomCellCommands,
} from './set-list'
import type { MarkupsListRow, MarkupsListTable } from './table'

/** One write of the list: a column, the markups' row ids it writes and the text the command takes. */
export interface MarkupsListWrite {
  columnId: string
  rowIds: readonly string[]
  value: string
}

export const BLANK_CELL_MESSAGE = 'Status, Layer and Subject cannot be blank.'

/** Whether a cell of the list takes edits: an unlocked markup's, in a column that takes them. */
export function isMarkupsListCellEditable(
  table: Pick<MarkupsListTable, 'gridColumns'>,
  row: GridRow,
  columnId: string,
): boolean {
  const item = row as MarkupsListRow
  if (item.kind !== 'line' || item.locked || !item.rowId) return false
  if (columnId === 'label' && !item.measurement) return false
  // A note's text of one plain paragraph; a rich one opens the Inspector.
  if (columnId === 'comments' && item.note !== 'plain') return false
  return table.gridColumns.some((column) => column.id === columnId && column.editable)
}

/** The text a command takes for a cell value; `null`: the cell cannot hold none (skipped). */
function commandText(columnId: string, value: unknown): string | null {
  if (value == null || value === '')
    return columnId === 'status' || columnId === 'layer' || columnId === 'subject' ? null : ''
  return String(value)
}

/**
 * The writes of one grid edit, grouped by column and text (a fill of one value over 500 rows is
 * one write), or the refusal. `rowsById` finds rows by grid id; `selectedIds` are the selected
 * row ids (the markups on the page, or the set-wide list's own).
 */
export function markupsListWrites(
  edit: GridEdit,
  table: Pick<MarkupsListTable, 'gridColumns' | 'itemIds'>,
  rowsById: ReadonlyMap<string, MarkupsListRow>,
  selectedIds: readonly string[],
): MarkupsListWrite[] | string {
  const groups = new Map<string, { columnId: string; value: string; rowIds: Set<string> }>()
  let skipped = 0
  for (const update of edit.updates) {
    const row = rowsById.get(update.rowId)
    if (!row?.rowId || !isMarkupsListCellEditable(table, row, update.columnId)) continue
    const text = commandText(update.columnId, update.value)
    if (text === null) {
      skipped++
      continue
    }
    // An inline edit on one of several selected rows writes them all (Mixed editing).
    const ids =
      edit.kind === 'edit' && edit.updates.length === 1
        ? markupsListEditIds(table.itemIds, selectedIds, row.rowId)
        : [row.rowId]
    const key = `${update.columnId}\u0000${text}`
    let group = groups.get(key)
    if (!group)
      groups.set(key, (group = { columnId: update.columnId, value: text, rowIds: new Set() }))
    for (const id of ids) group.rowIds.add(id)
  }
  if (!groups.size) return skipped ? BLANK_CELL_MESSAGE : 'Nothing here takes that edit.'
  return [...groups.values()].map((group) => ({
    columnId: group.columnId,
    value: group.value,
    rowIds: [...group.rowIds],
  }))
}

/** One mutation doing `parts` in order (one undo step). */
const together =
  (parts: readonly HistoryMutation<PdfDocument>[]): HistoryMutation<PdfDocument> =>
  (candidate, base) => {
    for (const part of parts) part(candidate, base)
  }

/** The writes on one document as one mutation (one undo step). */
export function markupsListWritesMutation(
  writes: readonly MarkupsListWrite[],
): HistoryMutation<PdfDocument> {
  return together(
    writes.flatMap((write) => {
      const customId = customColumnIdOf(write.columnId)
      if (customId !== null)
        return [editMarkupsListCustomCellMutation(write.rowIds, customId, write.value)]
      return isBuiltinListColumn(write.columnId) && isEditableColumn(write.columnId)
        ? [editMarkupsListCellMutation(write.rowIds, write.columnId, write.value)]
        : []
    }),
  )
}

/**
 * The writes across a set: one command per member (its writes as one mutation), with the members
 * left out and why. `customColumns` are the followed document's (each member writes its own column
 * of the same name).
 */
export function markupsListSetWrites(
  writes: readonly MarkupsListWrite[],
  members: readonly MarkupsListSetMember[],
  customColumns: Parameters<typeof customColumnOfKey>[0],
): SetListCommands {
  const byDocument = new Map<
    string,
    { command: SetListMemberCommand; parts: HistoryMutation<PdfDocument>[] }
  >()
  const refusals: string[] = []
  for (const write of writes) {
    const custom = customColumnOfKey(customColumns, write.columnId)
    const made = custom
      ? setListCustomCellCommands(members, write.rowIds, custom, write.value)
      : isEditableColumn(write.columnId)
        ? setListCellCommands(members, write.rowIds, write.columnId, write.value)
        : { commands: [], refusals: [] }
    refusals.push(...made.refusals)
    for (const command of made.commands) {
      const entry = byDocument.get(command.documentId)
      if (entry) entry.parts.push(command.mutation)
      else
        byDocument.set(command.documentId, {
          command,
          parts: [command.mutation],
        })
    }
  }
  return {
    commands: [...byDocument.values()].map(({ command, parts }) => ({
      ...command,
      mutation: parts.length === 1 ? parts[0] : together(parts),
    })),
    refusals: [...new Set(refusals)],
  }
}

/**
 * A grid layout change (the setup stays in `records.markupsList`) as one mutation, or `null` when
 * nothing saved changes: widths (`widthPx`; a reset width back to `null`), columns hidden from a
 * heading's menu or shown again, and a heading dragged to another place. The File and Factor
 * columns are not saved; the frozen count is the view's own.
 */
export function markupsListLayoutMutation(
  setup: PdfMarkupsListSetup,
  layout: PersonalGridLayout,
): HistoryMutation<PdfDocument> | null {
  const parts: HistoryMutation<PdfDocument>[] = []
  const shown = new Set<string>(setup.columns.map((column) => column.id))
  for (const column of setup.columns) {
    const width = layout.widths?.[column.id]
    const next = width === undefined ? null : Math.round(width)
    if (next !== column.widthPx) parts.push(setMarkupsListColumnWidthMutation(column.id, next))
  }
  for (const id of layout.hidden ?? [])
    if (shown.has(id))
      parts.push(setMarkupsListColumnVisibleMutation(id as PdfMarkupsListColumnKey, false))
  for (const id of layout.shown ?? [])
    if (!shown.has(id) && !isUnsavedListColumn(id))
      parts.push(setMarkupsListColumnVisibleMutation(id as PdfMarkupsListColumnKey, true))
  const order = (layout.order ?? []).filter((id) => shown.has(id))
  if (order.length && order.some((id, index) => setup.columns[index]?.id !== id))
    parts.push(setMarkupsListColumnOrderMutation(order))
  return parts.length ? together(parts) : null
}
