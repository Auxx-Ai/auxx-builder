import { describe, expect, it } from 'vitest'
import type { TakeoffRow, TakeoffRowField } from './row'
import {
  pricedByWorkItems,
  takeoffWorkItemRows,
  workItemHostOf,
  workItemsReaching,
  workItemSplitKey,
  type TakeoffWorkItemField,
} from './work-items'

const cell = (
  fieldId: string,
  value: TakeoffRowField['value'],
  more: Partial<TakeoffRowField> = {},
) =>
  ({
    fieldId,
    name: fieldId,
    kind: typeof value === 'number' ? 'number' : 'choice',
    value,
    origin: 'default',
    ...more,
  }) as TakeoffRowField

const row = (
  id: string,
  measures: Record<string, number | null>,
  fields: Record<string, TakeoffRowField> = {},
  family?: string,
): TakeoffRow =>
  ({
    id: `hand:${id}`,
    projectId: 'p',
    source: { kind: 'hand', handRowId: id, scope: { id: 'project' } },
    label: id,
    condition: { id: `c-${id}`, name: id, kind: 'area' },
    ...(family ? { family: { id: family, name: family } } : {}),
    status: 'priced',
    priced: true,
    categories: {},
    measures: Object.fromEntries(
      Object.entries(measures).map(([name, value]) => [name, { value, origin: 'measured' }]),
    ),
    inputs: {},
    fields,
  }) as unknown as TakeoffRow

const CURB: TakeoffWorkItemField = {
  fieldIds: ['curb-a', 'curb-b'],
  templateId: 'curb',
  name: 'Curb forms',
  quantity: 'area',
  workItem: { splitLinesBy: ['finish'] },
}
const HOSTED: TakeoffWorkItemField = {
  ...CURB,
  workItem: { costUnder: { field: 'built-on', hosts: { 'on-deck': 'decks' } } },
}

