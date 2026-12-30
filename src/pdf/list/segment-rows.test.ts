/**
 * A Linear's value set rows in the Markups List and the per-point CSV (decision 6): the Linear's
 * row expands into one row per set with its own length, Wall area and Height, reads Varies where
 * they differ, and alone goes into totals.
 */
import { oldModel } from '../test-support/takeoff-fields-fixture'
import { describe, expect, it } from 'vitest'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import type { HistoryMutation } from '../../shell/history/document-history'
import { setFieldValueMutation } from '../commands/fields'
import { runPdfCommand } from '../commands/history'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { formatMeasureQuantity } from '../measure/format'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkupsListColumnId } from '../model/markups-list'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { moveOntoFields } from '../test-support/takeoff-fields-fixture'
import { fileSheetQuery } from '../store/file-query'
import { segmentsName } from '../takeoff/count-item-texts'
import { markupsListCsv } from './csv'
import { LIST_VARIES } from './entries'
import { markupsListSegmentGroups } from './segment-rows'
import { markupsListEntriesInDocument } from './entries-scan'
import {
  type MarkupsListRow,
  type MarkupsListTable,
  markupsListRowCells,
  markupsListSegmentRowId,
  markupsListTable,
  markupsListWindowTable,
} from './table'

const FOOT = 304.8
const HEIGHT = FIXED_INPUT_IDS.heightMm
const LINEAR = defaultMeasurementTypeId('measure-polylength')
const COLUMNS: PdfMarkupsListColumnId[] = ['subject', 'height', 'length', 'wall-area']
const format = defaultMeasureFormat('imperial')

/** A Linear of three 10′ segments (at 1/4″ = 1′-0″), 10′ high. */
function job() {
  const history = markupHistory()
  const run = (mutate: HistoryMutation<PdfDocument>) =>
    expect(runPdfCommand(history, mutate).status).toBe('committed')
  run((candidate) => {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === LINEAR)!
    delete oldModel(type).formulas
    type.quantities = { ...type.quantities, heightMm: 10 * FOOT }
    candidate.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 48,
          source: { kind: 'preset', presetId: 'quarter' },
          format,
        },
        () => 'scale',
      ),
    )
    candidate.records.markupsList.columns = COLUMNS.map((id) => ({ id, widthPx: null }))
    // 10′ at 1/4″ = 1′-0″ is 2.5″ of paper.
    const step = 2.5 * 25.4
    candidate.records.markups.push(
      createMeasurementMarkup(
        candidate,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          typeId: LINEAR,
          author: 'Ann',
          at: T0,
          geometry: { points: [0, 1, 2, 3].map((i) => ({ x: 10 + step * i, y: 40 })) },
        },
        () => 'linear',
      ),
    )
    moveOntoFields(candidate.records)
  })
  const setHeight = (segmentIndexes: number[], feet: number) =>
    run(
      setFieldValueMutation(
        { kind: 'segments', markupId: 'linear', segmentIndexes },
        HEIGHT,
        feet * FOOT,
      ),
    )
  const table = (options = {}) =>
    markupsListTable(fileSheetQuery(history.document), history.document, undefined, options)
  return { history, run, setHeight, table }
}

const cellsOf = (table: MarkupsListTable, row: MarkupsListRow) =>
  markupsListRowCells(table, row).map((cell) => cell.text)
const length = (feet: number) => formatMeasureQuantity(feet * FOOT, 'length', format)
const wall = (sqft: number) => formatMeasureQuantity(sqft * FOOT * FOOT, 'area', format)

