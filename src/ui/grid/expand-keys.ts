/**
 * The grid's side of the expand and collapse keys (`DataGridProps.expandKeys`): a table's rows as
 * the keys read them. Group headers and expandable lines are the levels; a closed one's rows are
 * not in `rows`, so it counts as having some, and what sits under it is found once it opens.
 *
 * Pure; the engine knows nothing of the host's state, so a press reaches it through
 * `onToggleGroup`, `onToggleRow` or the host's own `GridExpandKeys.apply`.
 */
import type { ExpandChange, ExpandNode } from '../lib/expand/levels'
import { expandNodesFromDepth } from '../lib/expand/levels'
import type { GridRow } from './types'

/** Whether a row opens and closes: a group header, or a line or child row with `expandable`. */
const isExpandableGridRow = (row: GridRow, groups = true, lines = true) =>
  row.kind === 'group-header'
    ? groups && !!row.groupKey
    : lines && (row.kind === 'line' || row.kind === 'child') && !!row.expandable

/** Whether a group header or expandable line is open (a header is unless it says not). */
const isGridRowOpen = (row: GridRow) =>
  row.kind === 'group-header' ? row.expanded !== false : !!row.expanded

/** What `DataGridProps.expandKeys` takes beyond `true`. */
export interface GridExpandKeys {
  /**
   * Whether a closed row has anything under it, for a host that knows (an empty group is no level).
   * An open row is read from `rows`. Default: a closed row has.
   */
  hasChildren?(row: GridRow): boolean
  /**
   * The whole tree where `rows` hides what closed rows hold: the host's own nodes, each `id` a
   * `GridRow.id`, so ⌘[ reaches rows inside closed ones too.
   */
  nodes?(): readonly ExpandNode[]
  /**
   * Opens and closes these `GridRow.id`s in one update, for a host whose `onToggleGroup` or
   * `onToggleRow` works from the set it rendered with (several in one tick would lose all but the
   * last). Default: the toggles, one per row, which must then work from the current set.
   */
  apply?(change: ExpandChange): void
}

/**
 * The expandable rows of `rows` as nodes (each `id` the `GridRow.id`), each with its parent by
 * depth, whatever rows lie between. `groups` and `lines` say which toggles the host has.
 */
export function gridExpandNodes(
  rows: readonly GridRow[],
  options: {
    groups?: boolean
    lines?: boolean
    hasChildren?: GridExpandKeys['hasChildren']
  } = {},
): ExpandNode[] {
  const { groups = true, lines = true, hasChildren } = options
  const placed = rows.flatMap((row, index) => {
    if (!isExpandableGridRow(row, groups, lines)) return []
    const open = isGridRowOpen(row)
    const next = rows[index + 1]
    return [
      {
        id: row.id,
        depth: row.depth,
        open,
        hasChildren: open ? !!next && next.depth > row.depth : (hasChildren?.(row) ?? true),
      },
    ]
  })
  return expandNodesFromDepth(placed)
}

/** The toggles of `change` on `rows`: one call per row that opens or closes. */
export function applyGridExpandChange(
  rows: readonly GridRow[],
  change: ExpandChange,
  toggles: { onToggleGroup?(groupKey: string): void; onToggleRow?(row: GridRow): void },
): void {
  const ids = new Set([...change.open, ...change.close])
  for (const row of rows) {
    if (!ids.has(row.id)) continue
    if (row.kind === 'group-header') {
      if (row.groupKey) toggles.onToggleGroup?.(row.groupKey)
    } else toggles.onToggleRow?.(row)
  }
}

/**
 * The closest visible parent of the row at `index` (ECS6's ← on the first column): the nearest
 * row above it, less deep, that is a group header or a line (or a child row) holding it.
 */
export function treeParentIndex(rows: readonly GridRow[], index: number): number | undefined {
  const row = rows[index]
  if (!row) return undefined
  for (let at = index - 1; at >= 0; at--) {
    const above = rows[at]
    if (above.depth >= row.depth) continue
    return above.kind === 'group-header' || above.kind === 'line' || above.kind === 'child'
      ? at
      : undefined
  }
  return undefined
}

/**
 * What ← or → on the first column does: `toggle` closes an open group header or expandable line (←)
 * or opens a closed one (→); `parent` selects the closest visible parent row (← on a leaf or a
 * closed row); null: the key moves one cell as anywhere else (→ on an open or leaf row, ← with no
 * parent). `groups` and `lines` say whether the host toggles group headers (`onToggleGroup`) and
 * expandable lines (`onToggleRow`).
 */
export function treeKeyStep(
  rows: readonly GridRow[],
  index: number,
  left: boolean,
  { groups, lines }: { groups: boolean; lines: boolean },
): { kind: 'toggle' } | { kind: 'parent'; index: number } | null {
  const row = rows[index]
  if (!row) return null
  if (isExpandableGridRow(row, groups, lines) && isGridRowOpen(row) === left)
    return { kind: 'toggle' }
  if (!left) return null
  const parent = treeParentIndex(rows, index)
  return parent === undefined ? null : { kind: 'parent', index: parent }
}