describe('takeoffWorkItemRows', () => {
  it('reads the measure over the cell, leaves 0 out, lists blank rows, and totals', () => {
    const rows = [
      row(
        'a',
        { 'Curb forms': 10 },
        { 'curb-a': cell('curb-a', 99), finish: cell('finish', 'Broom') },
      ),
      row('zero', { 'Curb forms': 0 }),
      row('blank', { 'Curb forms': null }),
      row('cell', {}, { 'curb-b': cell('curb-b', 4) }),
      row('error', {}, { 'curb-a': cell('curb-a', null, { error: 'Cycle' }) }),
      row('not-used', {}, { 'curb-a': cell('curb-a', null, { notUsed: true }) }),
      row('none', { Area: 5 }),
    ]
    const [read] = takeoffWorkItemRows([CURB], rows, { elementId: 'curbs' })
    expect(read.rows.map((entry) => [entry.rowId, entry.quantity])).toEqual([
      ['hand:a', 10],
      ['hand:cell', 4],
    ])
    expect(read.blank).toEqual(['hand:blank', 'hand:error'])
    expect(read.total).toBe(14)
    expect(read.item).toBe(CURB)
    expect(read.rows[0]).toMatchObject({
      conditionId: 'c-a',
      splitValues: { finish: 'Broom' },
      costUnder: 'curbs',
    })
    expect(read.rows[1].splitValues).toEqual({ finish: null })
  })

  it('reads a measure by its name whatever the case', () => {
    const [read] = takeoffWorkItemRows([CURB], [row('a', { 'curb FORMS': 3 })], { elementId: 'x' })
    expect(read.total).toBe(3)
  })

  it('puts the cost under the row’s family element, else the tab', () => {
    const rows = [row('a', { 'Curb forms': 1 }, {}, 'pads'), row('b', { 'Curb forms': 2 })]
    const [read] = takeoffWorkItemRows([CURB], rows, {
      elementId: 'slabs',
      elementOf: (entry) => (entry.family ? `element-${entry.family.id}` : null),
    })
    expect(read.rows.map((entry) => entry.costUnder)).toEqual(['element-pads', 'slabs'])
  })

  it('puts the cost under the Built on host, falling back to the row’s own element', () => {
    const rows = [
      row('deck', { 'Curb forms': 1 }, { 'built-on': cell('built-on', 'Deck') }),
      row('slab', { 'Curb forms': 1 }, { 'built-on': cell('built-on', 'Slab') }),
      row('none', { 'Curb forms': 1 }),
    ]
    const choiceIdOf = (_field: string, name: string) =>
      ({ Deck: 'on-deck', Slab: 'on-slab' })[name]
    const hostOf = (entry: TakeoffRow, item: TakeoffWorkItemField) =>
      workItemHostOf(entry, item, choiceIdOf)
    const [hosted, plain] = takeoffWorkItemRows([HOSTED, CURB], rows, {
      elementId: 'curbs',
      hostOf,
    })
    expect(hosted.rows.map((entry) => entry.costUnder)).toEqual(['decks', 'curbs', 'curbs'])
    // No costUnder: the host is never asked.
    expect(plain.rows.map((entry) => entry.costUnder)).toEqual(['curbs', 'curbs', 'curbs'])
    // The Built on value a host's cost sits under, for the line's Element; none otherwise.
    expect(hosted.rows.map((entry) => entry.costUnderHost)).toEqual([
      { fieldId: 'built-on', choice: 'Deck' },
      undefined,
      undefined,
    ])
    expect(plain.rows.every((entry) => entry.costUnderHost === undefined)).toBe(true)
  })

  it('a hosted row with no value of its own splits with its host condition’s rows (WE36)', () => {
    const wall = row('wall', { 'Curb forms': 100 }, { finish: cell('finish', 'Superstructure') })
    const hosted = (id: string, fields: Record<string, TakeoffRowField> = {}) =>
      ({
        ...row(id, { 'Curb forms': -20 }, fields),
        hostCondition: { id: 'c-wall', name: 'wall' },
      }) as TakeoffRow
    const orphan = {
      ...row('orphan', { 'Curb forms': -5 }),
      hostCondition: { id: 'c-gone', name: 'gone' },
    } as TakeoffRow
    const [read] = takeoffWorkItemRows(
      [CURB],
      [hosted('hole'), hosted('own', { finish: cell('finish', 'Foundation') }), wall, orphan],
      { elementId: 'walls' },
    )
    expect(read.rows.map((entry) => [entry.rowId, entry.splitValues.finish])).toEqual([
      ['hand:hole', 'Superstructure'],
      // Its own value stands; a host with no row on the tab gives nothing.
      ['hand:own', 'Foundation'],
      ['hand:wall', 'Superstructure'],
      ['hand:orphan', null],
    ])
  })

  it('a row whose host condition is gone gives no work item a quantity (WB-T15)', () => {
    const gone = { ...row('hole', { 'Curb forms': 18 }), hostGone: true } as TakeoffRow
    const [read] = takeoffWorkItemRows([CURB], [gone, row('plain', { 'Curb forms': 18 })], {
      elementId: 'blockouts',
    })
    expect(read.rows.map((entry) => entry.rowId)).toEqual(['hand:plain'])
    expect(read.blank).toEqual([])
    expect(read.total).toBe(18)
  })

  it('hands on the row’s field cells for a table’s axes', () => {
    const fields = { finish: cell('finish', 'Broom') }
    const [read] = takeoffWorkItemRows([CURB], [row('a', { 'Curb forms': 2 }, fields)], {
      elementId: 'x',
    })
    expect(read.rows[0].fields).toEqual(fields)
  })
})

