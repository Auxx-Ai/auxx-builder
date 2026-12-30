/**
 * Where moved rows go, said one way for every reorderable list (RO3): `toIndex` is the first moved
 * row's index in the new order. A step helper (`moveLines(…, step)`) takes `toIndex - from`, an
 * index helper `toIndex` itself.
 */

/**
 * `ids` with `movingIds` taken out and put back together, in their order in `ids`, from `toIndex`
 * of the new order (clamped to the list). Ids of `movingIds` not in `ids` are ignored.
 */
export function reorderIds(
  ids: readonly string[],
  movingIds: readonly string[],
  toIndex: number,
): string[] {
  const moving = new Set(movingIds)
  const moved = ids.filter((id) => moving.has(id))
  const rest = ids.filter((id) => !moving.has(id))
  const at = Math.max(0, Math.min(Math.round(toIndex), rest.length))
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)]
}

/**
 * The `toIndex` of a drop at `slot` of `ids` (a `ListDropTarget` slot: 0 before the first row,
 * `ids.length` after the last): the slot less the moved rows before it. Null when the drop leaves
 * the order as it is (the rows dropped where they are), so a caller makes no undo step for it.
 */
export function slotToIndex(
  ids: readonly string[],
  movingIds: readonly string[],
  slot: number,
): number | null {
  const moving = new Set(movingIds)
  if (!ids.some((id) => moving.has(id))) return null
  const at = Math.max(0, Math.min(slot, ids.length))
  let before = 0
  for (let i = 0; i < at; i++) if (moving.has(ids[i])) before++
  const toIndex = at - before
  return sameOrder(ids, reorderIds(ids, movingIds, toIndex)) ? null : toIndex
}

/** The slot of `ids` a drop goes to for `toIndex` (`slotToIndex`'s inverse). */
export function indexToSlot(
  ids: readonly string[],
  movingIds: readonly string[],
  toIndex: number,
): number {
  const moving = new Set(movingIds)
  const rest = ids.filter((id) => !moving.has(id))
  return toIndex >= rest.length ? ids.length : ids.indexOf(rest[Math.max(0, toIndex)])
}

/**
 * The `toIndex` of a keyboard move of `movingIds` (RO4): one place up or down, or to the top or
 * the bottom. Null when it changes nothing (the rows are already there).
 */
export function stepToIndex(
  ids: readonly string[],
  movingIds: readonly string[],
  step: 'up' | 'down' | 'top' | 'bottom',
): number | null {
  const moving = new Set(movingIds)
  const from = ids.findIndex((id) => moving.has(id))
  if (from < 0) return null
  const count = ids.length - ids.filter((id) => moving.has(id)).length
  const toIndex =
    step === 'top' ? 0 : step === 'bottom' ? count : step === 'up' ? from - 1 : from + 1
  if (toIndex < 0 || toIndex > count) return null
  return sameOrder(ids, reorderIds(ids, movingIds, toIndex)) ? null : toIndex
}

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])
