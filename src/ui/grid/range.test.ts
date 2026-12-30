import { describe, expect, it } from 'vitest'
import {
  buildGridIndex,
  endpointAt,
  fillPairs,
  fillPreview,
  isSingleCell,
  moveRange,
  rangeBounds,
  rangeCells,
  rangeContains,
  remapRange,
  selectAll,
  singleRange,
} from './range'
import type { CellRange } from './types'

const index = buildGridIndex(['r0', 'r1', 'r2', 'r3', 'r4'], ['a', 'b', 'c'])
const at = (r: number, c: number) =>
  endpointAt(index, r, c) as NonNullable<ReturnType<typeof endpointAt>>
const range = (r0: number, c0: number, r1: number, c1: number): CellRange => ({
  anchor: at(r0, c0),
  focus: at(r1, c1),
})
const move = (from: CellRange, key: Parameters<typeof moveRange>[1], shift = false, mod = false) =>
  moveRange(from, key, { shift, mod, pageRows: 2 }, index)

describe('grid ranges', () => {
  it('bounds a range whichever way it was dragged', () => {
    expect(rangeBounds(range(3, 2, 1, 0))).toEqual({ top: 1, bottom: 3, left: 0, right: 2 })
    expect(rangeContains(range(3, 2, 1, 0), 2, 1)).toBe(true)
    expect(rangeContains(range(3, 2, 1, 0), 4, 1)).toBe(false)
    expect(isSingleCell(range(1, 1, 1, 1))).toBe(true)
  })

  it('lists the cells row by row', () => {
    expect([...rangeCells(range(0, 1, 1, 2), index)]).toEqual([
      { rowId: 'r0', columnId: 'b' },
      { rowId: 'r0', columnId: 'c' },
      { rowId: 'r1', columnId: 'b' },
      { rowId: 'r1', columnId: 'c' },
    ])
  })

  it('keeps a selection on its ids when rows move, clips to a surviving end, clears when both go', () => {
    const selected = range(1, 0, 3, 2)
    const sorted = buildGridIndex(['r3', 'r2', 'r1', 'r0', 'r4'], ['a', 'b', 'c'])
    expect(remapRange(selected, sorted)).toEqual({
      anchor: { rowId: 'r1', columnId: 'a', rowIndex: 2, colIndex: 0 },
      focus: { rowId: 'r3', columnId: 'c', rowIndex: 0, colIndex: 2 },
    })
    const without3 = buildGridIndex(['r0', 'r1', 'r2', 'r4'], ['a', 'b', 'c'])
    const clipped = remapRange(selected, without3)
    expect(clipped?.anchor).toEqual(clipped?.focus)
    expect(clipped?.anchor.rowId).toBe('r1')
    expect(remapRange(selected, buildGridIndex(['r9'], ['a', 'b', 'c']))).toBeNull()
    expect(remapRange(selected, index)).toBe(selected)
  })

  it('resolves an end with no id yet from its index (rows a paste added)', () => {
    const pending: CellRange = {
      anchor: at(4, 0),
      focus: { rowId: '', columnId: 'c', rowIndex: 6, colIndex: 2 },
    }
    const grown = buildGridIndex(['r0', 'r1', 'r2', 'r3', 'r4', 'n1', 'n2'], ['a', 'b', 'c'])
    expect(remapRange(pending, grown)?.focus).toEqual({
      rowId: 'n2',
      columnId: 'c',
      rowIndex: 6,
      colIndex: 2,
    })
  })

  it('moves with arrows, to the edge with ⌘, and extends with Shift from the anchor', () => {
    const one = singleRange(at(2, 1))
    expect(move(one, 'ArrowDown').anchor.rowIndex).toBe(3)
    expect(move(one, 'ArrowDown', false, true).anchor.rowIndex).toBe(4)
    expect(move(singleRange(at(0, 0)), 'ArrowUp').anchor.rowIndex).toBe(0)
    const extended = move(move(one, 'ArrowRight', true), 'ArrowDown', true)
    expect(rangeBounds(extended)).toEqual({ top: 2, bottom: 3, left: 1, right: 2 })
    expect(extended.anchor).toEqual(at(2, 1))
  })

  it('wraps Tab across rows and moves Enter down, both reversed by Shift', () => {
    expect(move(singleRange(at(1, 2)), 'Tab').anchor).toEqual(at(2, 0))
    expect(move(singleRange(at(1, 0)), 'Tab', true).anchor).toEqual(at(0, 2))
    expect(move(singleRange(at(1, 1)), 'Enter').anchor).toEqual(at(2, 1))
    expect(move(singleRange(at(1, 1)), 'Enter', true).anchor).toEqual(at(0, 1))
  })

  it('goes Home and End in the row, to the corners with ⌘, and by pages', () => {
    expect(move(singleRange(at(2, 1)), 'Home').anchor).toEqual(at(2, 0))
    expect(move(singleRange(at(2, 1)), 'End', false, true).anchor).toEqual(at(4, 2))
    expect(move(singleRange(at(2, 1)), 'PageDown').anchor).toEqual(at(4, 1))
    expect(move(singleRange(at(1, 1)), 'PageUp').anchor).toEqual(at(0, 1))
  })

  it('selects everything for ⌘A', () => {
    expect(rangeBounds(selectAll(index) as CellRange)).toEqual({
      top: 0,
      bottom: 4,
      left: 0,
      right: 2,
    })
    expect(selectAll(buildGridIndex([], ['a']))).toBeNull()
  })

  it('previews a fill along its axis only, either way, never past the grid', () => {
    const source = range(1, 1, 2, 1)
    expect(
      rangeBounds(
        fillPreview(source, 'vertical', { rowIndex: 9, colIndex: 2 }, index) as CellRange,
      ),
    ).toEqual({
      top: 1,
      bottom: 4,
      left: 1,
      right: 1,
    })
    expect(
      rangeBounds(fillPreview(source, 'vertical', { rowIndex: 0, colIndex: 1 }, index) as CellRange)
        .top,
    ).toBe(0)
    expect(
      rangeBounds(
        fillPreview(source, 'horizontal', { rowIndex: 4, colIndex: 2 }, index) as CellRange,
      ),
    ).toEqual({
      top: 1,
      bottom: 2,
      left: 1,
      right: 2,
    })
  })

  it('tiles a multi-cell source as a pattern, in both directions', () => {
    const source = { top: 2, bottom: 3, left: 0, right: 0 }
    const pairs = [...fillPairs(source, { top: 0, bottom: 6, left: 0, right: 0 })]
    expect(pairs.map((p) => [p.row, p.sourceRow])).toEqual([
      [0, 2],
      [1, 3],
      [4, 2],
      [5, 3],
      [6, 2],
    ])
  })
})
