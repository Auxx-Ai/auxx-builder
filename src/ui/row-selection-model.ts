/**
 * A list's row selection as pure functions, shared by the sidebars of every app (the PDF app's
 * Pages, Bookmarks and layers, the Set tree of the builder, the PDF app and the Estimator): a
 * plain click selects one row, ⌘/Ctrl-click adds or removes it, Shift-click selects a range, and
 * a row's checkbox adds or removes it (Shift-checking a checkbox sets the whole range from the last
 * checked row to it, as in Gmail). Moved from `src/pdf/panel/panel-model.ts`.
 */

/** A selection of rows in one list, with the row a Shift-click extends from. */
export interface RowSelection {
  ids: readonly string[]
  anchor: string | null
}

export const EMPTY_ROW_SELECTION: RowSelection = { ids: [], anchor: null }

/**
 * A click on a row of `order` (Finder and the builder's trees): a plain click selects that row
 * only, ⌘/Ctrl-click adds or removes it, Shift-click selects the range from the anchor to it
 * (added to the selection with ⌘/Ctrl as well). The result keeps the list's order.
 */
export function clickedSelection(
  order: readonly string[],
  selection: RowSelection,
  id: string,
  modifiers: { shift?: boolean; toggle?: boolean } = {},
): RowSelection {
  const inOrder = (ids: ReadonlySet<string>) => order.filter((item) => ids.has(item))
  const anchorIndex = selection.anchor === null ? -1 : order.indexOf(selection.anchor)
  const index = order.indexOf(id)
  if (modifiers.shift && anchorIndex >= 0 && index >= 0) {
    const [from, to] = anchorIndex <= index ? [anchorIndex, index] : [index, anchorIndex]
    const range = order.slice(from, to + 1)
    const ids = new Set(modifiers.toggle ? [...selection.ids, ...range] : range)
    return { ids: inOrder(ids), anchor: selection.anchor }
  }
  if (modifiers.toggle) {
    const ids = new Set(selection.ids)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    return { ids: inOrder(ids), anchor: id }
  }
  return { ids: [id], anchor: id }
}

/**
 * The rows a checkbox click sets: `id` alone, or with Shift and an anchor still in `order` every
 * row from the anchor to `id` (either direction, both ends included).
 */
export function checkedRange(
  order: readonly string[],
  anchor: string | null,
  id: string,
  shift = false,
): string[] {
  const from = shift && anchor !== null ? order.indexOf(anchor) : -1
  const to = order.indexOf(id)
  if (from < 0 || to < 0) return [id]
  return from <= to ? order.slice(from, to + 1) : order.slice(to, from + 1)
}

/**
 * A row's checkbox: adds or removes that row, as ⌘/Ctrl-click; with `shift`, sets every row from
 * the anchor to it the same way (`checkedRange`). Shift-click moves the anchor to the row.
 */
export function checkedSelection(
  order: readonly string[],
  selection: RowSelection,
  id: string,
  checked: boolean,
  shift = false,
): RowSelection {
  const ids = new Set(selection.ids)
  for (const row of checkedRange(order, selection.anchor, id, shift))
    if (checked) ids.add(row)
    else ids.delete(row)
  return {
    ids: order.filter((item) => ids.has(item)),
    anchor: checked || shift ? id : selection.anchor,
  }
}

/** Drops the ids no longer in the list (a page deleted, a layer gone). */
export function prunedSelection(order: readonly string[], selection: RowSelection): RowSelection {
  const present = new Set(order)
  const ids = selection.ids.filter((id) => present.has(id))
  const anchor =
    selection.anchor !== null && present.has(selection.anchor) ? selection.anchor : null
  return ids.length === selection.ids.length && anchor === selection.anchor
    ? selection
    : { ids, anchor }
}
