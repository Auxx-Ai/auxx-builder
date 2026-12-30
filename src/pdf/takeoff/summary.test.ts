import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { categoryKey } from '../model/zone'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import { restrictObjectToZones } from './quantities'
import { conditionTotalsInDocument, takeoffObjectsByConditionInDocument } from './quantities-scan'
import { summaryCellTexts, summaryCsv, summarySelectedRowIds, summaryTable } from './summary'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8

/** A choice field zones set, its values whatever the zones give. */
const choiceField = (id: string, name: string, order: number): PdfField => ({
  id,
  name,
  kind: 'choice',
  order,
  splitRows: true,
})
let n = 0
const id = () => `s-${++n}`

/** A document with a folder "Concrete" holding "Slab" (areas on both pages) and a count. */
function sample(): { document: PdfDocument; slab: string; folder: string } {
  const history = markupHistory()
  let folder = ''
  let slab = ''
  runPdfCommand(
    history,
    addTakeoffFolderMutation('Concrete', null, {
      onAdded: (v) => (folder = v),
    }),
  )
  runPdfCommand(
    history,
    addConditionMutation(
      {
        kind: 'measure-area',
        name: 'Slab',
        folderId: folder,
        values: { quantities: { depthMm: FOOT } },
      },
      { onAdded: (v) => (slab = v) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
  const square = (size: number) => [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ]
  const add = (markup: unknown) => document.records.markups.push(markup as PdfMarkup)
  for (const [pageId, size] of [
    ['page-1', FOOT],
    ['page-1', 2 * FOOT],
    ['page-2', FOOT],
  ] as const)
    add(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId,
          typeId: slab,
          geometry: { loops: [square(size)] },
          author: 'Ann',
          at: T0,
        },
        id,
      ),
    )
  add(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-2',
        geometry: {
          points: [
            { x: 1, y: 1 },
            { x: 2, y: 2 },
          ],
        },
        author: 'Ann',
        at: T0,
      },
      id,
    ),
  )
  return { document, slab, folder }
}

const texts = (table: ReturnType<typeof summaryTable>) =>
  table.rows.map((row) => summaryCellTexts(table, row).join(' | '))

