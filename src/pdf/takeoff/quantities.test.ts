import { describe, expect, it } from 'vitest'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { paperMeasure, realQuantities } from '../measure/quantities'
import { shownConditionQuantities, takeoffObjectQuantities } from './quantities'
import { conditionTotalsInDocument } from './quantities-scan'

const FOOT = 304.8
let n = 0
const id = () => `q-${++n}`

/** A 10 × 10 mm square with a 2 × 2 mm cutout, counterclockwise. */
const square = (size = 10) => [
  { x: 0, y: 0 },
  { x: size, y: 0 },
  { x: size, y: size },
  { x: 0, y: size },
]
const hole = [
  { x: 4, y: 4 },
  { x: 6, y: 4 },
  { x: 6, y: 6 },
  { x: 4, y: 6 },
]

describe('takeoff quantities (K2)', () => {
  it('adds an area perimeter, a perimeter enclosed area and segment counts', () => {
    const area = { kind: 'measure-area' as const, geometry: { loops: [square(), hole] } }
    expect(paperMeasure(area).perimeterMm).toBeCloseTo(40, 9)
    expect(paperMeasure(area, 'total').perimeterMm).toBeCloseTo(48, 9)
    const perimeter = {
      kind: 'measure-perimeter' as const,
      geometry: { loops: [square(), hole] },
    }
    expect(paperMeasure(perimeter).enclosedAreaMm2).toBeCloseTo(96, 9)
    expect(paperMeasure(perimeter).lengthMm).toBeCloseTo(48, 9)
    expect(paperMeasure(perimeter, 'outer').lengthMm).toBeCloseTo(40, 9)
    expect(paperMeasure(perimeter, 'inner').lengthMm).toBeCloseTo(8, 9)
    const poly = {
      kind: 'measure-polylength' as const,
      geometry: {
        points: [
          { x: 0, y: 0 },
          { x: 3, y: 0 },
          { x: 3, y: 4 },
        ],
      },
    }
    expect(paperMeasure(poly).segmentCount).toBe(2)
    // Slope on the new lengths and areas (neat: no waste); segment counts take none.
    const real = realQuantities('measure-polylength', paperMeasure(poly), 2, {
      wastePercent: 10,
      slopeRad: Math.PI / 3,
    })
    expect(real.lengthMm).toBeCloseTo(7 * 2 * 2, 9)
    expect(real.segmentCount).toBe(2)
    const sloped = realQuantities('measure-area', paperMeasure(area), 2, {
      wastePercent: 10,
      slopeRad: Math.PI / 3,
    })
    expect(sloped.perimeterMm).toBeCloseTo(40 * 2 * 2, 9)
  })

  it('totals a condition per page with mixed calibrations and uncalibrated pages', () => {
    const history = markupHistory()
    let slab = ''
    runPdfCommand(
      history,
      addConditionMutation(
        {
          kind: 'measure-area',
          name: 'Slab',
          folderId: null,
          values: { quantities: { depthMm: 100, wastePercent: 5 } },
        },
        { onAdded: (added) => (slab = added) },
      ),
    )
    const document: PdfDocument = structuredClone(history.document)
    // Page 1 at 1:1 in feet; page 2 not calibrated.
    document.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
    const area = (pageId: string, size: number): PdfMarkup =>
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
      ) as PdfMarkup
    document.records.markups.push(area('page-1', FOOT), area('page-1', FOOT), area('page-2', 10))
    const totals = conditionTotalsInDocument(document, slab)!
    expect(totals.objectCount).toBe(3)
    expect(totals.uncalibrated).toBe(1)
    // Two 1 ft² squares, neat; with 5 % waste in the with-waste sums.
    expect(totals.quantities[1]!.value).toBeCloseTo(2 * FOOT * FOOT, 6)
    expect(totals.quantities[1]!.text).toBe('2.00 ft²')
    expect(totals.quantities[1]!.withWaste).toBeCloseTo(2 * FOOT * FOOT * 1.05, 6)
    expect(totals.quantities[1]!.withWasteText).toBe('2.10 ft²')
    expect(totals.quantities[2]!.value).toBeCloseTo(8 * FOOT, 6)
    expect(totals.quantities[3]!.value).toBeCloseTo(2 * FOOT * FOOT * 100, 3)
    expect(totals.quantities[3]!.withWaste).toBeCloseTo(2 * FOOT * FOOT * 100 * 1.05, 3)
    expect(conditionTotalsInDocument(document, slab)).toBe(totals)
    const page2 = conditionTotalsInDocument(document, slab, { pageIds: ['page-2'] })!
    expect(page2.objectCount).toBe(1)
    expect(page2.quantities[1]!.text).toBe('')
    // No zones before TO-3: a zone filter sums nothing.
    expect(
      conditionTotalsInDocument(document, slab, { zone: { fieldId: 's', name: 'A' } })!.objectCount,
    ).toBe(0)
    const object = takeoffObjectQuantities(document, document.records.markups[2] as never)!
    expect(object.uncalibrated).toBe(true)
    expect(object.values).toEqual({})
  })

  it('counts on uncalibrated pages and hides quantities per condition', () => {
    const history = markupHistory()
    const document: PdfDocument = structuredClone(history.document)
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-count',
          pageId: 'page-2',
          geometry: {
            points: [
              { x: 1, y: 1 },
              { x: 2, y: 2 },
              { x: 3, y: 3 },
            ],
          },
          author: 'Ann',
          at: T0,
        },
        id,
      ) as PdfMarkup,
    )
    const totals = conditionTotalsInDocument(document, 'default-measure-count')!
    expect(totals.quantities[1]!.text).toBe('3')
    expect(totals.quantities[2]).toBeUndefined()
    expect(shownConditionQuantities({ kind: 'measure-area', hiddenQuantities: [2] }, [3])).toEqual([
      1,
    ])
    expect(shownConditionQuantities({ kind: 'measure-angle' })).toEqual([])
  })
})
