/**
 * The pure row model of the grid: items and a view in, the rows the grid shows out, with group
 * headers, group footers carrying subtotals, rows under a line (children and notes), notes before
 * the grand total, the grand total and the "type to add a line" placeholder. Groups and totals are
 * computed here, in the client, so they follow every edit at once and the same rows feed the CSV
 * export (`csv.ts`). The grid only renders.
 *
 * Incremental: a `RowModel` keeps its groups between updates. When the new items keep the old ones
 * in place (changed or not) and may add some at the end, which is every cell edit, paste, fill,
 * undo and redo, it finds the changed items by identity (by chunk first for a `KeyedList`), moves
 * them between groups, and rebuilds the line order and totals of the groups they touched only.
 * Rows of everything else keep their objects, so a memoized row does not render again. Anything
 * else (items removed or reordered) builds the model again; a new view is a new `RowModel`.
 */
import type { GridColumn, Quantity } from './fields'
import { type KeyedList, type KeyedRecord, listAt, listChanges, listLength } from './keyed-list'
import type { GridRow } from './types'

type Values = Readonly<Record<string, unknown>>

export interface GroupLevel {
  /** The group key of a line's values ('' for none). */
  key(values: Values): string
  /** The header text of a key. */
  label(key: string): string
  /** Whether the group has a footer with its subtotals (the view's `withTotals`); default true. */
  totals?: boolean
  /** False: a group of one line has no footer, its header holding the same sums; default true. */
  loneTotal?: boolean
  /**
   * The order of the groups: by key (the default), in the order of their first lines (`first-seen`:
   * the host's own order, as a schedule's), or the host's comparison of keys.
   */
  order?: 'key' | 'first-seen' | ((a: string, b: string) => number)
}

/** A row under a line: a child (a kit part, a breakdown) or a note. */
export interface ChildRowInput {
  kind: 'child' | 'note'
  label?: string
  values?: Values
  /** Extra indent steps below the line. */
  indent?: number
}

export interface RowModelOptions<T extends object> {
  id(item: T): string
  columns: readonly GridColumn[]
  /** A line's cell values by column id, computed results included. */
  values(item: T): Record<string, unknown>
  groupBy?: readonly GroupLevel[]
  /** Lines the view shows (the view's `where`); all when absent. */
  filter?(values: Values): boolean
  /** Line order within a group (the view's sort); document order when absent or equal. */
  compare?(a: Values, b: Values): number
  /** The rows under a line (after it, hidden with its group, never in totals). */
  children?(item: T, values: Values): readonly ChildRowInput[]
  /** Extra indent steps of a line (an assembly's member under its header); default 0. */
  indent?(item: T): number
  /** Whether a line draws muted (`GridRow.muted`); default not. */
  muted?(item: T): boolean
  /** A line's cell marks (`GridRow.marks`), worked out once per item as its values are. */
  marks?(item: T, values: Values): GridRow['marks'] | undefined
  /**
   * Whether a line shows a subtotal of other lines (an estimate's condition family heading): drawn
   * as a line, left out of group and grand totals so nothing counts twice. Default not.
   */
  summary?(item: T): boolean
  grandTotal?: boolean
  placeholder?: boolean
  /**
   * False: a group's subtotals sit on its header row only and no group has a footer, whatever its
   * level's `totals` (the estimate's screen). Default true: a level with `totals` has its footer,
   * as the Markups List, the Summary and the schedules show them.
   */
  groupFooters?: boolean
}

export type RowItems<T extends object> = readonly T[] | KeyedList<T & KeyedRecord>

export interface RowModelInput<T extends object> extends RowModelOptions<T> {
  items: RowItems<T>
  /** Group keys (as on header rows) whose lines are hidden. */
  collapsed?: ReadonlySet<string>
  /** Note rows before the grand total. */
  notes?: readonly GridRow[]
}

export const PLACEHOLDER_ROW_ID = '__grid-placeholder'
export const GRAND_TOTAL_ROW_ID = '__grid-total'

/**
 * Totals of one group per column, by its field's aggregate: sums of numbers (`sum`,
 * `totalLength`), sums of amounts per unit, counts of lines with a value (`count`), and ratios of
 * two of those sums (`ratio`), worked out from the sums so they are never an average of the lines.
 */
