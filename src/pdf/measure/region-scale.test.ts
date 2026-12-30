import { describe, expect, it } from 'vitest'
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
import { segmentMidpoint } from './region-scale'
import { measureValue } from './scale'

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** One page at ratio 48 with a region at ratio 12 over x 600–800, y 400–550. */
function fixture(pageScale = true): { doc: PdfDocument; pageId: string } {
  const doc = createPdfDocument(
    {
      assetId: 'c'.repeat(64),
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    },
    () => 'page-1',
  )
  let c = 0
  const id = () => `cal-${++c}`
  doc.records.calibrations = [
    ...(pageScale
      ? [
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 48,
              source: { kind: 'preset', presetId: 'arch-48' },
              format: defaultMeasureFormat('imperial'),
            },
            id,
          ),
        ]
      : []),
    createCalibration(
      {
        pageId: 'page-1',
        region: { name: 'Detail', outline: rect(600, 400, 200, 150) },
        ratio: 12,
        source: { kind: 'preset', presetId: 'arch-12' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  ]
  return { doc, pageId: 'page-1' }
}

let m = 0
const measure = <K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  overrides: PdfMeasurementOverrides = {},
) =>
  createMeasurementMarkup(
    doc,
    { kind, pageId: 'page-1', geometry, author: 'T', overrides },
    () => `m-${++m}`,
  ) as PdfMeasurementMarkup

describe('quantities at the scale under each part (AR-3, the A1 follow-up)', () => {
  // 220 × 50 at x 500–720: 120 mm inside the region (ratio 12), 100 mm outside (ratio 48).
  const across = () => ({ loops: [rect(500, 420, 220, 50)] })

  it('measures each segment at the scale under its midpoint and clips the area by region', () => {
    const { doc } = fixture()
    const value = measureValue(doc, measure(doc, 'measure-area', across()))
    // Bottom and top (midpoints inside) and the right side at 12; the left side at 48.
    expect(value.quantities?.loopLengths?.totalMm).toBeCloseTo((220 + 50 + 220) * 12 + 50 * 48, 6)
    expect(value.quantities?.areaMm2).toBeCloseTo(120 * 50 * 144 + 100 * 50 * 48 * 48, 3)
    expect(value.issues).toEqual([])
    const perimeter = measureValue(doc, measure(doc, 'measure-perimeter', across()))
    expect(perimeter.quantities?.lengthMm).toBeCloseTo(8280, 6)
    expect(perimeter.quantities?.enclosedAreaMm2).toBeCloseTo(12_384_000, 3)
  })

  it('measures a Linear per segment too', () => {
    const { doc } = fixture()
    const value = measureValue(
      doc,
      measure(doc, 'measure-polylength', {
        points: [
          { x: 500, y: 420 },
          { x: 550, y: 420 },
          { x: 700, y: 420 },
        ],
      }),
    )
    expect(value.quantities?.lengthMm).toBeCloseTo(50 * 48 + 150 * 12, 6)
  })

  it('keeps one ratio inside one scale', () => {
    const { doc } = fixture()
    const value = measureValue(doc, measure(doc, 'measure-area', { loops: [rect(10, 10, 10, 10)] }))
    expect(value.quantities?.areaMm2).toBeCloseTo(100 * 48 * 48, 6)
    expect(value.quantities?.loopLengths?.outerMm).toBeCloseTo(40 * 48, 6)
  })

  it('warns where a part has no scale under it and measures it at the first point’s', () => {
    const { doc } = fixture(false)
    // First point inside the region; the part outside has no scale at all.
    const value = measureValue(
      doc,
      measure(doc, 'measure-area', {
        loops: [
          [
            { x: 700, y: 420 },
            { x: 700, y: 470 },
            { x: 500, y: 470 },
            { x: 500, y: 420 },
          ],
        ],
      }),
    )
    expect(value.scale?.ratio).toBe(12)
    expect(value.issues.map((issue) => issue.code)).toEqual(['outside-region'])
    expect(value.quantities?.areaMm2).toBeCloseTo(200 * 50 * 144, 3)
  })

  it('finds the midpoint of an arc on the arc', () => {
    // A half circle from (0, 0) to (20, 0), bulge 1: bulging to the right of a → b (y < 0).
    expect(segmentMidpoint({ x: 0, y: 0 }, { x: 20, y: 0 }, 1)).toEqual({ x: 10, y: -10 })
    expect(segmentMidpoint({ x: 0, y: 0 }, { x: 20, y: 0 })).toEqual({ x: 10, y: 0 })
  })
})
