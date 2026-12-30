import { describe, expect, it } from 'vitest'
import {
  amountField,
  type GridColumn,
  type GridField,
  moneyField,
  numberField,
  textField,
} from './fields'
import { keyedList, listToArray, listUpdate } from './keyed-list'
import { buildRowModel, type GroupLevel, placeholderAfter, RowModel } from './row-model'
import type { GridRow } from './types'

interface Item {
  id: string
  division: string
  trade: string
  qty: { amount: number; unit: string }
  cost: number
}
const columns: GridColumn[] = [
  { id: 'division', header: 'Division', width: 80, field: textField(), editable: true },
  { id: 'qty', header: 'Qty', width: 80, field: amountField(['SF', 'CY']), editable: true },
  { id: 'cost', header: 'Cost', width: 80, field: moneyField(), editable: true },
]
const items: Item[] = [
  { id: 'a', division: '03', trade: 'x', qty: { amount: 10, unit: 'SF' }, cost: 1 },
  { id: 'b', division: '09', trade: 'x', qty: { amount: 5, unit: 'SF' }, cost: 2 },
  { id: 'c', division: '03', trade: 'y', qty: { amount: 2, unit: 'CY' }, cost: 4 },
]
const byDivision: GroupLevel = { key: (v) => String(v.division), label: (k) => `Div ${k}` }
const byTrade: GroupLevel = { key: (v) => String(v.trade), label: (k) => `Trade ${k}` }
const base = { items, id: (i: Item) => i.id, columns, values: (i: Item) => ({ ...i }) }
const shape = (rows: GridRow[]) => rows.map((r) => `${r.kind}:${r.label ?? r.id}`)