class Totals {
  readonly numbers = new Map<string, number>()
  readonly quantities = new Map<string, Map<string, number>>()
  constructor(private readonly columns: readonly GridColumn[]) {}
  add(values: Values): void {
    for (const column of this.columns) {
      const value = values[column.id]
      if (column.field.aggregate === 'ratio') continue
      if (column.field.aggregate === 'count') {
        if (value !== null && value !== undefined && value !== '')
          this.numbers.set(column.id, (this.numbers.get(column.id) ?? 0) + 1)
      } else if (typeof value === 'number') {
        if (Number.isFinite(value))
          this.numbers.set(column.id, (this.numbers.get(column.id) ?? 0) + value)
      } else if (Array.isArray(value)) {
        for (const q of value as Quantity[]) this.addQuantity(column.id, q)
      } else if (value && typeof value === 'object' && 'unit' in value) {
        this.addQuantity(column.id, value as Quantity)
      }
    }
  }
  private addQuantity(columnId: string, q: Quantity) {
    let units = this.quantities.get(columnId)
    if (!units) this.quantities.set(columnId, (units = new Map()))
    units.set(q.unit, (units.get(q.unit) ?? 0) + q.amount)
  }
  merge(other: Totals): void {
    for (const [id, n] of other.numbers) this.numbers.set(id, (this.numbers.get(id) ?? 0) + n)
    for (const [id, units] of other.quantities)
      for (const [unit, amount] of units) this.addQuantity(id, { unit, amount })
  }
  values(): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [id, n] of this.numbers) out[id] = n
    for (const [id, units] of this.quantities) {
      const list = [...units].map(([unit, amount]) => ({ unit, amount }))
      out[id] = list.length === 1 ? list[0] : list
    }
    for (const column of this.columns) {
      const ratio = column.field.aggregate === 'ratio' ? column.field.ratio : undefined
      if (!ratio) continue
      const ofId = this.firstHeld(ratio.of)
      if (ratio.per === undefined) {
        if (out[ofId] !== undefined) out[column.id] = out[ofId]
        continue
      }
      const of = this.sumOf(ofId)
      const per = this.sumOf(this.firstHeld(ratio.per))
      if (of && per) out[column.id] = of / per
    }
    return out
  }
  /** The column of a ratio's end to read: the first holding a sum, or the last to say there is none. */
  private firstHeld(columns: string | readonly string[]): string {
    if (typeof columns === 'string') return columns
    return (
      columns.find((id) => this.quantities.has(id) || this.numbers.has(id)) ??
      (columns.at(-1) as string)
    )
  }
  /** A column's sum as one number; null over several units, or with nothing to read. */
  private sumOf(columnId: string): number | null {
    const units = this.quantities.get(columnId)
    if (units) return units.size === 1 ? ([...units.values()][0] as number) : null
    return this.numbers.get(columnId) ?? null
  }
}

interface Entry<T> {
  item: T
  row: GridRow
  /** The rows under it. */
  children: readonly GridRow[]
  /** Document position: the line order where the view's sort ties. */
  order: number
  /** The leaf group it is in; null when the view's filter hides it. */
  leaf: Group<T> | null
}

interface Group<T> {
  key: string
  /** The path of keys, as on header and footer rows. */
  groupKey: string
  level: number
  label: string
  parent: Group<T> | null
  children: Map<string, Group<T>>
  /** Child keys in order; null when they need ordering again. */
  order: string[] | null
  /** Leaf groups: the lines, in order. */
  lines: Entry<T>[]
  /** The lines need sorting again (an entry came in or its sort values changed). */
  unsorted: boolean
  /** An entry left. */
  removed: boolean
  totals: Totals
  /** Totals and rows need rebuilding. */
  dirty: boolean
  header: GridRow | null
  footer: GridRow | null
  collapsed: boolean
  /** The rows of a leaf group's lines and their children; null when they changed. */
  segment: GridRow[] | null
  /** The document position of its first line (`first-seen` order). */
  first: number
}

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** What the last `update` did, for tests and the harness. */
export interface RowModelStats {
  mode: 'full' | 'incremental' | 'unchanged'
  /** Items changed or added. */
  changed: number
  /** Groups whose lines or totals were rebuilt. */
  groupsRebuilt: number
}

