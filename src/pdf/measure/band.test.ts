import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import {
  editMeasurementTypeMutation,
  setMeasurementOverridesMutation,
} from '../commands/measurement-types'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { measurementDrawing, measurementTextLines } from '../export/measurement-drawing'
import { markupHit } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import {
  measurementFieldErrors,
  measurementGeometryErrors,
  measurementTypeKinds,
  measurementTypeListErrors,
} from '../model/measure-validation'
import type { PdfMeasureVertex } from '../model/measurement'
import { pdfDocumentErrors } from '../model/validation'
import { conditionTotalsInDocument } from '../takeoff/quantities-scan'
import { zoneSplit } from '../takeoff/zone-split'
import {
  BAND_MITER_LIMIT,
  bandFaceOffsets,
  bandGeometry,
  bandFallbackReason,
  offsetOpenChain,
  paperBand,
  registeredBand,
  scaledBandCenterline,
} from './band'
import {
  bandSegmentJustification,
  bandSegmentJustifications,
  bandSpecOf,
  swappedBandJustification,
} from './chain'
import { conditionQuantityDefs } from './condition-quantities'
import { formatMeasureArea } from './format'
import { measurementHoverTitle } from './hover-title'
import { chainLength } from './quantities'
import { measureValue } from './scale'

let n = 0
const id = () => `b-${++n}`
const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

describe('band geometry (LN-1, A17)', () => {
  it('offsets faces with mitered corners on both sides', () => {
    const path = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    const leftFace = offsetOpenChain(path, 1)
    close(leftFace[0], { x: 0, y: 1 })
    close(leftFace[1], { x: 9, y: 1 })
    close(leftFace[2], { x: 9, y: 10 })
    const rightFace = offsetOpenChain(path, -1)
    close(rightFace[0], { x: 0, y: -1 })
    close(rightFace[1], { x: 11, y: -1 })
    close(rightFace[2], { x: 11, y: 10 })
  })

  it('places the faces by justification', () => {
    expect(bandFaceOffsets(4, 'center')).toEqual({ left: 2, right: 2 })
    expect(bandFaceOffsets(4, 'left')).toEqual({ left: 0, right: 4 })
    expect(bandFaceOffsets(4, 'right')).toEqual({ left: 4, right: 0 })
    const band = bandGeometry(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      bandFaceOffsets(2, 'left'),
      'left',
    )
    // Left: the left face on the path, the band to its right.
    close(band.leftFace[0], { x: 0, y: 0 })
    close(band.rightFace[1], { x: 10, y: -2 })
    expect(band.widthMm).toBe(2)
    expect(band.pieces).toHaveLength(1)
  })

  it('turns an arc into a curved band with concentric faces', () => {
    // A half circle of radius 5 around (5, 0), bending to the right of 0 → 10.
    const path: PdfMeasureVertex[] = [
      { x: 0, y: 0, bulge: 1 },
      { x: 10, y: 0 },
    ]
    const inner = offsetOpenChain(path, 1)
    close(inner[0], { x: 1, y: 0 })
    close(inner[1], { x: 9, y: 0 })
    expect(inner[0].bulge).toBe(1)
    const outer = offsetOpenChain(path, -1)
    close(outer[0], { x: -1, y: 0 })
    close(outer[1], { x: 11, y: 0 })
    expect(outer[0].bulge).toBe(1)
    // An inner face through the center draws straight.
    expect(offsetOpenChain(path, 6)[0].bulge).toBeUndefined()
    // The band's piece is a half ring: π (6² − 4²) / 2, near enough with chords.
    const band = bandGeometry(path, { left: 1, right: 1 })
    const ring = band.pieces[0]
    let twice = 0
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % ring.length]
      twice += p.x * q.y - q.x * p.y
    }
    expect(Math.abs(twice / 2)).toBeCloseTo(10 * Math.PI, 0)
  })

  it('clips a hairpin miter', () => {
    const face = offsetOpenChain(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 0.1 },
      ],
      1,
    )
    const reach = Math.hypot(face[1].x - 10, face[1].y)
    expect(reach).toBeLessThanOrEqual(BAND_MITER_LIMIT + 1e-9)
  })
})

