/**
 * Sized count conditions end to end: a Rectangular condition with a Height made through the
 * condition commands, its totals with and without a scale, the Summary's and the Markups List's
 * columns, the Inspector's Height and the refused overrides.
 */
import { measureValue } from '../measure/scale'
import type { PdfMeasurementMarkup } from '../model/markup'
import { fieldContextOf, fieldsInContext } from './field-list'
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { addConditionMutation, editConditionMutation } from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { measurementFieldStates } from '../inspector/measurement-fields'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import { conditionTotalsInDocument } from './quantities-scan'
import { summaryCellTexts, summaryTable } from './summary'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8
let n = 0
const id = () => `sc-${++n}`

/** A history with a 12″ × 24″ column condition, 10′ high, and the id of its condition. */
function columns(calibrated: boolean, wastePercent?: number) {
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
  if (calibrated)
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
  const count = (pageId: string, points: number, type = typeId): PdfMarkup =>
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId,
        typeId: type,
        geometry: { points: Array.from({ length: points }, (_, i) => ({ x: 10 + i, y: 10 })) },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMarkup
  document.records.markups.push(count('page-1', 2), count('page-2', 1))
  return { document, typeId, count }
}

describe('sized count conditions (SZC-1)', () => {
  it('totals Count, Contact area and Volume on calibrated and uncalibrated pages', () => {
    const { document, typeId } = columns(true)
    const totals = conditionTotalsInDocument(document, typeId)!
    expect(totals.objectCount).toBe(2)
    // A sized count needs no scale: the page 2 count adds every quantity.
    expect(totals.uncalibrated).toBe(0)
    expect(totals.quantities[1]!.value).toBe(3)
    expect(totals.quantities[2]!.def.label).toBe('Contact area')
    expect(totals.quantities[2]!.value).toBeCloseTo(3 * 6 * FOOT * 10 * FOOT, 3)
    expect(totals.quantities[2]!.text).toBe('180.00 ft²')
    expect(totals.quantities[3]!.text).toBe('60.00 ft³')
  })

  it('writes the quantities without any scale in the document', () => {
    const { document, typeId } = columns(false)
    const totals = conditionTotalsInDocument(document, typeId)!
    expect(totals.quantities[2]!.text).toBe('180.00 ft²')
    expect(totals.quantities[3]!.text).toBe('60.00 ft³')
  })

  it('keeps the totals neat; with waste, only the count rounded up, once on the sum (SC12, ST-3)', () => {
    const { document, typeId } = columns(true, 10)
    const totals = conditionTotalsInDocument(document, typeId)!
    expect(totals.quantities[1]!.value).toBe(3)
    // 3 × 1.1 = 3.3 → 4.
    expect(totals.quantities[1]!.withWaste).toBe(4)
    expect(totals.quantities[3]!.value).toBeCloseTo(3 * 2 * FOOT * FOOT * 10 * FOOT, 0)
    expect(totals.quantities[3]!.withWaste).toBeCloseTo(3 * 2 * FOOT * FOOT * 10 * FOOT * 1.1, 0)
  })

  it('fills the Summary’s Footprint area, Perimeter (count), Contact area and Volume columns', () => {
    const { document, typeId } = columns(true)
    const setup = {
      ...defaultTakeoffSummarySetup(),
      columns: (
        ['condition', 'footprint-area', 'count-perimeter', 'contact-area', 'volume'] as const
      ).map((column) => ({ id: column, widthPx: null })),
    }
    const table = summaryTable(fileSheetQuery(document), document, setup)
    expect(table.columns.map((column) => column.header)).toEqual([
      'Condition',
      'Footprint area',
      'Perimeter (count)',
      'Contact area',
      'Volume',
    ])
    const row = table.rows.find((candidate) => candidate.conditionId === typeId)!
    expect(summaryCellTexts(table, row)).toEqual([
      'C1',
      '6.00 ft²',
      '18′-0″',
      '180.00 ft²',
      '60.00 ft³',
    ])
  })

  it('fills the Markups List columns of each count', () => {
    const { document } = columns(true)
    const [first, second] = markupsListEntriesInDocument(document).filter(
      (entry) => entry.markup.kind === 'measure-count',
    )
    expect(first.text.count).toBe('2')
    expect(first.text['footprint-area']).toBe('4.00 ft²')
    expect(first.text['count-perimeter']).toBe('12′-0″')
    expect(first.text['contact-area']).toBe('120.00 ft²')
    expect(first.text.volume).toBe('40.00 ft³')
    expect(first.quantities['contact-area']).toBeCloseTo(120 * FOOT * FOOT, 3)
    // On the uncalibrated page too.
    expect(second.text.volume).toBe('20.00 ft³')
  })

  it('offers the Height override for sized counts only (SC4)', () => {
    const { document, typeId, count } = columns(true)
    const sized = document.records.markups.filter(
      (markup) => markup.kind === 'measure-count' && markup.pageId === 'page-1',
    )
    // Height is a field: its row is the Fields section's, and its value in force reads it.
    expect(measurementFieldStates(document, sized)).not.toHaveProperty('heightMm')
    const context = fieldContextOf(document, sized, 'objects')
    expect(fieldsInContext(document, context).map((field) => field.name)).toContain('Height')
    expect(
      measureValue(document, sized[0] as PdfMeasurementMarkup).settings.quantities.heightMm,
    ).toBe(10 * FOOT)
    const symbol = count('page-1', 1, defaultMeasurementTypeId('measure-count'))
    document.records.markups.push(symbol)
    expect(measurementFieldStates(document, [symbol])).not.toHaveProperty('heightMm')
    expect(typeId).not.toBe('')
  })

  it('overrides a count’s Height and refuses shape, size and a Symbol count’s Height', () => {
    const { document, typeId } = columns(true)
    const run = (mutation: Parameters<typeof runPdfCommand>[1]) =>
      runPdfCommand(markupHistoryOf(document), mutation)
    const [first] = document.records.markups
    const own = run(setMeasurementOverridesMutation([first.id], { quantities: { heightMm: FOOT } }))
    expect(own.status).toBe('committed')
    if (own.status === 'committed') {
      const totals = conditionTotalsInDocument(own.document, typeId)!
      // 2 columns 1′ high and 1 column 10′ high.
      expect(totals.quantities[3]!.value).toBeCloseTo((2 * 1 + 1 * 10) * 2 * FOOT ** 3, 0)
    }
    expect(run(setMeasurementOverridesMutation([first.id], { countShape: 'round' }))).toEqual({
      status: 'rejected',
      errors: ['A count’s shape and size belong to the condition.'],
    })
    const symbol = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId: 'page-1',
        typeId: defaultMeasurementTypeId('measure-count'),
        geometry: { points: [{ x: 1, y: 1 }] },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as PdfMarkup
    document.records.markups.push(symbol)
    expect(
      run(setMeasurementOverridesMutation([symbol.id], { quantities: { heightMm: FOOT } })),
    ).toEqual({ status: 'rejected', errors: ['A count with a symbol has no height.'] })
  })

  it('turns a sized condition back into a Symbol count without refusing its counts', () => {
    const { document, typeId } = columns(true)
    const [first] = document.records.markups
    const withOwn = runPdfCommand(
      markupHistoryOf(document),
      setMeasurementOverridesMutation([first.id], { quantities: { heightMm: FOOT } }),
    )
    if (withOwn.status !== 'committed') throw new Error('not committed')
    const result = runPdfCommand(
      markupHistoryOf(withOwn.document),
      editConditionMutation(typeId, {
        values: {
          countShape: null,
          countWidthMm: null,
          countLengthMm: null,
          quantities: { heightMm: null },
        },
      }),
    )
    expect(result.status).toBe('committed')
    if (result.status !== 'committed') return
    const totals = conditionTotalsInDocument(result.document, typeId)!
    expect(Object.keys(totals.quantities)).toEqual(['1'])
    expect(totals.quantities[1]!.value).toBe(3)
  })
})

/** A history over a copy of `document`. */
const markupHistoryOf = (document: PdfDocument) => new PdfHistory(structuredClone(document))