export class RowModel<T extends object> {
  private entries: Entry<T>[] = []
  private root: Group<T>
  private items: RowItems<T> | null = null
  private collapsed: ReadonlySet<string> = new Set()
  private notes: readonly GridRow[] = []
  private rows: GridRow[] = []
  private grand: GridRow | null = null
  private readonly totalled: readonly GridColumn[]
  private readonly depth: number
  private readonly cache = new WeakMap<T, { row: GridRow; children: readonly GridRow[] }>()
  /** Rows of lines that show a subtotal of others (`summary`): never in totals. */
  private readonly summaries = new WeakSet<GridRow>()
  stats: RowModelStats = { mode: 'full', changed: 0, groupsRebuilt: 0 }

  constructor(private readonly options: RowModelOptions<T>) {
    this.totalled = options.columns.filter((c) => c.field.aggregate !== 'none')
    this.depth = options.groupBy?.length ?? 0
    this.root = this.group('', '', -1, '', null)
  }

  /** The rows for `items`, reusing what the last update built wherever the items did not change. */
  update(
    items: RowItems<T>,
    collapsed: ReadonlySet<string> = this.collapsed,
    notes: readonly GridRow[] = this.notes,
  ): readonly GridRow[] {
    const collapseChanged = collapsed !== this.collapsed
    const notesChanged = notes !== this.notes
    this.collapsed = collapsed
    this.notes = notes
    if (items === this.items && !collapseChanged && !notesChanged) {
      this.stats = { mode: 'unchanged', changed: 0, groupsRebuilt: 0 }
      return this.rows
    }
    const changes =
      this.items && items !== this.items ? diff(this.items, items, this.options.id) : null
    if (items === this.items) this.stats = { mode: 'unchanged', changed: 0, groupsRebuilt: 0 }
    else if (!changes) this.rebuild(items)
    else {
      for (const position of changes.changed) this.change(position, at(items, position) as T)
      const length = itemCount(items)
      for (let i = changes.appendedFrom; i < length; i++) this.add(at(items, i) as T, i)
      this.stats = {
        mode: 'incremental',
        changed: changes.changed.length + length - changes.appendedFrom,
        groupsRebuilt: 0,
      }
    }
    this.items = items
    if (collapseChanged) this.applyCollapsed(this.root)
    if (this.root.dirty) this.grand = null
    this.stats.groupsRebuilt = this.settle(this.root)
    this.flatten()
    return this.rows
  }

  private group(
    key: string,
    groupKey: string,
    level: number,
    label: string,
    parent: Group<T> | null,
  ): Group<T> {
    return {
      key,
      groupKey,
      level,
      label,
      parent,
      children: new Map(),
      order: null,
      lines: [],
      unsorted: false,
      removed: false,
      totals: new Totals(this.totalled),
      dirty: false,
      header: null,
      footer: null,
      collapsed: groupKey !== '' && this.collapsed.has(groupKey),
      segment: null,
      first: Number.POSITIVE_INFINITY,
    }
  }

  private rebuild(items: RowItems<T>) {
    this.entries = []
    this.root = this.group('', '', -1, '', null)
    const length = itemCount(items)
    for (let i = 0; i < length; i++) this.add(at(items, i) as T, i)
    this.stats = { mode: 'full', changed: length, groupsRebuilt: 0 }
  }

  private lineRows(item: T): { row: GridRow; children: readonly GridRow[] } {
    const kept = this.cache.get(item)
    if (kept) return kept
    const id = this.options.id(item)
    const values = this.options.values(item)
    const depth = this.depth + (this.options.indent?.(item) ?? 0)
    const marks = this.options.marks?.(item, values)
    const row: GridRow = {
      id,
      kind: 'line',
      depth,
      values,
      ...(this.options.muted?.(item) ? { muted: true } : {}),
      ...(marks ? { marks } : {}),
    }
    const children = (this.options.children?.(item, values) ?? []).map(
      (child, i): GridRow => ({
        id: `${id}/${child.kind}:${i}`,
        kind: child.kind,
        depth: depth + 1 + (child.indent ?? 0),
        label: child.label,
        values: child.values ?? {},
      }),
    )
    if (this.options.summary?.(item)) this.summaries.add(row)
    const out = { row, children }
    this.cache.set(item, out)
    return out
  }

