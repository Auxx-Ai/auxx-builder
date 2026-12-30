import { describe, expect, it } from 'vitest'
import { degToRad } from '../../units/angle'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import type { PdfMeasurementOverrides } from '../model/measurement-type'
import { resolveMeasurementSettings } from './chain'
import {
  formatMeasureQuantity,
  formatScaleName,
  measureQuantityInUnit,
  pdfScaleLabel,
} from './format'
import { clearPageCoordinateGrids, recordPageCoordinateGrid } from './page-grids'
import { measureValue, OUTSIDE_REGION_MESSAGE, scaleAt, totalFormat } from './scale'

/** Paper mm of one real foot at 1/4″ = 1′-0″ (ratio 48). */
const FT = 304.8 / 48

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** Page 1: 1/4″ = 1′-0″ with a 1″ = 1′-0″ "Detail 5" region; page 2: 1:50; page 3: none. */
function fixture(): { doc: PdfDocument; pages: string[]; region: PdfCalibration } {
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
  const pages = doc.pages.map((page) => page.id)
  let c = 0
  const id = () => `cal-${++c}`
  const region = createCalibration(
    {
      pageId: pages[0],
      region: { name: 'Detail 5', outline: rect(600, 400, 200, 150) },
      ratio: 12,
      source: { kind: 'preset', presetId: 'arch-12' },
      format: defaultMeasureFormat('imperial'),
    },
    id,
  )
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: pages[0],
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
    region,
    createCalibration(
      {
        pageId: pages[1],
        ratio: 50,
        source: { kind: 'preset', presetId: 'metric-50' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  ]
  return { doc, pages, region }
}

let m = 0
function measure<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  pageId: string,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  extra: { overrides?: PdfMeasurementOverrides; label?: string; at?: string } = {},
): PdfMeasurementMarkup {
  return createMeasurementMarkup(
    doc,
    { kind, pageId, geometry, author: 'Test', ...extra },
    () => `m-${++m}`,
  ) as PdfMeasurementMarkup
}

const area600 = (x = 10, y = 10) => ({
  loops: [rect(x, y, 20 * FT, 30 * FT), rect(x + 2 * FT, y + 2 * FT, 4 * FT, 6 * FT)],
})

describe('scaleAt', () => {
  it('finds the region containing the point, on its edge too, else the page scale, else none', () => {
    const { doc, pages, region } = fixture()
    expect(scaleAt(doc, pages[0], { x: 700, y: 450 })).toBe(region)
    expect(scaleAt(doc, pages[0], { x: 600, y: 450 })).toBe(region)
    expect(scaleAt(doc, pages[0], { x: 100, y: 100 })?.ratio).toBe(48)
    expect(scaleAt(doc, pages[1], { x: 700, y: 450 })?.ratio).toBe(50)
    expect(scaleAt(doc, pages[2], { x: 100, y: 100 })).toBeNull()
  })

  it('takes the page scale for a first point past the page edge (decision 22)', () => {
    const { doc, pages } = fixture()
    // Page 1 is 914.4 × 609.6 mm: a point beyond its right edge, level with the region.
    expect(scaleAt(doc, pages[0], { x: 1000, y: 450 })?.ratio).toBe(48)
    expect(scaleAt(doc, pages[0], { x: -50, y: -50 })?.ratio).toBe(48)
    expect(scaleAt(doc, pages[2], { x: 1000, y: 450 })).toBeNull()
    // A length from inside the region to past the page's edge keeps the region and warns.
    const reaching = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 700, y: 450 },
        b: { x: 1000, y: 450 },
        offsetMm: 0,
      }),
    )
    expect(reaching.scale?.ratio).toBe(12)
    expect(reaching.issues.map((issue) => issue.code)).toEqual(['outside-region'])
  })

  it('names the scale for the status bar', () => {
    const { doc, pages, region } = fixture()
    expect(formatScaleName(scaleAt(doc, pages[0], { x: 1, y: 1 }))).toBe('1/4″ = 1′-0″')
    expect(formatScaleName(region)).toBe('1″ = 1′-0″ · Detail 5')
    expect(formatScaleName(scaleAt(doc, pages[1], { x: 1, y: 1 }))).toBe('1:50')
    expect(formatScaleName(null)).toBe('Not calibrated')
  })

  it('names a calibrated ratio a hair off a preset as the preset', () => {
    // 24′-0″ between fixture points rounded to 0.0001 pt.
    const { doc, pages } = fixture()
    const own = scaleAt(doc, pages[0], { x: 1, y: 1 })!
    expect(formatScaleName({ ...own, ratio: 48.000007 })).toBe('1/4″ = 1′-0″')
    expect(pdfScaleLabel(47.9996, 'imperial')).toBe('1/4″ = 1′-0″')
    expect(pdfScaleLabel(50.0004, 'metric')).toBe('1:50')
    // Beyond the tolerance: the ratio.
    expect(pdfScaleLabel(48.01, 'imperial')).toBe('1:48.01')
  })
})