describe('the Summary (TO-2)', () => {
  it('lists conditions in panel order with folder subtotals and grand totals per unit', () => {
    const { document, slab } = sample()
    const table = summaryTable(fileSheetQuery(document), document)
    expect(table.columns.map((c) => c.header)).toEqual([
      'Condition',
      'Kind',
      'Quantity 1',
      'Quantity 2',
      'Quantity 3',
    ])
    const rows = texts(table)
    expect(rows).toContain('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³')
    expect(rows).toContain('Default | Count | 2 |  | ')
    expect(rows.indexOf('Concrete |  |  |  | ')).toBeLessThan(
      rows.indexOf('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³'),
    )
    expect(rows).toContain('Subtotal area (ft²) |  | 6.00 ft² |  | ')
    // One grand total per unit, never across units.
    const totals = table.rows.filter((row) => row.kind === 'grand-total').map((row) => row.label)
    expect(totals).toEqual([
      'Total area (ft²)',
      'Total count (ea)',
      'Total length (ft)',
      'Total volume (ft³)',
    ])
    const slabRow = table.rows.find((row) => row.conditionId === slab)!
    expect(slabRow.markupIds).toHaveLength(3)
    expect(slabRow.expandKey).toBe(`condition:${slab}`)
  })

  it('breaks down by page then layer when expanded, and filters by page', () => {
    const { document, slab } = sample()
    const setup = {
      ...defaultTakeoffSummarySetup(),
      breakdown: [{ kind: 'page' as const }, { kind: 'layer' as const }],
    }
    const key = `condition:${slab}`
    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([key, `${key}/page:page-1`]),
    })
    const rows = texts(table)
    const at = rows.indexOf('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³')
    expect(rows.slice(at + 1, at + 4)).toEqual([
      '1 |  | 5.00 ft² | 12′-0″ | 5.00 ft³',
      'Markups |  | 5.00 ft² | 12′-0″ | 5.00 ft³',
      '2 |  | 1.00 ft² | 4′-0″ | 1.00 ft³',
    ])
    expect(table.expandKeys).toContain(`${key}/page:page-1`)
    const filtered = summaryTable(fileSheetQuery(document), document, {
      ...setup,
      filter: { ...setup.filter, pageIds: ['page-2'] },
    })
    expect(texts(filtered)).toContain('Slab | Area | 1.00 ft² | 4′-0″ | 1.00 ft³')
    // A zone set without zones: everything in (No value).
    const zoned = summaryTable(
      fileSheetQuery(document),
      document,
      {
        ...setup,
        breakdown: [{ kind: 'field', fieldId: 'phases' }],
      },
      { expanded: new Set([key]) },
    )
    expect(texts(zoned)).toContain('(No value) |  | 6.00 ft² | 16′-0″ | 6.00 ft³')
  })

  it('breaks down by a zone set and filters by zone (TO-3)', () => {
    const { document, slab } = sample()
    document.records.fields.push(choiceField('phases', 'Phases', 0))
    const rect = (w: number, h: number) => [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ]
    // "Phase 1" on both pages: half of the 2 ft square on page 1, every other slab whole.
    for (const pageId of ['page-1', 'page-2'])
      document.records.markups.unshift(
        testZone({
          id: `zone-${pageId}`,
          setId: 'phases',
          pageId,
          name: 'Phase 1',
          outline: rect(FOOT, 3 * FOOT),
        }),
      )
    const key = `condition:${slab}`
    const setup = {
      ...defaultTakeoffSummarySetup(),
      breakdown: [{ kind: 'field' as const, fieldId: 'phases' }],
    }
    const rows = texts(
      summaryTable(fileSheetQuery(document), document, setup, {
        expanded: new Set([key]),
      }),
    )
    const at = rows.indexOf('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³')
    expect(rows.slice(at + 1, at + 3)).toEqual([
      'Phase 1 |  | 4.00 ft² | 12′-0″ | 4.00 ft³',
      '(No value) |  | 2.00 ft² | 4′-0″ | 2.00 ft³',
    ])
    const filtered = summaryTable(fileSheetQuery(document), document, {
      ...defaultTakeoffSummarySetup(),
      filter: {
        ...defaultTakeoffSummarySetup().filter,
        zoneIds: [{ fieldId: 'phases', name: 'Phase 1' }],
      },
    })
    expect(texts(filtered)).toContain('Slab | Area | 4.00 ft² | 12′-0″ | 4.00 ft³')
    // The count's points lie inside the zone on page 2.
    expect(texts(filtered)).toContain('Default | Count | 2 |  | ')
    expect(
      conditionTotalsInDocument(document, slab, {
        zone: { fieldId: 'phases', name: 'Phase 1' },
      })?.quantities[1]?.text,
    ).toBe('4.00 ft²')
  })

  it('sums custom columns by zone part, not the whole markup in every zone (ZR-0)', () => {
    const { document, slab } = sample()
    document.records.fields.push(choiceField('phases', 'Phases', 0))
    // "Phase 1" holds the 1 ft squares and half of the 2 ft square on page 1.
    for (const pageId of ['page-1', 'page-2'])
      document.records.markups.unshift(
        testZone({
          id: `zone-${pageId}`,
          setId: 'phases',
          pageId,
          name: 'Phase 1',
          outline: [
            { x: 0, y: 0 },
            { x: FOOT, y: 0 },
            { x: FOOT, y: 3 * FOOT },
            { x: 0, y: 3 * FOOT },
          ],
        }),
      )
    document.records.markupsList.customColumns.push(
      {
        id: 'forms',
        name: 'Forms',
        kind: 'formula',
        expression: '[Area] * 2',
        decimals: 2,
      },
      { id: 'cost', name: 'Cost', kind: 'number', decimals: 2 },
    )
    const big = document.records.markups.find(
      (markup) =>
        markup.kind === 'measure-area' &&
        markup.pageId === 'page-1' &&
        markup.geometry.loops[0].some((point) => point.x > FOOT),
    )!
    big.customValues = { cost: 10 }
    const key = `condition:${slab}`
    const setup = {
      ...defaultTakeoffSummarySetup(),
      columns: [
        ...defaultTakeoffSummarySetup().columns,
        { id: 'custom:forms' as const, widthPx: null },
        { id: 'custom:cost' as const, widthPx: null },
      ],
      breakdown: [{ kind: 'field' as const, fieldId: 'phases' }],
    }
    const rows = texts(
      summaryTable(fileSheetQuery(document), document, setup, {
        expanded: new Set([key]),
      }),
    )
    const at = rows.indexOf('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³ | 12.00 | 10.00')
    expect(at).toBeGreaterThanOrEqual(0)
    // Forms per part from the part's area; the typed Cost by the part's share of the markup.
    expect(rows.slice(at + 1, at + 3)).toEqual([
      'Phase 1 |  | 4.00 ft² | 12′-0″ | 4.00 ft³ | 8.00 | 5.00',
      '(No value) |  | 2.00 ft² | 4′-0″ | 2.00 ft³ | 4.00 | 5.00',
    ])
  })

  it('clips a deck by a Pour set and a Clear height set together (ZR-6)', () => {
    const { document, slab } = sample()
    document.records.fields.push(
      choiceField('pour', 'Pours', 0),
      choiceField('height', 'Clear height', 1),
    )
    const rect = (x: number, y: number, w: number, h: number) => [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ]
    // On page 1: Pour 1 at x 0 to 1 ft, Pour 2 at x 1 to 3 ft; Low, the 1 ft square at the origin.
    // The 2 ft deck: Pour 1 · Low 1, Pour 1 · (No value) 1, Pour 2 · (No value) 2 (none of Low).
    document.records.markups.unshift(
      testZone({
        setId: 'pour',
        name: 'Pour 1',
        outline: rect(0, 0, FOOT, 3 * FOOT),
      }),
      testZone({
        setId: 'pour',
        name: 'Pour 2',
        outline: rect(FOOT, 0, 2 * FOOT, 3 * FOOT),
      }),
      testZone({
        setId: 'height',
        name: 'Low',
        outline: rect(0, 0, FOOT, FOOT),
      }),
    )
    document.records.markupsList.customColumns.push({
      id: 'forms',
      name: 'Forms',
      kind: 'formula',
      expression: '[Area] * 2',
      decimals: 2,
    })
    const setup = {
      ...defaultTakeoffSummarySetup(),
      columns: [
        ...defaultTakeoffSummarySetup().columns,
        { id: 'custom:forms' as const, widthPx: null },
      ],
      filter: { ...defaultTakeoffSummarySetup().filter, pageIds: ['page-1'] },
      breakdown: [
        { kind: 'field' as const, fieldId: 'pour' },
        { kind: 'field' as const, fieldId: 'height' },
      ],
    }
    const key = `condition:${slab}`
    const keys = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([key]),
    }).expandKeys
    const rows = texts(
      summaryTable(fileSheetQuery(document), document, setup, {
        expanded: new Set(keys),
      }),
    )
    const area = (row: string) => row.split(' | ')[2]
    const at = rows.findIndex((row) => row.startsWith('Slab | Area | 5.00 ft²'))
    expect(at).toBeGreaterThanOrEqual(0)
    const parts = rows.slice(at + 1, at + 6)
    expect(parts.map((row) => [row.split(' | ')[0], area(row), row.split(' | ').at(-1)])).toEqual([
      ['Pour 1', '3.00 ft²', '6.00'],
      ['Low', '2.00 ft²', '4.00'],
      ['(No value)', '1.00 ft²', '2.00'],
      ['Pour 2', '2.00 ft²', '4.00'],
      ['(No value)', '2.00 ft²', '4.00'],
    ])
    // Both sets in the filter keep only the cells inside both chosen zones.
    const filtered = summaryTable(fileSheetQuery(document), document, {
      ...setup,
      breakdown: [],
      filter: {
        ...setup.filter,
        zoneIds: [
          { fieldId: 'pour', name: 'Pour 1' },
          { fieldId: 'height', name: 'Low' },
        ],
      },
    })
    expect(texts(filtered).find((row) => row.startsWith('Slab'))).toMatch(
      /^Slab \| Area \| 2\.00 ft² \| .* \| 4\.00$/,
    )
    const none = summaryTable(fileSheetQuery(document), document, {
      ...setup,
      breakdown: [],
      filter: {
        ...setup.filter,
        zoneIds: [
          { fieldId: 'pour', name: 'Pour 2' },
          { fieldId: 'height', name: 'Low' },
        ],
      },
    })
    expect(texts(none).find((row) => row.startsWith('Slab'))).toMatch(/^Slab \| Area \|  \|/)
    // The part object: the exact cell's real quantities, its zone in each set, both restrictions.
    const deck = takeoffObjectsByConditionInDocument(document)
      .get(slab)!
      .find((object) => object.values[1]! > 3 * FOOT * FOOT)!
    const pour = restrictObjectToZones(document, deck, 'pour', new Set(['Pour 1']))!
    const cell = restrictObjectToZones(document, pour, 'height', new Set(['Low']))!
    expect(cell.fieldClip?.map((restriction) => restriction.fieldId)).toEqual(['pour', 'height'])
    expect([...cell.fieldClip![0].keys]).toEqual([categoryKey('Pour 1')])
    expect(cell.values[1]).toBeCloseTo(FOOT * FOOT, 6)
    expect(cell.portions).toHaveLength(1)
    expect(cell.portions![0].share).toBeCloseTo(0.25, 9)
    expect(cell.portions![0].real?.areaMm2).toBeCloseTo(FOOT * FOOT, 6)
    const zoneName = (zoneId: string) =>
      document.records.markups.find((markup) => markup.id === zoneId)?.subject
    expect(cell.portions![0].part?.zoneIds?.map(zoneName).sort()).toEqual(['Low', 'Pour 1'])
  })

  it('shows units in a heading the shown conditions agree on, and writes CSV', () => {
    const { document, slab } = sample()
    const setup = {
      ...defaultTakeoffSummarySetup(),
      filter: { ...defaultTakeoffSummarySetup().filter, conditionIds: [slab] },
    }
    const table = summaryTable(fileSheetQuery(document), document, setup)
    expect(table.columns.map((c) => c.header)).toEqual([
      'Condition',
      'Kind',
      'Area (ft²)',
      'Perimeter (ft)',
      'Volume (ft³)',
    ])
    const csv = summaryCsv(table).split('\r\n')
    expect(csv[0]).toBe(
      'Condition,Kind,Area (ft²),Perimeter (ft),Volume (ft³),Area (ft²) (number),Area (ft²) (unit),Perimeter (ft) (number),Perimeter (ft) (unit),Volume (ft³) (number),Volume (ft³) (unit)',
    )
    expect(csv).toContain('Concrete,,,,,,,,,,')
    expect(csv).toContain('"  Slab",Area,6.00 ft²,16′-0″,6.00 ft³,6,ft²,16,ft,6,ft³')
    expect(csv).toContain('Total length (ft),,16′-0″,,,16,ft,,,,')
  })
})

