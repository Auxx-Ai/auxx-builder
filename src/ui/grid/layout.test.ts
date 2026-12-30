import { describe, expect, it } from 'vitest'
import {
  cappedFrozenWidths,
  columnAtViewportX,
  columnBandSpans,
  columnAtX,
  columnHeaderHeight,
  columnSpan,
  columnWindow,
  gridHeaderHeight,
  groupStops,
  layoutColumnChoices,
  pageRowCount,
  pinnedGroupHeader,
  revealColumn,
  revealRow,
  rowAtViewportY,
  rowsHoldHeight,
  visibleColumns,
  rowSpan,
  toggleLayoutColumn,
} from './layout'
import { GRID_ROW_HEIGHTS } from './row-style'

describe('grid row geometry', () => {
  it('finds the row under a point, below a header as tall as a row, for every row height', () => {
    for (const h of GRID_ROW_HEIGHTS) {
      expect(rowAtViewportY(h, 0, h, h), `${h}px`).toBe(0)
      expect(rowAtViewportY(2 * h - 1, 0, h, h), `${h}px`).toBe(0)
      expect(rowAtViewportY(2 * h, 0, h, h), `${h}px`).toBe(1)
      expect(rowAtViewportY(h, 10.5 * h, h, h), `${h}px`).toBe(10)
      expect(rowAtViewportY(h + h / 2, 10.5 * h, h, h), `${h}px`).toBe(11)
      expect(rowAtViewportY(h / 2, 0, h, h), `${h}px`).toBe(-1)
    }
  })

  it('pages a viewport less two rows for every row height', () => {
    for (const h of GRID_ROW_HEIGHTS) {
      expect(pageRowCount(20 * h, h), `${h}px`).toBe(18)
      expect(pageRowCount(20 * h + h - 1, h), `${h}px`).toBe(18)
      expect(pageRowCount(h, h), `${h}px`).toBe(1)
      expect(pageRowCount(0, h), `${h}px`).toBe(1)
    }
  })

  it('places a range and the editor by row for every row height', () => {
    for (const h of GRID_ROW_HEIGHTS) {
      expect(rowSpan(0, 0, h), `${h}px`).toEqual({ top: 0, height: h })
      expect(rowSpan(5, 5, h), `${h}px`).toEqual({ top: 5 * h, height: h })
      expect(rowSpan(3, 7, h), `${h}px`).toEqual({ top: 3 * h, height: 5 * h })
    }
  })

  it('scrolls a row into view, whole, for every row height', () => {
    for (const h of GRID_ROW_HEIGHTS) {
      const viewport = 11 * h // the header and ten rows
      expect(revealRow(4, 0, viewport, h, h), `${h}px`).toBe(0)
      expect(revealRow(10, 0, viewport, h, h), `${h}px`).toBe(h)
      expect(revealRow(2, 5 * h, viewport, h, h), `${h}px`).toBe(2 * h)
      expect(revealRow(30, 0, viewport, h, h), `${h}px`).toBe(21 * h)
    }
  })
})

// Ten columns of 100 px.
const offsets = Array.from({ length: 11 }, (_, i) => i * 100)

