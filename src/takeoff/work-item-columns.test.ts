import { describe, expect, it } from 'vitest'
import { EMPTY_TAKEOFF_TEMPLATE, type TakeoffPricedByNames } from './contract/template'
import type { TakeoffTemplateField } from './contract/fields'
import {
  pricedByNamesOf,
  templateFieldNames,
  templateWorkItemPricedBy,
  withPricedByNames,
  workItemColumnShown,
  workItemColumnWidth,
  workItemMenuOrder,
  workItemPricedBy,
} from './work-item-columns'

describe('workItemColumnShown (WE34)', () => {
  it('shows a column the tab’s default shows, or one with a quantity on this job', () => {
    expect(workItemColumnShown(true, 0)).toBe(true)
    expect(workItemColumnShown(false, 12)).toBe(true)
    expect(workItemColumnShown(false, -3)).toBe(true)
    expect(workItemColumnShown(false, 0)).toBe(false)
  })
})

describe('workItemMenuOrder (WE34)', () => {
  it('lists work items with a quantity first, in the list’s order, those with none last', () => {
    const items = [
      { id: 'a', total: 0 },
      { id: 'b', total: 4 },
      { id: 'c', total: 0 },
      { id: 'd', total: 1 },
    ]
    const { withQuantity, none } = workItemMenuOrder(items)
    expect(withQuantity.map((item) => item.id)).toEqual(['b', 'd'])
    expect(none.map((item) => item.id)).toEqual(['a', 'c'])
  })
})

const NAMES: TakeoffPricedByNames = {
  tables: {
    'lt-dk-rental': { name: 'Deck form rental by forming system', fields: ['f-system'] },
    'lt-dk-mix': { name: 'Deck concrete by mix', fields: ['f-mix', 'f-gone'] },
  },
  items: { 'dk-040': { code: 'DK.040', name: 'Wet finish, deck' } },
}
const FIELD_NAMES = new Map([
  ['f-system', 'Forming system'],
  ['f-mix', 'Mix'],
])

describe('workItemPricedBy (WE7): names, never ids', () => {
  it('reads an item by its code on the header and code and name in the block', () => {
    expect(
      workItemPricedBy({
        kind: 'item',
        recordId: 'dk-040',
        name: 'DK.040',
        label: 'Wet finish, deck',
      }),
    ).toEqual({ short: 'DK.040', long: 'DK.040 Wet finish, deck' })
    expect(workItemPricedBy({ kind: 'item', recordId: 'dk-040', name: 'DK.040' })).toEqual({
      short: 'DK.040',
      long: 'DK.040',
    })
  })

  it('reads a table by its axes, else its name', () => {
    expect(
      workItemPricedBy({ kind: 'table', recordId: 't', name: 'Deck concrete', by: 'Mix' }),
    ).toEqual({ short: '▦ by Mix', long: 'Table by Mix' })
    expect(
      workItemPricedBy({ kind: 'table', recordId: 't', name: 'Deck concrete' }, 'Shape'),
    ).toEqual({ short: '▦ by Shape', long: 'Table by Shape' })
    expect(workItemPricedBy({ kind: 'table', recordId: 't', name: 'Deck concrete' })).toEqual({
      short: '▦ Deck concrete',
      long: 'Table Deck concrete',
    })
  })

  it('says "a table" or "an item" for what is known only by its id or by nothing', () => {
    expect(
      workItemPricedBy({ kind: 'table', recordId: 'lt-dk-rental', name: 'lt-dk-rental' }),
    ).toEqual({ short: '▦ A table', long: 'A table' })
    expect(workItemPricedBy({ kind: 'item', recordId: 'i', name: ' ' })).toEqual({
      short: 'An item',
      long: 'An item',
    })
    expect(workItemPricedBy(undefined)).toEqual({ short: 'No item', long: 'No item' })
  })
})

describe('withPricedByNames (WE7)', () => {
  it('names a table and its axes, and an item’s code and name, from the book', () => {
    const table = withPricedByNames(
      { kind: 'table', recordId: 'lt-dk-rental', name: 'lt-dk-rental' },
      NAMES,
      FIELD_NAMES,
    )
    expect(table).toEqual({
      kind: 'table',
      recordId: 'lt-dk-rental',
      name: 'Deck form rental by forming system',
      by: 'Forming system',
    })
    expect(workItemPricedBy(table).long).toBe('Table by Forming system')
    const item = withPricedByNames(
      { kind: 'item', recordId: 'dk-040', name: 'old' },
      NAMES,
      FIELD_NAMES,
    )
    expect(workItemPricedBy(item)).toEqual({ short: 'DK.040', long: 'DK.040 Wet finish, deck' })
  })

  it('reads a table by its name when an axis is not a field of the template', () => {
    const table = withPricedByNames(
      { kind: 'table', recordId: 'lt-dk-mix', name: 'lt-dk-mix' },
      NAMES,
      FIELD_NAMES,
    )
    expect(workItemPricedBy(table).short).toBe('▦ Deck concrete by mix')
  })

  it('keeps what was last read for a record the book does not have, or with no book', () => {
    const gone = { kind: 'table' as const, recordId: 'gone', name: 'Old table' }
    expect(withPricedByNames(gone, NAMES, FIELD_NAMES)).toBe(gone)
    expect(withPricedByNames(gone, undefined, FIELD_NAMES)).toBe(gone)
  })
})

describe('the template’s list of work items (WE7)', () => {
  it('names Priced by from the book’s records and tables', () => {
    const names = pricedByNamesOf(
      [
        {
          id: 'dk-040',
          kind: 'item',
          code: 'DK.040',
          workItems: [{ id: 'dk-040', name: 'Wet finish, deck' }],
        },
        { id: 'asm', kind: 'assembly', code: 'A1', workItems: [] },
      ],
      [{ id: 'lt-dk-rental', name: 'Deck form rental', rowField: 'f-system' }],
    )
    expect(names).toEqual({
      tables: { 'lt-dk-rental': { name: 'Deck form rental', fields: ['f-system'] } },
      items: { 'dk-040': { code: 'DK.040', name: 'Wet finish, deck' } },
    })
    const fields = templateFieldNames({
      ...EMPTY_TAKEOFF_TEMPLATE,
      fields: [{ id: 'f-system', name: 'Forming system', kind: 'choice' } as TakeoffTemplateField],
    })
    expect(
      templateWorkItemPricedBy(
        { kind: 'table', table: { id: 'lt-dk-rental', name: 'lt-dk-rental' } },
        names,
        fields,
      ).short,
    ).toBe('▦ by Forming system')
    expect(
      templateWorkItemPricedBy(
        { kind: 'table', table: { id: 'lt-dk-rental', name: 'lt-dk-rental' } },
        names,
        new Map(),
      ).short,
    ).toBe('▦ Deck form rental')
    expect(
      templateWorkItemPricedBy(
        { kind: 'item', item: { id: 'dk-040', name: 'DK.040' } },
        names,
        fields,
      ).short,
    ).toBe('DK.040')
  })
})

describe('workItemColumnWidth (WE7)', () => {
  it('fits a typical name within 110 to 200 px', () => {
    expect(workItemColumnWidth('Rebar (lb)', '03-2100')).toBe(110)
    expect(workItemColumnWidth('Edge form (lf)', '▦ by Edge type')).toBe(125)
    expect(workItemColumnWidth('Blow off and pour watch, per pour (pour)', 'DK.080')).toBe(200)
  })
})