describe('allowance rows of the takeoff checklist (TG-4)', () => {
  it('shows an allowance under its condition without adding it to the totals', () => {
    const { document, slab } = sample()
    const plain = summaryTable(fileSheetQuery(document), document)
    const allowances = new Map([
      [
        slab,
        [
          {
            itemId: 'concrete:CON-6',
            title: 'Embeds',
            text: '12 ea',
            value: 12,
            unit: 'ea',
          },
        ],
      ],
    ])
    const table = summaryTable(fileSheetQuery(document), document, undefined, {
      allowances,
    })
    const rows = texts(table)
    const at = rows.indexOf('Slab | Area | 6.00 ft² | 16′-0″ | 6.00 ft³')
    expect(rows[at + 1]).toBe('Allowance: Embeds |  | 12 ea |  | ')
    expect(table.rows.length).toBe(plain.rows.length + 1)
    const totals = (of: typeof table) =>
      of.rows.filter((row) => row.kind === 'grand-total').map((row) => summaryCellTexts(of, row)[2])
    expect(totals(table)).toEqual(totals(plain))
  })
})

describe('the Summary’s with-waste columns (ST-3)', () => {
  it('keeps Quantity 3 neat and adds Quantity 3 + waste, its own total line and CSV numbers', () => {
    const { document, slab } = sample()
    document.records.measurementTypes.find((t) => t.id === slab)!.quantities.wastePercent = 10
    const setup = {
      ...defaultTakeoffSummarySetup(),
      breakdown: [],
      filter: { ...defaultTakeoffSummarySetup().filter, conditionIds: [slab] },
      columns: (['condition', 'quantity3', 'quantity3-waste'] as const).map((id) => ({
        id,
        widthPx: null,
      })),
    }
    const table = summaryTable(fileSheetQuery(document), document, setup)
    expect(table.columns.map((c) => c.header)).toEqual([
      'Condition',
      'Volume (ft³)',
      'Volume + waste (ft³)',
    ])
    const rows = texts(table)
    expect(rows).toContain('Slab | 6.00 ft³ | 6.60 ft³')
    expect(rows).toContain('Total volume (ft³) | 6.00 ft³ | ')
    expect(rows).toContain('Total volume + waste (ft³) |  | 6.60 ft³')
    const csv = summaryCsv(table).split('\r\n')
    expect(csv).toContain('"  Slab",6.00 ft³,6.60 ft³,6,ft³,6.6,ft³')
    expect(csv).toContain('Total volume + waste (ft³),,6.60 ft³,,,6.6,ft³')
  })
})

