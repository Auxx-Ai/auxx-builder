/**
 * Simplify ▾ on the ribbon's Edit sketch tab, in the builder and the PDF app (contextual-modify-
 * tools.md CMT13): the entries of the sketch bar's Simplify ▾ as the variants of one small split
 * button after Merge points. Hovering it previews, as on the bar; its tooltip holds the counts.
 */
import type { ToolbarItem } from '../shell/actions/registry'
import type { ColourIconId } from './colour-icons/action-icon'
import { type SketchSimplifyCommand, sketchSimplifyEntries } from './sketch-simplify-button'

/** Why the button is greyed while the session's running tool takes Simplify away. */
export const SIMPLIFY_WAITS_REASON = 'Finish the running tool first.'

const WAITING: SketchSimplifyCommand = { count: 0, texts: null, preview: () => {}, run: () => {} }

/** The variants of Simplify ▾ at `place`; `simplify` null: one greyed button, so nothing moves. */
export function sketchSimplifyRibbonItems(
  simplify: SketchSimplifyCommand | null,
  place: { tab: string; group: string },
): ToolbarItem<ColourIconId>[] {
  return sketchSimplifyEntries(simplify ?? WAITING).map((entry, index) => {
    const reason = simplify ? entry.disabledReason : SIMPLIFY_WAITS_REASON
    const texts = index === 0 ? simplify?.texts : null
    const preview = index === 0 ? simplify?.preview : entry.onHoverChange
    return {
      // The registry's Simplify keeps its id in the menus; these are lent buttons.
      id: `${place.tab}:${entry.id}`,
      ...place,
      size: 'small',
      menu: 'sketch-simplify',
      label: entry.label,
      text: entry.label,
      icon: 'simplify',
      ...(entry.shortcut ? { shortcut: entry.shortcut } : {}),
      title: texts
        ? [...texts.counts, texts.change, ...(texts.kept ? [texts.kept] : [])]
            .map((line) => `${line}.`)
            .join(' ')
        : `${entry.description}.`,
      disabled: !!reason,
      ...(reason ? { disabledReason: reason } : {}),
      ...(preview ? { preview } : {}),
      run: entry.run,
    }
  })
}

/** `items` with `added` right after Merge points ▾, else at the end. */
export function afterMergePoints<I>(
  items: readonly ToolbarItem<I>[],
  added: readonly ToolbarItem<I>[],
): ToolbarItem<I>[] {
  const at = items.findIndex((item) => item.id === 'sketch-merge-center') + 1 || items.length
  return [...items.slice(0, at), ...added, ...items.slice(at)]
}
