import { describe, expect, it } from 'vitest'
import type { PdfRawMeasure } from '../../integrations/pdf/annotations'
import type { PdfCalibration } from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import { type PageMeasurement, pageCalibrations } from './calibrations'
import { importedScaleOf, measureFormatOf } from './measure-format'
import {
  imperialMeasure,
  MM,
  metricMeasure,
  PAGE_HEIGHT_MM,
  PAGE_VIEW,
  PAGE_WIDTH_MM,
  sequentialIds,
} from './test-fixtures'

const formats = (fields: Partial<PdfRawMeasure['formats']>): PdfRawMeasure => ({
  ...imperialMeasure(48),
  formats: fields,
})
const nf = (unit: string, display: string, precision: number) => ({
  unit,
  factor: 1,
  display,
  precision,
  fractionDisplay: null,
  thousands: null,
  decimal: null,
  prefix: null,
  suffix: null,
  labelPosition: null,
})

describe('measureFormatOf', () => {
  it('reads feet and fractional inches, decimal feet, meters and millimeters', () => {
    expect(measureFormatOf(imperialMeasure(96)).length).toEqual({
      units: 'imperial',
      imperialDenominator: 8,
    })
    expect(measureFormatOf(formats({ D: [nf('ft', 'D', 100)] })).length).toEqual({
      units: 'feet',
      decimalPlaces: 2,
    })
    expect(measureFormatOf(formats({ X: [nf('m', 'D', 1000)] })).length).toEqual({
      units: 'meters',
      decimalPlaces: 3,
    })
    expect(measureFormatOf(formats({ X: [nf('mm', 'D', 1)] })).length).toEqual({
      units: 'metric',
      metricIncrementMm: 1,
    })
    expect(measureFormatOf(formats({ X: [nf('cm', 'D', 10)] })).length).toEqual({
      units: 'metric',
      metricIncrementMm: 1,
    })
  })

  it('reads a scale written in inches as the inch units', () => {
    expect(measureFormatOf(formats({ D: [nf('in', 'F', 8)] })).length).toEqual({
      units: 'inches',
      imperialDenominator: 8,
    })
    expect(measureFormatOf(formats({ D: [nf('in', 'D', 100)] })).length).toEqual({
      units: 'decimal-inches',
      decimalPlaces: 2,
    })
  })

  it('reads area, volume and angle units with their decimals', () => {
    const format = measureFormatOf({
      ...imperialMeasure(96),
      formats: {
        ...imperialMeasure(96).formats,
        A: [nf('sq yd', 'D', 1000)],
        V: [nf('cu yd', 'D', 10)],
        T: [nf('°', 'D', 100)],
      },
    })
    expect(format).toMatchObject({
      areaUnit: 'yd2',
      areaDecimals: 3,
      volumeUnit: 'yd3',
      volumeDecimals: 1,
      angleDecimals: 2,
    })
    const metric = measureFormatOf(metricMeasure(50))
    expect(metric).toMatchObject({ areaUnit: 'm2', volumeUnit: 'm3', slopeFormat: 'degrees' })
  })
})

describe('importedScaleOf', () => {
  it('gives equal keys to equal scales and refuses ratios out of range', () => {
    const a = importedScaleOf(imperialMeasure(96, '1/8" = 1\''))
    const b = importedScaleOf(imperialMeasure(96 * (1 + 1e-9)))
    expect(a?.key).toBe(b?.key)
    expect(a?.source).toEqual({ kind: 'file', text: '1/8" = 1\'' })
    expect(importedScaleOf(imperialMeasure(1e9))).toBeNull()
    expect(importedScaleOf({ ...imperialMeasure(96), subtype: 'GEO' })).toBeNull()
  })
})

const length = (x: number, y: number, ratio: number | null, len = 20): PageMeasurement => ({
  kind: 'measure-length',
  geometry: { a: { x, y }, b: { x: x + len, y }, offsetMm: 0 },
  scale: ratio === null ? null : importedScaleOf(imperialMeasure(ratio)),
})

