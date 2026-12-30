import { plainNoteGeometry } from '../model/note'
import { describe, expect, it } from 'vitest'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { testMarkup } from '../commands/test-fixtures'
import { formatMeasureQuantity } from '../measure/format'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMarkupsListColumnId, PdfMarkupsListSetup } from '../model/markups-list'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import type { PdfMeasurementOverrides } from '../model/measurement-type'
import {
  editMarkupsListCellMutation,
  LAST_COLUMN_MESSAGE,
  nextMarkupsListSort,
  setMarkupsListColumnVisibleMutation,
  setMarkupsListFilterMutation,
  setMarkupsListGroupingMutation,
} from './commands'
import { markupsListCsv, markupsListCsvFileName } from './csv'
import { markupsListActivation, markupsListEditIds, markupsListGoToTarget } from './selection'
import {
  type MarkupsListRow,
  type MarkupsListTable,
  markupsListRowCells,
  markupsListTable,
} from './table'
import { fileSheetQuery } from '../store/file-query'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48
/** Paper mm of one real meter at 1:50. */
const M = 1000 / 50

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** Page 1 at 1/4″ = 1′-0″ (feet), page 2 at 1:50 (metric), page 3 not calibrated. */
function fixture(): PdfDocument {
  let n = 0
  const doc = createPdfDocument(
    {
      assetId: 'c'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 3,
      pages: [0, 1, 2].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 914.4,
        heightMm: 609.6,
        rotation: 0,
      })),
    },
    () => `page-${++n}`,
  )
  doc.pages.forEach((page, index) => {
    page.id = `page-${index + 1}`
  })
  let c = 0
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => `cal-${++c}`,
    ),
    createCalibration(
      {
        pageId: 'page-2',
        ratio: 50,
        source: { kind: 'preset', presetId: 'metric-50' },
        format: defaultMeasureFormat('metric'),
      },
      () => `cal-${++c}`,
    ),
  ]
  doc.layers.push({ id: 'hidden', name: 'Hidden', visible: false })
  return doc
}

let m = 0
function measure<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  pageId: string,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  at: string,
  extra: { overrides?: PdfMeasurementOverrides; label?: string; id?: string } = {},
): PdfMarkup {
  const markup = createMeasurementMarkup(
    doc,
    { kind, pageId, geometry, author: 'Ann', at, ...extra },
    () => extra.id ?? `m-${++m}`,
  ) as PdfMarkup
  doc.records.markups.push(markup)
  return markup
}

const line = (feet: number, paper = FT) => ({
  a: { x: 10, y: 10 },
  b: { x: 10 + feet * paper, y: 10 },
  offsetMm: 5,
})

const setupOf = (doc: PdfDocument, patch: Partial<PdfMarkupsListSetup>): PdfMarkupsListSetup => ({
  ...doc.records.markupsList,
  columns: ['subject', 'page', 'length', 'area', 'count'].map((id) => ({
    id: id as PdfMarkupsListSetup['columns'][number]['id'],
    widthPx: null,
  })),
  ...patch,
})

/** The schedule view's row kinds, as these expectations name them. */
const KIND: Record<string, string> = {
  line: 'item',
  child: 'child',
  'group-header': 'group',
  'group-footer': 'subtotal',
  'grand-total': 'total',
}

const texts = (table: MarkupsListTable, rows: readonly MarkupsListRow[] = table.rows) =>
  rows.map(
    (row) =>
      `${KIND[row.kind]}: ${markupsListRowCells(table, row)
        .map((cell) => cell.text)
        .join(' | ')}`,
  )

