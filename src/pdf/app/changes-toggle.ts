/**
 * The scene toolbar's Changes toggle: beside the Rev button on a project's sheets tab, checked
 * while Compare's clouds show on the sheet in view (a run's regions, the latest issue's stored
 * ones; `../compare/project-compare.ts`), with that sheet's region count as a badge; hidden on a
 * sheet with none. The same switch as View › Show changes
 * (`../compare/show-changes-preference.ts`); until October 23 the sheets bar's Show changes (n) /
 * Hide changes. Pure: the counts come from the compare layer.
 */

export interface ChangesToggle {
  /** Regions on the sheet in view: those shown, else those a click would show. */
  count: number
  /** The clouds are drawn on the sheet now. */
  shown: boolean
  onToggle(): void
}

/**
 * The toggle from the sheet's region counts: `shown` with the clouds as they are drawn now, `all`
 * with every source included (a run and the issue's stored regions). Null: no regions on the sheet.
 */
export function changesToggle(
  counts: { shown: number; all: number },
  onToggle: () => void,
): ChangesToggle | null {
  if (!counts.all && !counts.shown) return null
  return { count: counts.shown || counts.all, shown: counts.shown > 0, onToggle }
}

/** The button's tooltip. */
export const changesToggleTooltip = (toggle: Pick<ChangesToggle, 'count' | 'shown'>): string =>
  toggle.shown
    ? `Hide the ${toggle.count === 1 ? 'change' : `${toggle.count} changes`} on this sheet (View › Show changes)`
    : `Show the ${toggle.count === 1 ? 'change' : `${toggle.count} changes`} on this sheet (View › Show changes)`