describe('the Summary’s loop length columns (A6)', () => {
  it('sums the Outer, Inner and Total loop lengths of an area condition', () => {
    const { document, slab } = sample()
    const setup = {
      ...defaultTakeoffSummarySetup(),
      columns: (['condition', 'outer-length', 'inner-length', 'total-length'] as const).map(
        (id) => ({ id, widthPx: null }),
      ),
    }
    const table = summaryTable(fileSheetQuery(document), document, setup)
    const row = table.rows.find((candidate) => candidate.conditionId === slab)!
    expect(summaryCellTexts(table, row)).toEqual(['Slab', '16′-0″', '0′-0″', '16′-0″'])
  })
})

describe('the Summary on the grid (one-table-engine.md, TE-3)', () => {
  it('emits grid rows with typed values: lines, breakdown children, folders, footers and totals', () => {
    const { document, slab, folder } = sample()
    const setup = {
      ...defaultTakeoffSummarySetup(),
      breakdown: [{ kind: 'page' as const }, { kind: 'layer' as const }],
    }
    const key = `condition:${slab}`
    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([key]),
    })
    const kinds = table.rows.map((row) => row.kind)
    const header = table.rows.find((row) => row.kind === 'group-header')
    expect(header).toMatchObject({
      id: `folder:${folder}`,
      label: 'Concrete',
      depth: 0,
    })
    const line = table.rows.find((row) => row.conditionId === slab)!
    expect(line).toMatchObject({
      kind: 'line',
      depth: 1,
      expandable: true,
      expanded: true,
    })
    expect(line.values.condition).toBe('Slab')
    expect(line.values.quantity1).toMatchObject({
      unit: 'ft²',
      quantity: 'area',
    })
    expect((line.values.quantity1 as { amount: number }).amount).toBeCloseTo(6, 9)
    // A page with a layer level under it opens on its own (a child row that expands).
    const page = table.rows[table.rows.indexOf(line) + 1]
    expect(page).toMatchObject({
      kind: 'child',
      depth: 2,
      expandable: true,
      expanded: false,
    })
    expect(table.rows.some((row) => row.kind === 'group-footer')).toBe(true)
    expect(kinds.at(-1)).toBe('grand-total')
    // Every id is unique (the grid's rows are keyed by it).
    expect(new Set(table.rows.map((row) => row.id)).size).toBe(table.rows.length)
  })

  it('dims a condition without objects and marks the rows of selected objects', () => {
    const { document, slab } = sample()
    const table = summaryTable(fileSheetQuery(document), document)
    // The default conditions have no objects here, the count's has two points.
    const lines = table.rows.filter((row) => row.kind === 'line')
    expect(lines.filter((row) => row.dimmed).map((row) => row.id)).toEqual([
      'condition:default-measure-polylength',
      'condition:default-measure-area',
      'condition:default-measure-perimeter',
    ])
    const slabRow = table.rows.find((row) => row.conditionId === slab)!
    expect(summarySelectedRowIds(table, [slabRow.markupIds[0]])).toEqual([slabRow.id])
    // Totals hold the objects too, but a selection does not mark them.
    expect(summarySelectedRowIds(table, [])).toEqual([])
    const empty = structuredClone(document)
    empty.records.markups = empty.records.markups.filter((m) => m.kind !== 'measure-area')
    expect(
      summaryTable(fileSheetQuery(empty), empty).rows.find((row) => row.conditionId === slab)!
        .dimmed,
    ).toBe(true)
  })

  it('offers the columns the setup leaves out as extra columns', () => {
    const { document } = sample()
    const table = summaryTable(fileSheetQuery(document), document)
    expect(table.columns.map((c) => c.id)).toEqual(
      defaultTakeoffSummarySetup().columns.map((c) => c.id),
    )
    const extra = table.extraColumns.map((c) => c.id)
    expect(extra).toContain('objects')
    expect(extra).not.toContain('condition')
    expect(table.columns.every((c) => !c.editable)).toBe(true)
  })
})

