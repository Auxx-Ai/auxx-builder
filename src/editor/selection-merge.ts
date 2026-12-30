import type { SelectionModifierScheme } from '../config/editor-policy'
import { type PreferenceApp, preference } from '../shell/preferences'

/**
 * The selection keys `app` uses now: the preference `selection.modifiers`, Revit by default in both
 * apps. Read at each pick, so a change in Preferences applies at once.
 */
export const selectionModifiers = (app: PreferenceApp): SelectionModifierScheme =>
  preference('selection.modifiers', app)

/** How picked IDs combine with the current selection (click, marquee and Select All). */
export type SelectionMerge = 'replace' | 'add' | 'remove' | 'toggle'

/**
 * Combine `picked` with `current`: replace takes the picked IDs as they are; add appends the new
 * ones once; remove drops the picked ones; toggle drops picked IDs that were selected and appends
 * those that were not. Current order is kept, so the last ID stays the active item unless the pick
 * changes it.
 */
export function mergeSelection(
  current: readonly string[],
  picked: readonly string[],
  mode: SelectionMerge,
): string[] {
  if (mode === 'add') return [...new Set([...current, ...picked])]
  if (mode === 'remove') return current.filter((id) => !picked.includes(id))
  if (mode === 'toggle')
    return [
      ...current.filter((id) => !picked.includes(id)),
      ...picked.filter((id) => !current.includes(id)),
    ]
  return [...picked]
}

/**
 * `mergeSelection` of ids picked as one item (the segments of a dimension string, DL1): toggle
 * drops all of them when every one is selected, else adds the missing ones, so the string is
 * toggled as a whole rather than segment by segment; the other modes as `mergeSelection`.
 */
export function mergeSelectionAsOne(
  current: readonly string[],
  picked: readonly string[],
  mode: SelectionMerge,
): string[] {
  if (mode !== 'toggle') return mergeSelection(current, picked, mode)
  return mergeSelection(
    current,
    picked,
    picked.every((id) => current.includes(id)) ? 'remove' : 'add',
  )
}

type ModifierKeys = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }

/**
 * The merge the held modifiers ask for under `scheme` (the builder's selection keys unless a
 * caller passes its app's, `selectionModifiers`), undefined with none. Revit: ⌘/Ctrl adds (also
 * with Shift), Shift alone removes. Toggle: ⌘/Ctrl toggles, Shift `legacyShift`.
 */
export function modifierMerge(
  event: ModifierKeys,
  legacyShift: 'add' | 'toggle',
  scheme: SelectionModifierScheme = selectionModifiers('builder'),
): Exclude<SelectionMerge, 'replace'> | undefined {
  const command = event.ctrlKey || event.metaKey
  if (scheme === 'revit') return command ? 'add' : event.shiftKey ? 'remove' : undefined
  return command ? 'toggle' : event.shiftKey ? legacyShift : undefined
}

/**
 * How a click merges into the builder's canvas selection: the held modifiers, else Select Multiple
 * (touch, where no key can be held) toggles, else the item alone. Under the toggle scheme every
 * modifier toggles, as the builder's clicks always did.
 */
export const clickMerge = (
  event: ModifierKeys,
  selectMultiple = false,
  scheme: SelectionModifierScheme = selectionModifiers('builder'),
): SelectionMerge =>
  modifierMerge(event, 'toggle', scheme) ?? (selectMultiple ? 'toggle' : 'replace')

/** Whether a pick keeps the current selection around it (any merge but replace). */
export const keepsSelection = (merge: SelectionMerge | undefined): boolean =>
  !!merge && merge !== 'replace'

/**
 * How a pick that does not select alone merges: as its modifier says (`clickMerge`), else it
 * toggles (Select multiple, a plain pick in a tool's selection step or a pick mode).
 */
export const pickMerge = (merge: SelectionMerge): SelectionMerge =>
  merge === 'replace' ? 'toggle' : merge
