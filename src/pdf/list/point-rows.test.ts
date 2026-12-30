/**
 * A count's point rows in the Markups List and the per-point CSV, and the zone split of sized
 * counts by each point's center.
 */
import { describe, expect, it } from 'vitest'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { formatMeasureQuantity } from '../measure/format'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import { fieldSplit, fieldValue } from '../takeoff/field-values'
import { fieldColumnKey } from './columns'
import { markupsListCsv, markupsListCsvFileName } from './csv'
import {
  type MarkupsListRow,
  type MarkupsListTable,
  markupsListGridRowIds,
  markupsListPointRowId,
  markupsListRowCells,
  markupsListTable,
} from './table'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8
let n = 0
const id = () => `szc5-${++n}`

type Count = Extract<PdfMarkup, { kind: 'measure-count' }>

const square = (x: number, w: number) => [
  { x, y: 0 },
  { x: x + w, y: 0 },
  { x: x + w, y: 200 },
  { x, y: 200 },
]

/**
 * A 12″ × 24″ column condition 10′ high, page 1 at 1/4″ = 1′-0″ with zones Bay 1 (x < 50) and
 * Bay 2 (50 ≤ x < 100), and one count of three columns: B-1 in Bay 1, B-2 turned 90° on the Bay
 * border with most of its footprint in Bay 1 but its center in Bay 2, and a third outside both.
 */
function setup(wastePercent?: number) {
  const history = markupHistory()
  let typeId = ''
  const result = runPdfCommand(
    history,
    addConditionMutation(
      {
        kind: 'measure-count',
        name: 'C1',
        folderId: null,
        values: {
          countShape: 'rectangular',
          countWidthMm: FOOT,
          countLengthMm: 2 * FOOT,
          quantities: { heightMm: 10 * FOOT, ...(wastePercent ? { wastePercent } : {}) },
        },
      },
      { onAdded: (added) => (typeId = added) },
    ),
  )
  expect(result.status).toBe('committed')
  const document: PdfDocument = structuredClone(history.document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'quarter' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  // The Bays field zones set.
  document.records.fields = [
    ...document.records.fields,
    {
      id: 'set',
      name: 'Bays',
      kind: 'choice',
      order: 0,
      splitRows: true,
      choices: [
        { id: 'b1', name: 'Bay 1' },
        { id: 'b2', name: 'Bay 2' },
      ],
    },
  ]
  const count = createMeasurementMarkup(
    document,
    {
      kind: 'measure-count',
      pageId: 'page-1',
      typeId,
      geometry: {
        points: [
          { x: 20, y: 20 },
          { x: 51, y: 20 },
          { x: 150, y: 20 },
        ],
        rotations: [0, Math.PI / 2, 0],
        marks: ['B-1', 'B-2', ''],
      },
      author: 'Ann',
      at: T0,
    },
    () => 'count',
  ) as Count
  document.records.markups = [bay('z1', 'Bay 1', 0), bay('z2', 'Bay 2', 50), count]
  document.records.markupsList.groupBy = 'none'
  document.records.markupsList.columns = [
    { id: 'subject', widthPx: null },
    { id: 'page', widthPx: null },
    { id: fieldColumnKey('set'), widthPx: null },
    { id: 'mark', widthPx: null },
    { id: 'size', widthPx: null },
    { id: 'rotation', widthPx: null },
    { id: 'count', widthPx: null },
    { id: 'footprint-area', widthPx: null },
    { id: 'contact-area', widthPx: null },
    { id: 'volume', widthPx: null },
  ]
  expect(pdfDocumentErrors(document)).toEqual([])
  return { document, count, typeId }
}

/** A zone giving Bays `name` (its `zoneFields`, F12). */
const bay = (id: string, name: string, x: number): PdfZoneMarkup =>
  testZone({ id, setId: 'set', name, outline: square(x, 50), zoneFields: { set: name } })

const cellsOf = (table: MarkupsListTable, row: MarkupsListRow) =>
  markupsListRowCells(table, row).map((c) => c.text)
const format = defaultMeasureFormat('imperial')

describe('point rows in the Markups List (SZC-5)', () => {
  it('shows a count with a chevron and its marks and size, points only when expanded', () => {
    const { document } = setup()
    const closed = markupsListTable(fileSheetQuery(document), document)
    const row = closed.rows.find((r) => r.kind === 'line')!
    expect(row.expanded).toBe(false)
    expect(cellsOf(closed, row).slice(3, 7)).toEqual(['B-1, B-2', '1′-0″ × 2′-0″', '', '3'])
    expect(closed.rows.filter((r) => r.kind === 'child')).toEqual([])

    const open = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['count'],
    })
    expect(open.rows.find((r) => r.kind === 'line')!.expanded).toBe(true)
    const points = open.rows.filter((r) => r.kind === 'child')
    expect(points.map((r) => r.pointIndex)).toEqual([0, 1, 2])
    expect(points.every((r) => r.parentId === 'count' && r.markupId === 'count')).toBe(true)
    // The item ids (Shift ranges, Delete) stay the markups'.
    expect(open.itemIds).toEqual(['count'])
    const area = formatMeasureQuantity(FOOT * 2 * FOOT, 'area', format)
    const contact = formatMeasureQuantity(6 * FOOT * 10 * FOOT, 'area', format)
    const volume = formatMeasureQuantity(2 * FOOT * FOOT * 10 * FOOT, 'volume', format)
    expect(cellsOf(open, points[0])).toEqual([
      'Point 1',
      '1',
      'Bay 1',
      'B-1',
      '1′-0″ × 2′-0″',
      '0.0°',
      '1',
      area,
      contact,
      volume,
    ])
    // Its center is in Bay 2: the whole footprint goes there (SC10).
    expect(cellsOf(open, points[1]).slice(2, 6)).toEqual(['Bay 2', 'B-2', '1′-0″ × 2′-0″', '90.0°'])
    expect(cellsOf(open, points[2]).slice(2, 4)).toEqual(['', ''])
    expect(points[0].numbers).toEqual({
      count: 1,
      'footprint-area': 2 * FOOT * FOOT,
      'count-perimeter': 6 * FOOT,
      'contact-area': 60 * FOOT * FOOT,
      volume: 20 * FOOT ** 3,
    })
    // Point rows are not summed: the total is the count's.
    const total = open.rows.find((r) => r.kind === 'grand-total')!
    expect(total.numbers.count).toBe(3)
  })

  it('gives the points grid ids to select by and takes no waste per point', () => {
    const { document } = setup(10)
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['count'],
    })
    const points = table.rows.filter((r) => r.kind === 'child')
    // The page's selected points mark their rows by these ids (the panel's `selectedRowIds`).
    expect(points.map((r) => r.id)).toEqual([0, 1, 2].map((i) => markupsListPointRowId('count', i)))
    expect(markupsListGridRowIds(table, [markupsListPointRowId('count', 1)])).toEqual([
      points[1].id,
    ])
    expect(points[0].numbers.count).toBe(1)
    expect(points[0].numbers['footprint-area']).toBeCloseTo(2 * FOOT * FOOT)
    // The count's row is neat; its Count + waste has the waste, rounded up.
    const item = table.rows.find((r) => r.kind === 'line')!
    expect(item.numbers.count).toBe(3)
    expect(item.numbers['count-waste']).toBe(4)
  })

  it('shows Symbol counts’ points without size or rotation', () => {
    const history = markupHistory()
    const document = structuredClone(history.document)
    document.records.markups = [
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-count',
          pageId: 'page-1',
          geometry: { points: [{ x: 1, y: 1 }], marks: ['A'] },
          author: 'Ann',
          at: T0,
        },
        () => 'symbols',
      ),
    ]
    document.records.markupsList.groupBy = 'none'
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'mark', widthPx: null },
      { id: 'size', widthPx: null },
      { id: 'rotation', widthPx: null },
      { id: 'count', widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['symbols'],
    })
    const [point] = table.rows.filter((r) => r.kind === 'child')
    expect(cellsOf(table, point)).toEqual(['Point 1', 'A', '', '', '1'])
  })
})

