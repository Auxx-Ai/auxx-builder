/**
 * Range math of the grid, ported from auxxai's `dynamic-table/utils/range.ts` with the remap,
 * keyboard moves and fill preview pulled out of their hooks as pure functions. Rows and columns are
 * the ones shown, in order; every function works in index space and carries ids along.
 */
import type { CellAddress, CellRange, RangeEndpoint } from './types'

/** Inclusive bounds of a range in (row, column) index space. */
export interface RangeBounds {
  top: number
  bottom: number
  left: number
  right: number
}

export function rangeBounds(range: CellRange): RangeBounds {
  return {
    top: Math.min(range.anchor.rowIndex, range.focus.rowIndex),
    bottom: Math.max(range.anchor.rowIndex, range.focus.rowIndex),
    left: Math.min(range.anchor.colIndex, range.focus.colIndex),
    right: Math.max(range.anchor.colIndex, range.focus.colIndex),
  }
}

export function rangeContains(range: CellRange, rowIndex: number, colIndex: number): boolean {
  const b = rangeBounds(range)
  return rowIndex >= b.top && rowIndex <= b.bottom && colIndex >= b.left && colIndex <= b.right
}

export function isSingleCell(range: CellRange | null): boolean {
  if (!range) return false
  return range.anchor.rowId === range.focus.rowId && range.anchor.columnId === range.focus.columnId
}

export function singleRange(endpoint: RangeEndpoint): CellRange {
  return { anchor: endpoint, focus: endpoint }
}

export function rangeShape(range: CellRange): { rows: number; cols: number } {
  const b = rangeBounds(range)
  return { rows: b.bottom - b.top + 1, cols: b.right - b.left + 1 }
}

/** The ids and index maps of the rows and columns shown. */
export interface GridIndex {
  rowIds: readonly string[]
  columnIds: readonly string[]
  rowIdToIndex: ReadonlyMap<string, number>
  columnIdToIndex: ReadonlyMap<string, number>
}

/**
 * The index of the rows and columns shown. The id maps are built on first use: after an edit that
 * moved no row, the selection finds its rows at their old indexes (`remapRange`) and never asks.
 */
export function buildGridIndex(rowIds: readonly string[], columnIds: readonly string[]): GridIndex {
  let rows: Map<string, number> | null = null
  let columns: Map<string, number> | null = null
  return {
    rowIds,
    columnIds,
    get rowIdToIndex() {
      rows ??= new Map(rowIds.map((id, i) => [id, i]))
      return rows
    },
    get columnIdToIndex() {
      columns ??= new Map(columnIds.map((id, i) => [id, i]))
      return columns
    },
  }
}

/** The endpoint at (row, column), clamped into the grid; null for an empty grid. */
export function endpointAt(
  index: GridIndex,
  rowIndex: number,
  colIndex: number,
): RangeEndpoint | null {
  if (index.rowIds.length === 0 || index.columnIds.length === 0) return null
  const r = Math.max(0, Math.min(index.rowIds.length - 1, rowIndex))
  const c = Math.max(0, Math.min(index.columnIds.length - 1, colIndex))
  return { rowId: index.rowIds[r], columnId: index.columnIds[c], rowIndex: r, colIndex: c }
}

export function rangeFromBounds(index: GridIndex, b: RangeBounds): CellRange | null {
  const anchor = endpointAt(index, b.top, b.left)
  const focus = endpointAt(index, b.bottom, b.right)
  return anchor && focus ? { anchor, focus } : null
}

/** Every cell of a range, row by row. */
export function* rangeCells(range: CellRange, index: GridIndex): Generator<CellAddress> {
  const b = rangeBounds(range)
  for (let r = b.top; r <= b.bottom; r++) {
    const rowId = index.rowIds[r]
    if (rowId === undefined) continue
    for (let c = b.left; c <= b.right; c++) {
      const columnId = index.columnIds[c]
      if (columnId !== undefined) yield { rowId, columnId }
    }
  }
}

/**
 * The range after the rows or columns shown changed: indexes re-derived from ids. An endpoint whose
 * row is gone clips to the other; both gone clears. An endpoint with an empty `rowId` takes the row
 * now at its index (rows a paste added).
 */
export function remapRange(range: CellRange | null, index: GridIndex): CellRange | null {
  if (!range) return null
  const remap = (ep: RangeEndpoint): RangeEndpoint | null => {
    const c =
      index.columnIds[ep.colIndex] === ep.columnId
        ? ep.colIndex
        : index.columnIdToIndex.get(ep.columnId)
    if (c === undefined) return null
    if (ep.rowId === '') return endpointAt(index, ep.rowIndex, c)
    const r =
      index.rowIds[ep.rowIndex] === ep.rowId ? ep.rowIndex : index.rowIdToIndex.get(ep.rowId)
    return r === undefined
      ? null
      : { rowId: ep.rowId, columnId: ep.columnId, rowIndex: r, colIndex: c }
  }
  const a = remap(range.anchor)
  const f = remap(range.focus)
  if (!a && !f) return null
  const survivor = (a ?? f) as RangeEndpoint
  const next = { anchor: a ?? survivor, focus: f ?? survivor }
  const same = (x: RangeEndpoint, y: RangeEndpoint) =>
    x.rowId === y.rowId &&
    x.columnId === y.columnId &&
    x.rowIndex === y.rowIndex &&
    x.colIndex === y.colIndex
  return same(next.anchor, range.anchor) && same(next.focus, range.focus) ? range : next
}

