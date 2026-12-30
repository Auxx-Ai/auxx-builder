/** The Summary block of work items with no bid. */
import { describe, expect, it } from 'vitest'
import type { TakeoffMeasureTotal } from './contract/reader'
import type { TakeoffRow } from './contract/row'
import { takeoffWorkItemRows } from './contract/work-items'
import { workbookGrid } from './element-grid'
import { type TakeoffSetupField, workItemFieldsOf } from './field-columns'
import type { TakeoffElementSetup } from './row-model'
import {
  savedTableOf,
  type TakeoffCategoryTotals,
  workItemFieldBlock,
  workItemMeasures,
} from './summary-model'

const fields: TakeoffSetupField[] = [
  {
    key: 't-rebar',
    name: 'Rebar',
    kind: 'number',
    ids: ['rebar'],
    templateId: 't-rebar',
    unit: 'LB',
    workItem: { pricedBy: { kind: 'item', bookId: 'b', recordId: 'i1', name: '03-2100' } },
  },
  {
    key: 't-concrete',
    name: 'Concrete',
    kind: 'number',
    ids: ['concrete'],
    templateId: 't-concrete',
    unit: 'CY',
    workItem: {
      pricedBy: { kind: 'table', bookId: 'b', recordId: 'table-mix', name: 'Concrete by mix' },
    },
  },
  {
    key: 't-caps',
    name: 'Cap concrete',
    kind: 'number',
    ids: ['caps'],
    templateId: 't-caps',
    unit: 'CY',
    workItem: {},
  },
]

const setup: TakeoffElementSetup = {
  sets: [],
  inputs: [],
  fields,
  conditions: [
    { scope: { id: 'pdf', kind: 'document' }, id: 'c1', name: 'Deck', kind: 'area', priced: false },
  ],
}

const row = (id: `markup:${string}`, measures: Record<string, number>): TakeoffRow => ({
  id,
  projectId: 'p',
  source: {
    kind: 'measured',
    scope: { id: 'pdf', kind: 'document' },
    markupId: id,
    pageId: 'page',
    zones: [],
  },
  label: id,
  condition: { id: 'c1', name: 'Deck', kind: 'area' },
  status: 'unpriced',
  priced: false,
  categories: {},
  measures: Object.fromEntries(
    Object.entries(measures).map(([name, value]) => [name, { value, origin: 'measured' as const }]),
  ),
  inputs: {},
  fields: {},
})

const rows = [
  row('markup:a', { Rebar: 300, Concrete: 10, 'Cap concrete': 0 }),
  row('markup:b', { Rebar: 150, Concrete: 5, 'Cap concrete': 0 }),
]

const items = workItemFieldsOf(setup)
const read = takeoffWorkItemRows(items, rows, { elementId: 'decks' })
/** The element's totals as the reader sums its rows' measures. */
const wholes: TakeoffMeasureTotal[] = read.map(({ item, total }) => ({
  name: item.name,
  quantity: 'number',
  value: total,
}))

const byZone: TakeoffCategoryTotals = {
  setName: 'Zone',
  revision: 'r',
  values: ['A', 'B'],
  corrections: 0,
  rows: [
    {
      scopeId: 'pdf',
      conditionId: 'c1',
      value: 'A',
      rowCount: 1,
      measures: [
        { name: 'Rebar', quantity: 'number', value: 300 },
        { name: 'Concrete', quantity: 'number', value: 10 },
      ],
    },
    {
      scopeId: 'pdf',
      conditionId: 'c1',
      value: 'B',
      rowCount: 1,
      measures: [
        { name: 'Rebar', quantity: 'number', value: 150 },
        { name: 'Concrete', quantity: 'number', value: 5 },
      ],
    },
  ],
}

describe('the Summary block of work items (WE7, WE34)', () => {
  it('lists each work item with a quantity, in its unit, with what prices it', () => {
    const block = workItemFieldBlock(null, null, wholes, items, 'imperial')
    expect(block.setName).toBeNull()
    expect(block.rows).toMatchObject([
      { name: 'Rebar', unit: 'LB', total: 450, pricedBy: '03-2100', adds: true },
      { name: 'Concrete', unit: 'CY', total: 15, pricedBy: 'Table Concrete by mix' },
    ])
  })

  it('spreads them over the block’s set as the drawn measures spread', () => {
    const block = workItemFieldBlock(byZone, null, wholes, items, 'imperial')
    expect(block.setName).toBe('Zone')
    expect(block.columns).toEqual(['A', 'B'])
    expect(block.rows[0]).toMatchObject({ cells: { A: 300, B: 150 }, noValue: 0, adds: true })
  })

  it('leaves out a work item with no quantity and counts it; Show all lists it at 0', () => {
    const block = workItemFieldBlock(null, null, wholes, items, 'imperial')
    expect(block.rows.map((entry) => entry.name)).not.toContain('Cap concrete')
    expect(block.hidden).toBe(1)
    const all = workItemFieldBlock(null, null, wholes, items, 'imperial', { showAll: true })
    expect(all.rows.find((entry) => entry.name === 'Cap concrete')).toMatchObject({
      total: 0,
      pricedBy: 'No item',
    })
    expect(all.hidden).toBe(1)
  })

  it('lists a work item whose column is hidden, saying so', () => {
    const block = workItemFieldBlock(
      null,
      null,
      wholes,
      items.map((item) => ({ ...item, columnShown: item.name !== 'Concrete', tableBy: 'Mix' })),
      'imperial',
    )
    expect(block.rows.find((entry) => entry.name === 'Concrete')).toMatchObject({
      hiddenColumn: true,
      pricedBy: 'Table by Mix',
    })
    expect(block.rows.find((entry) => entry.name === 'Rebar')).not.toHaveProperty('hiddenColumn')
  })

  it('totals what the grid’s Total and `takeoffWorkItemRows` total', () => {
    const block = workItemFieldBlock(null, null, wholes, items, 'imperial')
    const grid = workbookGrid({ rows, setup, system: 'imperial' })
    const totalRow = grid.rows.find((entry) => entry.kind === 'grand-total')!
    for (const entry of block.rows) {
      const field = fields.find((each) => each.name === entry.name)!
      const own = read.find((each) => each.item.name === entry.name)!
      expect(entry.total).toBe(own.total)
      expect(entry.total).toBe(own.rows.reduce((sum, each) => sum + each.quantity, 0))
      expect(totalRow.values?.[`wi:${field.key}`]).toBe(entry.total)
    }
  })

  it('has no rows with no work item', () => {
    const block = workItemFieldBlock(byZone, null, wholes, [], 'imperial')
    expect(block).toMatchObject({ rows: [], hidden: 0, columns: [] })
  })
})