describe('the Summary by mark (pdf-visual-search.md, P10)', () => {
  it('lists a count condition by its points marks when expanded', () => {
    const { document } = sample()
    const markup = document.records.markups.find((m) => m.kind === 'measure-count')!
    if (markup.kind !== 'measure-count') throw new Error('no count')
    markup.geometry.points.push({ x: 3, y: 3 })
    markup.geometry.marks = ['D2', 'D10', '']
    const setup = { ...defaultTakeoffSummarySetup(), breakdown: [] }
    const closed = summaryTable(fileSheetQuery(document), document, setup)
    const row = closed.rows[texts(closed).indexOf('Default | Count | 3 |  | ')]
    expect(row.expandable).toBe(true)
    expect(closed.rows.some((r) => r.id.startsWith('mark:'))).toBe(false)
    const rows = texts(
      summaryTable(fileSheetQuery(document), document, setup, {
        expanded: new Set([row.expandKey!]),
      }),
    )
    const at = rows.indexOf('Default | Count | 3 |  | ')
    expect(rows.slice(at + 1, at + 4)).toEqual([
      'Mark: D2 |  | 1 |  | ',
      'Mark: D10 |  | 1 |  | ',
      'Mark: No tag |  | 1 |  | ',
    ])
  })

  it('adds no By mark rows when every point has one mark or none', () => {
    const { document } = sample()
    const markup = document.records.markups.find((m) => m.kind === 'measure-count')!
    if (markup.kind !== 'measure-count') throw new Error('no count')
    markup.geometry.marks = ['D1', 'D1']
    const table = summaryTable(fileSheetQuery(document), document, {
      ...defaultTakeoffSummarySetup(),
      breakdown: [],
    })
    const row = table.rows[texts(table).indexOf('Default | Count | 2 |  | ')]
    expect(row.expandable).toBeFalsy()
  })
})

