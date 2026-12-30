/** The Summary's sums over tabs by id: totals, "not started", "(No value)". */
import { describe, expect, it } from 'vitest'
import type { EstimateWorkItems } from '../shell/estimate-link'
import { TAKEOFF_UNSORTED_ELEMENT, type TakeoffElement } from './contract/reader'
import type { TakeoffTemplateTable } from './contract/template'
import {
  amountsByElementAndValue,
  elementsShown,
  measureBlock,
  notStartedCount,
  pricedByElement,
  savedTableOf,
} from './summary-model'

const element = (
  id: string,
  label: string,
  rowCount: number,
  conditions: string[] = [],
  template?: TakeoffElement['template'],
): TakeoffElement => ({
  id,
  label,
  ...(template ? { template } : {}),
  selector: { conditions: conditions.map((conditionId) => ({ scopeId: 'pdf', conditionId })) },
  revision: 'r',
  rowCount,
  standing: [],
  totals: [{ name: 'Area', quantity: 'number', value: rowCount }],
})

// TODO(WE-6d): `bid` is the seam's `takeoffWorkItems` answer (`EstimateWorkItems`), which WE-6d deletes
// with its readers (`pricedByElement`, `amountsByElementAndValue`, `savedTableOf`'s needs-bid branch).
// When they go, delete the cases reading `bid` (WB26 "keeps listing an element the bid still prices",
// "totals over tabs by id", the two bid cases of "saved tables" and the needs-bid assertions below);
// the work-item tables are covered by the WE7 case through `workItemFields`.
const bid: EstimateWorkItems = {
  bidId: 'b',
  revision: 'r',
  currency: 'USD',
  sets: ['Zone'],
  direct: 90,
  checks: [],
  items: [
    {
      key: 'i1',
      name: 'Concrete',
      unit: 'cy',
      totals: [
        { scopeId: 'pdf', conditionId: 'c1', quantity: 10, amount: 100 },
        { scopeId: 'pdf', conditionId: 'c2', quantity: 5, amount: 50 },
      ],
    },
  ],
  cells: [
    {
      itemKey: 'i1',
      scopeId: 'pdf',
      conditionId: 'c1',
      quantity: 6,
      amount: 60,
      values: { Zone: 'A' },
    },
    {
      itemKey: 'i1',
      scopeId: 'pdf',
      conditionId: 'c1',
      quantity: 4,
      amount: 40,
      values: { Zone: null },
    },
    {
      itemKey: 'i1',
      scopeId: 'pdf',
      conditionId: 'c2',
      quantity: 5,
      amount: 50,
      values: { Zone: 'B' },
    },
  ],
} as never

const axisName = (axis: { kind: string; set?: { name: string }; input?: { name: string } }) =>
  (axis.set ?? axis.input)?.name ?? ''