describe('grid row model', () => {
  it('lists lines then the total and the placeholder', () => {
    const rows = buildRowModel({ ...base, grandTotal: true, placeholder: true })
    expect(shape(rows)).toEqual([
      'line:a',
      'line:b',
      'line:c',
      'grand-total:Total',
      'placeholder:Type to add a line',
    ])
    expect(rows[3].values.cost).toBe(7)
  })

  it('leaves summary lines (a family heading with its subtotal) out of totals', () => {
    const rows = buildRowModel({
      ...base,
      items: [{ ...items[0], id: 'head', cost: 3 }, items[1], items[2]],
      summary: (item: Item) => item.id === 'head',
      grandTotal: true,
    })
    expect(rows.find((row) => row.id === 'head')?.values.cost).toBe(3)
    expect(rows.at(-1)?.values.cost).toBe(6)
  })

  it('groups by key in order, with a footer of subtotals per group; quantities total per unit', () => {
    const rows = buildRowModel({ ...base, groupBy: [byDivision], grandTotal: true })
    expect(shape(rows)).toEqual([
      'group-header:Div 03',
      'line:a',
      'line:c',
      'group-footer:Div 03 total',
      'group-header:Div 09',
      'line:b',
      'group-footer:Div 09 total',
      'grand-total:Total',
    ])
    expect(rows[3].values).toEqual({
      cost: 5,
      qty: [
        { unit: 'SF', amount: 10 },
        { unit: 'CY', amount: 2 },
      ],
    })
    expect(rows[6].values.qty).toEqual({ unit: 'SF', amount: 5 })
    expect(rows[7].values.qty).toEqual([
      { unit: 'SF', amount: 15 },
      { unit: 'CY', amount: 2 },
    ])
  })

  it('drops the footer of a group of one line, when the level asks', () => {
    const rows = buildRowModel({ ...base, groupBy: [{ ...byDivision, loneTotal: false }] })
    expect(shape(rows)).toEqual([
      'group-header:Div 03',
      'line:a',
      'line:c',
      'group-footer:Div 03 total',
      'group-header:Div 09',
      'line:b',
    ])
  })

  it('puts the subtotals on the header rows alone with groupFooters off, a folded group too', () => {
    const rows = buildRowModel({
      ...base,
      groupBy: [byDivision, byTrade],
      groupFooters: false,
      collapsed: new Set(['/09']),
      grandTotal: true,
    })
    expect(shape(rows)).toEqual([
      'group-header:Div 03',
      'group-header:Trade x',
      'line:a',
      'group-header:Trade y',
      'line:c',
      'group-header:Div 09',
      'grand-total:Total',
    ])
    expect(rows[0].values.cost).toBe(5)
    expect(rows[3].values.cost).toBe(4)
    // Folded: its total still on its header.
    expect(rows[5].values.cost).toBe(2)
    expect(rows[6].values.cost).toBe(7)
  })

  it('nests groups and keeps a collapsed group’s header and footer', () => {
    const rows = buildRowModel({
      ...base,
      groupBy: [byDivision, byTrade],
      collapsed: new Set(['/03']),
    })
    expect(shape(rows)).toEqual([
      'group-header:Div 03',
      'group-footer:Div 03 total',
      'group-header:Div 09',
      'group-header:Trade x',
      'line:b',
      'group-footer:Trade x total',
      'group-footer:Div 09 total',
    ])
    expect(rows[0].values.cost).toBe(5)
    expect(rows[3].depth).toBe(1)
    expect(rows[4].depth).toBe(2)
  })

  it('updates in place: unchanged rows and untouched groups keep their objects', () => {
    const model = new RowModel<Item>({ ...base, groupBy: [byDivision], grandTotal: true })
    const first = [...model.update(items)]
    const edited = [items[0], { ...items[1], cost: 3 }, items[2]]
    const second = model.update(edited)
    expect(model.stats).toEqual({ mode: 'incremental', changed: 1, groupsRebuilt: 2 })
    // Group 03 (header, a, c, footer) is untouched; group 09 and the total are new.
    for (let i = 0; i < 4; i++) expect(second[i]).toBe(first[i])
    expect(second[5]).not.toBe(first[5])
    expect(second[5].values.cost).toBe(3)
    expect(second.at(-1)?.values.cost).toBe(8)
    expect(model.update(edited)).toBe(second)
    expect(model.stats.mode).toBe('unchanged')
  })

  it('moves a changed line to its new group and drops the emptied one', () => {
    const model = new RowModel<Item>({ ...base, groupBy: [byDivision], grandTotal: true })
    model.update(items)
    const rows = model.update([items[0], { ...items[1], division: '03' }, items[2]])
    expect(shape([...rows])).toEqual([
      'group-header:Div 03',
      'line:a',
      'line:b',
      'line:c',
      'group-footer:Div 03 total',
      'grand-total:Total',
    ])
    expect(rows[4].values.cost).toBe(7)
  })

  it('adds appended lines incrementally and matches a fresh build', () => {
    const model = new RowModel<Item>({ ...base, groupBy: [byDivision], grandTotal: true })
    model.update(items)
    const more = [...items, { ...items[0], id: 'd', division: '01', cost: 10 }]
    const rows = model.update(more)
    expect(model.stats.mode).toBe('incremental')
    expect(shape([...rows])).toEqual(
      shape(buildRowModel({ ...base, items: more, groupBy: [byDivision], grandTotal: true })),
    )
    // Removing a line is a full rebuild.
    model.update(items)
    expect(model.stats.mode).toBe('full')
  })

  it('updates a keyed list by chunk and matches a fresh build', () => {
    const many: Item[] = Array.from({ length: 700 }, (_, i) => ({
      ...items[i % 3],
      id: `i${i}`,
      cost: i,
    }))
    const list = keyedList(many)
    const options = { ...base, groupBy: [byDivision, byTrade], grandTotal: true }
    const model = new RowModel<Item>(options)
    model.update(list)
    const next = listUpdate(list, ['i5', 'i600'], (item) => ({ ...item, trade: 'z', cost: 1 }))
    const rows = model.update(next)
    expect(model.stats.changed).toBe(2)
    const fresh = buildRowModel({ ...options, items: listToArray(next) })
    expect(rows.map((r) => [r.id, r.values.cost])).toEqual(fresh.map((r) => [r.id, r.values.cost]))
  })

  it('sorts lines within groups and keeps a sorted order through edits', () => {
    const compare = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
      (b.cost as number) - (a.cost as number)
    const model = new RowModel<Item>({ ...base, compare })
    expect(model.update(items).map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(model.update([{ ...items[0], cost: 9 }, items[1], items[2]]).map((r) => r.id)).toEqual([
      'a',
      'c',
      'b',
    ])
  })

  it('marks the lines the host mutes, and only those', () => {
    const rows = buildRowModel({ ...base, muted: (item) => item.id === 'a' })
    expect(rows.find((row) => row.id === 'a')?.muted).toBe(true)
    expect(
      rows.filter((row) => row.kind === 'line' && row.id !== 'a').some((row) => row.muted),
    ).toBe(false)
  })

  it('filters lines, orders groups first-seen, adds children, notes and count totals', () => {
    const count: GridColumn = {
      id: 'trade',
      header: 'Trade',
      width: 80,
      field: textField({ aggregate: 'count' }),
      editable: false,
    }
    const rows = buildRowModel({
      ...base,
      columns: [...columns, count],
      groupBy: [{ ...byDivision, order: 'first-seen', totals: false }],
      filter: (v) => v.cost !== 4,
      children: (item) => (item.id === 'a' ? [{ kind: 'child', label: 'Kit part' }] : []),
      notes: [{ id: 'n', kind: 'note', depth: 0, label: 'Note', values: {} }],
      grandTotal: true,
    })
    expect(shape(rows)).toEqual([
      'group-header:Div 03',
      'line:a',
      'child:Kit part',
      'group-header:Div 09',
      'line:b',
      'note:Note',
      'grand-total:Total',
    ])
    expect(rows[2].depth).toBe(2)
    expect(rows.at(-1)?.values.trade).toBe(2)
    expect(rows.at(-1)?.values.cost).toBe(3)
  })

  it('marks collapsed group headers and hides their lines', () => {
    const model = new RowModel<Item>({ ...base, groupBy: [byDivision] })
    const open = model.update(items)
    const closed = model.update(items, new Set(['/03']))
    expect(shape([...closed])).toEqual([
      'group-header:Div 03',
      'group-footer:Div 03 total',
      'group-header:Div 09',
      'line:b',
      'group-footer:Div 09 total',
    ])
    expect(closed[0].expanded).toBe(false)
    expect(closed[2]).toBe(open.find((r) => r.id === 'group:/09'))
  })

  it('finds the placeholder past the last line, over footers and the total', () => {
    const rows = buildRowModel({
      ...base,
      groupBy: [byDivision],
      grandTotal: true,
      placeholder: true,
    })
    // The last line (b) is followed by its footer, the total and the placeholder.
    expect(placeholderAfter(rows, 5)).toBe(rows.length - 1)
    expect(placeholderAfter(rows, 1)).toBeNull()
    expect(placeholderAfter(buildRowModel(base), 2)).toBeNull()
  })
})

describe('the ratio aggregate', () => {
  type Line = { id: string; hours: number; qty: { amount: number; unit: string } | null }
  const hidden = (id: string, field: GridField): GridColumn => ({
    id,
    header: id,
    width: 80,
    field,
    editable: false,
  })
  const rate = hidden('rate', {
    ...numberField(4),
    aggregate: 'ratio',
    ratio: { of: 'hours', per: 'qty' },
  })
  const rows = (lines: Line[]) =>
    buildRowModel<Line>({
      items: lines,
      id: (line) => line.id,
      columns: [hidden('hours', numberField(1)), hidden('qty', amountField(['sf', 'cy'])), rate],
      values: (line) => ({ hours: line.hours, qty: line.qty, rate: 999 }),
      groupBy: [{ key: () => 'all', label: () => 'All' }],
      grandTotal: true,
    })
  const sf = (amount: number) => ({ amount, unit: 'sf' })

  it('divides the sums, and adds none of its own lines', () => {
    const header = rows([
      { id: 'a', hours: 10, qty: sf(100) },
      { id: 'b', hours: 150, qty: sf(300) },
    ]).find((row) => row.kind === 'group-header')!
    expect(header.values.rate).toBeCloseTo(0.4, 10)
    expect(header.values.hours).toBe(160)
  })

  it('has no value over mixed units, or with nothing to divide by', () => {
    const mixed = rows([
      { id: 'a', hours: 10, qty: sf(100) },
      { id: 'b', hours: 5, qty: { amount: 3, unit: 'cy' } },
    ])
    for (const row of mixed.filter((entry) => entry.kind !== 'line')) {
      expect(row.values).not.toHaveProperty('rate')
      expect(row.values.hours).toBe(15)
    }
    const none = rows([{ id: 'a', hours: 10, qty: null }])
    expect(none.find((row) => row.kind === 'group-header')!.values).not.toHaveProperty('rate')
  })
})