const calibrate = (
  measurements: PageMeasurement[],
  more: Partial<Parameters<typeof pageCalibrations>[0]> = {},
) =>
  pageCalibrations({
    pageId: 'page-1',
    frame: { view: PAGE_VIEW, userUnit: 1 },
    widthMm: PAGE_WIDTH_MM,
    heightMm: PAGE_HEIGHT_MM,
    viewports: [],
    existing: [],
    measurements,
    newId: sequentialIds('cal'),
    ...more,
  })

describe('pageCalibrations (B4)', () => {
  it('makes the most-used scale the page scale and a region around another scale', () => {
    const result = calibrate([
      length(10, 10, 96),
      length(10, 20, 96),
      length(300, 200, 48),
      length(10, 30, 96),
    ])
    expect(result.calibrations).toHaveLength(2)
    const [page, region] = result.calibrations
    expect(page).toMatchObject({ region: null, ratio: 96 })
    expect(region.ratio).toBe(48)
    expect(region.region?.name).toBe('1/4″ = 1′-0″')
    expect(region.region?.outline).toEqual([
      { x: 298, y: 198 },
      { x: 322, y: 198 },
      { x: 322, y: 202 },
      { x: 298, y: 202 },
    ])
    expect(result.ownScales).toEqual([null, null, null, null])
  })

  it('gives measurements whose scale cannot be a region their own scale', () => {
    // The 1/4" measurement crosses the 1/8" ones: no region can hold it alone.
    const result = calibrate([length(10, 10, 96), length(10, 20, 96), length(15, 9, 48, 5)])
    expect(result.calibrations).toHaveLength(1)
    expect(result.ownScales[2]).toMatchObject({ ratio: 48, source: { kind: 'file' } })
    expect(result.ownScales.slice(0, 2)).toEqual([null, null])
  })

  it('turns viewports into regions, and one covering the page into the page scale', () => {
    const result = calibrate([length(30, 30, 48), length(300, 200, 96)], {
      viewports: [
        {
          name: 'Detail 5',
          bbox: [72, 72, 216, 216],
          ratioText: '1/4" = 1\'',
          ratio: 48,
          unit: 'ft',
        },
        { name: 'Sheet', bbox: PAGE_VIEW, ratioText: '1:100', ratio: 100, unit: 'mm' },
      ],
    })
    const [region, page, other] = result.calibrations
    expect(region).toMatchObject({ ratio: 48, region: { name: 'Detail 5' } })
    expect(region.region?.outline[0].x).toBeCloseTo(72 * MM)
    // The viewport's format is that of the measurement of the same ratio.
    expect(region.format.length).toEqual({ units: 'imperial', imperialDenominator: 8 })
    expect(page).toMatchObject({ region: null, ratio: 100, format: defaultMeasureFormat('metric') })
    // The page scale is the viewport's, so the 1/8" measurement gets a region of its own.
    expect(other).toMatchObject({ ratio: 96, region: { name: '1/8″ = 1′-0″' } })
    expect(result.ownScales).toEqual([null, null])
  })

  it('keeps an existing page scale and does not overlap existing regions', () => {
    const existing: PdfCalibration[] = [
      {
        id: 'mine',
        pageId: 'page-1',
        region: null,
        ratio: 96,
        source: { kind: 'preset', presetId: 'x' },
        format: imperialMeasure(96) && importedScaleOf(imperialMeasure(96))!.format,
      },
    ]
    const result = calibrate([length(10, 10, 96), length(300, 200, 48)], { existing })
    expect(result.calibrations.map((c) => c.ratio)).toEqual([48])
    expect(result.ownScales).toEqual([null, null])
  })

  it('leaves measurements without a scale uncalibrated', () => {
    const result = calibrate([length(10, 10, null)])
    expect(result).toEqual({ calibrations: [], ownScales: [null] })
  })
})