describe('per-point CSV (SZC-5)', () => {
  it('writes one row per point with its count’s other columns and the point columns', () => {
    const { document } = setup()
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'type', widthPx: null },
      { id: 'count', widthPx: null },
      { id: 'volume', widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      perPoint: true,
    })
    expect(table.columns.map((c) => c.heading)).toEqual([
      'Subject',
      'Condition',
      'Count',
      'Volume',
      'Mark',
      'Size',
      'Rotation',
    ])
    const csv = markupsListCsv(table).split('\r\n')
    expect(csv[0]).toBe('Subject,Condition,Count,Volume,Mark,Size,Rotation,Volume (ft³)')
    const subject = document.records.markups.find((m) => m.id === 'count')!.subject
    expect(csv[1].startsWith(`${subject},C1,1,`)).toBe(true)
    expect(csv[1]).toContain(',B-1,')
    expect(csv[1].endsWith(',20')).toBe(true)
    expect(csv[2]).toContain(',B-2,')
    expect(csv[2]).toContain('90.0°')
    // Three point rows, then the total of the count.
    expect(csv[4].startsWith('Total (1 markup),,3,')).toBe(true)
    expect(csv[4].endsWith(',60')).toBe(true)
    expect(markupsListCsvFileName('Plans', 'points')).toBe('Plans points.csv')
  })
})