describe('a linked item across a seam (STV-5)', () => {
  const withObjects = (document: PdfDocument) => {
    const setup = document.records.takeoffSummary
    return {
      ...setup,
      columns: [...setup.columns, { id: 'objects' as const, widthPx: 80 }],
    }
  }
  /** Slab's first and third areas as the pieces of one item, on two pages. */
  const linked = () => {
    const { document, slab } = sample()
    const pieces = document.records.markups.filter(
      (markup) => 'typeId' in markup && markup.typeId === slab,
    )
    pieces[0].seamItemId = 'item'
    pieces[2].seamItemId = 'item'
    return { document, slab, pieces: [pieces[0], pieces[2]] }
  }

  it('counts as one object and sums its pieces in its condition', () => {
    const { document, slab } = linked()
    const table = summaryTable(fileSheetQuery(document), document, withObjects(document))
    const row = table.rows.find((each) => each.conditionId === slab)
    expect(row?.values.objects).toBe(2)
    expect(row?.expandable).toBe(true)
  })

  it('is one row under its condition, with its pieces under that', () => {
    const { document, slab, pieces } = linked()
    const query = fileSheetQuery(document)
    const key = `seam:${slab}:item`
    const closed = summaryTable(query, document, withObjects(document), {
      expanded: new Set([`condition:${slab}`]),
    })
    const item = closed.rows.filter((row) => row.id === `summary:${key}`)
    expect(item).toHaveLength(1)
    expect(item[0].markupIds).toEqual(pieces.map((piece) => piece.id))
    expect(item[0].values.objects).toBe(1)
    expect(String(item[0].values.condition)).toMatch(/^Linked: .* \+ /)
    expect(closed.rows.filter((row) => row.id.startsWith(`summary:${key}:`))).toEqual([])
    const open = summaryTable(query, document, undefined, {
      expanded: new Set([`condition:${slab}`, key]),
    })
    const under = open.rows.filter((row) => row.id.startsWith(`summary:${key}:`))
    expect(under.map((row) => row.markupIds)).toEqual(pieces.map((piece) => [piece.id]))
    expect(under.every((row) => row.depth === item[0].depth + 1)).toBe(true)
  })

  it('stays out of the rows of a condition with no linked item', () => {
    const { document, slab } = sample()
    const table = summaryTable(fileSheetQuery(document), document, undefined, {
      expanded: new Set([`condition:${slab}`]),
    })
    expect(table.rows.some((row) => row.id.includes('seam:'))).toBe(false)
  })
})
