import { describe, expect, it } from 'vitest'
import type { TakeoffRow, TakeoffRowBid } from './contract/row'
import {
  cellOrigin,
  conditionLineId,
  familyCellTarget,
  gridCellWrite,
  type TakeoffBidColumns,
  workbookCellEditable,
  workbookGrid,
} from './element-grid'
import type { TakeoffElementSetup } from './row-model'
import type { FilterGridPicker } from '../ui/filter-picker'
import type { TakeoffRowField } from './contract/row'
import { takeoffWorkItemRows } from './contract/work-items'
import type { TakeoffSetupField } from './field-columns'
import { workItemFieldsOf } from './field-columns'
import { tabSheet } from './export-model'

const row = (id: `markup:${string}`, measures: TakeoffRow['measures'] = {}): TakeoffRow => ({
  id,
  projectId: 'p',
  source: {
    kind: 'measured',
    scope: { id: 'd', kind: 'document' },
    markupId: id,
    pageId: 'page',
    zones: [],
  },
  label: id,
  condition: { id: 'c', name: 'Wall', kind: 'linear' },
  status: 'priced',
  priced: true,
  categories: {},
  measures,
  inputs: {},
})

const setup: TakeoffElementSetup = {
  sets: [],
  inputs: [],
  conditions: [
    { scope: { id: 'd', kind: 'document' }, id: 'c', name: 'Wall', kind: 'linear', priced: true },
  ],
}

const bidRow = (rowId: TakeoffRow['id'], formulas?: TakeoffRowBid['formulas']): TakeoffRowBid => ({
  rowId,
  bidId: 'b',
  lineId: 'l-1',
  passId: 'p',
  role: 'base',
  included: true,
  counted: true,
  values: {},
  overrides: {},
  pendingChange: false,
  memberQuantities: {},
  ...(formulas ? { formulas } : {}),
})

const columns: TakeoffBidColumns = {
  variables: [],
  formulas: [
    {
      id: 'net height',
      name: 'Net height',
      unit: 'ft',
      text: { 'l-1': '[Height] - [Deck thickness] / 12' },
    },
    { id: 'unused', name: 'Unused', text: { 'l-1': '[Height] * 0' } },
  ],
  members: [],
}

const grid = (held: TakeoffRow[], formulas: TakeoffRowBid['formulas']) =>
  workbookGrid({
    rows: held,
    setup,
    bid: {
      rows: new Map(held.map((entry) => [entry.id, bidRow(entry.id, formulas)])),
      columns,
    },
  })

describe('blank sizes and the dot (WB69, WB77, WB80)', () => {
  const widthInput = { key: 'width', name: 'Width', kind: 'length' as const, ids: ['w'] }
  const held = (more: Partial<TakeoffRow>): TakeoffRow => ({ ...row('markup:a'), ...more })
  const tab = (entry: TakeoffRow) =>
    workbookGrid({ rows: [entry], setup: { ...setup, inputs: [widthInput] } })
  const line = (grid: ReturnType<typeof tab>) => grid.rows.find((entry) => entry.kind === 'line')!

  it('reads Needs attention and says why, with what the name reads', () => {
    const grid = tab(
      held({
        inputs: { w: { value: null, origin: 'none' } },
        blankSizes: [{ name: 'Width', fieldId: 'w' }],
        nameSizes: { text: '12×24', sizes: [{ name: 'Width', mm: 304.8 }] },
      }),
    )
    const shown = line(grid)
    expect(shown.values?.status).toBe('Needs attention')
    expect(shown.marks?.status).toEqual({
      kind: 'warning',
      title: 'No Width, so no volume. The name reads 12×24: confirm it in the Inspector.',
    })
    expect(shown.marks?.['in:width']?.kind).toBe('warning')
  })

  it('keeps its status with its sizes', () => {
    expect(line(tab(held({}))).values?.status).toBe('Ready')
  })

  it('shows the dot on a condition’s value over its family’s, and Reset to family', () => {
    const entry = held({
      inputs: { w: { value: 609.6, origin: 'condition', overFamily: true } },
    })
    const grid = tab(entry)
    expect(line(grid).marks?.['in:width']?.kind).toBe('override')
    const origin = cellOrigin(grid, entry, 'in:width', undefined)
    expect(origin?.origin).toBe('From the condition')
    expect(origin?.familyInput).toBe('w')
  })

  it('shows no dot on a condition’s value over a blank family', () => {
    const entry = held({ inputs: { w: { value: 609.6, origin: 'condition' } } })
    expect(line(tab(entry)).marks?.['in:width']).toBeUndefined()
  })
})

describe('a category’s property on a tab (WB59)', () => {
  it('shows in its unit, and the Total adds nothing up', () => {
    const rows = [
      row('markup:d:1', { 'Floor height': { value: 3657.6, origin: 'measured' } }),
      row('markup:d:2', { 'Floor height': { value: 3048, origin: 'measured' } }),
    ]
    const built = workbookGrid({
      rows,
      setup: {
        ...setup,
        lengthProperties: ['Floor height'],
        placeProperties: ['Floor height'],
      },
    })
    const column = built.columns.find((entry) => entry.id === 'm:Floor height')
    expect(column?.header).toBe('Floor height (lf)')
    expect(column?.field.aggregate).toBe('none')
    const total = built.rows.find((entry) => entry.kind !== 'line')
    expect(JSON.stringify(total)).not.toContain('22')
  })

  it('a drawn measure still adds up', () => {
    const built = workbookGrid({
      rows: [row('markup:d:1', { Length: { value: 3048, origin: 'measured' } })],
      setup,
    })
    expect(built.columns.find((entry) => entry.id === 'm:Length')?.field.aggregate).toBe('sum')
  })
})

describe('no Formulas with no bid (WE7, `WE-5d`)', () => {
  it('shows no assembly Formula column on a tab with no bid chosen', () => {
    const wall = row('markup:d:1')
    const built = workbookGrid({ rows: [wall], setup })
    expect([...built.specs.values()].some((column) => column.of === 'formula')).toBe(false)
    expect(built).not.toHaveProperty('calculations')
  })
})

