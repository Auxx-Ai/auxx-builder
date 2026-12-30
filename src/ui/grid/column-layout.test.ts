import { describe, expect, it } from 'vitest'
import {
  cleanLayout,
  columnEdgeAtViewportX,
  columnSlotAtViewportX,
  type FitEntry,
  fitColumnWidth,
  fitEntries,
  hasColumnChanges,
  hideColumn,
  MAX_FIT_WIDTH,
  MIN_COLUMN_WIDTH,
  moveColumn,
  parsePersonalLayout,
  resolveColumnLayout,
  showColumn,
  slotViewportX,
  withoutColumnChanges,
} from './layout'
import { parseStoredWidths } from '../lib/stored-widths'
import { loadPersonalLayout } from './personal-layout'

const cols = (...ids: string[]) => ids.map((id) => ({ id }))
const ids = (columns: readonly { id: string }[]) => columns.map((column) => column.id)

describe('resolveColumnLayout', () => {
  it('draws the base as it is without a layout, frozen at the host default', () => {
    const out = resolveColumnLayout(cols('a', 'b', 'c'), undefined, { frozen: 2 })
    expect(ids(out.columns)).toEqual(['a', 'b', 'c'])
    expect(out.frozen).toBe(2)
    expect(out.widths).toEqual({})
  })

  it('orders by the personal order, hides, and adds shown columns the host knows', () => {
    const out = resolveColumnLayout(
      cols('a', 'b', 'c', 'd'),
      { order: ['c', 'a', 'x', 'b', 'd'], hidden: ['d'], shown: ['x', 'gone'] },
      { extra: cols('x', 'y') },
    )
    expect(ids(out.columns)).toEqual(['c', 'a', 'x', 'b'])
  })

  it('places a column the view gains after its neighbour, not at the end', () => {
    // I moved Total first; someone added Hours after Quantity in the view.
    const layout = { order: ['total', 'code', 'description', 'quantity', 'unit'] }
    const view = cols('code', 'description', 'quantity', 'hours', 'unit', 'total')
    expect(ids(resolveColumnLayout(view, layout).columns)).toEqual([
      'total',
      'code',
      'description',
      'quantity',
      'hours',
      'unit',
    ])
    // A column added at the very start of the view stays first.
    const first = cols('new', 'code', 'description', 'quantity', 'unit', 'total')
    expect(ids(resolveColumnLayout(first, layout).columns)[0]).toBe('new')
  })

  it('drops columns the view loses and follows a reorder of the rest', () => {
    const layout = { order: ['b', 'a', 'c', 'd'] }
    // The view lost c and now has d before a.
    expect(ids(resolveColumnLayout(cols('d', 'a', 'b'), layout).columns)).toEqual(['b', 'a', 'd'])
    // Columns my order does not list keep the view's new order relative to each other.
    expect(ids(resolveColumnLayout(cols('e', 'f', 'a'), { order: ['a'] }).columns)).toEqual([
      'e',
      'f',
      'a',
    ])
  })

  it('never hides every column, clamps the frozen count and the widths', () => {
    const out = resolveColumnLayout(cols('a', 'b'), {
      hidden: ['a', 'b'],
      frozen: 5,
      widths: { a: 10, b: 200, gone: 90 },
    })
    expect(ids(out.columns)).toEqual(['a', 'b'])
    expect(out.frozen).toBe(2)
    expect(out.widths).toEqual({ a: MIN_COLUMN_WIDTH, b: 200 })
  })
})

describe('column changes', () => {
  const base = cols('a', 'b', 'c')
  it('marks only a layout that changes what the view draws', () => {
    expect(hasColumnChanges(base, undefined)).toBe(false)
    expect(hasColumnChanges(base, { widths: { a: 90 }, frozen: 0 })).toBe(false)
    expect(hasColumnChanges(base, { order: ['a', 'b', 'c'] })).toBe(false)
    expect(hasColumnChanges(base, { hidden: ['gone'] })).toBe(false)
    expect(hasColumnChanges(base, { order: ['b', 'a', 'c'] })).toBe(true)
    expect(hasColumnChanges(base, { hidden: ['b'] })).toBe(true)
    expect(hasColumnChanges(base, { shown: ['x'] }, cols('x'))).toBe(true)
    expect(hasColumnChanges(base, { shown: ['x'] })).toBe(false)
  })

  it('Reset to view keeps the widths and the frozen count', () => {
    expect(
      withoutColumnChanges({
        order: ['b'],
        hidden: ['a'],
        shown: ['x'],
        widths: { a: 90 },
        frozen: 1,
      }),
    ).toEqual({ widths: { a: 90 }, frozen: 1 })
  })

  it('hides and shows through the hidden and shown sets', () => {
    expect(hideColumn({}, 'a')).toEqual({ hidden: ['a'] })
    expect(hideColumn({ shown: ['x'] }, 'x')).toEqual({})
    expect(showColumn({ hidden: ['a'] }, 'a', ['a', 'b'])).toEqual({})
    expect(showColumn({}, 'x', ['a', 'b'])).toEqual({ shown: ['x'] })
    expect(showColumn({}, 'a', ['a', 'b'])).toEqual({})
  })
})

