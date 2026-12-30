import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  badCursorRefusal,
  capList,
  cappedList,
  cursorOffset,
  cursorOffsetConflict,
  listPage,
  OFFSET_DEPRECATED_NOTE,
  offsetPageFields,
  pagingInputWithOffset,
} from './paging'

const rows = Array.from({ length: 25 }, (_, i) => i)

describe('listPage (C2)', () => {
  it('pages with limit and cursor, answering total, truncated and nextCursor', () => {
    const first = listPage(rows, { limit: 10 }, 'list_x')
    expect(first).toEqual({
      rows: rows.slice(0, 10),
      page: { total: 25, truncated: true, nextCursor: '10' },
    })
    const last = listPage(rows, { limit: 10, cursor: '20' }, 'list_x')
    expect(last).toEqual({ rows: [20, 21, 22, 23, 24], page: { total: 25, truncated: false } })
  })

  it('takes the deprecated offset and says so; with a cursor both must name the same row', () => {
    const page = listPage(rows, { limit: 5, offset: 5 }, 'list_x')
    expect(page).toMatchObject({ rows: [5, 6, 7, 8, 9], page: { nextCursor: '10' } })
    expect(typeof page !== 'string' && page.page.notes).toEqual([OFFSET_DEPRECATED_NOTE])
    const same = listPage(rows, { limit: 5, offset: 5, cursor: '5' }, 'list_x')
    expect(typeof same !== 'string' && same.rows).toEqual([5, 6, 7, 8, 9])
    expect(typeof same !== 'string' && same.page.notes).toBeUndefined()
    // AT2: an old name beside its new one with another value is refused, never guessed.
    expect(listPage(rows, { limit: 5, offset: 5, cursor: '0' }, 'list_x')).toBe(
      cursorOffsetConflict('list_x'),
    )
  })

  it('refuses a cursor it did not write, naming the next step (C9)', () => {
    expect(listPage(rows, { limit: 5, cursor: 'abc' }, 'list_x')).toBe(badCursorRefusal('list_x'))
    expect(badCursorRefusal('list_x')).toMatch(/nextCursor of its last answer/)
    expect(cursorOffset('-1')).toBeNull()
    expect(cursorOffset(undefined)).toBe(0)
  })

  it('answers an empty page past the end, not truncated', () => {
    expect(listPage(rows, { limit: 5, cursor: '99' }, 'list_x')).toEqual({
      rows: [],
      page: { total: 25, truncated: false },
    })
  })

  it('keeps more and nextOffset beside nextCursor for one release (AT2)', () => {
    const page = listPage(rows, { limit: 10 }, 'list_x')
    if (typeof page === 'string') throw new Error(page)
    expect(offsetPageFields(page.page)).toEqual({
      total: 25,
      truncated: true,
      nextCursor: '10',
      more: true,
      nextOffset: 10,
    })
  })

  it('reads the paging fields from a schema, offset optional', () => {
    const input = z.strictObject(pagingInputWithOffset(50, 200))
    expect(input.parse({})).toEqual({ limit: 50 })
    expect(input.safeParse({ limit: 201 }).success).toBe(false)
    expect(input.parse({ cursor: '10', offset: 3 })).toEqual({ limit: 50, cursor: '10', offset: 3 })
  })
})

describe('capList and cappedList (C2: never silent)', () => {
  it('caps a list with its total', () => {
    expect(capList(rows, 3)).toEqual({ rows: [0, 1, 2], total: 25, truncated: true })
    expect(capList(rows, 30)).toEqual({ rows, total: 25, truncated: false })
  })

  it('adds <name>Total only when rows were left out', () => {
    expect(cappedList('ids', rows, 2)).toEqual({ ids: [0, 1], idsTotal: 25 })
    expect(cappedList('ids', [1, 2], 5)).toEqual({ ids: [1, 2] })
    expect(cappedList('ids', rows, 2, (n) => `#${n}`)).toEqual({ ids: ['#0', '#1'], idsTotal: 25 })
  })
})