/**
 * WE36: a blockout hosted on a wall is a row on the wall's tab, its work items worked out there
 * (negative forms). The port gives a condition's and a value's work items apart from its own
 * formula measures (`workItems`); every total of the tab reads them, so it is the rows' sum.
 */
describe('a hosted row in the block and saved tables (WE36)', () => {
  const formsItem = [
    {
      name: 'Wall forms',
      quantity: 'number' as const,
      unit: 'SF',
      workItem: { pricedBy: { kind: 'item' as const, bookId: 'b', recordId: 'i', name: 'WL.015' } },
      templateId: 't-forms',
    },
  ]
  // The wall's rows give 2,000; the hosted blockout's row −40 on the wall's tab, +40 of its own.
  const byMix: TakeoffCategoryTotals = {
    setName: 'Mix',
    revision: 'r',
    values: ['4000 psi'],
    corrections: 0,
    rows: [
      {
        scopeId: 'pdf',
        conditionId: 'wall',
        value: null,
        rowCount: 1,
        measures: [],
        workItems: [{ name: 'Wall forms', quantity: 'number', value: 2000 }],
      },
      {
        scopeId: 'pdf',
        conditionId: 'hole',
        value: '4000 psi',
        rowCount: 1,
        measures: [{ name: 'Wall forms', quantity: 'number', value: 40 }],
        workItems: [{ name: 'Wall forms', quantity: 'number', value: -40 }],
      },
    ],
  }
  const element = {
    id: 'walls',
    label: 'Walls',
    selector: {
      conditions: [
        { scopeId: 'pdf', conditionId: 'wall' },
        { scopeId: 'pdf', conditionId: 'hole' },
      ],
    },
    revision: 'r',
    rowCount: 2,
    standing: [],
    totals: [
      { name: 'Wall forms', quantity: 'number' as const, value: 40 },
      { name: 'Area', quantity: 'area' as const, value: 1 },
    ],
    workItems: [{ name: 'Wall forms', quantity: 'number' as const, value: 1960 }],
  }

  it('reads the work items over a measure of the same name, the rest kept', () => {
    expect(workItemMeasures(element.workItems, element.totals)).toEqual([
      { name: 'Wall forms', quantity: 'number', value: 1960 },
      { name: 'Area', quantity: 'area', value: 1 },
    ])
    expect(workItemMeasures(undefined, element.totals)).toBe(element.totals)
  })

  it('the block’s total and its cells carry the hosted row’s deduction', () => {
    const block = workItemFieldBlock(
      byMix,
      null,
      workItemMeasures(element.workItems, element.totals),
      formsItem,
      'imperial',
    )
    expect(block.rows[0]).toMatchObject({ total: 1960, cells: { '4000 psi': -40 }, noValue: 2000 })
  })

  it('a saved table of the work item reads the same sums, by value and by element', () => {
    const sources = {
      elements: [element],
      conditionName: () => null,
      bid: null,
      system: 'imperial' as const,
      axisName: (axis: { set?: { name: string } }) => axis.set?.name ?? '',
      workItemFields: [{ templateId: 't-forms', name: 'Wall forms' }],
    }
    const value = { kind: 'workItem' as const, workItem: { id: 't-forms', name: 'Wall forms' } }
    const bySet = savedTableOf(
      {
        id: 't',
        label: 'Forms by mix',
        value,
        rows: { kind: 'set', set: { id: 's', name: 'Mix' } },
      },
      { ...sources, categories: byMix } as never,
    )
    expect(bySet).toMatchObject({
      rows: [
        { label: '(No value)', total: 2000 },
        { label: '4000 psi', total: -40 },
      ],
    })
    const byElement = savedTableOf({ id: 't', label: 'Forms', value, rows: { kind: 'element' } }, {
      ...sources,
      categories: null,
    } as never)
    expect(byElement).toMatchObject({ rows: [{ label: 'Walls', total: 1960 }] })
  })
})