describe('workItemSplitKey', () => {
  it('keys a row by its Split lines by values in the item’s order', () => {
    const item = { ...CURB, workItem: { splitLinesBy: ['finish', 'level'] } }
    const rows = [
      row(
        'a',
        { 'Curb forms': 1 },
        { finish: cell('finish', 'Broom'), level: cell('level', 'L2') },
      ),
      row('b', { 'Curb forms': 1 }, { level: cell('level', 'L2') }),
    ]
    const [read] = takeoffWorkItemRows([item], rows, { elementId: 'x' })
    expect(read.rows.map((entry) => workItemSplitKey(entry, item))).toEqual([
      '["Broom","L2"]',
      '[null,"L2"]',
    ])
    expect(workItemSplitKey(read.rows[0], { ...CURB, workItem: {} })).toBe('[]')
  })
})

describe('workItemHostOf', () => {
  it('reads the host of the row’s choice, null with no value, an unknown or unmapped choice', () => {
    const choiceIdOf = (_field: string, name: string) =>
      ({ Deck: 'on-deck', Slab: 'on-slab' })[name]
    const of = (value: string | null) =>
      workItemHostOf(row('a', {}, { 'built-on': cell('built-on', value) }), HOSTED, choiceIdOf)
    expect(of('Deck')).toBe('decks')
    expect(of('Slab')).toBeNull()
    expect(of('Wall')).toBeNull()
    expect(of(null)).toBeNull()
    expect(workItemHostOf(row('a', {}), CURB, choiceIdOf)).toBeNull()
  })
})

describe('a tab spanning scopes whose copies differ in id (`fieldAliases`)', () => {
  it('reads Split lines by and Cost under in each row’s own scope’s id', () => {
    const item: TakeoffWorkItemField = {
      ...CURB,
      workItem: {
        splitLinesBy: ['finish'],
        costUnder: { field: 'built-on', hosts: { 'on-deck': 'decks' } },
      },
      fieldAliases: { finish: ['finish', 'finish-b'], 'built-on': ['built-on', 'built-on-b'] },
    }
    const rows = [
      row('a', { 'Curb forms': 1 }, { finish: cell('finish', 'Broom') }),
      row(
        'b',
        { 'Curb forms': 2 },
        { 'finish-b': cell('finish-b', 'Sack'), 'built-on-b': cell('built-on-b', 'Deck') },
      ),
    ]
    const [read] = takeoffWorkItemRows([item], rows, { elementId: 'curbs' })
    expect(read.rows.map((entry) => entry.splitValues)).toEqual([
      { finish: 'Broom' },
      { finish: 'Sack' },
    ])
    expect(
      workItemHostOf(rows[1], item, (_field, name) => (name === 'Deck' ? 'on-deck' : undefined)),
    ).toBe('decks')
  })
})

describe('workItemsReaching and pricedByWorkItems (WE23, WE-5)', () => {
  const priced = { kind: 'item' as const, recordId: 'i-1', name: 'Concrete' }
  const fields = [
    { id: 'f-depth' },
    { id: 'f-cy', workItem: { pricedBy: priced } },
    { id: 'f-forms', usedBy: ['fam-walls'], workItem: { pricedBy: priced } },
    { id: 'f-cure', usedBy: ['fam-decks'], workItem: {} },
    { id: 'f-mix', usedBy: ['fam-decks'] },
  ]

  it('lists the work items whose Used by reaches the families, every family when none is listed', () => {
    expect(workItemsReaching(fields, ['fam-decks']).map((field) => field.id)).toEqual([
      'f-cy',
      'f-cure',
    ])
    expect(workItemsReaching(fields, ['fam-walls', 'tab-walls']).map((field) => field.id)).toEqual([
      'f-cy',
      'f-forms',
    ])
    expect(workItemsReaching(fields, []).map((field) => field.id)).toEqual(['f-cy'])
  })

  it('is priced only when a work item reaching it has Priced by', () => {
    expect(pricedByWorkItems(fields, ['fam-decks'])).toBe(true)
    expect(pricedByWorkItems([fields[3], fields[4]], ['fam-decks'])).toBe(false)
    expect(pricedByWorkItems([fields[2]], ['fam-decks'])).toBe(false)
    expect(pricedByWorkItems([], ['fam-decks'])).toBe(false)
  })
})
