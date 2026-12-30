/**
 * Row selection mode of the grid (TE3 and `TE-1` of one-table-engine.md): the host keeps a set of
 * selected row ids and decides the new set when a row is activated (`GridRowSelection`); these
 * are the pure parts. `nextRowSelection` is the plain rule (click selects one, ⌘/Ctrl toggles,
 * Shift extends from the anchor) for hosts with no rules of their own; the Markups List keeps its
 * `markupsListActivation`. Pure: no React.
 */
import type { GridRow, GridRowModifiers } from './types'

const EMPTY: ReadonlySet<string> = new Set()

/** The selected ids as a set (a host may pass an array). */
export function rowIdSet(
  ids: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> {
  if (!ids) return EMPTY
  return ids instanceof Set ? ids : new Set(ids as readonly string[])
}

/** The indexes of the shown rows that are selected, in order; the placeholder never is. */
export function selectedRowIndexes(
  rows: readonly GridRow[],
  selected: ReadonlySet<string>,
): number[] {
  const out: number[] = []
  if (selected.size === 0) return out
  for (let i = 0; i < rows.length; i++)
    if (rows[i].kind !== 'placeholder' && selected.has(rows[i].id)) out.push(i)
  return out
}

/** A row selection and the row a Shift extension starts from. */
export interface RowSelectionState {
  selected: readonly string[]
  anchorId: string | null
}

/**
 * The selection after a row is activated, over the selectable row ids in the order shown: a plain
 * click selects the row alone and makes it the anchor; ⌘/Ctrl toggles it (and makes it the
 * anchor); Shift selects the run from the anchor to it (with ⌘/Ctrl, added to the selection).
 * A row outside `order` (not selectable) leaves the selection as it is.
 */
export function nextRowSelection(
  order: readonly string[],
  current: RowSelectionState,
  rowId: string,
  modifiers: GridRowModifiers,
): RowSelectionState {
  const to = order.indexOf(rowId)
  if (to < 0) return current
  if (modifiers.shift) {
    const from = current.anchorId === null ? -1 : order.indexOf(current.anchorId)
    if (from >= 0) {
      const run = order.slice(Math.min(from, to), Math.max(from, to) + 1)
      if (!modifiers.toggle) return { selected: run, anchorId: current.anchorId }
      const added = new Set([...current.selected, ...run])
      return { selected: order.filter((id) => added.has(id)), anchorId: current.anchorId }
    }
    return { selected: [rowId], anchorId: rowId }
  }
  if (modifiers.toggle) {
    const next = new Set(current.selected)
    if (next.has(rowId)) next.delete(rowId)
    else next.add(rowId)
    return { selected: order.filter((id) => next.has(id)), anchorId: rowId }
  }
  return { selected: [rowId], anchorId: rowId }
}