describe('calculator columns (WB48)', () => {
  const values = { height: 10, 'deck thickness': 8, 'net height': 10 - 8 / 12 }

  it('show a Formula as a read-only column with its unit, and one with no value as extra (+7 cases)', () => {
    // show a Formula as a read-only column with its unit, and one with no value as extra
    {
      const wall = row('markup:d:1')
      const built = grid([wall], values)
      const column = built.columns.find((entry) => entry.id === 'fml:net height')
      expect(column?.header).toBe('Net height (ft)')
      expect(column?.editable).toBe(false)
      expect(built.extraColumns.some((entry) => entry.id === 'fml:unused')).toBe(true)
      const line = built.rows.find((entry) => entry.kind === 'line')!
      expect(workbookCellEditable(built, line, 'fml:net height', bidRow(wall.id))).toBe(false)
    }
    // the formula bar gives the formula with this row’s numbers in it
    {
      const wall = row('markup:d:1')
      const built = grid([wall], values)
      const bid = bidRow(wall.id, values)
      const origin = cellOrigin(built, wall, 'fml:net height', bid)
      expect(origin).toMatchObject({
        label: 'Net height (ft)',
        origin: 'Calculated by the assembly',
        editable: false,
        formula: { text: '[Height] - [Deck thickness] / 12', numbers: '10 - 8 / 12' },
      })
    }
    // a condition’s formula and an assembly’s of one name stay two columns, each its own
    {
      const wall = row('markup:d:1', { 'Net height': { value: 2500, origin: 'measured' } })
      const built = grid([wall], values)
      const headers = built.columns.map((column) => column.header)
      expect(headers).toContain('Net height (lf)')
      expect(headers).toContain('Net height, assembly (ft)')
    }
    // a formula field and an assembly’s row of one name say which is which; a plain field does not
    {
      const field = { key: 'net height', name: 'Net height', kind: 'length' as const, ids: ['nh'] }
      const headersOf = (cell: object) => {
        const wall = { ...row('markup:d:1'), fields: { nh: cell } } as ReturnType<typeof row>
        const built = workbookGrid({
          rows: [wall],
          setup: { ...setup, fields: [field] },
          bid: { rows: new Map([[wall.id, bidRow(wall.id, values)]]), columns },
        })
        return built.columns.map((column) => column.header)
      }
      expect(headersOf({ value: 2500, origin: 'condition', formula: '[Length] * 2' })).toContain(
        'Net height, assembly (ft)',
      )
      expect(headersOf({ value: null, origin: null })).not.toContain('Net height, assembly (ft)')
    }
    // a condition’s Formula shows in its quantity’s unit, worked out, so it takes no value
    {
      const wall = row('markup:d:1', { 'Net run': { value: 3048, origin: 'measured' } })
      const held = workbookGrid({
        rows: [wall],
        setup: {
          ...setup,
          formulas: [{ name: 'Net run', formula: '[Length] - 100', quantity: 'length' }],
        },
      })
      const column = held.specs.get('m:Net run')
      expect(column?.header).toBe('Net run (lf)')
      const line = held.rows.find((entry) => entry.kind === 'line')!
      expect(line.kind === 'line' && line.values['m:Net run']).toBeCloseTo(10)
      expect(workbookCellEditable(held, line, 'm:Net run', undefined)).toBe(false)
      expect(cellOrigin(held, wall, 'm:Net run', undefined)).toMatchObject({
        origin: 'Calculated by the condition',
        editable: false,
        formula: { text: '[Length] - 100' },
      })
    }
    // a preset of a measure’s name stays the measure, which a correction reads
    {
      const slab = row('markup:d:1', { Volume: { value: 1, origin: 'measured' } })
      const held = workbookGrid({
        rows: [slab],
        setup: { ...setup, formulas: [{ name: 'Volume', formula: '[Area] * [Depth]' }] },
      })
      const line = held.rows.find((entry) => entry.kind === 'line')!
      expect(workbookCellEditable(held, line, 'm:Volume', undefined)).toBe(true)
    }
    // reads a text or yes/no row as it is, with no total
    {
      const wall = row('markup:d:1')
      const built = grid([wall], { 'net height': 'Shore it' })
      const column = built.columns.find((entry) => entry.id === 'fml:net height')!
      expect(column.field.format('Shore it')).toBe('Shore it')
      expect(column.field.format(true)).toBe('Yes')
      expect(column.field.aggregate).toBe('none')
    }
    // no list, no column
    {
      const wall = row('markup:d:1')
      const built = workbookGrid({
        rows: [wall],
        setup,
        bid: {
          rows: new Map([[wall.id, bidRow(wall.id)]]),
          columns: { variables: [], members: [] },
        },
      })
      expect(built.columns.some((column) => column.id.startsWith('fml:'))).toBe(false)
    }
  })
})