describe('measureValue', () => {
  it('reads 24′-0″ at 1/4″ = 1′-0″ (ratio 48)', () => {
    const { doc, pages } = fixture()
    const value = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 10, y: 10 },
        b: { x: 10 + 24 * FT, y: 10 },
        offsetMm: 5,
      }),
    )
    expect(value.text.main).toBe('24′-0″')
    expect(value.quantities?.lengthMm).toBeCloseTo(24 * 304.8, 6)
    expect(value.text.scale).toBe('1/4″ = 1′-0″')
    expect(value.issues).toEqual([])
  })

  it('writes the label prefix', () => {
    const { doc, pages } = fixture()
    const markup = measure(
      doc,
      pages[0],
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 24 * FT, y: 0 }, offsetMm: 0 },
      { label: 'Wall: [value]' },
    )
    expect(measureValue(doc, markup).text.label).toBe('Wall: 24′-0″')
  })

  it('reads a 1:50 metric length', () => {
    const { doc, pages } = fixture()
    const value = measureValue(
      doc,
      measure(doc, pages[1], 'measure-length', {
        a: { x: 10, y: 10 },
        b: { x: 10, y: 110 },
        offsetMm: 5,
      }),
    )
    expect(value.text.main).toBe('5000 mm')
  })

  it('nets the cutouts: 600 − 24 = 576 ft²', () => {
    const { doc, pages } = fixture()
    const value = measureValue(doc, measure(doc, pages[0], 'measure-area', area600()))
    expect(value.text.main).toBe('576.00 ft²')
  })

  it('writes an area in its type’s unit, over the scale’s (schema 72)', () => {
    const { doc, pages } = fixture()
    const type = doc.records.measurementTypes.find((entry) => entry.kind === 'measure-area')!
    type.quantityFormat = { areaUnit: 'yd2', areaDecimals: 1 }
    const markup = measure(doc, pages[0], 'measure-area', area600())
    expect(measureValue(doc, markup).text.main).toBe('64.0 yd²')
    expect(totalFormat(doc, [markup])?.areaUnit).toBe('yd2')
    expect(doc.records.calibrations[0].format.areaUnit).toBe('ft2')
  })

  it('corrects a 6/12 slope: 600 ft² reads 670.82 ft²', () => {
    const { doc, pages } = fixture()
    const value = measureValue(
      doc,
      measure(
        doc,
        pages[0],
        'measure-area',
        { loops: [rect(10, 10, 20 * FT, 30 * FT)] },
        { overrides: { quantities: { slopeRad: Math.atan(6 / 12) } } },
      ),
    )
    expect(value.text.main).toBe('670.82 ft²')
    expect(value.text.slope).toBe('6/12')
  })

  it('writes the neat value with its Waste % beside it (ST-3: no waste in the value)', () => {
    const { doc, pages } = fixture()
    const area = measureValue(
      doc,
      measure(doc, pages[0], 'measure-area', area600(), {
        overrides: { quantities: { wastePercent: 10 } },
      }),
    )
    expect(area.text.main).toBe('576.00 ft²')
    expect(area.text.waste).toBe('10%')
    const count = measureValue(
      doc,
      measure(
        doc,
        pages[0],
        'measure-count',
        { points: Array.from({ length: 7 }, (_, i) => ({ x: 10 + i * 10, y: 10 })) },
        { overrides: { quantities: { wastePercent: 10 } } },
      ),
    )
    expect(count.quantities?.count).toBe(7)
    expect(count.text.main).toBe('7')
  })

  it('gives wall area from a height and volume from a depth (type values, then overrides)', () => {
    const { doc, pages } = fixture()
    const lengthType = doc.records.measurementTypes.find((t) => t.kind === 'measure-length')!
    lengthType.quantities.heightMm = 8 * 304.8
    const wall = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 0, y: 0 },
        b: { x: 24 * FT, y: 0 },
        offsetMm: 0,
      }),
    )
    expect(wall.text.wallArea).toBe('192.00 ft²')
    const slab = measure(doc, pages[0], 'measure-area', area600(), {
      overrides: { quantities: { depthMm: 4 * 25.4 } },
    })
    expect(measureValue(doc, slab).text.volume).toBe('192.00 ft³')
    expect(resolveMeasurementSettings(doc, slab).quantities).toMatchObject({
      depthMm: 4 * 25.4,
      wastePercent: 0,
      perimeterFrom: 'outer',
    })
  })

  it('takes the region scale at the first point and warns when it reaches outside', () => {
    const { doc, pages } = fixture()
    const inside = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 610, y: 410 },
        b: { x: 610 + 25.4, y: 410 },
        offsetMm: 0,
      }),
    )
    expect(inside.text.main).toBe('1′-0″')
    expect(inside.text.scale).toBe('1″ = 1′-0″ · Detail 5')
    expect(inside.issues).toEqual([])
    const reaching = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 790, y: 410 },
        b: { x: 790 + 25.4, y: 410 },
        offsetMm: 0,
      }),
    )
    expect(reaching.text.main).toBe('1′-0″')
    expect(reaching.issues).toEqual([{ code: 'outside-region', message: OUTSIDE_REGION_MESSAGE }])
    // Its first point outside: the page scale.
    const outside = measureValue(
      doc,
      measure(doc, pages[0], 'measure-length', {
        a: { x: 590, y: 410 },
        b: { x: 590 + 25.4, y: 410 },
        offsetMm: 0,
      }),
    )
    expect(outside.text.main).toBe('4′-0″')
    expect(outside.issues).toEqual([])
  })

  it('reads Not calibrated without a scale, but counts and angles are unscaled', () => {
    const { doc, pages } = fixture()
    const length = measureValue(
      doc,
      measure(doc, pages[2], 'measure-length', {
        a: { x: 0, y: 0 },
        b: { x: 10, y: 0 },
        offsetMm: 0,
      }),
    )
    expect(length.quantities).toBeNull()
    expect(length.text.main).toBe('Not calibrated')
    expect(length.text.scale).toBe('Not calibrated')
    const angle = measureValue(
      doc,
      measure(doc, pages[2], 'measure-angle', {
        vertex: { x: 0, y: 0 },
        a: { x: 10, y: 0 },
        b: { x: 0, y: 10 },
        radiusMm: 5,
      }),
    )
    expect(angle.text.main).toBe('90.0°')
    // On a calibrated page an angle is not scaled.
    const angled = measureValue(
      doc,
      measure(doc, pages[0], 'measure-angle', {
        vertex: { x: 0, y: 0 },
        a: { x: 10, y: 0 },
        b: { x: 10, y: 10 },
        radiusMm: 5,
      }),
    )
    expect(angled.quantities?.angleRad).toBeCloseTo(degToRad(45), 12)
    const count = measureValue(
      doc,
      measure(doc, pages[2], 'measure-count', { points: [{ x: 1, y: 1 }] }),
    )
    expect(count.text.main).toBe('1')
  })

  it('measures arcs through bulges, radius, diameter and arc length', () => {
    const { doc, pages } = fixture()
    // A semicircle of paper radius 1 ft: π ft.
    const arc = measureValue(
      doc,
      measure(doc, pages[0], 'measure-polylength', {
        points: [
          { x: 10, y: 10, bulge: 1 },
          { x: 10 + 2 * FT, y: 10 },
        ],
      }),
    )
    expect(arc.quantities?.lengthMm).toBeCloseTo(Math.PI * 304.8, 6)
    // A circle as two semicircles: π ft².
    const circle = measureValue(
      doc,
      measure(doc, pages[0], 'measure-area', {
        loops: [
          [
            { x: 10, y: 10, bulge: 1 },
            { x: 10 + 2 * FT, y: 10, bulge: 1 },
          ],
        ],
      }),
    )
    expect(circle.quantities?.areaMm2).toBeCloseTo(Math.PI * 304.8 ** 2, 3)
    const radius = measureValue(
      doc,
      measure(doc, pages[0], 'measure-radius', {
        center: { x: 100, y: 100 },
        radiusMm: 2 * FT,
        angleDeg: 45,
      }),
    )
    expect(radius.text.main).toBe('R 2′-0″')
    const diameter = measureValue(
      doc,
      measure(doc, pages[0], 'measure-diameter', {
        center: { x: 100, y: 100 },
        radiusMm: 2 * FT,
        angleDeg: 45,
      }),
    )
    expect(diameter.text.main).toBe('⌀ 4′-0″')
    const arcLength = measureValue(
      doc,
      measure(doc, pages[0], 'measure-arc-length', {
        center: { x: 100, y: 100 },
        radiusMm: 2 * FT,
        startDeg: 0,
        sweepDeg: -90,
        offsetMm: 2,
      }),
    )
    expect(arcLength.quantities?.lengthMm).toBeCloseTo(Math.PI * 304.8, 6)
  })

  it('perimeter counts the loops its Perimeter from picks (A6; Total by default)', () => {
    const { doc, pages } = fixture()
    const all = measureValue(doc, measure(doc, pages[0], 'measure-perimeter', area600()))
    expect(all.text.main).toBe('120′-0″')
    const outer = measureValue(
      doc,
      measure(doc, pages[0], 'measure-perimeter', area600(), {
        overrides: { quantities: { perimeterFrom: 'outer' } },
      }),
    )
    expect(outer.text.main).toBe('100′-0″')
    const inner = measureValue(
      doc,
      measure(doc, pages[0], 'measure-perimeter', area600(), {
        overrides: { quantities: { perimeterFrom: 'inner' } },
      }),
    )
    expect(inner.text.main).toBe('20′-0″')
    expect(all.quantities?.loopLengths?.outerMm).toBeCloseTo(100 * 304.8, 6)
    expect(all.quantities?.loopLengths?.innerMm).toBeCloseTo(20 * 304.8, 6)
  })
})