describe('"not started" (WB26)', () => {
  const elements = [element('a', 'Walls', 3), element('b', 'Decks', 0), element('c', 'Misc', 0)]

  it('counts the elements with no rows, and lists those with', () => {
    expect(notStartedCount(elements)).toBe(2)
    expect(elementsShown(elements).map((entry) => entry.id)).toEqual(['a'])
  })

  it('never counts Unsorted, which is no element of the work', () => {
    expect(notStartedCount([...elements, element(TAKEOFF_UNSORTED_ELEMENT, 'Unsorted', 0)])).toBe(2)
  })

  it('keeps listing an element the bid still prices, so the money adds up', () => {
    const owned = [
      element('a', 'Walls', 3, ['c1']),
      element('b', 'Decks', 0, ['c2']),
      element('c', 'Misc', 0),
    ]
    const amounts = amountsByElementAndValue(bid, owned, 'Zone')
    const shown = elementsShown(owned, amounts.byElement)
    expect(shown.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(
      shown.reduce((sum, entry) => sum + (amounts.byElement.get(entry.id)?.total ?? 0), 0),
    ).toBe(amounts.total)
    expect(notStartedCount(owned)).toBe(2)
  })
})

describe('totals over tabs by id', () => {
  it('an empty tab adds nothing, and the whole stays what the bid prices', () => {
    const without = pricedByElement(bid, [element('a', 'Walls', 3, ['c1', 'c2'])])
    const withEmpty = pricedByElement(bid, [
      element('a', 'Walls', 3, ['c1', 'c2']),
      element('b', 'Decks', 0),
    ])
    expect(withEmpty.total).toBe(150)
    expect(withEmpty.total).toBe(without.total)
    expect(withEmpty.byElement.has('b')).toBe(false)
    expect(withEmpty.outside).toBe(0)
  })

  it('two tabs of one label stay two, by id', () => {
    const { byElement } = pricedByElement(bid, [
      element('g1', 'Walls', 1, ['c1'], { bookId: 'a', trade: 'Concrete' }),
      element('g2', 'Walls', 1, ['c2'], { bookId: 'b', trade: 'Drywall' }),
    ])
    expect([...byElement]).toEqual([
      ['g1', 100],
      ['g2', 50],
    ])
  })

  it('what is priced in no element is outside, and still in the total', () => {
    const { outside, total } = pricedByElement(bid, [element('a', 'Walls', 1, ['c1'])])
    expect(outside).toBe(50)
    expect(total).toBe(150)
  })
})

describe('"(No value)", not unsorted (WB56)', () => {
  it('holds what no value of the set gets in the drawn measures, and the check says so', () => {
    const block = measureBlock(
      {
        setName: 'Zone',
        revision: 'r',
        values: ['A'],
        corrections: 0,
        rows: [
          {
            scopeId: 'pdf',
            conditionId: 'c1',
            value: 'A',
            rowCount: 1,
            measures: [{ name: 'Count', quantity: 'number', value: 2 }],
          },
        ],
      },
      null,
      [{ name: 'Count', quantity: 'number', value: 3 }],
      undefined,
    )
    expect(block.rows[0]).toMatchObject({ total: 3, noValue: 1, adds: false })
  })
})

describe('saved tables by the template’s record', () => {
  const sources = {
    bid,
    categories: null,
    system: undefined,
    conditionName: () => null,
    axisName,
  }

  it('adds a work item by its set, the project’s copy read through the axis', () => {
    const table: TakeoffTemplateTable = {
      id: 't',
      label: 'Concrete by zone',
      value: { kind: 'workItem', workItem: { id: 'x', name: 'Concrete' } },
      rows: { kind: 'set', set: { id: 's', name: 'Zone' } },
    }
    const view = savedTableOf(table, { ...sources, elements: [] })
    expect(view).toMatchObject({
      status: 'table',
      rows: [
        { label: '(No value)', total: 4 },
        { label: 'A', total: 6 },
        { label: 'B', total: 5 },
      ],
    })
  })

  it('two trades’ tabs of one name stay two rows', () => {
    const table: TakeoffTemplateTable = {
      id: 't',
      label: 'By element',
      value: { kind: 'workItem', workItem: { id: 'x', name: 'Concrete' } },
      rows: { kind: 'element' },
    }
    const view = savedTableOf(table, {
      ...sources,
      elements: [
        element('g1', 'Walls', 1, ['c1'], { bookId: 'a', trade: 'Concrete' }),
        element('g2', 'Walls', 1, ['c2'], { bookId: 'b', trade: 'Drywall' }),
      ],
    })
    expect(view).toMatchObject({
      rows: [
        { label: 'Walls (Concrete)', total: 10 },
        { label: 'Walls (Drywall)', total: 5 },
      ],
    })
  })

  it('reads a drawn measure per element, an empty one at nothing', () => {
    const table: TakeoffTemplateTable = {
      id: 't',
      label: 'Areas',
      value: { kind: 'measure', measure: 'Area' },
      rows: { kind: 'element' },
    }
    const view = savedTableOf(table, {
      ...sources,
      bid: null,
      elements: [element('a', 'Walls', 3), element('b', 'Decks', 0)],
    })
    expect(view).toMatchObject({
      rows: [
        { label: 'Decks', total: 0 },
        { label: 'Walls', total: 3 },
      ],
    })
  })

  it('WE7: reads a work item that is a field as its measure, with no bid', () => {
    const table: TakeoffTemplateTable = {
      id: 't',
      label: 'Concrete by zone',
      value: { kind: 'workItem', workItem: { id: 'f-concrete', name: 'Concrete' } },
      rows: { kind: 'set', set: { id: 's', name: 'Zone' } },
    }
    const categories = {
      setName: 'Zone',
      revision: 'r',
      values: ['A', 'B'],
      corrections: 0,
      rows: [
        {
          scopeId: 'pdf',
          conditionId: 'c1',
          value: 'A',
          rowCount: 2,
          measures: [{ name: 'Concrete', quantity: 'number' as const, value: 6 }],
        },
        {
          scopeId: 'pdf',
          conditionId: 'c2',
          value: 'B',
          rowCount: 1,
          measures: [{ name: 'Concrete', quantity: 'number' as const, value: 5 }],
        },
      ],
    }
    const workItemFields = [{ templateId: 'f-concrete', name: 'Concrete' }]
    const view = savedTableOf(table, {
      ...sources,
      bid: null,
      categories,
      elements: [],
      workItemFields,
    })
    expect(view).toMatchObject({
      status: 'table',
      rows: [
        { label: 'A', total: 6 },
        { label: 'B', total: 5 },
      ],
    })
    // A member ref still needs a bid, and so does a work item the book does not list as a field.
    expect(
      savedTableOf(
        { ...table, value: { kind: 'workItem', workItem: { id: 'member', name: 'Concrete' } } },
        { ...sources, bid: null, categories, elements: [], workItemFields },
      ),
    ).toEqual({ status: 'needs-bid' })
    expect(savedTableOf(table, { ...sources, bid: null, categories, elements: [] })).toEqual({
      status: 'needs-bid',
    })
  })
})