describe('Markups List table', () => {
  it('groups by subject with subtotals and a total; mixed units go to the first measurement’s format', () => {
    const doc = fixture()
    // Created first on page 2 (metric), so the Length group totals in millimeters.
    measure(doc, 'page-2', 'measure-length', line(6, M), '2026-10-12T08:00:00.000Z', { id: 'l2' })
    measure(doc, 'page-1', 'measure-length', line(24), '2026-10-12T09:00:00.000Z', { id: 'l1' })
    measure(
      doc,
      'page-1',
      'measure-area',
      { loops: [rect(10, 10, 20 * FT, 30 * FT)] },
      '2026-10-12T09:30:00.000Z',
      {
        id: 'a1',
        overrides: { quantities: { wastePercent: 10 } },
      },
    )
    measure(
      doc,
      'page-1',
      'measure-count',
      {
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
          { x: 3, y: 3 },
        ],
      },
      '2026-10-12T10:00:00.000Z',
      {
        id: 'c1',
        overrides: { quantities: { wastePercent: 10 } },
      },
    )
    measure(
      doc,
      'page-3',
      'measure-count',
      { points: [{ x: 1, y: 1 }] },
      '2026-10-12T10:30:00.000Z',
      { id: 'c2' },
    )
    const table = markupsListTable(fileSheetQuery(doc), doc, setupOf(doc, {}))
    const metric = defaultMeasureFormat('metric')
    const lengthTotal = formatMeasureQuantity(6000 + 24 * 304.8, 'length', metric)
    expect(texts(table)).toEqual([
      'group: Area (1) |  |  |  | ',
      // Neat: the 10 % waste only in the with-waste columns.
      'item: Area | 1 |  | 600.00 ft² | ',
      'subtotal: Subtotal |  |  | 600.00 ft² | ',
      // The uncalibrated count needs no scale.
      'group: Count (2) |  |  |  | ',
      'item: Count | 1 |  |  | 3',
      'item: Count | 3 |  |  | 1',
      'subtotal: Subtotal |  |  |  | 4',
      'group: Length (2) |  |  |  | ',
      `item: Length | 2 | ${formatMeasureQuantity(6000, 'length', metric)} |  | `,
      'item: Length | 1 | 24′-0″ |  | ',
      `subtotal: Subtotal |  | ${lengthTotal} |  | `,
      // The whole list totals in the format of its first measurement (page 2, metric).
      `total: Total (5 markups) |  | ${lengthTotal} | ${formatMeasureQuantity(600 * 304.8 ** 2, 'area', metric)} | 4`,
    ])
    const lengthSubtotal = table.rows.find((row) => row.id === 'subtotal:Length')!
    expect(markupsListRowCells(table, lengthSubtotal)[2].title).toBe(
      'Converted to mm from: 24′-0″ (1, 1/4″ = 1′-0″)',
    )
    expect(lengthSubtotal.numbers.length).toBeCloseTo(6000 + 24 * 304.8, 6)
    expect(
      markupsListRowCells(table, table.rows.find((row) => row.id === 'subtotal:Area')!)[3].title,
    ).toBeUndefined()
  })

  it('adds the waste only in the with-waste columns, which total; formulas read Waste (ST-2, ST-3)', () => {
    const doc = fixture()
    measure(
      doc,
      'page-1',
      'measure-area',
      { loops: [rect(10, 10, 20 * FT, 30 * FT)] },
      '2026-10-12T09:30:00.000Z',
      { id: 'a1', overrides: { quantities: { wastePercent: 10 } } },
    )
    measure(
      doc,
      'page-1',
      'measure-count',
      { points: [1, 2, 3].map((x) => ({ x, y: x })) },
      '2026-10-12T10:00:00.000Z',
      { id: 'c1', overrides: { quantities: { wastePercent: 10 } } },
    )
    const customColumns = [
      {
        id: 'w',
        name: 'Area w',
        kind: 'formula' as const,
        expression: '[Area] * (1 + [Waste] / 100)',
      },
    ]
    doc.records.markupsList.customColumns = customColumns
    const table = markupsListTable(
      fileSheetQuery(doc),
      doc,
      setupOf(doc, {
        groupBy: 'none',
        customColumns,
        columns: ['subject', 'area', 'area-waste', 'count', 'count-waste', 'custom:w'].map(
          (id) => ({ id: id as PdfMarkupsListSetup['columns'][number]['id'], widthPx: null }),
        ),
      }),
    )
    expect(texts(table)).toEqual([
      'item: Area | 600.00 ft² | 660.00 ft² |  |  | 660',
      'item: Count |  |  | 3 | 4 | ',
      'total: Total (2 markups) | 600.00 ft² | 660.00 ft² | 3 | 4 | 660',
    ])
  })

  it('keeps the total’s units when the list is sorted', () => {
    const doc = fixture()
    measure(doc, 'page-1', 'measure-length', line(24), '2026-10-12T08:00:00.000Z', { id: 'l1' })
    measure(doc, 'page-2', 'measure-length', line(6, M), '2026-10-12T09:00:00.000Z', { id: 'l2' })
    for (const direction of ['ascending', 'descending'] as const) {
      const table = markupsListTable(
        fileSheetQuery(doc),
        doc,
        setupOf(doc, { sort: { columnId: 'length', direction }, groupBy: 'none' }),
      )
      expect(table.itemIds).toEqual(direction === 'ascending' ? ['l2', 'l1'] : ['l1', 'l2'])
      expect(markupsListRowCells(table, table.rows.at(-1)!)[2].text).toBe(
        formatMeasureQuantity(6000 + 24 * 304.8, 'length', defaultMeasureFormat('imperial')),
      )
    }
  })

  it('lists every kind, hidden layers grayed, and shows Not calibrated', () => {
    const doc = fixture()
    const box = testMarkup(
      'rectangle',
      {
        box: { center: { x: 50, y: 50 }, widthMm: 10, heightMm: 10, rotationDeg: 0 },
        cloudy: false,
        arcLengthMm: 10,
      },
      'r1',
    )
    box.layerId = 'hidden'
    doc.records.markups.push(box)
    measure(doc, 'page-3', 'measure-length', line(10), '2026-10-12T08:00:00.000Z', { id: 'l3' })
    const table = markupsListTable(fileSheetQuery(doc), doc, setupOf(doc, { groupBy: 'none' }))
    const rect1 = table.rows.find((row) => row.markupId === 'r1')!
    expect(rect1.dimmed).toBe(true)
    const shown = (row: MarkupsListRow) => markupsListRowCells(table, row).map((cell) => cell.text)
    expect(shown(rect1)).toEqual(['Rectangle', '1', '', '', ''])
    expect(shown(table.rows.find((row) => row.markupId === 'l3')!)[2]).toBe('Not calibrated')
    // Nothing calibrated: the total is blank but for counts.
    expect(shown(table.rows.at(-1)!)).toEqual(['Total (2 markups)', '', '', '', ''])
  })

  it('filters by facets and text search', () => {
    const doc = fixture()
    measure(doc, 'page-1', 'measure-length', line(24), '2026-10-12T08:00:00.000Z', {
      id: 'wall',
      label: 'Wall',
    })
    measure(doc, 'page-2', 'measure-length', line(6, M), '2026-10-12T09:00:00.000Z', { id: 'l2' })
    const note = testMarkup('note', plainNoteGeometry({ x: 5, y: 5 }, 'Check the beam'), 'n1')
    note.statusId = 'accepted'
    doc.records.markups.push(note)
    const ids = (filter: Partial<PdfMarkupsListSetup['filter']>) =>
      markupsListTable(
        fileSheetQuery(doc),
        doc,
        setupOf(doc, { groupBy: 'none', filter: { ...doc.records.markupsList.filter, ...filter } }),
      ).itemIds
    expect(ids({})).toEqual(['n1', 'wall', 'l2'])
    expect(ids({ kinds: ['measure-length'] })).toEqual(['wall', 'l2'])
    expect(ids({ pageIds: ['page-2'] })).toEqual(['l2'])
    expect(ids({ statusIds: ['accepted'] })).toEqual(['n1'])
    expect(ids({ typeIds: ['default-measure-length'] })).toEqual(['wall', 'l2'])
    expect(ids({ text: 'beam' })).toEqual(['n1'])
    expect(ids({ text: 'wall 24' })).toEqual(['wall'])
    expect(ids({ authors: ['Nobody'] })).toEqual([])
  })
})

