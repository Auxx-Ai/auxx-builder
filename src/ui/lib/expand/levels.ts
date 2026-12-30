/**
 * The level logic of the expand and collapse keys: what one press opens or closes in a list, as a
 * pure function of its rows. Every host reduces to this shape, whatever it stores (a collapsed set,
 * an open set, an external store, the `GridRow`s of a table).
 *
 * - A row with no children is no level, even one marked expandable (an empty folder): counting it
 *   would make a press appear to do nothing.
 * - One level closes the deepest open level among the visible rows, and opens the shallowest closed
 *   level among them. All closes or opens every row, those inside closed rows too.
 * - With a `rootId` the press acts on that row and the rows under it; the root is the top level.
 *
 * Pure and React-free. In `src/ui/lib` because the grid may import nothing else of `src/ui`
 * (`grid-design-free`).
 */

/** One row of a list as the keys read it. A list may leave out rows with no children. */
export interface ExpandNode {
  readonly id: string
  /** The row it is nested under; null, or an id not in the list: the top level. */
  readonly parentId: string | null
  /** Whether it shows rows when open. */
  readonly hasChildren: boolean
  readonly open: boolean
}

/** A row of a flat list in display order, nested by its depth (`expandNodesFromDepth`). */
export interface ExpandDepthRow {
  readonly id: string
  readonly depth: number
  readonly hasChildren: boolean
  readonly open: boolean
}

/** What one press does: the rows to open and the rows to close. */
export interface ExpandChange {
  readonly open: readonly string[]
  readonly close: readonly string[]
}

export type ExpandCommand = 'collapse-level' | 'expand-level' | 'collapse-all' | 'expand-all'

export const NO_EXPAND_CHANGE: ExpandChange = Object.freeze({
  open: Object.freeze([]) as readonly string[],
  close: Object.freeze([]) as readonly string[],
})

export const isEmptyExpandChange = (change: ExpandChange) =>
  change.open.length === 0 && change.close.length === 0

/** Whether the list has a level at all. */
export const hasExpandLevels = (nodes: readonly ExpandNode[]) =>
  nodes.some((node) => node.hasChildren)

/** The nodes of a flat list in display order: each row's parent is the last row less deep. */
export function expandNodesFromDepth(rows: readonly ExpandDepthRow[]): ExpandNode[] {
  const path: ExpandDepthRow[] = []
  return rows.map((row) => {
    while (path.length > 0 && (path[path.length - 1]?.depth ?? 0) >= row.depth) path.pop()
    const parentId = path[path.length - 1]?.id ?? null
    path.push(row)
    return { id: row.id, parentId, hasChildren: row.hasChildren, open: row.open }
  })
}

/** The rows above a node, nearest first; a parent loop in bad data stops where it repeats. */
function ancestorsOf(node: ExpandNode, byId: ReadonlyMap<string, ExpandNode>): ExpandNode[] {
  const seen = new Set([node.id])
  const out: ExpandNode[] = []
  for (
    let at = node.parentId === null ? undefined : byId.get(node.parentId);
    at && !seen.has(at.id);
    at = at.parentId === null ? undefined : byId.get(at.parentId)
  ) {
    seen.add(at.id)
    out.push(at)
  }
  return out
}

/** The rows the press reaches: with a root, it and the rows under it, and how deep and shown each is. */
function placedNodes(nodes: readonly ExpandNode[], rootId: string | null) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  return nodes.flatMap((node) => {
    const above = ancestorsOf(node, byId)
    const at = rootId === null ? -1 : above.findIndex((ancestor) => ancestor.id === rootId)
    if (rootId !== null && node.id !== rootId && at < 0) return []
    const path = rootId === null ? above : above.slice(0, at + 1)
    return [{ node, depth: path.length, visible: path.every((ancestor) => ancestor.open) }]
  })
}

/** What `command` does to `nodes`, or to the row `rootId` and the rows under it. */
export function expandChange(
  nodes: readonly ExpandNode[],
  command: ExpandCommand,
  rootId: string | null = null,
): ExpandChange {
  const levels = placedNodes(nodes, rootId).filter(({ node }) => node.hasChildren)
  const ids = (rows: typeof levels) => rows.map(({ node }) => node.id)
  if (command === 'collapse-all')
    return { open: [], close: ids(levels.filter(({ node }) => node.open)) }
  if (command === 'expand-all')
    return { open: ids(levels.filter(({ node }) => !node.open)), close: [] }
  const shown = levels.filter(({ visible }) => visible)
  if (command === 'collapse-level') {
    const open = shown.filter(({ node }) => node.open)
    const deepest = Math.max(...open.map(({ depth }) => depth))
    return { open: [], close: ids(open.filter(({ depth }) => depth === deepest)) }
  }
  const closed = shown.filter(({ node }) => !node.open)
  const shallowest = Math.min(...closed.map(({ depth }) => depth))
  return { open: ids(closed.filter(({ depth }) => depth === shallowest)), close: [] }
}

/**
 * The row a focused row makes the root (rule 3 of the keys): itself with children; a leaf, or a row
 * the list does not hold, leaves the whole list.
 */
export function expandRootOf(
  nodes: readonly ExpandNode[],
  focusedId: string | null | undefined,
): string | null {
  if (focusedId === null || focusedId === undefined) return null
  return nodes.find((node) => node.id === focusedId)?.hasChildren ? focusedId : null
}

/** How a host's set reads: the ids it holds are the collapsed rows, or the open ones. */
export type ExpandSetKind = 'collapsed' | 'open'

/** A set of ids with `change` applied: the same set when nothing changes. */
export function withExpandChange(
  set: ReadonlySet<string>,
  kind: ExpandSetKind,
  change: ExpandChange,
): ReadonlySet<string> {
  const added = kind === 'open' ? change.open : change.close
  const removed = kind === 'open' ? change.close : change.open
  if (added.every((id) => set.has(id)) && !removed.some((id) => set.has(id))) return set
  const next = new Set(set)
  for (const id of added) next.add(id)
  for (const id of removed) next.delete(id)
  return next
}
