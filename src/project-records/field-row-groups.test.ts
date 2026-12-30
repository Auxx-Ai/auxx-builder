import { describe, expect, it } from 'vitest'
import { FIELD_ROWS_FLAT_AT_MOST, type FieldRowGroupId, groupFieldRows } from './field-row-groups'

interface Row {
  id: string
  group: FieldRowGroupId
  held?: boolean
  ignored?: boolean
}

const rows = (count: number, group: FieldRowGroupId, extra: Partial<Row> = {}): Row[] =>
  Array.from({ length: count }, (_, at) => ({ id: `${group}${at}`, group, ...extra }))

const rule = {
  groupOf: (row: Row) => row.group,
  reveal: (_id: FieldRowGroupId, list: readonly Row[]) => list.some((row) => row.held),
}

describe('groupFieldRows', () => {
  it('draws a list of the threshold or fewer flat, and groups one row more', () => {
    expect(groupFieldRows(rows(FIELD_ROWS_FLAT_AT_MOST, 'numbers'), rule)).toBeNull()
    expect(groupFieldRows(rows(FIELD_ROWS_FLAT_AT_MOST + 1, 'numbers'), rule)).toHaveLength(1)
  })

  it('counts only what `counts` keeps toward the threshold, yet groups every row', () => {
    const list = [
      ...rows(FIELD_ROWS_FLAT_AT_MOST, 'numbers'),
      ...rows(2, 'viewing', { ignored: true }),
    ]
    expect(groupFieldRows(list, { ...rule, counts: (row) => !row.ignored })).toBeNull()
    const more = [...list, ...rows(1, 'sizes')]
    const groups = groupFieldRows(more, { ...rule, counts: (row) => !row.ignored })!
    expect(groups.find((group) => group.id === 'viewing')?.rows).toHaveLength(2)
  })

  it('orders the groups by kind, rows in list order, and opens the ones a person types in', () => {
    const list = [
      ...rows(2, 'calculated'),
      ...rows(2, 'extras'),
      ...rows(2, 'sizes'),
      ...rows(1, 'choices'),
    ]
    const groups = groupFieldRows(list, rule)!
    const order = groups.map((group) => group.id)
    expect(order.indexOf('choices')).toBeLessThan(order.indexOf('sizes'))
    expect(order.indexOf('sizes')).toBeLessThan(order.indexOf('extras'))
    expect(order.indexOf('extras')).toBeLessThan(order.indexOf('calculated'))
    expect(groups.find((group) => group.id === 'sizes')?.rows.map((row) => row.id)).toEqual([
      'sizes0',
      'sizes1',
    ])
    expect(groups.filter((group) => group.defaultOpen).map((group) => group.id)).toEqual([
      'choices',
      'sizes',
    ])
  })

  it('reveals a closed group when the caller says it holds a value, never an open one', () => {
    const list = [
      ...rows(4, 'numbers', { held: true }),
      ...rows(2, 'extras'),
      ...rows(1, 'extras', { held: true }),
    ]
    const groups = groupFieldRows(list, rule)!
    expect(groups.find((group) => group.id === 'extras')?.reveal).toBe(true)
    expect(groups.find((group) => group.id === 'numbers')?.reveal).toBe(false)
  })
})