export type MoveKey =
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Tab'
  | 'Enter'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown'

export interface MoveOptions {
  shift: boolean
  mod: boolean
  /** Rows a page moves. */
  pageRows: number
}

/**
 * The range after a navigation key (auxxai's `use-cell-navigation`, plus Home/End and Page Up and
 * Down): arrows move, ⌘-arrows go to the edge, Shift extends from the anchor, Tab and Enter move
 * within a multi-cell range like Excel's and wrap rows, Shift reverses them.
 */
export function moveRange(
  range: CellRange,
  key: MoveKey,
  options: MoveOptions,
  index: GridIndex,
): CellRange {
  const rows = index.rowIds.length
  const cols = index.columnIds.length
  const { shift, mod, pageRows } = options
  // Tab and Enter move the active cell; everything else moves the focus.
  if (key === 'Tab' || key === 'Enter') {
    const at = range.anchor
    let r = at.rowIndex
    let c = at.colIndex
    const back = shift
    if (key === 'Tab') {
      c += back ? -1 : 1
      if (c >= cols) {
        c = 0
        r = Math.min(rows - 1, r + 1)
      } else if (c < 0) {
        c = cols - 1
        r = Math.max(0, r - 1)
      }
    } else r = Math.max(0, Math.min(rows - 1, r + (back ? -1 : 1)))
    const next = endpointAt(index, r, c)
    return next ? singleRange(next) : range
  }
  const from = shift ? range.focus : range.anchor
  let r = from.rowIndex
  let c = from.colIndex
  switch (key) {
    case 'ArrowUp':
      r = mod ? 0 : r - 1
      break
    case 'ArrowDown':
      r = mod ? rows - 1 : r + 1
      break
    case 'ArrowLeft':
      c = mod ? 0 : c - 1
      break
    case 'ArrowRight':
      c = mod ? cols - 1 : c + 1
      break
    case 'Home':
      c = 0
      if (mod) r = 0
      break
    case 'End':
      c = cols - 1
      if (mod) r = rows - 1
      break
    case 'PageUp':
      r -= pageRows
      break
    case 'PageDown':
      r += pageRows
      break
  }
  const next = endpointAt(index, r, c)
  if (!next) return range
  return shift ? { anchor: range.anchor, focus: next } : singleRange(next)
}

/** The whole grid, for ⌘A. */
export function selectAll(index: GridIndex): CellRange | null {
  return rangeFromBounds(index, {
    top: 0,
    left: 0,
    bottom: index.rowIds.length - 1,
    right: index.columnIds.length - 1,
  })
}

export type FillAxis = 'vertical' | 'horizontal'

/**
 * The fill handle's preview (auxxai's `use-fill-drag` `computePreview`): the source extended along
 * the locked axis to the cell under the pointer, either way; inside the source it is the source.
 */
export function fillPreview(
  source: CellRange,
  axis: FillAxis,
  target: { rowIndex: number; colIndex: number },
  index: GridIndex,
): CellRange | null {
  const b = { ...rangeBounds(source) }
  if (axis === 'vertical') {
    if (target.rowIndex > b.bottom) b.bottom = Math.min(target.rowIndex, index.rowIds.length - 1)
    else if (target.rowIndex < b.top) b.top = Math.max(target.rowIndex, 0)
  } else if (target.colIndex > b.right) {
    b.right = Math.min(target.colIndex, index.columnIds.length - 1)
  } else if (target.colIndex < b.left) b.left = Math.max(target.colIndex, 0)
  return rangeFromBounds(index, b)
}

/**
 * The cells a fill writes and the source cell each copies: every cell of `preview` outside
 * `source`, tiled from the source (a multi-cell source repeats as a pattern, either direction).
 */
export function* fillPairs(
  source: RangeBounds,
  preview: RangeBounds,
): Generator<{ row: number; col: number; sourceRow: number; sourceCol: number }> {
  const rows = source.bottom - source.top + 1
  const cols = source.right - source.left + 1
  for (let r = preview.top; r <= preview.bottom; r++) {
    for (let c = preview.left; c <= preview.right; c++) {
      if (r >= source.top && r <= source.bottom && c >= source.left && c <= source.right) continue
      yield {
        row: r,
        col: c,
        sourceRow: source.top + ((((r - source.top) % rows) + rows) % rows),
        sourceCol: source.left + ((((c - source.left) % cols) + cols) % cols),
      }
    }
  }
}