describe('mixed-unit totals', () => {
  it('total in the format of the first measurement by creation date', () => {
    const { doc, pages } = fixture()
    const metric = measure(
      doc,
      pages[1],
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, offsetMm: 0 },
      { at: '2026-10-12T09:00:00.000Z' },
    )
    const imperial = measure(
      doc,
      pages[0],
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 24 * FT, y: 0 }, offsetMm: 0 },
      { at: '2026-10-12T10:00:00.000Z' },
    )
    const format = totalFormat(doc, [imperial, metric])
    expect(format?.length.units).toBe('metric')
    const sum =
      (measureValue(doc, metric).quantities?.lengthMm ?? 0) +
      (measureValue(doc, imperial).quantities?.lengthMm ?? 0)
    expect(formatMeasureQuantity(sum, 'length', format!)).toBe('12315 mm')
    expect(formatMeasureQuantity(sum, 'length', defaultMeasureFormat('imperial'))).toBe(
      '40′-4 7/8″',
    )
    expect(measureQuantityInUnit(sum, 'length', defaultMeasureFormat('imperial'))).toBeCloseTo(
      sum / 304.8,
      9,
    )
    expect(measureQuantityInUnit(1e6, 'area', defaultMeasureFormat('metric'))).toBe(1)
    expect(
      totalFormat(doc, [measure(doc, pages[2], 'measure-count', { points: [{ x: 1, y: 1 }] })]),
    ).toBeNull()
  })
})