  /** The leaf group of a line's values, created on the way; null when the filter hides it. */
  private leafOf(values: Values): Group<T> | null {
    if (this.options.filter && !this.options.filter(values)) return null
    let node = this.root
    const levels = this.options.groupBy ?? []
    for (let level = 0; level < levels.length; level++) {
      const key = levels[level].key(values)
      let child = node.children.get(key)
      if (!child) {
        child = this.group(key, `${node.groupKey}/${key}`, level, levels[level].label(key), node)
        node.children.set(key, child)
      }
      node = child
    }
    return node
  }

  private touch(group: Group<T>) {
    group.segment = null
    group.dirty = true
    for (let g = group.parent; g && !g.dirty; g = g.parent) g.dirty = true
  }

  private add(item: T, order: number) {
    const { row, children } = this.lineRows(item)
    const leaf = this.leafOf(row.values)
    const entry: Entry<T> = { item, row, children, order, leaf }
    this.entries[order] = entry
    if (!leaf) return
    const last = leaf.lines[leaf.lines.length - 1]
    // Appended in document order: in place unless the view sorts.
    if (this.options.compare || (last && last.order > order)) leaf.unsorted = true
    leaf.lines.push(entry)
    this.touch(leaf)
  }

  private change(position: number, item: T) {
    const entry = this.entries[position]
    const before = entry.row
    const { row, children } = this.lineRows(item)
    const leaf = this.leafOf(row.values)
    entry.item = item
    entry.row = row
    entry.children = children
    if (entry.leaf && entry.leaf !== leaf) {
      entry.leaf.removed = true
      this.touch(entry.leaf)
    }
    if (leaf) {
      if (entry.leaf !== leaf) {
        leaf.lines.push(entry)
        leaf.unsorted = true
      } else if (this.options.compare && this.options.compare(before.values, row.values) !== 0)
        leaf.unsorted = true
      this.touch(leaf)
    }
    entry.leaf = leaf
  }

  private applyCollapsed(group: Group<T>) {
    for (const child of group.children.values()) {
      const collapsed = this.collapsed.has(child.groupKey)
      if (collapsed !== child.collapsed) {
        child.collapsed = collapsed
        child.header = null
      }
      this.applyCollapsed(child)
    }
  }

  /** Rebuilds the dirty groups' lines, totals and rows; drops empty ones. Returns how many. */
  private settle(group: Group<T>): number {
    if (!group.dirty) return 0
    let rebuilt = 1
    group.dirty = false
    group.totals = new Totals(this.totalled)
    group.first = Number.POSITIVE_INFINITY
    if (group.children.size > 0 || group.level + 1 < this.depth) {
      for (const [key, child] of group.children) {
        rebuilt += this.settle(child)
        if (child.children.size === 0 && child.lines.length === 0) group.children.delete(key)
        else {
          group.totals.merge(child.totals)
          group.first = Math.min(group.first, child.first)
        }
      }
      // A child came or went, or its first line moved: order the children again.
      group.order = null
    } else {
      if (group.removed) group.lines = group.lines.filter((entry) => entry.leaf === group)
      if (group.unsorted) {
        const compare = this.options.compare
        group.lines.sort((a, b) => compare?.(a.row.values, b.row.values) || a.order - b.order)
      }
      group.removed = false
      group.unsorted = false
      for (const entry of group.lines) {
        if (!this.summaries.has(entry.row)) group.totals.add(entry.row.values)
        if (entry.order < group.first) group.first = entry.order
      }
      group.segment = null
    }
    group.header = null
    group.footer = null
    return rebuilt
  }

  private orderOf(group: Group<T>): string[] {
    if (group.order) return group.order
    const order = (this.options.groupBy ?? [])[group.level + 1]?.order ?? 'key'
    const keys = [...group.children.keys()]
    if (order === 'key') keys.sort(byKey)
    else if (order === 'first-seen') {
      const first = (key: string) => (group.children.get(key) as Group<T>).first
      keys.sort((a, b) => first(a) - first(b))
    } else keys.sort(order)
    group.order = keys
    return keys
  }