describe('items with their own values (pdf-count-items.md, `CNT-4`)', () => {
  /** The fixture's columns with Height and Mix on some items, Phase by hand on one. */
  function held() {
    const { document } = setup()
    const more: PdfField[] = [
      {
        id: 'mix',
        name: 'Mix',
        kind: 'choice',
        order: 1,
        choices: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
        default: { kind: 'constant', value: 'A' },
      },
      {
        id: 'bars',
        name: 'Bars',
        kind: 'number',
        order: 2,
        default: { kind: 'constant', value: 4 },
      },
      {
        id: 'phase',
        name: 'Phase',
        kind: 'choice',
        order: 3,
        splitRows: true,
        choices: [{ id: 'e', name: 'East' }],
      },
    ]
    document.records.fields = [...(document.records.fields ?? []), ...more]
    const markup = document.records.markups.find((entry) => entry.id === 'count') as Count
    markup.geometry = {
      ...markup.geometry,
      itemGroupIds: ['g1', 'g1', ''],
      itemGroups: [
        {
          id: 'g1',
          quantities: { heightMm: 12 * FOOT },
          // F17: the items' own field values.
          fields: { mix: 'B', phase: 'East' },
        },
      ],
    }
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'height', widthPx: null },
      { id: 'inputs', widthPx: null },
      { id: fieldColumnKey('phase'), widthPx: null },
      { id: 'contact-area', widthPx: null },
      { id: 'volume', widthPx: null },
    ]
    expect(pdfDocumentErrors(document)).toEqual([])
    return document
  }

  it('shows each item’s own values on its point row and Varies on the count’s', () => {
    const document = held()
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      expandedIds: ['count'],
    })
    const row = cellsOf(table, table.rows.find((r) => r.kind === 'line')!)
    expect(row.slice(1, 4)).toEqual(['Varies', 'Mix: Varies · Bars: 4', 'Varies'])
    const points = table.rows.filter((r) => r.kind === 'child')
    expect(cellsOf(table, points[0]).slice(1, 4)).toEqual(['12′-0″', 'Mix: B · Bars: 4', 'East'])
    expect(cellsOf(table, points[2]).slice(1, 4)).toEqual(['10′-0″', 'Mix: A · Bars: 4', ''])
    // Each its own quantities; the count's row their sum.
    expect(points[0].numbers.volume).toBeCloseTo(24 * FOOT ** 3)
    expect(points[2].numbers.volume).toBeCloseTo(20 * FOOT ** 3)
    expect(table.rows.find((r) => r.kind === 'line')!.numbers.volume).toBeCloseTo(68 * FOOT ** 3)
  })

  it('shows the common value where the items agree', () => {
    const document = held()
    const markup = document.records.markups.find((entry) => entry.id === 'count') as Count
    markup.geometry = { ...markup.geometry, itemGroupIds: ['g1', 'g1', 'g1'] }
    const table = markupsListTable(fileSheetQuery(document), document)
    const row = cellsOf(table, table.rows.find((r) => r.kind === 'line')!)
    expect(row.slice(1, 4)).toEqual(['12′-0″', 'Mix: B · Bars: 4', 'East'])
  })

  it('lists a count’s Height and inputs without items too', () => {
    const { document } = setup()
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'height', widthPx: null },
      { id: 'inputs', widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(document), document)
    expect(cellsOf(table, table.rows.find((r) => r.kind === 'line')!).slice(1)).toEqual([
      '10′-0″',
      '',
    ])
  })

  it('keeps zones the items merely lie in listed: only a held value varies', () => {
    const { document } = setup()
    const markup = document.records.markups.find((entry) => entry.id === 'count') as Count
    markup.geometry = {
      ...markup.geometry,
      itemGroupIds: ['g1', '', ''],
      itemGroups: [{ id: 'g1', quantities: { heightMm: 12 * FOOT } }],
    }
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: fieldColumnKey('set'), widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(document), document)
    expect(cellsOf(table, table.rows.find((r) => r.kind === 'line')!)[1]).not.toBe('Varies')
  })

  it('adds Height and Inputs to the per-point CSV only when items hold values', () => {
    const document = held()
    document.records.markupsList.columns = [
      { id: 'subject', widthPx: null },
      { id: 'volume', widthPx: null },
    ]
    const table = markupsListTable(fileSheetQuery(document), document, undefined, {
      perPoint: true,
    })
    expect(table.columns.map((c) => c.heading)).toEqual([
      'Subject',
      'Volume',
      'Mark',
      'Size',
      'Rotation',
      'Height',
      'Inputs',
    ])
    const csv = markupsListCsv(table).split('\r\n')
    expect(csv[1]).toContain('12′-0″,Mix: B · Bars: 4')
    expect(csv[3]).toContain('10′-0″,Mix: A · Bars: 4')
    expect(csv[1].endsWith(',24')).toBe(true)
    expect(csv[3].endsWith(',20')).toBe(true)
  })
})

describe('zones split sized counts by each point’s center (SC10)', () => {
  it('gives each zone whole points, by its center (F6, F17)', () => {
    const { document, count } = setup()
    expect(
      count.geometry.points.map(
        (_, pointIndex) => fieldValue(document, count, 'set', { pointIndex }).value,
      ),
    ).toEqual(['Bay 1', 'Bay 2', null])
    const split = fieldSplit(document, count, ['set'])
    expect(
      split
        .map((part) => [part.values.set?.value ?? null, part.paper.count] as const)
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['Bay 1', 1],
      ['Bay 2', 1],
      [null, 1],
    ])
    // The parts add up to the count.
    expect(split.reduce((total, part) => total + part.share, 0)).toBeCloseTo(1)
  })
})