describe('Markups List CSV', () => {
  it('writes the shown columns, groups and totals, then plain numbers in the list’s units', () => {
    const doc = fixture()
    measure(doc, 'page-1', 'measure-length', line(24), '2026-10-12T08:00:00.000Z', { id: 'l1' })
    measure(doc, 'page-1', 'measure-length', line(12), '2026-10-12T09:00:00.000Z', { id: 'l2' })
    const note = testMarkup('note', plainNoteGeometry({ x: 5, y: 5 }, 'x'), 'n1')
    note.subject = '=SUM(A1)'
    doc.records.markups.push(note)
    const csv = markupsListCsv(markupsListTable(fileSheetQuery(doc), doc, setupOf(doc, {})))
    expect(csv.split('\r\n')).toEqual([
      'Subject,Page,Length,Area,Count,Length (ft),Area (ft²)',
      "'=SUM(A1) (1),,,,,,",
      '"  \'=SUM(A1)",1,,,,,',
      '"  Subtotal",,,,,,',
      'Length (2),,,,,,',
      '"  Length",1,24′-0″,,,24,',
      '"  Length",1,12′-0″,,,12,',
      '"  Subtotal",,36′-0″,,,36,',
      'Total (3 markups),,36′-0″,,,36,',
      '',
    ])
    expect(markupsListCsvFileName('Level 1: plans')).toBe('Level 1- plans markups.csv')
  })
})

