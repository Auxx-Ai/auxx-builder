/**
 * Selection between the Markups List and the page (PDF-3 plan): a row click selects its markup and
 * goes to it; Shift extends a range from the last clicked row, ⌘/Ctrl toggles one row; selecting on
 * the page marks the rows (the table reads the selection). The ids and the merge mode are handed to
 * the presentation's selection store (`src/pdf/interaction/selection.ts`) by the caller.
 */
import type { PdfSelectionModifier } from '../interaction/selection'

export interface MarkupsListActivation {
  ids: readonly string[]
  modifier: PdfSelectionModifier
  /** Go to the markup (a plain click); a Shift or ⌘/Ctrl click stays where the view is. */
  goTo: string | null
  /** The row a later Shift click extends from. */
  anchorId: string
}

/**
 * What a row activation selects. `itemIds` are the item rows in shown order; `anchorId` the row
 * clicked before (a Shift click without one in the list selects the row alone).
 */
export function markupsListActivation(
  itemIds: readonly string[],
  anchorId: string | null,
  rowId: string,
  modifiers: { shift: boolean; toggle: boolean },
): MarkupsListActivation {
  if (modifiers.shift) {
    const from = anchorId === null ? -1 : itemIds.indexOf(anchorId)
    const to = itemIds.indexOf(rowId)
    if (from >= 0 && to >= 0) {
      const ids = itemIds.slice(Math.min(from, to), Math.max(from, to) + 1)
      return {
        ids,
        modifier: modifiers.toggle ? 'add' : 'replace',
        goTo: null,
        anchorId: anchorId!,
      }
    }
    return { ids: [rowId], modifier: 'replace', goTo: null, anchorId: rowId }
  }
  if (modifiers.toggle) return { ids: [rowId], modifier: 'toggle', goTo: null, anchorId: rowId }
  return { ids: [rowId], modifier: 'replace', goTo: rowId, anchorId: rowId }
}

/**
 * The markups a cell edit writes: every selected row shown when the edited row is one of several
 * selected (Mixed editing), else the edited row alone.
 */
export function markupsListEditIds(
  itemIds: readonly string[],
  selectedIds: readonly string[],
  rowId: string,
): string[] {
  const selected = new Set(selectedIds)
  if (!selected.has(rowId)) return [rowId]
  const shown = itemIds.filter((id) => selected.has(id))
  return shown.length > 1 ? shown : [rowId]
}

/**
 * Where a row's Go to markup button goes (the grid's row action: with click to edit, going to a row
 * has a button of its own): a markup's row to the markup, a count's point row to the point. A zone
 * part or edge tag row has none (its markup's row has it), nor does a group, subtotal or total row.
 */
export function markupsListGoToTarget(row: {
  kind: string
  rowId?: string
  markupId?: string
  pointIndex?: number
  parentId?: string
}): 'markup' | 'point' | null {
  if (!row.rowId || !row.markupId) return null
  if (row.pointIndex !== undefined && row.parentId) return 'point'
  return row.kind === 'line' ? 'markup' : null
}