describe('Net volume, a Formula beside the gross Volume (WB86)', () => {
  const volume = { Volume: { value: 2 * 27 * 304.8 ** 3, origin: 'measured' as const } }
  const beam = (id: `markup:${string}`) => row(id, volume)
  const a = beam('markup:d:1')
  const b = beam('markup:d:2')
  const net = (cy: number) => ({ 'net volume': cy })
  const netColumns: TakeoffBidColumns = {
    variables: [],
    formulas: [
      {
        id: 'net volume',
        name: 'Net volume',
        unit: 'cy',
        text: { 'l-1': '[Width] * [Projection] / 144 * [Length] / 27' },
      },
    ],
    members: [],
  }
  const bid = {
    rows: new Map([
      [a.id as string, bidRow(a.id, net(1.5))],
      [b.id as string, bidRow(b.id, net(1.25))],
    ]),
    columns: netColumns,
  }
  const familyColumn = { choices: [{ id: 'new', name: 'New family…' }] }
  const header = 'Net volume (cy)'
  const lineOf = (built: ReturnType<typeof workbookGrid>, id: string) =>
    built.rows.find((entry) => entry.id === id)!

  it('shows on a tab beside the Volume, each row its own, with no total', () => {
    const built = workbookGrid({ rows: [a, b], setup, bid })
    const headers = built.columns.map((entry) => entry.header)
    expect(headers).toEqual(expect.arrayContaining(['Volume (cy)', header]))
    expect(built.columns.find((entry) => entry.header === header)?.band?.tone).toBe('calculated')
    expect(lineOf(built, a.id).values['m:Volume']).toBeCloseTo(2)
    expect(lineOf(built, a.id).values['fml:net volume']).toBe(1.5)
    expect(lineOf(built, b.id).values['fml:net volume']).toBe(1.25)
    const total = built.rows.find((entry) => entry.kind === 'grand-total')
    expect(total?.values['fml:net volume']).toBeUndefined()
  })

  it('shows nothing with no bid chosen: no book Formulas any more (WE7, `WE-5d`)', () => {
    const built = workbookGrid({ rows: [a, b], setup })
    expect(built.columns.map((entry) => entry.header)).not.toContain(header)
    expect(built.extraColumns.map((entry) => entry.header)).not.toContain(header)
  })

  it('on Unsorted the Family column picks in the family picker, by path, ways forward pinned', () => {
    const family = { id: 'f1', name: 'Walls > CIP walls' }
    const built = workbookGrid({
      rows: [a, b],
      setup,
      familyColumn: {
        choices: [{ id: 'f1', name: 'Walls > CIP walls', family }, ...familyColumn.choices],
      },
    })
    const picker = built.columns.find((entry) => entry.header === 'Family')?.field.picker as
      | FilterGridPicker
      | undefined
    expect(picker?.records.map(({ value, title, group }) => ({ value, title, group }))).toEqual([
      { value: 'f1', title: 'CIP walls', group: 'Walls' },
    ])
    const pinned = picker?.pinned?.(a.id, 'f1') ?? []
    expect(pinned.map((section) => section.options.map((option) => option.value))).toEqual([
      ['', 'new'],
      ['f1'],
    ])
  })

  it('on Unsorted a condition priced by its own adds its rows up on its line', () => {
    const lineId = conditionLineId('d', 'c')
    const built = workbookGrid({
      rows: [a, b],
      setup,
      bid,
      familyColumn,
      openLines: new Set([lineId]),
    })
    expect(built.columns.map((entry) => entry.header)).toContain(header)
    expect(lineOf(built, lineId).values['fml:net volume']).toBe(2.75)
    expect(lineOf(built, lineId).values['m:Volume']).toBeCloseTo(4)
    expect(lineOf(built, a.id).values['fml:net volume']).toBe(1.5)
    const unopened = workbookGrid({ rows: [a, b], setup, bid, familyColumn })
    expect(lineOf(unopened, lineId).values['fml:net volume']).toBe(2.75)
  })

  it('on Unsorted a height has no sum: its line says it only if every row does', () => {
    const lineId = conditionLineId('d', 'c')
    const built = workbookGrid({
      rows: [a, b],
      setup,
      bid: {
        rows: new Map([
          [a.id as string, bidRow(a.id, { 'net height': 9 })],
          [b.id as string, bidRow(b.id, { 'net height': 8 })],
        ]),
        columns,
      },
      familyColumn,
    })
    expect(lineOf(built, lineId).values['fml:net height']).toBeNull()
  })
})

describe('a tab’s cells', () => {
  const thickness = {
    key: 'thickness',
    name: 'Thickness',
    kind: 'length' as const,
    ids: ['f-t'],
  }
  const scope = { sets: [], inputs: [thickness] }
  const wall = (mm: number): TakeoffRow => ({
    ...row('markup:a'),
    inputs: { 'f-t': { value: mm, origin: 'condition' } },
  })
  const ofInch = { code: 'in', metres: 0.0254, system: 'imperial' as const }

  it('shows no choice on a group or total row, only on a line with none', () => {
    const conditions = [setup.conditions[0]!, { ...setup.conditions[0]!, id: 'c2', name: 'Two' }]
    const two: TakeoffRow = {
      ...row('markup:b'),
      condition: { id: 'c2', name: 'Two', kind: 'linear' },
    }
    const made = workbookGrid({
      rows: [row('markup:a'), two],
      setup: {
        ...setup,
        conditions,
        sets: [{ key: 's', name: 'Built on', ids: ['s'], values: ['Mat'] }],
      },
    })
    const cells = (kind: string) =>
      made.rows
        .filter((entry) => entry.kind === kind)
        .map((entry) =>
          made.columns.find((c) => c.id === 'cat:s')!.field.format(entry.values['cat:s']),
        )
    expect(cells('line')).toEqual(['(No value)', '(No value)'])
    expect(new Set([...cells('group-header'), ...cells('grand-total')])).toEqual(new Set(['']))
  })

  it('shows a length input in its variable’s unit, and takes what is typed in it', () => {
    const held = wall(16 * 25.4)
    const made = workbookGrid({
      rows: [held],
      setup: { ...setup, ...scope },
      inputUnits: { thickness: ofInch },
    })
    const column = made.columns.find((entry) => entry.id === 'in:thickness')!
    expect(column.header).toBe('Thickness (in)')
    expect(made.rows[0]!.values['in:thickness']).toBeCloseTo(16, 9)
    const write = gridCellWrite(made, held, 'in:thickness', 12, null)
    expect(write?.value).toBeCloseTo(12 * 25.4, 9)
  })

  it('keeps a length input in the system’s unit with none, or one of the other system', () => {
    const held = wall(16 * 25.4)
    const plain = workbookGrid({ rows: [held], setup: { ...setup, ...scope } })
    expect(plain.columns.find((entry) => entry.id === 'in:thickness')!.header).toBe(
      'Thickness (lf)',
    )
    expect(plain.rows[0]!.values['in:thickness']).toBeCloseTo(16 / 12, 9)
    const metric = workbookGrid({
      rows: [held],
      setup: { ...setup, ...scope },
      system: 'metric',
      inputUnits: { thickness: ofInch },
    })
    expect(metric.columns.find((entry) => entry.id === 'in:thickness')!.header).toBe(
      'Thickness (m)',
    )
  })
})