describe('grid column layout', () => {
  it('finds the column at a point', () => {
    expect(columnAtX(offsets, 0)).toBe(0)
    expect(columnAtX(offsets, 99)).toBe(0)
    expect(columnAtX(offsets, 100)).toBe(1)
    expect(columnAtX(offsets, 5000)).toBe(9)
    expect(columnAtX([0], 10)).toBe(0)
  })

  it('renders the columns in view and a few beyond, after the frozen ones', () => {
    expect(columnWindow(offsets, 0, 250, 0, 1)).toEqual({ start: 0, end: 3 })
    expect(columnWindow(offsets, 420, 250, 0, 1)).toEqual({ start: 3, end: 7 })
    // Two frozen columns cover 200 px of the view: unfrozen columns show from 200 + scroll.
    expect(columnWindow(offsets, 300, 400, 2, 0)).toEqual({ start: 5, end: 7 })
    expect(columnWindow(offsets, 0, 400, 10, 0)).toEqual({ start: 10, end: 9 })
  })

  it('reads a frozen column under the pointer without the scroll', () => {
    expect(columnAtViewportX(offsets, 150, 500, 2)).toBe(1)
    expect(columnAtViewportX(offsets, 250, 500, 2)).toBe(7)
    expect(columnAtViewportX(offsets, 250, 500, 0)).toBe(7)
  })

  it('places ranges: frozen ones move with the scroll, others are cut at the frozen edge', () => {
    expect(columnSpan(offsets, 3, 4, 0, 0)).toEqual({ left: 300, width: 200 })
    expect(columnSpan(offsets, 0, 0, 500, 2)).toEqual({ left: 500, width: 100 })
    // Column 3 (300–400) under the frozen edge at 200 + 150 = 350.
    expect(columnSpan(offsets, 3, 3, 150, 2)).toEqual({ left: 350, width: 50 })
    expect(columnSpan(offsets, 3, 3, 400, 2)).toBeNull()
    // From a frozen column into a scrolled-away one: up to the frozen edge.
    expect(columnSpan(offsets, 1, 3, 400, 2)).toEqual({ left: 500, width: 100 })
    expect(columnSpan(offsets, 1, 6, 100, 2)).toEqual({ left: 200, width: 500 })
  })

  it('moves spans past a row action gutter and cuts them under it (rowAction)', () => {
    expect(columnSpan(offsets, 3, 4, 0, 0, 26)).toEqual({ left: 326, width: 200 })
    // No frozen column: column 1 (100–200) slides under the gutter's edge at 26 + 150.
    expect(columnSpan(offsets, 1, 1, 150, 0, 26)).toEqual({ left: 176, width: 50 })
    expect(columnSpan(offsets, 0, 0, 150, 0, 26)).toBeNull()
    // Frozen columns sit after the gutter; the others are cut at their edge.
    expect(columnSpan(offsets, 0, 0, 500, 2, 26)).toEqual({ left: 526, width: 100 })
    expect(columnSpan(offsets, 3, 3, 150, 2, 26)).toEqual({ left: 376, width: 50 })
  })

  it('scrolls an unfrozen column clear of the frozen ones', () => {
    expect(revealColumn(offsets, 1, 300, 400, 2)).toBe(300)
    expect(revealColumn(offsets, 3, 300, 400, 2)).toBe(100)
    expect(revealColumn(offsets, 9, 0, 400, 2)).toBe(600)
    expect(revealColumn(offsets, 4, 0, 800, 0)).toBe(0)
  })
})

describe('sticky group headers (TE-1)', () => {
  const kinds = [
    'group-header',
    'line',
    'line',
    'group-footer',
    'group-header',
    'line',
    'group-footer',
    'grand-total',
  ].map((kind) => ({ kind }))
  const stops = groupStops(kinds)

  it('stops at group headers and the grand total', () => {
    expect(stops).toEqual([0, 4, 7])
  })

  it('pins the last group header at or before the first row in view, until the next stop', () => {
    expect(pinnedGroupHeader(kinds, stops, 0)).toEqual({ index: 0, end: 4 })
    expect(pinnedGroupHeader(kinds, stops, 3)).toEqual({ index: 0, end: 4 })
    expect(pinnedGroupHeader(kinds, stops, 5)).toEqual({ index: 4, end: 7 })
  })

  it('pins nothing before the first header or from the grand total on', () => {
    const lead = [{ kind: 'line' }, ...kinds]
    expect(pinnedGroupHeader(lead, groupStops(lead), 0)).toBeNull()
    expect(pinnedGroupHeader(kinds, stops, 7)).toBeNull()
    expect(pinnedGroupHeader([], [], 0)).toBeNull()
  })

  it('reveals a row scrolled up into view under the pinned header', () => {
    // Row 10 at 280 px, rows of 28: the view stops one row higher, under the pinned header.
    expect(revealRow(10, 600, 400, 28, 28, 1)).toBe(252)
    expect(revealRow(10, 600, 400, 28, 28)).toBe(280)
    expect(revealRow(0, 600, 400, 28, 28, 1)).toBe(0)
  })
})

describe('Columns picker over a personal layout (GridToolbar, TE-1)', () => {
  const base = [
    { id: 'a', header: 'A' },
    { id: 'b', header: 'B' },
    { id: 'c', header: 'C' },
  ]
  const extra = [{ id: 'x', header: 'X' }]

  it('lists the host’s columns and its extra ones with whether they are drawn', () => {
    expect(layoutColumnChoices(base, { hidden: ['b'], shown: ['x'] }, { extra })).toEqual([
      { id: 'a', header: 'A', visible: true },
      { id: 'b', header: 'B', visible: false },
      { id: 'c', header: 'C', visible: true },
      { id: 'x', header: 'X', visible: true },
    ])
    expect(
      layoutColumnChoices(base, {}, { pick: (column) => column.id !== 'a' }).map((c) => c.id),
    ).toEqual(['b', 'c'])
  })

  it('hides and shows a column as the header menu does, frozen count and all', () => {
    const hidden = toggleLayoutColumn({ frozen: 2 }, 'a', false, base)
    expect(hidden).toEqual({ hidden: ['a'], frozen: 1 })
    expect(toggleLayoutColumn(hidden, 'a', true, base)).toEqual({ frozen: 1 })
    expect(toggleLayoutColumn({}, 'x', true, base)).toEqual({ shown: ['x'] })
  })
})