/** A document with a Linear band condition on a 1/4″ = 1′-0″ page (ratio 48). */
function bandDocument(values: Parameters<typeof addConditionMutation>[0]['values'] = {}) {
  const history = markupHistory()
  let typeId = ''
  const result = runPdfCommand(
    history,
    addConditionMutation(
      {
        kind: 'measure-polylength',
        name: 'Wall',
        folderId: null,
        values: {
          drawAs: 'band',
          thicknessMm: 203.2,
          style: { fillColor: '#00ff00', opacity: 0.5 },
          ...values,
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
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-polylength',
      pageId: 'page-1',
      typeId,
      geometry: {
        points: [
          { x: 10, y: 10 },
          { x: 110, y: 10 },
        ],
      },
      author: 'Ann',
      at: T0,
    },
    id,
  ) as PdfMeasurementMarkup
  document.records.markups.push(markup as PdfMarkup)
  return { document, typeId, markup, history }
}

describe('band quantities (A18)', () => {
  it('gives plan area and segments without a height, wall area and volume with one', () => {
    const { document, typeId, markup } = bandDocument()
    const length = 100 * 48
    const value = measureValue(document, markup)
    expect(value.quantities?.lengthMm).toBeCloseTo(length, 6)
    expect(value.quantities?.planAreaMm2).toBeCloseTo(length * 203.2, 3)
    const type = document.records.measurementTypes.find((t) => t.id === typeId)!
    expect(conditionQuantityDefs(type).map((q) => q.label)).toEqual([
      'Length',
      'Plan area',
      'Segments',
    ])
    const totals = conditionTotalsInDocument(document, typeId)!
    expect(totals.quantities[2]!.value).toBeCloseTo(length * 203.2, 3)
    expect(totals.quantities[3]!.value).toBe(1)

    const high = bandDocument({ quantities: { heightMm: 2438.4, wastePercent: 10 } })
    const highType = high.document.records.measurementTypes.find((t) => t.id === high.typeId)!
    expect(conditionQuantityDefs(highType).map((q) => q.label)).toEqual([
      'Length',
      'Wall area',
      'Volume',
    ])
    const highTotals = conditionTotalsInDocument(high.document, high.typeId)!
    // Neat; the waste only in the with-waste sums.
    expect(highTotals.quantities[2]!.value).toBeCloseTo(length * 2438.4, 2)
    expect(highTotals.quantities[3]!.value).toBeCloseTo(length * 203.2 * 2438.4, 0)
    expect(highTotals.quantities[3]!.withWaste).toBeCloseTo(length * 203.2 * 2438.4 * 1.1, 0)
  })

  it('keeps the line quantities for a Linear drawn as a line', () => {
    const { document, typeId } = bandDocument({ drawAs: null })
    const type = document.records.measurementTypes.find((t) => t.id === typeId)!
    expect(conditionQuantityDefs(type).map((q) => q.label)).toEqual([
      'Length',
      'Wall area',
      'Segments',
    ])
    expect(
      measureValue(document, document.records.markups[0] as never).quantities?.planAreaMm2,
    ).toBeUndefined()
  })
})

describe('band drawing, picking and fallback', () => {
  it('scales the thickness to paper and picks inside the band', () => {
    const { document, markup } = bandDocument()
    const band = paperBand(document, markup)!
    expect(band.widthMm).toBeCloseTo(203.2 / 48, 9)
    expect(registeredBand(markup)).toBe(band)
    expect(markupHit(markup as PdfMarkup, { x: 60, y: 11.5 }, 0.1)?.hit).toBe('fill')
    expect(markupHit(markup as PdfMarkup, { x: 60, y: 14 }, 0.1)).toBeNull()
  })

  it('draws a line with a reason on a page without a scale', () => {
    const { document, markup } = bandDocument()
    document.records.calibrations = []
    expect(paperBand(document, markup)).toBeNull()
    expect(bandFallbackReason(document, markup)).toMatch(/calibrated page/)
    expect(measurementHoverTitle(document, markup.id)).toMatch(/Not calibrated\n.*calibrated page/)
  })
})

describe('labels (pdf-labels.md, LB14 over A19)', () => {
  it('shows none, a quantity, the name or both; an own label wins', () => {
    const { document, typeId, markup } = bandDocument({ label: '[name]: [q:2]' })
    const planArea = formatMeasureArea(100 * 48 * 203.2, defaultMeasureFormat('imperial'))
    let value = measureValue(document, markup)
    expect(value.text.lines).toEqual([`Wall: ${planArea}`])
    const type = document.records.measurementTypes.find((t) => t.id === typeId)!
    type.labelText = ''
    value = measureValue(document, markup)
    expect(value.text.lines).toEqual([])
    // The list and `/Contents` keep the value.
    expect(value.text.label).toBe(value.text.main)
    expect(measurementTextLines(value)).toEqual([])
    markup.labelText = '[q:1]'
    expect(measureValue(document, markup).text.lines).toEqual([value.text.main])
    type.labelText = '[name]'
    delete markup.labelText
    expect(measureValue(document, markup).text.lines).toEqual(['Wall'])
  })

  it('reads the default label as the first quantity', () => {
    const { document, markup } = bandDocument()
    markup.labelText = 'W1: [q:1]'
    const value = measureValue(document, markup)
    expect(value.text.lines).toEqual([`W1: ${value.text.main}`])
  })

  it('sets own labels by command and keeps band values on the condition', () => {
    const { document, markup } = bandDocument()
    const history = new PdfHistory(document)
    expect(
      runPdfCommand(history, setMeasurementOverridesMutation([markup.id], { label: '' })).status,
    ).toBe('committed')
    const saved = history.document.records.markups.at(-1) as PdfMeasurementMarkup
    expect(saved.labelText).toBe('')
    expect(saved.labelReference).toBeUndefined()
    expect(
      runPdfCommand(history, setMeasurementOverridesMutation([markup.id], { thicknessMm: 10 }))
        .status,
    ).not.toBe('committed')
    expect(
      runPdfCommand(
        history,
        editMeasurementTypeMutation(markup.typeId, { thicknessMm: 300, justification: 'left' }),
      ).status,
    ).toBe('committed')
  })
})

describe('validation of the LN-1 fields', () => {
  it('accepts the fields on their kinds and refuses them elsewhere', () => {
    const { document } = bandDocument({ label: '' })
    expect(measurementTypeListErrors(document.records.measurementTypes)).toEqual([])
    const types = structuredClone(document.records.measurementTypes)
    const area = types.find((t) => t.kind === 'measure-area')!
    area.drawAs = 'band'
    const length = types.find((t) => t.kind === 'measure-length')!
    ;(length as unknown as Record<string, unknown>).labelContent = 'value'
    const linear = types.find((t) => t.kind === 'measure-polylength')!
    linear.thicknessMm = -1
    linear.justification = 'middle' as never
    linear.labelLeader = 'sometimes' as never
    const errors = measurementTypeListErrors(types)
    expect(errors.some((e) => e.includes('saves no drawAs'))).toBe(true)
    expect(errors.some((e) => e.includes('unsupported field "labelContent"'))).toBe(true)
    expect(errors.some((e) => e.includes('positive thickness'))).toBe(true)
    expect(errors.some((e) => e.includes('justification'))).toBe(true)
    expect(errors.some((e) => e.includes('label leader'))).toBe(true)
  })

  it('accepts an own label and refuses own band values on a measurement', () => {
    const { document, markup } = bandDocument()
    const kinds = measurementTypeKinds(document.records.measurementTypes)
    const ok = { ...markup, labelText: '[name]' }
    expect(measurementFieldErrors(ok as never, markup.kind, kinds, 'Markup 1')).toEqual([])
    const bad = { ...markup, overrides: { thicknessMm: 5 } }
    expect(measurementFieldErrors(bad as never, markup.kind, kinds, 'Markup 1')).not.toEqual([])
    // The stale reference is a dimension's only (LB4).
    const reference = { ...markup, labelReference: { measuredMm: 1 } }
    expect(measurementFieldErrors(reference as never, markup.kind, kinds, 'Markup 1')).toHaveLength(
      1,
    )
  })
})

describe('export of a band (A21)', () => {
  it('draws the band, keeps the path and leaves an empty label out', () => {
    const { document, typeId, markup } = bandDocument({ label: '' })
    const value = measureValue(document, markup)
    const drawing = measurementDrawing(markup, value)
    expect(drawing.fills).toHaveLength(1)
    expect(drawing.fills[0].color).toBe('#00ff00')
    // The outline stroke is closed around the band, not the open path.
    expect(drawing.strokes[0].closed).toBe(true)
    expect(drawing.texts).toHaveLength(0)
    // The value stays for `/Contents`.
    expect(value.text.label).toBe(value.text.main)
    expect(value.text.planArea).toBeDefined()
    const type = document.records.measurementTypes.find((t) => t.id === typeId)!
    type.labelText = '[q:1]'
    expect(measurementDrawing(markup, measureValue(document, markup)).texts).toHaveLength(1)
  })
})

describe('band centerline (LJ-1, J2)', () => {
  const corner = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ]
  const centerlineOf = (path: PdfMeasureVertex[], width: number, j: 'left' | 'center' | 'right') =>
    bandGeometry(path, bandFaceOffsets(width, j), j).centerline

  it('runs midway between the faces on a straight path and a mitered corner', () => {
    const straight = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]
    for (const j of ['left', 'center', 'right'] as const)
      expect(chainLength(centerlineOf(straight, 2, j), false)).toBeCloseTo(10, 9)
    // The corner turns left: a Left band lies outside the turn, its centerline 1 mm out.
    const left = centerlineOf(corner, 2, 'left')
    close(left[1], { x: 11, y: -1 })
    expect(chainLength(left, false)).toBeCloseTo(22, 9)
    expect(chainLength(centerlineOf(corner, 2, 'center'), false)).toBeCloseTo(20, 9)
    expect(chainLength(centerlineOf(corner, 2, 'right'), false)).toBeCloseTo(18, 9)
    // Plan area = centerline length × thickness is the mitered band's area: 12 × 2 + 10 × 2.
    expect(chainLength(left, false) * 2).toBeCloseTo(44, 9)
  })

  it('follows a clipped sharp miter midway between the clipped faces', () => {
    const hairpin = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 0.1 },
    ]
    for (const j of ['left', 'right'] as const) {
      const band = bandGeometry(hairpin, bandFaceOffsets(1, j), j)
      band.centerline.forEach((p, i) =>
        close(p, {
          x: (band.leftFace[i].x + band.rightFace[i].x) / 2,
          y: (band.leftFace[i].y + band.rightFace[i].y) / 2,
        }),
      )
    }
  })

  it('turns an arc into a concentric centerline', () => {
    // A half circle of radius 5 whose center lies left of the path.
    const arc: PdfMeasureVertex[] = [
      { x: 0, y: 0, bulge: 1 },
      { x: 10, y: 0 },
    ]
    expect(chainLength(centerlineOf(arc, 2, 'left'), false)).toBeCloseTo(6 * Math.PI, 9)
    expect(chainLength(centerlineOf(arc, 2, 'center'), false)).toBeCloseTo(5 * Math.PI, 9)
    expect(chainLength(centerlineOf(arc, 2, 'right'), false)).toBeCloseTo(4 * Math.PI, 9)
  })

  it('scales the offset by the ratio and is null for a line or without a scale', () => {
    const type = { kind: 'measure-polylength' as const, drawAs: 'band' as const, thicknessMm: 96 }
    const line = scaledBandCenterline(corner, type, 48, { justification: 'left' })!
    close(line[1], { x: 11, y: -1 })
    expect(scaledBandCenterline(corner, { ...type, drawAs: 'line' }, 48)).toBeNull()
    expect(scaledBandCenterline(corner, type, null)).toBeNull()
  })
})

