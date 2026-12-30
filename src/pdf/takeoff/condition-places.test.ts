import { describe, expect, it } from 'vitest'
import type { MarkupRow, PageFilter, PageRow, SheetQuery } from '../store/types'
import {
  conditionPlaces,
  type ConditionPlace,
  markupPlaces,
  steppedItem,
  steppedPlace,
} from './condition-places'

const PAGES = ['S-100', 'S-101', 'S-102', 'C-201'].map((label, index) => ({
  id: `p${index}`,
  index,
  label,
  widthMm: 900,
  heightMm: 600,
}))

const query = (rows: Pick<MarkupRow, 'id' | 'pageId' | 'typeId'>[], pages = PAGES) =>
  ({
    markups: () => rows,
    pages: (filter?: PageFilter) =>
      pages.filter((page) => !filter?.ids || filter.ids.includes(page.id)) as PageRow[],
  }) as unknown as SheetQuery

const place = (index: number) => ({ index }) as ConditionPlace

describe('conditionPlaces', () => {
  it('lists the pages holding the condition in reading order, with its objects', () => {
    const sheets = query([
      { id: 'a', pageId: 'p3', typeId: 'slab' },
      { id: 'b', pageId: 'p1', typeId: 'slab' },
      { id: 'c', pageId: 'p1', typeId: 'slab' },
      { id: 'd', pageId: 'p2', typeId: 'footing' },
      { id: 'e', pageId: 'p2', typeId: null },
    ])
    expect(conditionPlaces(sheets, 'slab')).toEqual([
      {
        pageId: 'p1',
        label: 'S-101',
        index: 1,
        widthMm: 900,
        heightMm: 600,
        markupIds: ['b', 'c'],
      },
      { pageId: 'p3', label: 'C-201', index: 3, widthMm: 900, heightMm: 600, markupIds: ['a'] },
    ])
  })

  it('has no place for an unused condition', () => {
    expect(conditionPlaces(query([{ id: 'a', pageId: 'p1', typeId: 'slab' }]), 'pier')).toEqual([])
  })

  it('leaves out a page the store no longer lists (a superseded sheet)', () => {
    const sheets = query([{ id: 'a', pageId: 'old', typeId: 'slab' }])
    expect(conditionPlaces(sheets, 'slab')).toEqual([])
  })
})

describe('steppedPlace', () => {
  const places = [place(1), place(3), place(7)]

  it('steps through the places and wraps at both ends', () => {
    expect(steppedPlace(places, 1, 1)?.index).toBe(3)
    expect(steppedPlace(places, 7, 1)?.index).toBe(1)
    expect(steppedPlace(places, 1, -1)?.index).toBe(7)
    expect(steppedPlace(places, 7, -1)?.index).toBe(3)
  })

  it('from a page that is no place, takes the nearest in the direction', () => {
    expect(steppedPlace(places, 4, 1)?.index).toBe(7)
    expect(steppedPlace(places, 4, -1)?.index).toBe(3)
    expect(steppedPlace(places, 9, 1)?.index).toBe(1)
    expect(steppedPlace(places, 0, -1)?.index).toBe(7)
  })

  it('has no step without places', () => {
    expect(steppedPlace([], 0, 1)).toBeNull()
  })
})

describe('markupPlaces', () => {
  it('lists the pages holding the markups in reading order', () => {
    const sheets = query([
      { id: 'a', pageId: 'p3', typeId: null },
      { id: 'b', pageId: 'p1', typeId: 'slab' },
      { id: 'c', pageId: 'p1', typeId: 'slab' },
    ])
    expect(
      markupPlaces(sheets, ['a', 'c']).map((place) => [place.pageId, place.markupIds]),
    ).toEqual([
      ['p1', ['c']],
      ['p3', ['a']],
    ])
  })
})

describe('steppedItem', () => {
  it('starts at the ends and wraps', () => {
    expect(steppedItem(3, null, 1)).toBe(0)
    expect(steppedItem(3, null, -1)).toBe(2)
    expect(steppedItem(3, { at: 2, shown: true }, 1)).toBe(0)
    expect(steppedItem(3, { at: 0, shown: true }, -1)).toBe(2)
  })

  it('after a page, Next is its first object and Previous the one before', () => {
    expect(steppedItem(3, { at: 1, shown: false }, 1)).toBe(1)
    expect(steppedItem(3, { at: 1, shown: false }, -1)).toBe(0)
  })
})