describe('dimensions on a page with a print grid', () => {
  const GRID_600 = 25.4 / 600
  // 17.96″ at 1/4″ = 1′-0″ on paper: 1′-5 15/16″ at 1/16″, 1′-6″ at the grid's 1/8″.
  const paperMm = (17.96 * 25.4) / 48
  const geometry = { a: { x: 10, y: 10 }, b: { x: 10 + paperMm, y: 10 }, offsetMm: 0 }

  it('writes the value no finer than the grid, once the page is read', () => {
    const { doc, pages } = fixture()
    const markup = measure(doc, pages[0], 'measure-length', geometry)
    try {
      expect(measureValue(doc, markup).text.main).toBe('1′-5 15/16″')
      recordPageCoordinateGrid(pages[0], GRID_600)
      const value = measureValue(doc, markup)
      expect(value.text.main).toBe('1′-6″')
      // Only the text: the quantity stays as measured.
      expect(value.quantities?.lengthMm).toBeCloseTo(17.96 * 25.4, 6)
    } finally {
      clearPageCoordinateGrids()
    }
  })

  it('gives way to the rounding of the measurement', () => {
    const { doc, pages } = fixture()
    const overrides = { length: { imperialDenominator: 16 } }
    const markup = measure(doc, pages[0], 'measure-length', geometry, { overrides })
    try {
      recordPageCoordinateGrid(pages[0], GRID_600)
      expect(measureValue(doc, markup).text.main).toBe('1′-5 15/16″')
    } finally {
      clearPageCoordinateGrids()
    }
  })

  it('leaves takeoff values alone', () => {
    const { doc, pages } = fixture()
    const markup = measure(doc, pages[0], 'measure-polylength', {
      points: [geometry.a, geometry.b],
    })
    const before = measureValue(doc, markup).text.main
    try {
      recordPageCoordinateGrid(pages[0], GRID_600)
      expect(measureValue(doc, markup).text.main).toBe(before)
    } finally {
      clearPageCoordinateGrids()
    }
  })
})
