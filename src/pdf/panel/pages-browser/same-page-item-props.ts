/** What a sheet's picture paints with the measurement drawer. */
interface PaintedPageItem {
  markups?: readonly unknown[] | undefined
  headerFooters?: readonly unknown[] | undefined
  formDraws?: readonly unknown[] | undefined
}

const paints = (item: PaintedPageItem) =>
  !!(item.markups?.length || item.headerFooters?.length || item.formDraws?.length)

/**
 * `PageListItem`'s memo. The drawer follows the whole view's calibrations, so loading any calibrated
 * sheet of a project replaces it; an item with nothing to paint never calls it and keeps its render.
 */
export function samePageItemProps<Props extends PaintedPageItem>(
  before: Props,
  after: Props,
): boolean {
  const keys = Object.keys(after) as (keyof Props)[]
  if (keys.length !== Object.keys(before).length) return false
  const drawerUsed = paints(before) || paints(after)
  return keys.every(
    (key) => (key === 'drawMarkup' && !drawerUsed) || Object.is(before[key], after[key]),
  )
}