describe('Markups List commands', () => {
  it('changes the setup in one undoable edit each and refuses hiding the last column', () => {
    const doc = fixture()
    const history = new PdfHistory(doc)
    expect(runPdfCommand(history, setMarkupsListGroupingMutation('page')).status).toBe('committed')
    expect(history.document.records.markupsList.groupBy).toBe('page')
    runPdfCommand(history, setMarkupsListColumnVisibleMutation('kind', true))
    expect(history.document.records.markupsList.columns.map((c) => c.id).slice(0, 3)).toEqual([
      'subject',
      'label',
      'kind',
    ])
    runPdfCommand(history, setMarkupsListFilterMutation({ text: 'wall' }))
    expect(history.document.records.markupsList.filter.text).toBe('wall')
    history.undo()
    expect(history.document.records.markupsList.filter.text).toBe('')
    let single = history.document
    for (const column of single.records.markupsList.columns.slice(1))
      runPdfCommand(
        history,
        setMarkupsListColumnVisibleMutation(column.id as PdfMarkupsListColumnId, false),
      )
    single = history.document
    expect(single.records.markupsList.columns).toHaveLength(1)
    const refused = runPdfCommand(history, setMarkupsListColumnVisibleMutation('subject', false))
    expect(refused.status).toBe('rejected')
    expect(refused.status === 'rejected' && refused.errors[0]).toBe(LAST_COLUMN_MESSAGE)
  })

  it('cycles the sort ascending, descending, none', () => {
    const asc = nextMarkupsListSort(null, 'length')
    expect(asc).toEqual({ columnId: 'length', direction: 'ascending' })
    const desc = nextMarkupsListSort(asc, 'length')
    expect(desc).toEqual({ columnId: 'length', direction: 'descending' })
    expect(nextMarkupsListSort(desc, 'length')).toBeNull()
    expect(nextMarkupsListSort(desc, 'area')).toEqual({ columnId: 'area', direction: 'ascending' })
  })

  it('edits Status, Subject, Layer and Label in one command, Mixed across the selection', () => {
    const doc = fixture()
    measure(doc, 'page-1', 'measure-length', line(24), '2026-10-12T08:00:00.000Z', { id: 'l1' })
    measure(doc, 'page-1', 'measure-length', line(12), '2026-10-12T09:00:00.000Z', { id: 'l2' })
    doc.records.markups[1].statusId = 'accepted'
    const table = markupsListTable(
      fileSheetQuery(doc),
      doc,
      setupOf(doc, {
        columns: ['status', 'subject', 'label'].map((id) => ({
          id: id as 'status',
          widthPx: null,
        })),
        groupBy: 'none',
      }),
    )
    // Status holds the id (shown by name), Subject its text.
    const row = table.rows.find((candidate) => candidate.markupId === 'l1')!
    expect(row.values.status).toBe('none')
    expect(markupsListRowCells(table, row)[0].text).toBe('None')
    expect(row.values.subject).toBe('Length')
    expect(markupsListEditIds(table.itemIds, ['l1', 'l2'], 'l1')).toEqual(['l1', 'l2'])
    expect(markupsListEditIds(table.itemIds, ['l2'], 'l1')).toEqual(['l1'])
    const history = new PdfHistory(doc)
    runPdfCommand(
      history,
      editMarkupsListCellMutation(['l1', 'l2'], 'status', 'completed', {
        now: '2026-10-12T12:00:00.000Z',
      }),
    )
    expect(history.document.records.markups.map((markup) => markup.statusId)).toEqual([
      'completed',
      'completed',
    ])
    runPdfCommand(history, editMarkupsListCellMutation(['l1'], 'subject', ' Walls '))
    const edited = history.document.records.markups[0]
    expect(edited.subject).toBe('Walls')
    expect('overrides' in edited && edited.overrides.subject).toBe('Walls')
    runPdfCommand(history, editMarkupsListCellMutation(['l1'], 'label', 'Wall'))
    const edits = markupsListTable(
      fileSheetQuery(history.document),
      history.document,
      setupOf(history.document, { groupBy: 'none' }),
    )
    expect(markupsListRowCells(edits, edits.rows[0])[0].text).toBe('Walls')
    // The Label column writes the label's text.
    expect(history.document.records.markups[0].labelText).toBe('Wall')
    runPdfCommand(history, editMarkupsListCellMutation(['l1'], 'layer', 'hidden'))
    expect(history.document.records.markups[0].layerId).toBe('hidden')
    expect(
      runPdfCommand(history, editMarkupsListCellMutation(['l1'], 'subject', '  ')).status,
    ).toBe('rejected')
    expect(
      runPdfCommand(history, editMarkupsListCellMutation(['l1'], 'status', 'gone')).status,
    ).toBe('rejected')
  })
})

