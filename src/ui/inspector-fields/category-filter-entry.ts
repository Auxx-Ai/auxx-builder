import type { IconId } from '../../model/icon-ids'
import type { SelectionTreeItem } from '../selection-tree/types'

/** One category of the filter; `C`: the categories (the design's, or the PDF selection bar's). */
export interface CategoryFilterEntry<C extends string> {
  value: C
  label: string
  /** The kind's icon (`UI_KINDS`); absent for Common. */
  iconId?: IconId | null
  /** The kind's selected items, for the filter's expandable rows (SP1); absent for Common. */
  items?: readonly SelectionTreeItem[]
}
