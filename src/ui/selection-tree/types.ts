/**
 * The shared selection tree: the rows a selection is listed in, kind → type (when the kind's items
 * have several types) → items.
 */
import type { IconId } from '../../model/icon-ids'

/** One selected item as the tree lists it. */
export interface SelectionTreeItem {
  id: string
  label: string
  /** The type row it sits under ("Generic 200 mm"); absent: the kind has no type level. */
  group?: string
}

/** One kind row with its items (a category of the filter, or a kind of the status bar menu). */
export interface SelectionTreeKind<V extends string = string> {
  value: V
  /** "Walls (73)": the row's label with its count. */
  label: string
  iconId?: IconId | null
  items?: readonly SelectionTreeItem[]
}