describe('bandSpecOf with the measurement justification (LJ-1, J1)', () => {
  it('reads the override over the type, and Draw as and Thickness from the type only', () => {
    const type = {
      kind: 'measure-polylength' as const,
      drawAs: 'band' as const,
      thicknessMm: 100,
      justification: 'right' as const,
    }
    expect(bandSpecOf(type)).toEqual({ thicknessMm: 100, justification: 'right' })
    expect(bandSpecOf(type, {})).toEqual({ thicknessMm: 100, justification: 'right' })
    expect(bandSpecOf(type, { justification: 'left' })).toEqual({
      thicknessMm: 100,
      justification: 'left',
    })
    expect(
      bandSpecOf({ kind: 'measure-polylength', thicknessMm: 100 }, { justification: 'left' }),
    ).toBeNull()
  })
})

describe('band quantities on the centerline (LJ-1, J2)', () => {
  /** The document's band on an L path (paper mm), its justification set on the measurement. */
  const lBand = (path: PdfMeasureVertex[], justification?: 'left' | 'center' | 'right') => {
    const fixture = bandDocument({ quantities: { heightMm: 2438.4 } })
    fixture.markup.geometry = { points: path } as never
    if (justification) fixture.markup.overrides.justification = justification
    return fixture
  }
  // The band's centerline: 100 mm along x, then 100 mm up; paper width 203.2 / 48.
  const w = 203.2 / 48
  const centre: PdfMeasureVertex[] = [
    { x: 10, y: 10 },
    { x: 110, y: 10 },
    { x: 110, y: 110 },
  ]

  it('gives the same quantities for one band whatever face the path is on', () => {
    const values = [
      lBand(centre),
      lBand(offsetOpenChain(centre, w / 2), 'left'),
      lBand(offsetOpenChain(centre, -w / 2), 'right'),
    ].map(({ document, markup }) => measureValue(document, markup).quantities!)
    const length = 200 * 48
    for (const q of values) {
      expect(q.lengthMm).toBeCloseTo(length, 6)
      expect(q.planAreaMm2).toBeCloseTo(length * 203.2, 2)
      expect(q.wallAreaMm2).toBeCloseTo(length * 2438.4, 2)
      expect(q.volumeMm3).toBeCloseTo(length * 203.2 * 2438.4, 0)
    }
  })

  it('moves the band, not the quantity basis, when only the override changes', () => {
    const { document, markup } = lBand(centre, 'left')
    const band = paperBand(document, markup)!
    expect(band.justification).toBe('left')
    close(band.leftFace[0], centre[0])
    // Left: the band lies outside the left turn, so its centerline is longer than the path.
    expect(measureValue(document, markup).quantities!.lengthMm).toBeCloseTo((200 + w) * 48, 6)
  })

  it('measures the path for a Line and for a band on an uncalibrated page', () => {
    const line = lBand(centre, 'left')
    line.document.records.measurementTypes.find((t) => t.id === line.typeId)!.drawAs = 'line'
    expect(measureValue(line.document, line.markup).quantities!.lengthMm).toBeCloseTo(200 * 48, 6)
    const loose = lBand(centre, 'left')
    loose.document.records.calibrations = []
    const value = measureValue(loose.document, loose.markup)
    expect(value.quantities).toBeNull()
    expect(value.paper.lengthMm).toBeCloseTo(200, 9)
  })

  it('writes the centerline value for export while the drawing keeps the path', () => {
    const { document, markup } = lBand(centre, 'right')
    const value = measureValue(document, markup)
    expect(value.quantities!.lengthMm).toBeCloseTo((200 - w) * 48, 6)
    expect((markup.geometry as { points: PdfMeasureVertex[] }).points).toEqual(centre)
    expect(measurementDrawing(markup, value).fills.length).toBe(2)
  })
})

