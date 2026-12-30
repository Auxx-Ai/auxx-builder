/**
 * Which row the Takeoff panel goes to when it follows the selection, and the folders in the way.
 * Pure: the panel says what is in view and does the scrolling (`follow-reveal.ts`).
 */
import type { TakeoffTreeRow } from '../model/takeoff-tree'

/**
 * The condition to go to for `selectedIds`, or null to stay. Only the rows in `shownRows` (in list
 * order, as the search and filters leave them) count: an object with no condition row, such as a
 * length dimension, is ignored, and a row filtered away is no target. With several conditions
 * selected, one already in view holds the list still (null); otherwise the first in list order.
 * A single condition is its own target, in view or not: the scroll leaves a row in view alone.
 */
export function followTarget(input: {
  selectedIds: readonly string[]
  markups: readonly { id: string; typeId?: string }[]
  shownRows: readonly Pick<TakeoffTreeRow, 'id' | 'kind'>[]
  isInView: (conditionId: string) => boolean
}): string | null {
  const wanted = new Set(input.selectedIds)
  const conditions = new Set<string>()
  for (const markup of input.markups)
    if (markup.typeId !== undefined && wanted.has(markup.id)) conditions.add(markup.typeId)
  const targets = input.shownRows.flatMap((row) =>
    row.kind === 'condition' && conditions.has(row.id) ? [row.id] : [],
  )
  if (targets.length > 1 && targets.some(input.isInView)) return null
  return targets[0] ?? null
}

/**
 * The closed folders above a row, outermost first. Read from `rows` (every row in panel order, as
 * drawn) by depth rather than from `folderId`: a tab can be drawn as one row with its family.
 */
export function foldersToOpen(
  rows: readonly Pick<TakeoffTreeRow, 'id' | 'kind' | 'depth'>[],
  rowId: string,
  isOpen: (folderId: string) => boolean,
): string[] {
  const index = rows.findIndex((row) => row.id === rowId)
  if (index < 0) return []
  const closed: string[] = []
  let depth = rows[index]!.depth
  for (let at = index - 1; at >= 0 && depth > 0; at--) {
    const row = rows[at]!
    if (row.kind !== 'folder' || row.depth !== depth - 1) continue
    depth = row.depth
    if (!isOpen(row.id)) closed.unshift(row.id)
  }
  return closed
}