describe('bands, the row’s $ and groups', () => {
  const bid = {
    rows: new Map([
      [
        'markup:a',
        { ...bidRow('markup:a'), memberQuantities: { m: 2 }, amount: 12.5 } satisfies TakeoffRowBid,
      ],
    ]),
    columns: { variables: [], members: [{ id: 'm', name: 'Forms', unit: 'sf' }] },
  }
  const rows = [row('markup:a', { Length: { value: 3048, origin: 'measured' } })]

  it('names whose each column is, with the $ pinned last', () => {
    const grid = workbookGrid({ rows, setup, bid, bidName: 'Bid A' })
    const last = grid.columns[grid.columns.length - 1]
    expect(last).toMatchObject({ header: '$', pinEnd: true, editable: false })
    expect(last?.band).toMatchObject({ label: 'Bid A', tone: 'bid' })
    expect(grid.columns[0]?.band?.tone).toBe('takeoff')
    expect(grid.columns.find((c) => c.id === 'mem:m')?.band?.tone).toBe('calculated')
    expect(grid.rows.find((r) => r.kind === 'line')?.values['bid:amount']).toBe(12.5)
  })
  it('has no bands with nothing to tell apart, and no $ with none computed', () => {
    expect(workbookGrid({ rows, setup }).columns.some((c) => c.band)).toBe(false)
    const none = { ...bid, rows: new Map([['markup:a', bidRow('markup:a')]]) }
    expect(workbookGrid({ rows, setup, bid: none }).columns.some((c) => c.header === '$')).toBe(
      false,
    )
  })
  it('counts the calculated columns, and shows those with no value when asked', () => {
    const columns = { variables: [], members: [...bid.columns.members, { id: 'n', name: 'Ties' }] }
    const hidden = workbookGrid({ rows, setup, bid: { ...bid, columns } })
    expect(hidden.calculatedCounts).toEqual({ shown: 1, total: 2 })
    const all = workbookGrid({ rows, setup, bid: { ...bid, columns }, showAllCalculated: true })
    expect(all.calculatedCounts).toEqual({ shown: 2, total: 2 })
  })
  it('groups by a category set, by family, or by condition', () => {
    const sets: TakeoffElementSetup['sets'] = [
      { key: 'zone', name: 'Zone', ids: ['s'], values: ['East'] },
    ]
    const twoRows = [
      {
        ...rows[0]!,
        family: { id: 'f', name: 'CIP' },
        categories: { s: { value: 'East', origin: 'row' } },
      },
      row('markup:b'),
    ] as TakeoffRow[]
    const tab = { ...setup, sets }
    const labels = (grid: ReturnType<typeof workbookGrid>) =>
      grid.rows.filter((r) => r.kind === 'group-header').map((r) => r.label)
    expect(labels(workbookGrid({ rows: twoRows, setup: tab, groupBy: { set: 'zone' } }))).toEqual([
      'East',
      '(No value)',
    ])
    expect(labels(workbookGrid({ rows: twoRows, setup: tab, groupBy: 'family' }))).toEqual([
      'CIP',
      'No family',
    ])
    expect(workbookGrid({ rows: twoRows, setup: tab }).groupChoices.map((c) => c.label)).toEqual([
      'Family',
      'Zone',
    ])
  })
})

describe('the Family column (WB65)', () => {
  const scope = { id: 'd', kind: 'document' } as const
  const two: TakeoffElementSetup = {
    ...setup,
    conditions: [
      ...setup.conditions,
      { scope, id: 'e', name: 'Empty', kind: 'area', priced: false },
      {
        scope: { id: 'd2', kind: 'document' },
        id: 'e',
        name: 'Empty',
        kind: 'area',
        priced: false,
      },
      { scope, id: 'x', name: 'Default', kind: 'area', priced: false, seeded: true },
    ],
  }
  const familyColumn = {
    choices: [
      { id: 'f', name: 'Walls › CIP' },
      { id: 'new', name: 'New family…' },
    ],
  }
  const measured = (id: `markup:${string}`, length: number) =>
    row(id, { Length: { value: length, origin: 'measured' } })
  const grid = workbookGrid({
    rows: [measured('markup:a', 1000), measured('markup:b', 2000)],
    setup: {
      ...two,
      sets: [{ key: 'lvl', name: 'Level', ids: ['s'], values: ['L1'] }],
      inputs: [{ key: 'w', name: 'Width', kind: 'length', ids: ['w'] }],
    },
    familyColumn,
  })
  const lineId = conditionLineId('d', 'c')
  const line = grid.rows.find((r) => r.id === lineId)!
  const open = workbookGrid({
    rows: [measured('markup:a', 1000), measured('markup:b', 2000)],
    setup: two,
    familyColumn,
    openLines: new Set([lineId]),
  })

  it('shows the name, then the Family dropdown, the status and the quantities (+11 cases)', () => {
    // shows the name, then the Family dropdown, the status and the quantities
    {
      expect(grid.columns.map((c) => c.header).slice(0, 4)).toEqual([
        'Condition',
        'Family',
        'Status',
        'Length (lf)',
      ])
      expect(line.values.source).toBe('Wall')
      expect(grid.columns[1]?.field.format(line.values.family)).toBe('No family')
      expect(line.values.status).toBe('Ready')
    }
    // hides what says nothing of a condition, under Show hidden columns (log 28)
    {
      const shown = grid.columns.map((c) => c.id)
      expect(shown).not.toContain('cat:lvl')
      expect(shown).not.toContain('in:w')
      expect(grid.extraColumns.map((c) => c.id)).toEqual(
        expect.arrayContaining(['cat:lvl', 'in:w']),
      )
      expect(grid.frozen).toBe(0)
    }
    // shows one line per condition, its rows behind the arrow
    {
      expect(grid.rows.filter((r) => r.id === 'markup:a' || r.id === 'markup:b')).toEqual([])
      expect(line).toMatchObject({ kind: 'line', expandable: true, expanded: false })
      expect(open.rows.map((r) => r.id).slice(0, 3)).toEqual([lineId, 'markup:a', 'markup:b'])
      expect(open.rows.find((r) => r.id === lineId)?.expanded).toBe(true)
      expect(open.rows.find((r) => r.id === 'markup:a')?.depth).toBe(1)
    }
    // adds up its rows, open or not, and counts them once in the Total
    {
      const total = (built: typeof grid) => built.rows.find((r) => r.kind === 'grand-total')
      const feet = (2000 + 1000) / 304.8
      expect(line.values['m:Length']).toBeCloseTo(feet)
      expect(total(grid)?.values['m:Length']).toBeCloseTo(feet)
      expect(total(open)?.values['m:Length']).toBeCloseTo(feet)
      expect(total(grid)?.values.source).toBe(3)
    }
    // shows the dropdown once per condition, and a row still stands for its condition
    {
      const sheet = open.rows.find((r) => r.id === 'markup:a')!
      expect(workbookCellEditable(open, sheet, 'family', undefined)).toBe(false)
      expect(open.columns[1]?.field.format(sheet.values.family)).toBe('')
      expect(workbookCellEditable(open, open.rows[0]!, 'family', undefined)).toBe(true)
      expect(familyCellTarget(open, 'markup:a')).toEqual({ scopeId: 'd', conditionId: 'c' })
      expect(familyCellTarget(grid, lineId)).toEqual({ scopeId: 'd', conditionId: 'c' })
    }
    // takes no write on a line: its rows do
    {
      const held = open.byRow.get(lineId)!
      expect(workbookCellEditable(open, open.rows[0]!, 'm:Length', undefined)).toBe(false)
      expect(held.readOnly?.code).toBe('condition-line')
      const origin = cellOrigin(open, held, 'm:Length', undefined)
      expect(origin).toMatchObject({ editable: false, text: '9.84' })
      expect(origin?.note).toContain('Open the arrow')
    }
    // moves the whole condition, and writes no cell
    {
      expect(gridCellWrite(grid, row('markup:a'), 'family', 'f', null)).toBeNull()
    }
    // gives a condition with no rows one line, moved and nothing else
    {
      const empties = grid.rows.filter((r) => r.values.status === 'No rows yet')
      expect(empties.map((r) => r.values.source)).toEqual(['Empty', 'Default'])
      const empty = empties[0]!
      expect(empty.muted).toBe(true)
      expect(empty.expandable).toBeUndefined()
      expect(workbookCellEditable(grid, empty, 'family', undefined)).toBe(true)
      expect(workbookCellEditable(grid, empty, 'status', undefined)).toBe(false)
    }
    // leaves a Default out
    {
      const shown = grid.rows.find((r) => r.values.source === 'Default')!
      expect(familyCellTarget(grid, shown.id)).toBeNull()
      expect(workbookCellEditable(grid, shown, 'family', undefined)).toBe(false)
    }
    // reads the status of the row that most needs a person
    {
      const rows = [
        measured('markup:a', 1000),
        { ...measured('markup:b', 2000), blankSizes: [{ name: 'Width', fieldId: 'w' }] },
      ]
      const built = workbookGrid({ rows, setup, familyColumn })
      const shown = built.rows.find((r) => r.id === lineId)!
      expect(shown.values.status).toBe('Needs attention')
      expect(shown.marks?.status).toMatchObject({ kind: 'warning' })
    }
    // offers no other grouping: it would show the dropdown again
    {
      expect(grid.groupChoices.map((choice) => choice.id)).toEqual(['condition'])
      const asked = workbookGrid({
        rows: [measured('markup:a', 1000)],
        setup,
        familyColumn,
        groupBy: 'family',
      })
      expect(asked.rows.filter((r) => r.kind === 'group-header')).toEqual([])
    }
    // is there only when asked for
    {
      const plain = workbookGrid({ rows: [row('markup:a')], setup: two })
      expect(plain.columns.some((c) => c.header === 'Family')).toBe(false)
      expect(plain.conditionLines.size).toBe(0)
    }
  })
})