describe('Markups List selection', () => {
  const ids = ['a', 'b', 'c', 'd']
  it('selects and goes on a click, extends with Shift, toggles with ⌘/Ctrl', () => {
    expect(markupsListActivation(ids, null, 'b', { shift: false, toggle: false })).toEqual({
      ids: ['b'],
      modifier: 'replace',
      goTo: 'b',
      anchorId: 'b',
    })
    expect(markupsListActivation(ids, 'b', 'd', { shift: true, toggle: false })).toMatchObject({
      ids: ['b', 'c', 'd'],
      modifier: 'replace',
      goTo: null,
      anchorId: 'b',
    })
    expect(markupsListActivation(ids, 'c', 'a', { shift: false, toggle: true })).toMatchObject({
      ids: ['a'],
      modifier: 'toggle',
      goTo: null,
    })
  })

  it('goes to a markup from its row, to a point from its point row, and nowhere else', () => {
    expect(markupsListGoToTarget({ kind: 'line', rowId: 'm1', markupId: 'm1' })).toBe('markup')
    expect(
      markupsListGoToTarget({
        kind: 'child',
        rowId: 'm1#2',
        markupId: 'm1',
        pointIndex: 2,
        parentId: 'm1',
      }),
    ).toBe('point')
    // A zone part or edge tag row: its markup's row goes.
    expect(
      markupsListGoToTarget({ kind: 'child', rowId: 'm1/p', markupId: 'm1', parentId: 'm1' }),
    ).toBeNull()
    expect(markupsListGoToTarget({ kind: 'group-header' })).toBeNull()
    expect(markupsListGoToTarget({ kind: 'subtotal' })).toBeNull()
  })
})

describe('Markups List loop length columns (A6)', () => {
  it('shows an area’s Outer, Inner and Total loop lengths and sums them', () => {
    const doc = fixture()
    measure(
      doc,
      'page-1',
      'measure-area',
      {
        loops: [rect(10, 10, 20 * FT, 30 * FT), rect(10 + 2 * FT, 10 + 2 * FT, 4 * FT, 6 * FT)],
      },
      '2026-10-12T09:30:00.000Z',
      { id: 'a1' },
    )
    const setup = setupOf(doc, {})
    setup.columns = ['subject', 'outer-length', 'inner-length', 'total-length'].map((id) => ({
      id: id as PdfMarkupsListColumnId,
      widthPx: null,
    }))
    expect(texts(markupsListTable(fileSheetQuery(doc), doc, setup))).toContain(
      'item: Area | 100′-0″ | 20′-0″ | 120′-0″',
    )
  })
})