  private flatten() {
    const rows: GridRow[] = []
    const levels = this.options.groupBy ?? []
    const emit = (group: Group<T>, hidden: boolean) => {
      if (group.level + 1 >= this.depth && group.children.size === 0) {
        if (hidden) return
        if (!group.segment) {
          const segment: GridRow[] = []
          for (const entry of group.lines) {
            segment.push(entry.row)
            for (const child of entry.children) segment.push(child)
          }
          group.segment = segment
        }
        for (const row of group.segment) rows.push(row)
        return
      }
      for (const key of this.orderOf(group)) {
        const child = group.children.get(key) as Group<T>
        if (!hidden) {
          if (!child.header || !child.footer) {
            const values = child.totals.values()
            // The header shows the subtotals too (visible when the group is collapsed).
            child.header = {
              id: `group:${child.groupKey}`,
              kind: 'group-header',
              depth: child.level,
              label: child.label,
              groupKey: child.groupKey,
              expanded: !child.collapsed,
              values,
            }
            child.footer = {
              id: `total:${child.groupKey}`,
              kind: 'group-footer',
              depth: child.level,
              label: `${child.label} total`,
              groupKey: child.groupKey,
              values,
            }
          }
          rows.push(child.header)
        }
        emit(child, hidden || child.collapsed)
        const level = levels[child.level]
        const lone = level?.loneTotal === false && child.lines.length === 1
        const footers = this.options.groupFooters !== false
        if (!hidden && footers && level?.totals !== false && !lone)
          rows.push(child.footer as GridRow)
      }
    }
    emit(this.root, false)
    for (const note of this.notes) rows.push(note)
    if (this.options.grandTotal) {
      this.grand ??= {
        id: GRAND_TOTAL_ROW_ID,
        kind: 'grand-total',
        depth: 0,
        label: 'Total',
        values: this.root.totals.values(),
      }
      rows.push(this.grand)
    }
    if (this.options.placeholder) rows.push(PLACEHOLDER_ROW)
    this.rows = rows
  }
}

const PLACEHOLDER_ROW: GridRow = {
  id: PLACEHOLDER_ROW_ID,
  kind: 'placeholder',
  depth: 0,
  label: 'Type to add a line',
  values: {},
}

const isKeyed = <T extends object>(items: RowItems<T>): items is KeyedList<T & KeyedRecord> =>
  !Array.isArray(items)

function itemCount<T extends object>(items: RowItems<T>): number {
  return isKeyed(items) ? listLength(items) : items.length
}

function at<T extends object>(items: RowItems<T>, i: number): T | undefined {
  return isKeyed(items) ? listAt(items, i) : items[i]
}

/**
 * The positions that changed from `before` to `after` and where appended items start, when `after`
 * keeps every item of `before` in place; null otherwise (a full rebuild).
 */
function diff<T extends object>(
  before: RowItems<T>,
  after: RowItems<T>,
  id: (item: T) => string,
): { changed: number[]; appendedFrom: number } | null {
  if (isKeyed(before) && isKeyed(after)) return listChanges(before, after)
  if (isKeyed(before) || isKeyed(after)) return null
  if (after.length < before.length) return null
  const changed: number[] = []
  for (let i = 0; i < before.length; i++) {
    if (before[i] === after[i]) continue
    if (id(before[i]) !== id(after[i])) return null
    changed.push(i)
  }
  return { changed, appendedFrom: before.length }
}

/** The rows of `input` in one go (a new model each time; hosts keep a `RowModel` instead). */
export function buildRowModel<T extends object>(input: RowModelInput<T>): GridRow[] {
  return [...new RowModel<T>(input).update(input.items, input.collapsed ?? new Set(), input.notes)]
}

/**
 * Enter past the last line: the placeholder's index when no line lies between row `from` and the
 * placeholder (the footers and the grand total are skipped), else null.
 */
export function placeholderAfter(rows: readonly GridRow[], from: number): number | null {
  for (let i = from + 1; i < rows.length; i++) {
    const kind = rows[i].kind
    if (kind === 'placeholder') return i
    if (kind === 'line') return null
  }
  return null
}