describe('a row’s status on the grid (WB74)', () => {
  const blank = { blankSizes: [{ name: 'Width', fieldId: 'w' }] }
  const entry = row('markup:r')
  const statusOf = (built: ReturnType<typeof workbookGrid>, id: string) =>
    built.rows.find((shown) => shown.id === id)?.values.status

  it('follows the bid chosen: no line is Not priced, whatever the family has', () => {
    const bid = { rows: new Map<string, TakeoffRowBid>(), columns }
    const grid = workbookGrid({ rows: [entry], setup, bid })
    expect(statusOf(grid, entry.id)).toBe('Not priced')
    expect(grid.rows.find((shown) => shown.id === entry.id)?.marks?.status).toEqual({
      kind: 'title',
      title: 'This bid has no line for it yet.',
    })
  })

  it('reads Other estimate for a book the bid calls another’s, with a title and no group word (PO26)', () => {
    const bid = {
      rows: new Map<string, TakeoffRowBid>(),
      otherBooks: new Set(['book-b']),
      columns,
    }
    const grid = workbookGrid({ rows: [{ ...entry, bookId: 'book-b' }], setup, bid })
    expect(statusOf(grid, entry.id)).toBe('Other estimate')
    expect(grid.rows.find((shown) => shown.id === entry.id)?.marks?.status).toEqual({
      kind: 'title',
      title: 'Priced from a book this bid does not list, so it is another estimate’s.',
    })
  })

  it('reads In bid and Excluded from the bid’s side of the row', () => {
    const side = (included: boolean) => ({
      rows: new Map([[entry.id as string, { ...bidRow(entry.id), included }]]),
      columns,
    })
    expect(statusOf(workbookGrid({ rows: [entry], setup, bid: side(true) }), entry.id)).toBe(
      'In bid',
    )
    expect(statusOf(workbookGrid({ rows: [entry], setup, bid: side(false) }), entry.id)).toBe(
      'Excluded',
    )
  })

  it('stays blank while the bid is on its way, but for a blank size', () => {
    const reading = { rows: [entry], setup, bidReading: true }
    expect(statusOf(workbookGrid(reading), entry.id)).toBeNull()
    const held = { ...entry, ...blank }
    expect(statusOf(workbookGrid({ ...reading, rows: [held] }), entry.id)).toBe('Needs attention')
  })

  it('says it in the formula bar too', () => {
    const grid = workbookGrid({ rows: [entry], setup })
    expect(cellOrigin(grid, entry, 'status', undefined)?.text).toBe('Ready')
  })

  it('names a group Not priced only when its rows read so (log 58)', () => {
    const one = { scope: { id: 'd', kind: 'document' as const }, kind: 'linear', priced: false }
    const two: TakeoffElementSetup = {
      ...setup,
      conditions: [...setup.conditions, { ...one, id: 'c2', name: 'Curb' }],
    }
    const curb = { ...row('markup:k'), condition: { id: 'c2', name: 'Curb', kind: 'linear' } }
    const grid = workbookGrid({
      rows: [entry, { ...curb, priced: false, status: 'unpriced' }],
      setup: two,
    })
    const heads = grid.rows.filter((shown) => shown.kind === 'group-header')
    expect(heads.map((shown) => shown.label)).toEqual(['Wall', 'Curb · Not priced'])
  })

  it('has no total line under a group of one row, and keeps one under two (log 18)', () => {
    const two: TakeoffElementSetup = {
      ...setup,
      conditions: [...setup.conditions, { ...setup.conditions[0]!, id: 'c2', name: 'Curb' }],
    }
    const curb = { ...row('markup:k'), condition: { id: 'c2', name: 'Curb', kind: 'linear' } }
    const grid = workbookGrid({ rows: [entry, row('markup:s'), curb], setup: two })
    const footers = grid.rows.filter((shown) => shown.kind === 'group-footer')
    expect(footers.map((shown) => shown.label)).toEqual(['Wall total'])
  })
})