describe('a pinned last column', () => {
  const offsets = [0, 100, 200, 300, 400, 500]
  it('always renders, once', () => {
    expect(visibleColumns(5, 1, { start: 1, end: 2 }, true)).toEqual([0, 1, 2, 4])
    expect(visibleColumns(5, 1, { start: 1, end: 4 }, true)).toEqual([0, 1, 2, 3, 4])
    expect(visibleColumns(5, 1, { start: 1, end: 2 })).toEqual([0, 1, 2])
  })
  it('takes a click over it while it is held at the edge', () => {
    const pinned = { width: 100, viewport: 300 }
    expect(columnAtViewportX(offsets, 250, 0, 0, pinned)).toBe(4)
    expect(columnAtViewportX(offsets, 150, 0, 0, pinned)).toBe(1)
  })
  it('reads by position when every column fits', () => {
    expect(columnAtViewportX(offsets, 250, 0, 0, { width: 100, viewport: 800 })).toBe(2)
  })
})

describe('columnBandSpans', () => {
  const a = { id: 'a', label: 'A' }
  const b = { id: 'b', label: 'B' }
  it('joins side by side columns of a band, and a column with none breaks a run', () => {
    const spans = columnBandSpans([{ band: a }, { band: a }, {}, { band: a }, { band: b }])
    expect(spans.map(({ band, start, end }) => [band.id, start, end])).toEqual([
      ['a', 0, 1],
      ['a', 3, 3],
      ['b', 4, 4],
    ])
  })
  it('breaks at the frozen edge and before a pinned last column', () => {
    const spans = columnBandSpans([{ band: a }, { band: a }, { band: a }, { band: a }], 1, true)
    expect(spans.map(({ start, end, stuck }) => [start, end, stuck])).toEqual([
      [0, 0, 'start'],
      [1, 2, undefined],
      [3, 3, 'end'],
    ])
  })
})

describe('rowsHoldHeight', () => {
  it('adds what rows too few to scroll lack', () => {
    expect(rowsHoldHeight(81, 538, 200)).toBe(419)
  })

  it('adds nothing where the rows scroll that far', () => {
    expect(rowsHoldHeight(81, 538, 2000)).toBe(0)
  })
})

describe('columnHeaderHeight', () => {
  it('keeps a one-row header, and adds a second line where a column has a sub-header', () => {
    expect(columnHeaderHeight([{}, { subHeader: undefined }], 28)).toBe(28)
    expect(columnHeaderHeight([{}, { subHeader: '▦ by Mix' }], 28)).toBe(40)
    expect(columnHeaderHeight([{ subHeader: '' }], 32)).toBe(32)
  })
})

describe('gridHeaderHeight', () => {
  it('adds the band row to the column header, and is 0 when the host draws its own header', () => {
    const band = { id: 'b', label: 'B' }
    expect(gridHeaderHeight([{}, { band }], 28, false)).toBe(56)
    expect(gridHeaderHeight([{ band, subHeader: 'mm' }], 28, false)).toBe(68)
    expect(gridHeaderHeight([{ band, subHeader: 'mm' }], 28, true)).toBe(0)
  })

  it('hits the clicked row with no header of its own (R8-1: a schedule row selected the one above)', () => {
    const h = 28
    const header = gridHeaderHeight([{}], h, true)
    // A click inside the third row (index 2) of a grid whose own header is not drawn.
    expect(rowAtViewportY(2 * h + h / 2, 0, h, header)).toBe(2)
    expect(rowAtViewportY(1, 0, h, header)).toBe(0)
  })
})

describe('cappedFrozenWidths', () => {
  it('takes the room from the widest frozen columns, and leaves the scrolling ones', () => {
    expect(cappedFrozenWidths([96, 380, 130], 2, 200)).toEqual([96, 104, 130])
    expect(cappedFrozenWidths([380, 130], 1, 170)).toEqual([170, 130])
    expect(cappedFrozenWidths([96, 60, 130], 2, 200)).toEqual([96, 60, 130])
  })

  it('keeps a readable width where the columns are too many for the room', () => {
    expect(cappedFrozenWidths([200, 200, 200, 90], 3, 100)).toEqual([64, 64, 64, 90])
  })
})