describe('moveColumn', () => {
  const list = ['a', 'b', 'c', 'd', 'e']
  it('moves to a gap, left or right', () => {
    expect(moveColumn(list, 0, 3, 0)).toEqual({
      order: ['b', 'c', 'a', 'd', 'e'],
      frozen: 0,
      index: 2,
    })
    expect(moveColumn(list, 4, 1, 0)).toEqual({
      order: ['a', 'e', 'b', 'c', 'd'],
      frozen: 0,
      index: 1,
    })
    expect(moveColumn(list, 2, 2, 0).order).toEqual(list)
    expect(moveColumn(list, 2, 3, 0).order).toEqual(list)
  })

  it('freezes a column dropped into the frozen block and unfreezes one dragged out', () => {
    expect(moveColumn(list, 3, 1, 2)).toEqual({
      order: ['a', 'd', 'b', 'c', 'e'],
      frozen: 3,
      index: 1,
    })
    expect(moveColumn(list, 0, 4, 2)).toEqual({
      order: ['b', 'c', 'd', 'a', 'e'],
      frozen: 1,
      index: 3,
    })
    // At the edge a column stays on the side it came from.
    expect(moveColumn(list, 0, 2, 2).frozen).toBe(2)
    expect(moveColumn(list, 3, 2, 2).frozen).toBe(2)
  })

  it('keeps one scrolling column', () => {
    expect(moveColumn(['a', 'b', 'c'], 2, 0, 2).frozen).toBe(2)
  })

  it('only reorders on a keyboard or menu move: the frozen count stays', () => {
    // The first scrolling column moved left swaps with the last frozen one, which then scrolls.
    expect(moveColumn(list, 2, 1, 2, false)).toEqual({
      order: ['a', 'c', 'b', 'd', 'e'],
      frozen: 2,
      index: 1,
    })
    // The last frozen column moved right becomes the first scrolling one.
    expect(moveColumn(list, 1, 3, 2, false)).toEqual({
      order: ['a', 'c', 'b', 'd', 'e'],
      frozen: 2,
      index: 2,
    })
    // Move to start.
    expect(moveColumn(list, 4, 0, 2, false)).toEqual({
      order: ['e', 'a', 'b', 'c', 'd'],
      frozen: 2,
      index: 0,
    })
  })
})

describe('hiding a frozen column', () => {
  const drawn = { ids: ['a', 'b', 'c', 'd'], frozen: 2 }
  it('takes the frozen count down, so no scrolling column slides into the block', () => {
    expect(hideColumn({}, 'a', drawn)).toEqual({ hidden: ['a'], frozen: 1 })
    expect(resolveColumnLayout(cols('a', 'b', 'c', 'd'), hideColumn({}, 'b', drawn)).frozen).toBe(1)
    // A scrolling column hidden leaves the count as it is.
    expect(hideColumn({}, 'c', drawn)).toEqual({ hidden: ['c'] })
    // Shown again, it is not frozen again.
    expect(showColumn({ hidden: ['a'], frozen: 1 }, 'a', drawn.ids)).toEqual({ frozen: 1 })
  })

  it('keeps one scrolling column', () => {
    expect(hideColumn({}, 'c', { ids: ['a', 'b', 'c'], frozen: 2 })).toEqual({
      hidden: ['c'],
      frozen: 1,
    })
  })
})

describe('header geometry', () => {
  const offsets = [0, 100, 200, 300, 400]
  it('finds the nearest gap, frozen columns fixed and the rest scrolled', () => {
    expect(columnSlotAtViewportX(offsets, 40, 0, 0)).toBe(0)
    expect(columnSlotAtViewportX(offsets, 60, 0, 0)).toBe(1)
    expect(columnSlotAtViewportX(offsets, 390, 0, 0)).toBe(4)
    // One frozen, scrolled by 150: column 2 shows from -50 to 50 under the frozen one.
    expect(columnSlotAtViewportX(offsets, 30, 150, 1)).toBe(0)
    expect(columnSlotAtViewportX(offsets, 180, 150, 1)).toBe(3)
    expect(slotViewportX(offsets, 1, 150, 1)).toBe(100)
    expect(slotViewportX(offsets, 3, 150, 1)).toBe(150)
    expect(slotViewportX(offsets, 2, 150, 1)).toBe(100)
  })

  it('finds the column edge in reach of the body strip, not one under the frozen or pinned', () => {
    expect(columnEdgeAtViewportX(offsets, 101, 0, 0, 2)).toBe(0)
    expect(columnEdgeAtViewportX(offsets, 198, 0, 0, 2)).toBe(1)
    expect(columnEdgeAtViewportX(offsets, 150, 0, 0, 2)).toBeNull()
    // One frozen, scrolled by 150: the frozen edge stays at 100; column 1's edge (200 - 150 = 50)
    // is under the frozen column; column 2's shows at 150.
    expect(columnEdgeAtViewportX(offsets, 100, 150, 1, 2)).toBe(0)
    expect(columnEdgeAtViewportX(offsets, 50, 150, 1, 2)).toBeNull()
    expect(columnEdgeAtViewportX(offsets, 151, 150, 1, 2)).toBe(2)
    // Past `maxX` (a pinned column's left): not there to grab.
    expect(columnEdgeAtViewportX(offsets, 300, 0, 0, 2, 250)).toBeNull()
  })
})