describe('validation of the own justification (LJ-1, J1)', () => {
  it('accepts it on a Linear and refuses it elsewhere or with an unknown value', () => {
    const { document, markup } = bandDocument()
    const kinds = measurementTypeKinds(document.records.measurementTypes)
    const errorsOf = (overrides: object, kind = markup.kind) =>
      measurementFieldErrors({ ...markup, overrides } as never, kind, kinds, 'Markup 1')
    expect(errorsOf({ justification: 'left' })).toEqual([])
    expect(errorsOf({ justification: 'middle' }).join(' ')).toMatch(/justification/)
    const areaType = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
    const area = { ...markup, kind: 'measure-area', typeId: areaType.id, overrides: {} }
    expect(
      measurementFieldErrors(
        { ...area, overrides: { justification: 'left' } } as never,
        'measure-area',
        kinds,
        'Markup 1',
      ).join(' '),
    ).toMatch(/save no justification/)
    expect(errorsOf({ drawAs: 'band' })).not.toEqual([])
  })
})

describe('a justification per segment (DSB-5a, B13 to B15)', () => {
  const area = (ring: readonly { x: number; y: number }[]) => {
    let twice = 0
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % ring.length]
      twice += p.x * q.y - q.x * p.y
    }
    return Math.abs(twice / 2)
  }
  const corner = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ]
  type J = 'left' | 'center' | 'right'
  const mixedBand = (path: PdfMeasureVertex[], width: number, segments: J[]) =>
    bandGeometry(path, bandFaceOffsets(width, segments[0]), segments[0], segments)

  it('reads a segment from its start vertex, else the measurement', () => {
    const path: PdfMeasureVertex[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0, justification: 'right' },
      { x: 10, y: 10, justification: 'left' },
    ]
    expect(bandSegmentJustification(path, 0, 'center')).toBe('center')
    expect(bandSegmentJustification(path, 1, 'center')).toBe('right')
    // The last point starts no segment.
    expect(bandSegmentJustifications(path, 'left')).toEqual(['left', 'right'])
    expect(swappedBandJustification('left')).toBe('right')
    expect(swappedBandJustification('center')).toBe('center')
  })

  it('is the band of before when every segment has the same justification', () => {
    for (const j of ['left', 'center', 'right'] as const) {
      const plain = bandGeometry(corner, bandFaceOffsets(2, j), j)
      const same = bandGeometry(corner, bandFaceOffsets(2, 'center'), 'center', [j, j])
      expect(same.leftFace).toEqual(plain.leftFace)
      expect(same.rightFace).toEqual(plain.rightFace)
      expect(same.centerline).toEqual(plain.centerline)
      expect(same.pieces).toEqual(plain.pieces)
      expect(same.outline).toEqual(plain.outline)
      expect(same).toMatchObject({ justification: j, mixed: false, centerlineSteps: [] })
      expect(plain).toMatchObject({ justifications: [j, j], mixed: false, centerlineSteps: [] })
    }
  })

  it('closes a square corner between two justifications without a gap or an overlap', () => {
    // Width 2 around a left turn. By hand: the two strips' union, which is also the centerline's
    // length (each segment between its joints) × the width.
    const cases: [J, J, number][] = [
      ['left', 'center', 42],
      ['left', 'right', 40],
      ['center', 'right', 38],
      ['center', 'left', 42],
      ['right', 'left', 40],
      ['right', 'center', 38],
    ]
    for (const [first, second, hand] of cases) {
      const band = mixedBand(corner, 2, [first, second])
      expect(band.mixed).toBe(true)
      expect(band.justifications).toEqual([first, second])
      // One point per path point on each face: the offset lines meet.
      expect(band.leftFace).toHaveLength(3)
      expect(band.rightFace).toHaveLength(3)
      expect(band.centerlineSteps).toEqual([])
      const [a, b] = band.pieces
      // The pieces share the joint's edge, from the left face to the right face.
      close(a[1], b[0])
      close(a[2], b[3])
      close(a[1], band.leftFace[1])
      close(a[2], band.rightFace[1])
      expect(area(a) + area(b)).toBeCloseTo(hand, 9)
      expect(area(band.outline)).toBeCloseTo(hand, 9)
      expect(chainLength(band.centerline, false) * 2).toBeCloseTo(hand, 9)
      // The centerline runs midway between the faces.
      close(band.centerline[1], {
        x: (band.leftFace[1].x + band.rightFace[1].x) / 2,
        y: (band.leftFace[1].y + band.rightFace[1].y) / 2,
      })
    }
    // Left then Right around a left turn: the first band below the path, the second left of it.
    const band = mixedBand(corner, 2, ['left', 'right'])
    close(band.leftFace[1], { x: 8, y: 0 })
    close(band.rightFace[1], { x: 10, y: -2 })
    close(band.centerline[1], { x: 9, y: -1 })
  })

  it('steps square at a straight joint, and the step is not length', () => {
    const straight = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ]
    const band = mixedBand(straight, 2, ['center', 'left'])
    const points = (face: PdfMeasureVertex[]) => face.map(({ x, y }) => ({ x, y }))
    expect(points(band.leftFace)).toEqual([
      { x: 0, y: 1 },
      { x: 10, y: 1 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ])
    expect(points(band.rightFace)).toEqual([
      { x: 0, y: -1 },
      { x: 10, y: -1 },
      { x: 10, y: -2 },
      { x: 20, y: -2 },
    ])
    expect(points(band.centerline)).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: -1 },
      { x: 20, y: -1 },
    ])
    expect(band.centerlineSteps).toEqual([1])
    expect(chainLength(band.centerline, false, band.centerlineSteps)).toBeCloseTo(20, 9)
    // One ring per path segment, side by side at the joint.
    expect(band.pieces).toHaveLength(2)
    expect(band.pieces.map(area)).toEqual([20, 20])
    expect(Math.max(...band.pieces[0].map((p) => p.x))).toBe(10)
    expect(Math.min(...band.pieces[1].map((p) => p.x))).toBe(10)
    expect(area(band.outline)).toBeCloseTo(40, 9)
  })

  it('steps square where the offset lines meet past the miter limit', () => {
    // A bend of about 0.6°: the faces of a Left and a Right segment would meet far away.
    const bend = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0.1 },
    ]
    const band = mixedBand(bend, 2, ['left', 'right'])
    expect(band.leftFace).toHaveLength(4)
    close(band.leftFace[1], { x: 10, y: 0 })
    expect(Math.hypot(band.leftFace[2].x - 10, band.leftFace[2].y)).toBeCloseTo(2, 9)
    expect(band.centerlineSteps).toEqual([1])
  })

  it('keeps an arc concentric beside a straight segment of another justification', () => {
    // 10 mm straight, then a half circle of radius 5 around (10, 5) leaving along the line.
    const path: PdfMeasureVertex[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0, bulge: 1 },
      { x: 10, y: 10 },
    ]
    const band = mixedBand(path, 2, ['center', 'left'])
    // Left: the arc's left (inner) face is the path, radius 5; the right face has radius 7.
    expect(band.leftFace).toEqual([
      { x: 0, y: 1 },
      { x: 10, y: 1 },
      { x: 10, y: 0, bulge: 1 },
      { x: 10, y: 10 },
    ])
    close(band.rightFace[2], { x: 10, y: -2 })
    close(band.rightFace[3], { x: 10, y: 12 })
    expect(band.rightFace[2].bulge).toBe(1)
    close(band.centerline[2], { x: 10, y: -1 })
    close(band.centerline[3], { x: 10, y: 11 })
    expect(band.centerlineSteps).toEqual([1])
    expect(chainLength(band.centerline, false, band.centerlineSteps)).toBeCloseTo(
      10 + 6 * Math.PI,
      9,
    )
    // The arc's piece is a half ring: π (7² − 5²) / 2, near enough with chords.
    expect(area(band.pieces[1])).toBeCloseTo(12 * Math.PI, 0)
    // The other way round: a Right arc inside its path beside a Left line.
    const inner = mixedBand(path, 2, ['left', 'right'])
    expect(chainLength(inner.centerline, false, inner.centerlineSteps)).toBeCloseTo(
      10 + 4 * Math.PI,
      9,
    )
  })

  /** The fixture's band (paper width 203.2 / 48) on `path`, a Height on its condition. */
  const bandOn = (path: PdfMeasureVertex[]) => {
    const fixture = bandDocument({ quantities: { heightMm: 2438.4 } })
    fixture.markup.geometry = { points: path } as never
    return fixture
  }
  const w = 203.2 / 48

  it('measures a straight joint without its step and picks each segment on its side', () => {
    const { document, markup } = bandOn([
      { x: 10, y: 10 },
      { x: 60, y: 10, justification: 'left' },
      { x: 110, y: 10 },
    ])
    const value = measureValue(document, markup)
    expect(value.paper.lengthMm).toBeCloseTo(100, 9)
    expect(value.paper.segmentCount).toBe(2)
    expect(value.quantities!.lengthMm).toBeCloseTo(100 * 48, 6)
    expect(value.quantities!.planAreaMm2).toBeCloseTo(100 * 48 * 203.2, 2)
    expect(conditionTotalsInDocument(document, markup.typeId)!.quantities[1]!.value).toBeCloseTo(
      100 * 48,
      6,
    )
    // The first segment is centered on the path, the second lies on its right.
    const band = paperBand(document, markup)!
    expect(band).toMatchObject({ mixed: true, justifications: ['center', 'left'] })
    expect(band.justification).toBe('center')
    const hit = (x: number, y: number) => markupHit(markup as PdfMarkup, { x, y }, 0.1)?.hit
    expect(hit(35, 11.5)).toBe('fill')
    expect(hit(35, 6.5)).toBeUndefined()
    expect(hit(85, 6.5)).toBe('fill')
    expect(hit(85, 11.5)).toBeUndefined()
    // A zone split reads the same line: no part for the step.
    const [part] = zoneSplit(document, markup as PdfMarkup, 'no-set')!.parts
    expect(part).toMatchObject({ name: null, share: 1, segments: 2 })
    expect(part.paper.lengthMm).toBeCloseTo(100, 9)
    // Export fills one ring per segment and writes the same value.
    expect(measurementDrawing(markup, value).fills).toHaveLength(2)
  })

  it('notes a new band when only a segment changes its justification', () => {
    const { document, markup } = bandOn([
      { x: 10, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 60 },
    ])
    const before = paperBand(document, markup)!
    expect(paperBand(document, markup)).toBe(before)
    ;(markup.geometry as { points: PdfMeasureVertex[] }).points[1].justification = 'right'
    const after = paperBand(document, markup)!
    expect(after).not.toBe(before)
    expect(after.justifications).toEqual(['center', 'right'])
    expect(registeredBand(markup)).toBe(after)
  })

  it('gives a rectangle the same quantities whatever justification each side has', () => {
    // One band around a 100 × 50 mm rectangle (its centerline, counterclockwise from the origin,
    // ends square at the start), each side's path on the face its justification names.
    const across = { left: w / 2, center: 0, right: -w / 2 }
    const rectangle = (sides: [J, J, J, J]): PdfMeasureVertex[] => {
      const [o0, o1, o2, o3] = sides.map((side) => across[side])
      const at = [
        { x: 10, y: 10 + o0 },
        { x: 110 - o1, y: 10 + o0 },
        { x: 110 - o1, y: 60 - o2 },
        { x: 10 + o3, y: 60 - o2 },
      ]
      return [
        ...at.map((point, i) => ({ ...point, justification: sides[i] })),
        { x: 10 + o3, y: 10 },
      ]
    }
    const length = 300 * 48
    const sides: [J, J, J, J][] = [
      ['center', 'center', 'center', 'center'],
      ['left', 'left', 'left', 'left'],
      ['left', 'center', 'right', 'center'],
      ['right', 'right', 'left', 'left'],
      ['left', 'right', 'left', 'right'],
    ]
    for (const each of sides) {
      const { document, markup } = bandOn(rectangle(each))
      const q = measureValue(document, markup).quantities!
      expect(q.lengthMm).toBeCloseTo(length, 6)
      expect(q.planAreaMm2).toBeCloseTo(length * 203.2, 2)
      expect(q.wallAreaMm2).toBeCloseTo(length * 2438.4, 2)
      expect(q.volumeMm3).toBeCloseTo(length * 203.2 * 2438.4, 0)
      expect(q.segmentCount).toBe(4)
      // The same band: its faces pass the same corners.
      const band = paperBand(document, markup)!
      close(band.centerline[1], { x: 110, y: 10 })
      close(band.centerline[2], { x: 110, y: 60 })
      close(band.leftFace[2], { x: 110 - w / 2, y: 60 - w / 2 })
      close(band.rightFace[3], { x: 10 - w / 2, y: 60 + w / 2 })
    }
  })
})

describe('validation of a segment justification (DSB-5a, B13)', () => {
  it('accepts it on the points of a Linear and refuses it elsewhere or with an unknown value', () => {
    const points = [
      { x: 0, y: 0, justification: 'left' },
      { x: 10, y: 0, bulge: 0.5, justification: 'center' },
      { x: 10, y: 10 },
    ]
    expect(measurementGeometryErrors({ points }, 'measure-polylength', 'Markup 1')).toEqual([])
    const unknown = [{ x: 0, y: 0, justification: 'middle' }, points[2]]
    expect(
      measurementGeometryErrors({ points: unknown }, 'measure-polylength', 'Markup 1').join(' '),
    ).toMatch(/center, left or right justification on its points/)
    for (const kind of ['measure-area', 'measure-perimeter'] as const)
      expect(measurementGeometryErrors({ loops: [points] }, kind, 'Markup 1').join(' ')).toMatch(
        /saves no justification on its points/,
      )
    // A document with the value on a Linear is valid; on an Area it is not.
    const { document, markup } = bandDocument()
    ;(markup.geometry as { points: PdfMeasureVertex[] }).points[0].justification = 'right'
    expect(pdfDocumentErrors(document)).toEqual([])
  })
})
