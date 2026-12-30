/**
 * The rows on screen stay where they are when rows come or go above them
 * (`DataGridProps.anchorVisibleRows`): a running action's preview inserts its lines into their
 * groups, takes them out again, or turns them into real lines, and no row on screen moves.
 *
 * The anchor is the first fully visible row (under the header and any bar over the rows). After
 * the change the scroll moves by the net height of the rows that came or went above it, so its y
 * on screen is the same; rows that come or go inside or below the visible range simply appear or
 * go. The grid applies the step in a layout effect, before paint, as `overlay-inset.ts` does.
 *
 * Only a change that inserts and removes rows qualifies: one that reorders the rows that stay (a
 * new sort, another grouping) is a new view and keeps the scroll.
 *
 * Pure: row heights are uniform (the grid's `rowHeight`).
 */

export interface RowAnchorInput {
  /** The row ids before the change, in order. */
  before: readonly string[]
  /** The row ids after it, in order. */
  after: readonly string[]
  /** The scroll before the change, CSS px. */
  scrollTop: number
  /** Where the rows start in the scroll content. */
  rowsTop: number
  /** What hides the rows' top on screen: the column header, a sticky bar, an overlay bar. */
  cover: number
  rowHeight: number
}

/** The first row whose top is at or under the cover: the first fully visible row. */
export function firstVisibleRow(
  scrollTop: number,
  rowsTop: number,
  cover: number,
  rowHeight: number,
): number {
  if (rowHeight <= 0) return 0
  return Math.max(0, Math.ceil((scrollTop + cover - rowsTop) / rowHeight - 1e-6))
}

/**
 * How far to scroll (CSS px, signed) so the first fully visible row keeps its y: the net height
 * of the rows inserted (positive) or removed (negative) above it. 0 when nothing above changed,
 * when no row stays, or when the rows that stay changed order.
 *
 * The anchor gone itself (a removed preview line, one replaced by its real line), its slot is just
 * after the last row above it that stays: what is inserted there counts as at the slot, not above.
 */
export function anchorScrollBy(input: RowAnchorInput): number {
  const { before, after, rowHeight } = input
  if (!before.length || !after.length || rowHeight <= 0) return 0
  const anchor = firstVisibleRow(input.scrollTop, input.rowsTop, input.cover, rowHeight)
  if (anchor >= before.length) return 0
  const at = new Map<string, number>()
  after.forEach((id, index) => at.set(id, index))
  // The rows that stay keep their order, and one of them is above or at the anchor.
  let last = -1
  let above = -1
  let stays = false
  for (let index = 0; index < before.length; index++) {
    const now = at.get(before[index])
    if (now === undefined) continue
    if (now <= last) return 0
    last = now
    stays = true
    if (index < anchor) above = now
  }
  if (!stays) return 0
  const kept = at.get(before[anchor])
  const slot = kept ?? above + 1
  return (slot - anchor) * rowHeight
}