describe('fitColumnWidth', () => {
  // A measure that knows the look: figures 8 px a character, text 10, the header bold 11.
  const per: Record<string, number> = { header: 11, 'cell:line:n': 8, 'cell:line:t': 10 }
  const measure = (entries: readonly FitEntry[]) =>
    entries.map((entry) => entry.text.length * (per[entry.kind] ?? 10))

  it('measures each distinct text once in its own look, with its extra', () => {
    const entries = fitEntries([
      { text: 'Total', kind: 'header', extra: 17 },
      { text: '1,200.00', kind: 'cell:line:n', extra: 17 },
      { text: '1,200.00', kind: 'cell:line:n', extra: 17 },
      { text: '1,200.00', kind: 'cell:group-1:n', extra: 17 },
      { text: 'x', kind: 'cell:line:n', extra: 17 },
    ])
    expect(entries.map((entry) => `${entry.kind} ${entry.text}`)).toEqual([
      'header Total',
      'cell:line:n 1,200.00',
      'cell:group-1:n 1,200.00',
      'cell:line:n x',
    ])
    // The group row's figures (10 a character here) are the widest: 80 + 17.
    expect(fitColumnWidth(entries, measure)).toBe(97)
  })

  it('rounds up and stays within the limits', () => {
    expect(fitColumnWidth([{ text: 'ab', kind: 'x', extra: 0.2 }], () => [60])).toBe(61)
    expect(fitColumnWidth([{ text: '', kind: 'cell:line:t', extra: 17 }], measure)).toBe(
      MIN_COLUMN_WIDTH,
    )
    expect(
      fitColumnWidth([{ text: 'x'.repeat(200), kind: 'cell:line:t', extra: 0 }], measure),
    ).toBe(MAX_FIT_WIDTH)
  })
})

describe('the stored layout', () => {
  it('leaves empty parts out and drops what is not valid', () => {
    expect(cleanLayout({ order: [], hidden: [], widths: {}, frozen: undefined })).toEqual({})
    expect(
      parsePersonalLayout({
        order: ['a', 'a', 3, 'b'],
        hidden: 'a',
        widths: { a: 120.4, b: 'wide', c: -1 },
        frozen: 1.5,
      }),
    ).toEqual({ order: ['a', 'b'], widths: { a: 120 } })
    expect(parsePersonalLayout([1, 2])).toEqual({})
    expect(parseStoredWidths('{"a":90,"b":null}')).toEqual({ a: 90 })
    expect(parseStoredWidths('{')).toEqual({})
  })

  function memoryStorage(entries: Record<string, string>) {
    const map = new Map(Object.entries(entries))
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    }
  }

  it('takes the old widths across once, then reads the new record', () => {
    const store = memoryStorage({ 'auxx:grid:v1:column-widths': '{"total":140}' })
    expect(loadPersonalLayout(store, 'auxx:grid:v1:layout')).toEqual({ widths: { total: 140 } })
    expect(store.map.has('auxx:grid:v1:column-widths')).toBe(false)
    expect(JSON.parse(store.map.get('auxx:grid:v1:layout') ?? '')).toEqual({
      widths: { total: 140 },
    })
    store.map.set('auxx:grid:v1:layout', '{"frozen":1}')
    expect(loadPersonalLayout(store, 'auxx:grid:v1:layout')).toEqual({ frozen: 1 })
  })

  it("takes a host's earlier preference across with the widths", () => {
    const store = memoryStorage({ 'sheet:column-widths': '{"a":90}' })
    expect(loadPersonalLayout(store, 'sheet:layout', () => ({ hidden: ['b'] }))).toEqual({
      hidden: ['b'],
      widths: { a: 90 },
    })
    expect(loadPersonalLayout(memoryStorage({}), 'none:layout')).toEqual({})
    expect(loadPersonalLayout(null, 'none:layout')).toEqual({})
  })
})