describe('Include on a row its bid has no line for (WB70)', () => {
  const bid = { rows: new Map<string, TakeoffRowBid>(), columns }
  const line = row('markup:r')

  it('takes the click, so the write can bind it or say why it cannot', () => {
    const grid = workbookGrid({ rows: [line], setup, bid })
    const gridRow = grid.rows.find((entry) => entry.id === line.id)!
    expect(workbookCellEditable(grid, gridRow, 'bid:include', undefined)).toBe(true)
    expect(gridCellWrite(grid, line, 'bid:include', true, 'b')).toMatchObject({
      field: { kind: 'include' },
      value: true,
      scope: { scope: 'bid', bidId: 'b' },
    })
  })

  it('a bid’s variable still needs a line', () => {
    const grid = workbookGrid({
      rows: [line],
      setup,
      bid: { rows: bid.rows, columns: { ...columns, variables: [{ id: 'v', name: 'Rate' }] } },
    })
    const gridRow = grid.rows.find((entry) => entry.id === line.id)!
    expect(workbookCellEditable(grid, gridRow, 'var:v', undefined)).toBe(false)
  })

  it('stays shut on a read-only row', () => {
    const shut = { ...line, readOnly: { code: 'bid-owned', message: 'No.' } } as TakeoffRow
    const grid = workbookGrid({ rows: [shut], setup, bid })
    const gridRow = grid.rows.find((entry) => entry.id === line.id)!
    expect(workbookCellEditable(grid, gridRow, 'bid:include', undefined)).toBe(false)
  })
})

describe('a set its family does not use (TK28)', () => {
  const sets = [{ key: 's', name: 'Column type', ids: ['s'], values: ['Gravity'] }]
  const limited: TakeoffElementSetup = { ...setup, sets }
  const off: TakeoffRow = { ...row('markup:a'), setsNotUsed: ['s'] }
  const on: TakeoffRow = {
    ...row('markup:b'),
    categories: { s: { value: 'Gravity', origin: 'row' } },
  }
  const read = () => workbookGrid({ rows: [off, on], setup: limited })

  it('greys the cell, empty, with the reason', () => {
    const shown = read()
    const line = shown.rows.find((entry) => entry.id === off.id)!
    expect(line.marks?.['cat:s']).toEqual({
      kind: 'off',
      title: 'Column type is not used by this family',
    })
    expect(line.values['cat:s']).toBeUndefined()
    expect(shown.rows.find((entry) => entry.id === on.id)?.values['cat:s']).toBe('Gravity')
  })

  it('groups a row with no such set apart from (No value)', () => {
    const blank = { ...row('markup:c') }
    const shown = workbookGrid({ rows: [off, on, blank], setup: limited, groupBy: { set: 's' } })
    const groups = shown.rows.filter((r) => r.kind === 'group-header').map((r) => r.label)
    expect(groups).toEqual(expect.arrayContaining(['Not used', 'Gravity', '(No value)']))
  })

  it('takes no edit and no write', () => {
    const shown = read()
    const line = shown.rows.find((entry) => entry.id === off.id)!
    expect(workbookCellEditable(shown, line, 'cat:s', undefined)).toBe(false)
    expect(gridCellWrite(shown, off, 'cat:s', 'Gravity', null)).toBeNull()
    expect(cellOrigin(shown, off, 'cat:s', undefined)?.note).toBe(
      'Column type is not used by this family.',
    )
    const other = shown.rows.find((entry) => entry.id === on.id)!
    expect(workbookCellEditable(shown, other, 'cat:s', undefined)).toBe(true)
  })
})

describe('a saved column order keeps the bands together', () => {
  const deck: TakeoffRow = {
    ...row('markup:a', { Area: { value: 100, origin: 'measured' } }),
    condition: { id: 'c', name: 'Deck', kind: 'area' },
  }
  const priced: TakeoffRowBid = {
    ...bidRow(deck.id),
    values: { lf: 1.2 },
    memberQuantities: { m1: 5 },
  }
  const bands = (savedLayout?: { order: string[] }) =>
    workbookGrid({
      rows: [deck],
      setup: { ...setup, conditions: [{ ...setup.conditions[0]!, name: 'Deck', kind: 'area' }] },
      showAllCalculated: true,
      bidName: 'Estimate',
      ...(savedLayout ? { savedLayout } : {}),
      bid: {
        rows: new Map([[deck.id, priced]]),
        columns: {
          variables: [{ id: 'lf', name: 'Labor factor' }],
          members: [{ id: 'm1', name: 'Concrete', unit: 'cy' }],
        } as unknown as TakeoffBidColumns,
      },
    }).columns.map((column) => column.band?.id)

  it('takeoff, then calculated, then the bid, each once, with or without a saved order', () => {
    const once = ['takeoff', 'takeoff', 'takeoff', 'calculated', 'bid', 'bid', 'bid']
    expect(bands()).toEqual(once)
    expect(bands({ order: ['Labor factor', 'Area', 'Role'] })).toEqual(once)
  })
})

