/**
 * Click to edit (`DataGridProps.editOnClick`): in the PDF and builder tables a single plain click
 * on an editable cell opens its editor, as the old schedule view's always-shown inputs and select
 * triggers did. These are the pure parts. Pure: no React.
 */
import type { GridColumn } from './fields'
import type { GridRow } from './types'

/** How a cell opens on a click: a text editor, a choice list, or not at all. */
export type ClickEditKind = 'text' | 'choice' | null

/**
 * The editor a single click opens on a cell (in a grid that takes edits): none for rows that take
 * no edits (only lines and the placeholder do), columns or cells the host does not edit, yes/no cells (a
 * click on the check box toggles them, as without `editOnClick`) and link cells (a click follows
 * the link). `isEditable` is the adapter's per-cell rule (not asked for the placeholder, as when
 * typing into it).
 */
export function clickEditKind(
  row: GridRow,
  column: GridColumn,
  isEditable: (row: GridRow, columnId: string) => boolean,
): ClickEditKind {
  if (row.kind !== 'line' && row.kind !== 'placeholder') return null
  if (!column.editable) return null
  const type = column.field.type
  if (type === 'boolean' || type === 'link') return null
  if (row.kind !== 'placeholder' && !isEditable(row, column.id)) return null
  return type === 'choice' || column.field.picker ? 'choice' : 'text'
}

/** Pointer travel (CSS px) past which a press is a drag, not a click that opens an editor. */
export const CLICK_EDIT_SLOP_PX = 5

/** Whether a press may become a click that opens an editor: a plain one, no modifier held. */
export const isPlainPress = (e: {
  button: number
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}) => e.button === 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey

/** Whether a release ends a click (within the slop of its press), not a drag. */
export const isClickRelease = (
  press: { x: number; y: number },
  release: { x: number; y: number },
) => Math.hypot(release.x - press.x, release.y - press.y) < CLICK_EDIT_SLOP_PX

/**
 * Whether a key on one cell asks the host why it takes no edit (`onBlockedEdit`): only a line's
 * cell, never one that takes the edit. Paste and Delete (`forRow` false) ask on any such cell, as
 * typing does; Enter (`forRow` true) asks only on a cell blocked for this row (the column takes
 * edits, this row's cell does not), so a column that never takes edits (a computed Total) leaves
 * Enter moving down.
 */
export function asksBlockedEdit(
  row: GridRow | undefined,
  column: GridColumn | undefined,
  isEditable: (row: GridRow, columnId: string) => boolean,
  forRow = false,
): boolean {
  if (row?.kind !== 'line' || !column) return false
  return column.editable ? !isEditable(row, column.id) : !forRow
}
