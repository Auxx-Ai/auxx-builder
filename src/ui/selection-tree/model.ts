/**
 * The selection tree's pure model: the kinds, their optional type level and items, the tri-state of
 * a kind or type row, which rows start expanded, and the search filter. The component
 * (`selection-tree.tsx`) only draws it.
 */
import type { IconId } from '../../model/icon-ids'
import type { SelectionTreeItem, SelectionTreeKind } from './types'

/** The search field shows above the tree once the tree lists more items than this (SP3). */
export const SELECTION_TREE_SEARCH_MIN_ITEMS = 20

/** The type row of items whose kind has several types but which have none themselves. */
export const NO_TYPE_LABEL = 'No type'

/** A type row: the items of one kind sharing a type label. */
export interface SelectionTreeTypeNode {
  /** Unique within the tree (`typeNodeKey`). */
  key: string
  /** "Generic 200 mm (40)". */
  label: string
  items: SelectionTreeItem[]
}

/** A kind row with its items, grouped by type when they have more than one type label (Q2). */
export interface SelectionTreeKindNode<V extends string = string> {
  value: V
  label: string
  iconId?: IconId | null
  /** Every item of the kind, in order. */
  items: SelectionTreeItem[]
  /** The type rows; null when the kind has no type level. */
  types: SelectionTreeTypeNode[] | null
}

/** The expansion key of a type row (a kind row's key is its `value`). */
export const typeNodeKey = (kind: string, type: string) => `${kind}\u0000${type}`

/** The tree of `kinds`: types and items in first-appearance order. */
export function buildSelectionTree<V extends string>(
  kinds: readonly SelectionTreeKind<V>[],
): SelectionTreeKindNode<V>[] {
  return kinds.map((kind) => {
    const items = [...(kind.items ?? [])]
    const groups = new Map<string, SelectionTreeItem[]>()
    for (const item of items) {
      const group = item.group ?? NO_TYPE_LABEL
      const list = groups.get(group)
      if (list) list.push(item)
      else groups.set(group, [item])
    }
    const types =
      groups.size > 1
        ? [...groups].map(([group, list]) => ({
            key: typeNodeKey(kind.value, group),
            label: `${group} (${list.length})`,
            items: list,
          }))
        : null
    return { value: kind.value, label: kind.label, iconId: kind.iconId, items, types }
  })
}

/**
 * The kinds of a status bar selection (membership mode): ids grouped by `kindLabel`, kinds and
 * items in first-appearance order, each kind labeled "Walls (3)".
 */
export function selectionTreeKinds(
  ids: readonly string[],
  describe: {
    label: (id: string) => string
    kindLabel: (id: string) => string
    typeLabel?: (id: string) => string | undefined
    kindIconId?: (id: string) => IconId | null | undefined
  },
): SelectionTreeKind[] {
  const kinds = new Map<string, { iconId?: IconId | null; items: SelectionTreeItem[] }>()
  for (const id of ids) {
    const kind = describe.kindLabel(id)
    const group = describe.typeLabel?.(id)
    const item: SelectionTreeItem = { id, label: describe.label(id), ...(group ? { group } : {}) }
    const entry = kinds.get(kind)
    if (entry) entry.items.push(item)
    else kinds.set(kind, { iconId: describe.kindIconId?.(id), items: [item] })
  }
  return [...kinds].map(([kind, { iconId, items }]) => ({
    value: kind,
    label: `${kind} (${items.length})`,
    iconId,
    items,
  }))
}

/** A kind or type row's checkbox: every item selected, some, or none (none for no items). */
export function checkState(
  items: readonly SelectionTreeItem[],
  selected: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const count = items.filter((item) => selected.has(item.id)).length
  if (!count) return false
  return count === items.length ? true : 'indeterminate'
}

/**
 * The rows that start expanded (SP2): with one kind that has items, that kind; with several, none.
 * Type rows start collapsed.
 */
export function defaultExpanded(kinds: readonly SelectionTreeKindNode[]): Set<string> {
  const expanded = new Set<string>()
  const withItems = kinds.filter((kind) => kind.items.length)
  if (kinds.length > 1 && kinds[0].items.length === 0) expanded.add(kinds[0].value)
  if (withItems.length === 1) expanded.add(withItems[0].value)
  return expanded
}

/** Every item across all kinds in tree order (for the unified mode's `Common` tri-state row). */
export const allTreeItems = (kinds: readonly SelectionTreeKindNode[]): SelectionTreeItem[] =>
  kinds.flatMap((kind) => kind.items)

/** How many items the tree lists. */
export const treeItemCount = (kinds: readonly SelectionTreeKindNode[]) =>
  kinds.reduce((sum, kind) => sum + kind.items.length, 0)

/** Whether the tree shows its search field (SP3). */
export const showsSearch = (kinds: readonly SelectionTreeKindNode[]) =>
  treeItemCount(kinds) > SELECTION_TREE_SEARCH_MIN_ITEMS

/**
 * The tree while `query` is typed (SP3): items whose label contains it (any case), kinds and types
 * without a match left out, and `expanded` holding every kind and type row with a match. A blank
 * query returns the tree as it is and no rows to expand.
 */
export function filterSelectionTree<V extends string>(
  kinds: readonly SelectionTreeKindNode<V>[],
  query: string,
): { kinds: SelectionTreeKindNode<V>[]; expanded: Set<string> } {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return { kinds: [...kinds], expanded: new Set() }
  const matches = (item: SelectionTreeItem) => item.label.toLocaleLowerCase().includes(needle)
  const expanded = new Set<string>()
  const result: SelectionTreeKindNode<V>[] = []
  for (const kind of kinds) {
    const items = kind.items.filter(matches)
    if (!items.length) continue
    expanded.add(kind.value)
    const types = kind.types?.flatMap((type) => {
      const typeItems = type.items.filter(matches)
      if (!typeItems.length) return []
      expanded.add(type.key)
      return [{ ...type, items: typeItems }]
    })
    result.push({ ...kind, items, types: types ?? null })
  }
  return { kinds: result, expanded }
}