describe('element-grid-work-items', () => {
  const cell = (fieldId: string, more: Partial<TakeoffRowField>): TakeoffRowField => ({
    fieldId,
    name: fieldId,
    kind: 'number',
    value: null,
    origin: 'default',
    ...more,
  })

  const row = (
    id: `markup:${string}`,
    measures: Record<string, number | null>,
    fields: Record<string, TakeoffRowField> = {},
  ): TakeoffRow => ({
    id,
    projectId: 'p',
    source: {
      kind: 'measured',
      scope: { id: 'd', kind: 'document' },
      markupId: id,
      pageId: 'page',
      zones: [],
    },
    label: id,
    condition: { id: 'c', name: 'Deck', kind: 'area' },
    status: 'unpriced',
    priced: false,
    categories: {},
    measures: Object.fromEntries(
      Object.entries(measures).map(([name, value]) => [
        name,
        { value, origin: 'measured' as const },
      ]),
    ),
    inputs: {},
    fields: {
      mix: cell('mix', { kind: 'choice', value: '4000' }),
      ...fields,
    },
  })

  const fields: TakeoffSetupField[] = [
    { key: 'mix', name: 'Mix', kind: 'choice', ids: ['mix'], choices: ['4000', '5000'] },
    {
      key: 't-concrete',
      name: 'Concrete',
      kind: 'number',
      ids: ['concrete'],
      templateId: 't-concrete',
      quantity: 'volume',
      readOnly: true,
      workItem: {
        pricedBy: { kind: 'table', bookId: 'b', recordId: 'table-mix', name: 'Concrete by mix' },
        splitLinesBy: ['mix'],
      },
    },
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
      key: 't-caps',
      name: 'Cap concrete',
      kind: 'number',
      ids: ['caps'],
      templateId: 't-caps',
      unit: 'EA',
      workItem: {},
    },
  ]

  const setup: TakeoffElementSetup = {
    sets: [],
    inputs: [],
    fields,
    conditions: [
      { scope: { id: 'd', kind: 'document' }, id: 'c', name: 'Deck', kind: 'area', priced: false },
    ],
  }

  /** 1 CY in mm³. */
  const CY = 764554857.984

  const rows = [
    row('markup:a', { Area: 1000, Concrete: 2 * CY, Rebar: 300, 'Cap concrete': 0 }),
    row('markup:b', { Area: 500, Concrete: CY, Rebar: 150, 'Cap concrete': 0 }),
    row('markup:c', { Area: 200, Concrete: null, Rebar: 0, 'Cap concrete': 0 }),
  ]

  const line = (grid: ReturnType<typeof workbookGrid>, id: string) =>
    grid.rows.find((entry) => entry.kind === 'line' && entry.id === id)!
  const total = (grid: ReturnType<typeof workbookGrid>) =>
    grid.rows.find((entry) => entry.kind === 'grand-total')!

  describe('work item columns (WE7)', () => {
    const grid = workbookGrid({ rows, setup, system: 'imperial' })
    const ids = grid.columns.map((column) => column.id)
    const all = [...grid.columns, ...grid.extraColumns].map((column) => column.id)

    it('puts work items in a band of their own after every field and measure column (+10 cases)', () => {
      // puts work items in a band of their own after every field and measure column
      {
        expect(all).not.toContain('fld:t-concrete')
        const first = ids.indexOf('wi:t-concrete')
        expect(first).toBeGreaterThan(ids.indexOf('m:Area'))
        expect(first).toBeGreaterThan(ids.indexOf('fld:mix'))
        expect(ids.indexOf('wi:t-rebar')).toBe(first + 1)
        const band = grid.columns[first].band
        expect(band).toMatchObject({ id: 'workItems', label: 'Work items · 2 of 3 shown' })
        expect(grid.columns[0].band?.id).toBe('takeoff')
        // A work item's measure shows once, as its column.
        expect(all).not.toContain('m:Concrete')
      }
      // names Priced by on the header’s second line: the code, a table, or No item
      {
        const spec = (id: string) => grid.specs.get(id)
        const pricedBy = (id: string) => {
          const held = spec(id)
          return held?.of === 'workItem' ? held.pricedBy : null
        }
        expect(pricedBy('wi:t-rebar')).toBe('03-2100')
        expect(pricedBy('wi:t-concrete')).toBe('▦ Concrete by mix')
        expect(pricedBy('wi:t-caps')).toBe('No item')
        const tabled = workbookGrid({
          rows,
          setup,
          workItemTables: new Map([['table-mix', 'Mix']]),
        })
        const concrete = tabled.specs.get('wi:t-concrete')
        expect(concrete?.of === 'workItem' && concrete.pricedBy).toBe('▦ by Mix')
        expect(concrete?.header).toBe('Concrete (cy)')
      }
      // draws Priced by in the header as its sub-label; other columns have none
      {
        const tabled = workbookGrid({
          rows,
          setup,
          workItemTables: new Map([['table-mix', 'Mix']]),
        })
        const column = (id: string) => tabled.columns.find((entry) => entry.id === id)
        expect(column('wi:t-concrete')).toMatchObject({
          header: 'Concrete (cy)',
          subHeader: '▦ by Mix',
        })
        expect(column('wi:t-rebar')?.subHeader).toBe('03-2100')
        expect(
          tabled.columns
            .filter((entry) => !entry.id.startsWith('wi:'))
            .some((entry) => entry.subHeader),
        ).toBe(false)
      }
      // gives a work item column a width that fits its name, within 110 to 200 px
      {
        const named = workbookGrid({
          rows,
          setup: {
            ...setup,
            fields: fields.map((field) =>
              field.key === 't-rebar'
                ? { ...field, name: 'Set and strip deck forms', unit: 'SF' }
                : field.key === 't-caps'
                  ? { ...field, name: 'Caps' }
                  : field,
            ),
          },
          workItemTables: new Map([['table-mix', 'Mix']]),
        })
        const width = (id: string) =>
          [...named.columns, ...named.extraColumns].find((entry) => entry.id === id)?.width ?? 0
        expect(width('wi:t-caps')).toBe(110)
        // "Concrete (cy)" over "▦ by Mix".
        expect(width('wi:t-concrete')).toBe(118)
        expect(width('wi:t-rebar')).toBe(200)
      }
      // reads a table by its name and axes, an item by code and name, where the reading named them
      {
        const named = workbookGrid({
          rows,
          setup: {
            ...setup,
            fields: fields.map((field) =>
              field.key === 't-concrete'
                ? {
                    ...field,
                    workItem: {
                      ...field.workItem,
                      pricedBy: {
                        kind: 'table' as const,
                        bookId: 'b',
                        recordId: 'table-mix',
                        name: 'Concrete by mix',
                        by: 'Mix',
                      },
                    },
                  }
                : field.key === 't-rebar'
                  ? {
                      ...field,
                      workItem: {
                        pricedBy: {
                          kind: 'item' as const,
                          bookId: 'b',
                          recordId: 'i1',
                          name: '03-2100',
                          label: 'Rebar, placed',
                        },
                      },
                    }
                  : field,
            ),
          },
        })
        const spec = (id: string) => {
          const held = named.specs.get(id)
          return held?.of === 'workItem' ? [held.pricedBy, held.pricedByWords] : null
        }
        expect(spec('wi:t-concrete')).toEqual(['▦ by Mix', 'Table by Mix'])
        expect(spec('wi:t-rebar')).toEqual(['03-2100', '03-2100 Rebar, placed'])
      }
      // never shows a table’s id: a name that is the id reads "A table"
      {
        const bare = workbookGrid({
          rows,
          setup: {
            ...setup,
            fields: fields.map((field) =>
              field.key === 't-concrete'
                ? {
                    ...field,
                    workItem: {
                      pricedBy: {
                        kind: 'table' as const,
                        bookId: 'b',
                        recordId: 'lt-dk-rental',
                        name: 'lt-dk-rental',
                      },
                    },
                  }
                : field,
            ),
          },
        })
        const concrete = bare.specs.get('wi:t-concrete')
        expect(concrete?.of === 'workItem' && [concrete.pricedBy, concrete.pricedByWords]).toEqual([
          '▦ A table',
          'A table',
        ])
      }
      // reads each row’s quantity in the work item’s unit, read-only, and the Total sums them
      {
        expect(line(grid, 'markup:a').values?.['wi:t-concrete']).toBeCloseTo(2)
        expect(line(grid, 'markup:c').values?.['wi:t-concrete']).toBeNull()
        expect(line(grid, 'markup:c').values?.['wi:t-rebar']).toBe(0)
        expect(total(grid).values?.['wi:t-concrete']).toBeCloseTo(3)
        expect(total(grid).values?.['wi:t-rebar']).toBe(450)
        const [concrete, rebar] = takeoffWorkItemRows(workItemFieldsOf(setup), rows, {
          elementId: 'e',
        })
        expect(concrete.total / CY).toBeCloseTo(total(grid).values?.['wi:t-concrete'] as number)
        expect(rebar.total).toBe(total(grid).values?.['wi:t-rebar'])
        const at = line(grid, 'markup:a')
        expect(workbookCellEditable(grid, at, 'wi:t-rebar', undefined)).toBe(false)
        expect(gridCellWrite(grid, rows[0], 'wi:t-rebar', 5, null)).toBeNull()
        expect(cellOrigin(grid, rows[0], 'wi:t-rebar', undefined)?.origin).toContain('03-2100')
      }
      // warns on a row its formula leaves blank: it is in no estimate line
      {
        expect(line(grid, 'markup:c').marks?.['wi:t-concrete']).toMatchObject({ kind: 'warning' })
      }
      // WE34: shows a work item with a quantity, keeps one with none in Columns, and counts them
      {
        expect(ids).toContain('wi:t-concrete')
        expect(ids).not.toContain('wi:t-caps')
        expect(grid.extraColumns.map((column) => column.id)).toContain('wi:t-caps')
        expect(grid.workItemsHidden).toBe(1)
        expect(grid.workItemMenu.withQuantity.map((entry) => entry.key)).toEqual([
          't-concrete',
          't-rebar',
        ])
        expect(grid.workItemMenu.none).toMatchObject([
          { key: 't-caps', columnId: 'wi:t-caps', total: 0, shown: false, pricedBy: 'No item' },
        ])
        expect(grid.workItemMenu.withQuantity[0].shownTotal).toBeCloseTo(3)
      }
      // WE34: the tab’s default shows a work item with no quantity; hidden by it, a quantity shows it
      {
        const listed = workbookGrid({
          rows,
          setup,
          savedLayout: { order: ['Cap concrete'], hidden: ['Rebar'] },
        })
        const shown = listed.columns.map((column) => column.id)
        expect(shown).toContain('wi:t-caps')
        // Not in the default's order, nor shown by it, but it has a quantity.
        expect(shown).toContain('wi:t-concrete')
        expect(shown).toContain('wi:t-rebar')
        expect(listed.workItemsHidden).toBe(0)
        expect(listed.columns.find((column) => column.id === 'wi:t-caps')?.band?.label).toBe(
          'Work items',
        )
        const unhidden = workbookGrid({
          rows: rows.map((entry) => ({ ...entry, measures: { Area: entry.measures.Area } })),
          setup,
          savedLayout: { order: ['Cap concrete'], hidden: [] },
        })
        expect(unhidden.columns.map((column) => column.id)).toEqual(
          expect.not.arrayContaining(['wi:t-concrete', 'wi:t-rebar']),
        )
        expect(unhidden.workItemsHidden).toBe(2)
      }
      // shows work items whatever the preference says: a work item is no field column
      {
        const grid = workbookGrid({ rows, setup, system: 'imperial' })
        const columns = [...grid.columns, ...grid.extraColumns].map((column) => column.id)
        expect(columns).not.toContain('fld:t-concrete')
        expect(columns).toContain('wi:t-concrete')
      }
    })
  })

  describe('the export of work item columns (WE7)', () => {
    it('names them under their band with unit and Priced by, and exports the cells as shown', () => {
      const grid = workbookGrid({ rows, setup, system: 'imperial' })
      const sheet = tabSheet({
        grid,
        element: {
          id: 'decks',
          label: 'Decks',
          selector: { conditions: [] },
          revision: 'r',
          rowCount: rows.length,
          standing: [],
          totals: [],
        },
      })
      expect(sheet.notes).toEqual([
        'Work items: Concrete (cy), priced by Table Concrete by mix; Rebar (LB), priced by 03-2100.',
      ])
      const at = sheet.headers.indexOf('Rebar (LB)')
      expect(at).toBeGreaterThan(0)
      expect(sheet.rows.at(-1)?.cells[at]).toMatchObject({ value: 450 })
    })
  })
})