describe('value set rows', () => {
  it('a Linear on its own values does not expand', () => {
    const { table } = job()
    const row = table().rows.find((r) => r.kind === 'line')!
    expect(row.expandable).toBeFalsy()
    expect(table().hasCounts).toBe(false)
  })

  it('expands into one row per set, non-adjacent equal segments together, the Linear reading Varies', () => {
    const { setHeight, table } = job()
    setHeight([1], 12)
    const closed = table()
    const row = closed.rows.find((r) => r.kind === 'line')!
    expect(row.expanded).toBe(false)
    expect(cellsOf(closed, row)[1]).toBe(LIST_VARIES)
    expect(closed.hasCounts).toBe(true)

    const open = table({ expandedIds: ['linear'] })
    const sets = open.rows.filter((r) => r.kind === 'child')
    expect(sets).toHaveLength(2)
    expect(sets[0].id).toBe(markupsListSegmentRowId('linear', ''))
    expect(sets.every((r) => r.parentId === 'linear' && r.markupId === 'linear')).toBe(true)
    expect(open.itemIds).toEqual(['linear'])
    expect(cellsOf(open, sets[0])).toEqual([
      'Segments 1, 3',
      formatMeasureQuantity(10 * FOOT, 'length', format),
      length(20),
      wall(200),
    ])
    expect(cellsOf(open, sets[1])).toEqual([
      'Segment 2',
      formatMeasureQuantity(12 * FOOT, 'length', format),
      length(10),
      wall(120),
    ])
  })

  it('does not double a total: the rows are not summed, the Linear’s row is', () => {
    const { setHeight, table } = job()
    setHeight([1], 12)
    for (const options of [{ expandedIds: ['linear'] }, { perPoint: true }]) {
      const total = table(options).rows.find((r) => r.kind === 'grand-total')!
      expect(total.numbers.length).toBeCloseTo(30 * FOOT)
      expect(total.numbers['wall-area']).toBeCloseTo(320 * FOOT * FOOT)
    }
    const open = table({ expandedIds: ['linear'] })
    const line = open.rows.find((r) => r.kind === 'line')!
    const sets = open.rows.filter((r) => r.kind === 'child')
    const sum = sets.reduce((all, r) => all + (r.numbers['wall-area'] ?? 0), 0)
    expect(sum).toBeCloseTo(line.numbers['wall-area']!)
    expect(line.numbers['wall-area']).toBeCloseTo(320 * FOOT * FOOT)
  })

  it('writes the sets in the per-point CSV, named in Mark, the Linear’s columns filled in', () => {
    const { setHeight, table } = job()
    setHeight([1], 12)
    const points = table({ perPoint: true })
    expect(points.rows.filter((r) => r.kind === 'child')).toHaveLength(2)
    const lines = markupsListCsv(points).trim().split(/\r?\n/)
    expect(lines[0].split(',')).toEqual(expect.arrayContaining(['Mark', 'Length', 'Wall area']))
    const of = (name: string) => lines.find((line) => line.includes(name))!
    expect(of('"Segments 1, 3"')).toContain(length(20))
    expect(of('Segment 2')).toContain(length(10))
    expect(of('Segment 2')).toContain(wall(120))
    expect(lines.filter((line) => line.includes('Segment'))).toHaveLength(2)
  })

  it('removes the rows when the middle segment folds back to the Linear’s Height', () => {
    const { run, setHeight, table } = job()
    run((candidate) => {
      const linear = candidate.records.markups.find((m) => m.id === 'linear') as {
        fields?: Record<string, number>
      }
      linear.fields = { [HEIGHT]: 10 * FOOT }
    })
    setHeight([1], 12)
    expect(table().rows.find((r) => r.kind === 'line')?.expandable).toBe(true)
    setHeight([1], 10)
    const open = table({ expandedIds: ['linear'] })
    const line = open.rows.find((r) => r.kind === 'line')!
    expect(line.expandable).toBeFalsy()
    expect(open.rows.some((r) => r.kind === 'child')).toBe(false)
    expect(cellsOf(open, line)[1]).not.toBe(LIST_VARIES)
  })

  it('takes a set’s segments from the record after a worker dropped the piece’s mark', () => {
    const { history, setHeight } = job()
    setHeight([1], 12)
    const [entry] = markupsListEntriesInDocument(history.document)
    const lost = {
      ...entry,
      pieces: entry.pieces!.map((piece) => ({ ...piece, markup: structuredClone(piece.markup) })),
    }
    expect(markupsListSegmentGroups(lost).map((group) => group.name)).toEqual([
      'Segments 1, 3',
      'Segment 2',
    ])
  })

  it('does not expand in the windowed project table (v1), and offers the per-point CSV', () => {
    const { history, setHeight } = job()
    setHeight([1], 12)
    const query = fileSheetQuery(history.document)
    const rows = query.markups(history.document.records.markupsList.filter)
    const entries = markupsListEntriesInDocument(history.document)
    const table = markupsListWindowTable(
      {
        rows,
        entryOf: (id) => entries.find((entry) => entry.rowId === id),
        pages: history.document.pages.map(({ id, label }) => ({ id, label })),
      },
      history.document,
      undefined,
      { expandedIds: ['linear'] },
    )
    const line = table.rows.find((r) => r.kind === 'line')!
    expect(line.expandable).toBeFalsy()
    expect(table.rows.some((r) => r.kind === 'child')).toBe(false)
    expect(cellsOf(table, line)[1]).toBe(LIST_VARIES)
    expect(table.hasCounts).toBe(true)
  })

  it('names segments by ranges', () => {
    expect(segmentsName([1])).toBe('Segment 2')
    expect(segmentsName([0, 2, 3, 4])).toBe('Segments 1, 3–5')
  })
})
