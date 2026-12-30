/**
 * Sized counts on the page: outlines at the scale under each point, the symbol fallback (no scale,
 * too small on screen) with its warning, picking, the turn grip, point edits keeping rotations and
 * marks aligned, Rotate and Mirror, the Inspector's Count section and the flattened export.
 */
import { describe, expect, it } from 'vitest'
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  setCountPointValuesMutation,
  turnCountPointsMutation,
  turnWholeCountMutation,
} from '../commands/count-points'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { transformedMarkup } from '../commands/markups'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { markupGripEdit, markupGrips } from '../edit/grips'
import { measurementDrawing } from '../export/measurement-drawing'
import { countPointFieldStates } from '../inspector/count-point-fields'
import { measurementFieldStates } from '../inspector/measurement-fields'
import { markupHit } from '../markups/geometry/hits'
import type { BatchItemWriter } from '../markups/render/batch-model'
import { drawMeasurementBatch, measurementLook } from '../markups/render/measurements'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { validatePdfDocument } from '../model/validation'
import { countGrips, deleteCountPointsMutation } from '../tools/measure/count/grips'
import {
  countPointOutlines,
  footprintMinPaperMm,
  outlineMinExtent,
  registeredCountOutlines,
} from './count-outlines'
import { COUNT_NO_SCALE_MESSAGE, measureValue } from './scale'

const INCH = 25.4
const FOOT = 304.8
let n = 0
const id = () => `szc2-${++n}`

type Count = Extract<PdfMarkup, { kind: 'measure-count' }>

/**
 * A document with a 12″ × 24″ Rectangular condition and an 18″ Round one, page 1 at 1/4″ = 1′
 * (ratio 48) with a scale region at 1/8″ (96) over x ≥ 100; page 2 has no scale.
 */
function setup() {
  const history = markupHistory()
  const ids: Record<string, string> = {}
  for (const [name, values] of [
    ['rect', { countShape: 'rectangular', countWidthMm: FOOT, countLengthMm: 2 * FOOT }],
    ['round', { countShape: 'round', countDiameterMm: 18 * INCH }],
  ] as const) {
    const result = runPdfCommand(
      history,
      addConditionMutation(
        { kind: 'measure-count', name, folderId: null, values: { ...values } },
        { onAdded: (added) => (ids[name] = added) },
      ),
    )
    expect(result.status).toBe('committed')
  }
  const document: PdfDocument = structuredClone(history.document)
  const format = defaultMeasureFormat('imperial')
  document.records.calibrations.push(
    createCalibration(
      { pageId: 'page-1', ratio: 48, source: { kind: 'preset', presetId: 'quarter' }, format },
      id,
    ),
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 96,
        region: {
          name: 'Detail',
          outline: [
            { x: 100, y: 0 },
            { x: 210, y: 0 },
            { x: 210, y: 297 },
            { x: 100, y: 297 },
          ],
        },
        source: { kind: 'preset', presetId: 'eighth' },
        format,
      },
      id,
    ),
  )
  const count = (
    typeId: string,
    points: Point2[],
    pageId = 'page-1',
    extra: { rotations?: number[]; marks?: string[] } = {},
  ): Count => {
    const markup = createMeasurementMarkup(
      document,
      {
        kind: 'measure-count',
        pageId,
        typeId,
        geometry: { points, ...extra },
        author: 'Ann',
        at: T0,
      },
      id,
    ) as Count
    document.records.markups.push(markup as PdfMarkup)
    return markup
  }
  return { document, ids, count }
}

/** A writer that records fills, lines and halo outlines. */
function recorder() {
  const fills: Point2[][][] = []
  const lines: { points: readonly Point2[]; closed: boolean }[] = []
  const texts: Point2[] = []
  const out: BatchItemWriter = {
    line: (points, closed) => lines.push({ points, closed }),
    segments: () => {},
    fill: (rings) => fills.push(rings.map((ring) => [...ring])),
    text: (placement) => texts.push(placement.at),
    richText: () => {},
    outline: () => {},
    picture: () => {},
  }
  return { out, fills, lines, texts }
}

const near = (a: Point2, b: Point2) => {
  expect(a.x).toBeCloseTo(b.x, 6)
  expect(a.y).toBeCloseTo(b.y, 6)
}

describe('sized count outlines at the scale under each point (SZC-2)', () => {
  it('draws a Rectangular point at the page scale and a region point at the region scale', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
    ])
    const outlines = countPointOutlines(document, markup as PdfMeasurementMarkup, 3)!
    expect(outlines.shape).toBe('rectangular')
    const [page, region] = outlines.outlines
    // 12″ × 24″ at 1/4″ = 1′: 6.35 × 12.7 paper mm; at 1/8″: half of it.
    if (page?.kind !== 'polygon' || region?.kind !== 'polygon') throw new Error('polygons')
    near(page.points[0], { x: 50 - 3.175, y: 50 - 6.35 })
    near(page.points[2], { x: 50 + 3.175, y: 50 + 6.35 })
    expect(outlineMinExtent(page)).toBeCloseTo(6.35, 9)
    expect(outlineMinExtent(region)).toBeCloseTo(3.175, 9)
  })

  it('turns a Rectangular point by its rotation and ignores rotation for Round', () => {
    const { document, ids, count } = setup()
    const rect = count(ids.rect, [{ x: 50, y: 50 }], 'page-1', { rotations: [Math.PI / 2] })
    const [turned] = countPointOutlines(document, rect as PdfMeasurementMarkup, 3)!.outlines
    if (turned?.kind !== 'polygon') throw new Error('polygon')
    // The width (6.35) now runs along +Y: first corner at (+6.35, −3.175) from the center.
    near(turned.points[0], { x: 50 + 6.35, y: 50 - 3.175 })
    const round = count(ids.round, [{ x: 50, y: 50 }], 'page-1', { rotations: [1] })
    const [circle] = countPointOutlines(document, round as PdfMeasurementMarkup, 3)!.outlines
    expect(circle).toEqual({ kind: 'circle', center: { x: 50, y: 50 }, radiusMm: (9 * INCH) / 48 })
  })

  it('draws filled outlines, the symbol without a scale or when too small, and warns', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [{ x: 50, y: 50 }]) as PdfMeasurementMarkup
    const drawn = recorder()
    drawMeasurementBatch(markup, measurementLook(document, markup), drawn.out)
    expect(drawn.fills[0][0]).toHaveLength(4)
    expect(drawn.lines.some((line) => line.closed && line.points.length === 4)).toBe(true)
    // The label goes right of the footprint.
    expect(drawn.texts[0].x).toBeGreaterThan(50 + 3.175)
    expect(measureValue(document, markup).issues).toEqual([])

    // Zoomed out so the 6.35 mm side is under `minDrawPx`: the symbol (a sampled circle).
    const small = recorder()
    const look = measurementLook(document, markup, { minFootprintMm: 7 })
    drawMeasurementBatch(markup, look, small.out)
    expect(small.fills[0][0].length).toBeGreaterThan(4)

    const unscaled = count(ids.rect, [{ x: 20, y: 20 }], 'page-2') as PdfMeasurementMarkup
    const fallback = recorder()
    drawMeasurementBatch(unscaled, measurementLook(document, unscaled), fallback.out)
    expect(fallback.fills[0][0].length).toBeGreaterThan(4)
    expect(measureValue(document, unscaled).issues).toEqual([
      { code: 'count-no-scale', message: COUNT_NO_SCALE_MESSAGE },
    ])
    expect(measurementFieldStates(document, [unscaled])!.warning).toBe(COUNT_NO_SCALE_MESSAGE)
  })

  it('takes the zoom in steps of 2 for the smallest outline drawn', () => {
    const px = PDF_SIZED_COUNT.minDrawPx
    expect(footprintMinPaperMm(1)).toBeCloseTo((px * 25.4) / 96, 9)
    expect(footprintMinPaperMm(1.9)).toBe(footprintMinPaperMm(1))
    expect(footprintMinPaperMm(2)).toBeCloseTo(footprintMinPaperMm(1) / 2, 9)
    expect(footprintMinPaperMm(0)).toBe(0)
  })

  it('picks a drawn footprint inside, at least by the symbol box', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [{ x: 50, y: 50 }]) as PdfMeasurementMarkup
    // Inside the outline, outside the 3 mm symbol box: only once drawn (noted for picking).
    expect(markupHit(markup as PdfMarkup, { x: 52.5, y: 55 }, 0.1)).toBeNull()
    measurementLook(document, markup)
    expect(registeredCountOutlines(markup as PdfMarkup)?.shape).toBe('rectangular')
    expect(markupHit(markup as PdfMarkup, { x: 52.5, y: 55 }, 0.1)?.hit).toBe('fill')
    expect(markupHit(markup as PdfMarkup, { x: 50.5, y: 50.5 }, 0.1)?.hit).toBe('box')
    expect(markupHit(markup as PdfMarkup, { x: 60, y: 50 }, 0.1)).toBeNull()
  })
})

describe('the turn grip and point edits (SZC-2)', () => {
  it('turns one Rectangular point from its turn grip, Shift in 15° steps', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [
      { x: 50, y: 50 },
      { x: 70, y: 50 },
    ]) as PdfMeasurementMarkup
    measurementLook(document, markup)
    const grips = countGrips(markup as PdfMarkup, 0.1)
    const turn = grips.find((grip) => grip.key === 'turn-1')!
    // Above the far side: half the length (6.35) plus 22 px at 0.1 mm/px.
    near(turn.point, { x: 70, y: 50 + 6.35 + 2.2 })
    expect(markupGrips(markup as PdfMarkup, 0.1, [1]).find((g) => g.key === 'point-1')?.label).toBe(
      'Selected count point 2',
    )
    // Dragged to the left of the point: turned 90°.
    const edited = markupGripEdit(
      markup as PdfMarkup,
      'turn-1',
      { x: 60, y: 50 },
      {
        mmPerPixel: 0.1,
      },
    ) as Count['geometry']
    expect(edited.rotations?.[0]).toBe(0)
    expect(edited.rotations?.[1]).toBeCloseTo(Math.PI / 2, 9)
    const stepped = markupGripEdit(
      markup as PdfMarkup,
      'turn-0',
      { x: 50 - 10, y: 50 + 1 },
      { mmPerPixel: 0.1, shiftKey: true },
    ) as Count['geometry']
    // 84.3° stepped to 90°.
    expect(stepped.rotations?.[0]).toBeCloseTo(Math.PI / 2, 9)
  })

  it('has no turn grips on a Round or Symbol count', () => {
    const { document, ids, count } = setup()
    const round = count(ids.round, [{ x: 50, y: 50 }]) as PdfMeasurementMarkup
    measurementLook(document, round)
    expect(countGrips(round as PdfMarkup, 0.1).map((g) => g.key)).toEqual(['point-0'])
  })

  it('keeps rotations and marks with their points through a move and a delete', () => {
    const { document, ids, count } = setup()
    const markup = count(
      ids.rect,
      [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 30, y: 10 },
      ],
      'page-1',
      { rotations: [0.1, 0.2, 0.3], marks: ['A', 'B', 'C'] },
    )
    const moved = markupGripEdit(
      markup as PdfMarkup,
      'point-1',
      { x: 25, y: 15 },
      {
        mmPerPixel: 0.1,
      },
    ) as Count['geometry']
    expect(moved).toEqual({
      points: [
        { x: 10, y: 10 },
        { x: 25, y: 15 },
        { x: 30, y: 10 },
      ],
      rotations: [0.1, 0.2, 0.3],
      marks: ['A', 'B', 'C'],
    })
    const history = new PdfHistory(document)
    const result = runPdfCommand(
      history,
      deleteCountPointsMutation({ markupId: markup.id, indexes: [0] }),
    )
    expect(result.status).toBe('committed')
    const left = history.document.records.markups.find((m) => m.id === markup.id) as Count
    expect(left.geometry).toEqual({
      points: [
        { x: 20, y: 10 },
        { x: 30, y: 10 },
      ],
      rotations: [0.2, 0.3],
      marks: ['B', 'C'],
    })
  })

  it('adds Rotate’s angle to each rotation and reflects rotations under Mirror', () => {
    const { ids, count } = setup()
    const markup = count(
      ids.rect,
      [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
      'page-1',
      { rotations: [0, Math.PI / 6], marks: ['A', ''] },
    ) as PdfMarkup
    const q = Math.PI / 2
    const turned = transformedMarkup(markup, {
      a: Math.cos(q),
      b: Math.sin(q),
      c: -Math.sin(q),
      d: Math.cos(q),
      tx: 0,
      ty: 0,
    }) as Count
    expect(turned.geometry.rotations?.[0]).toBeCloseTo(q, 9)
    expect(turned.geometry.rotations?.[1]).toBeCloseTo(q + Math.PI / 6, 9)
    expect(turned.geometry.marks).toEqual(['A', ''])
    // Mirror about the vertical axis (x → −x): a direction φ becomes π − φ.
    const mirrored = transformedMarkup(markup, { a: -1, b: 0, c: 0, d: 1, tx: 100, ty: 0 }) as Count
    expect(mirrored.geometry.points[0]).toEqual({ x: 90, y: 10 })
    expect(mirrored.geometry.rotations?.[0]).toBeCloseTo(Math.PI, 9)
    expect(mirrored.geometry.rotations?.[1]).toBeCloseTo(Math.PI - Math.PI / 6, 9)
    // A plain move leaves a count without rotations as it was.
    const plain = count(ids.rect, [{ x: 10, y: 10 }]) as PdfMarkup
    const moved = transformedMarkup(plain, { a: 1, b: 0, c: 0, d: 1, tx: 5, ty: 0 }) as Count
    expect(moved.geometry).toEqual({ points: [{ x: 15, y: 10 }] })
  })
})

describe('the Inspector’s Count section (SZC-2)', () => {
  it('shows Shape, size, and Mark and Rotation of the selected points; writes them', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 30, y: 10 },
    ]) as PdfMarkup
    const none = countPointFieldStates(document, [markup])!
    expect(none.shape).toBe('Rectangular')
    expect(none.size).toBe('1′-0″ × 2′-0″')
    expect(none.mark).toBeNull()
    const history = new PdfHistory(document)
    const run = (patch: Parameters<typeof setCountPointValuesMutation>[1]) =>
      runPdfCommand(
        history,
        setCountPointValuesMutation({ markupId: markup.id, indexes: [0, 2] }, patch),
      )
    expect(run({ mark: ' C12 ', rotationRad: (450 * Math.PI) / 180 }).status).toBe('committed')
    const saved = history.document.records.markups.find((m) => m.id === markup.id) as Count
    expect(saved.geometry.marks).toEqual(['C12', '', 'C12'])
    expect(saved.geometry.rotations?.[0]).toBeCloseTo(Math.PI / 2, 9)
    expect(saved.geometry.rotations?.[1]).toBe(0)
    expect(validatePdfDocument(history.document)).toEqual([])
    const two = countPointFieldStates(history.document, [saved], [0, 2])!
    expect(two.pointsText).toBe('2 of 3 points')
    expect(two.mark).toEqual({ value: 'C12', mixed: false })
    expect(two.rotationDeg).toEqual({ value: 90, mixed: false })
    const mixed = countPointFieldStates(history.document, [saved], [0, 1])!
    expect(mixed.mark?.mixed).toBe(true)
    expect(run({ rotationRad: Number.NaN }).status).toBe('rejected')
    expect(run({ mark: 'x'.repeat(65) }).status).toBe('rejected')
  })

  it('turns the selected points by 90° each (Space on the selection), all without a pick', () => {
    const { document, ids, count } = setup()
    const markup = count(
      ids.rect,
      [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
      ],
      'page-1',
      { rotations: [Math.PI / 6, 0] },
    )
    const round = count(ids.round, [{ x: 40, y: 10 }])
    const history = new PdfHistory(document)
    const turn = (markupId: string, indexes: number[], rad: number) =>
      runPdfCommand(history, turnCountPointsMutation({ markupId, indexes }, rad)).status
    const turnAll = (markupId: string, rad: number) =>
      runPdfCommand(history, turnWholeCountMutation(markupId, rad)).status
    const rotations = () =>
      (history.document.records.markups.find((m) => m.id === markup.id) as Count).geometry.rotations
    expect(turn(markup.id, [1], Math.PI / 2)).toBe('committed')
    expect(rotations()?.[0]).toBeCloseTo(Math.PI / 6, 9)
    expect(rotations()?.[1]).toBeCloseTo(Math.PI / 2, 9)
    // No indexes turn nothing, never the whole count.
    const before = rotations()
    expect(turn(markup.id, [], -Math.PI / 2)).not.toBe('committed')
    expect(rotations()).toEqual(before)
    // Turn all (CI4): every point, one undo step.
    expect(turnAll(markup.id, -Math.PI / 2)).toBe('committed')
    history.undo()
    expect(rotations()).toEqual(before)
    expect(turnAll(markup.id, -Math.PI / 2)).toBe('committed')
    expect(rotations()?.[0]).toBeCloseTo(Math.PI / 6 + 1.5 * Math.PI, 9)
    expect(rotations()?.[1]).toBe(0)
    expect(validatePdfDocument(history.document)).toEqual([])
    expect(turn(round.id, [0], Math.PI / 2)).toBe('rejected')
    expect(turnAll(round.id, Math.PI / 2)).toBe('rejected')
  })

  it('offers no Rotation on a Round count and no section for a Symbol count without points', () => {
    const { document, ids, count } = setup()
    const round = count(ids.round, [{ x: 10, y: 10 }]) as PdfMarkup
    const fields = countPointFieldStates(document, [round], [0])!
    expect(fields.size).toBe('Ø 1′-6″')
    expect(fields.rotationDeg).toBeNull()
    expect(fields.mark).toEqual({ value: '', mixed: false })
    const symbol = count(ids.rect, [{ x: 10, y: 10 }])
    symbol.typeId = 'missing'
    expect(countPointFieldStates(document, [symbol as PdfMarkup])).toBeNull()
  })
})

describe('flattened export of sized counts (SZC-2)', () => {
  it('draws each point with an outline as that outline, the others as the symbol', () => {
    const { document, ids, count } = setup()
    const markup = count(ids.rect, [{ x: 50, y: 50 }]) as PdfMeasurementMarkup
    const value = measureValue(document, markup)
    const outlines = countPointOutlines(document, markup, value.settings.countSizeMm)
    const drawing = measurementDrawing(markup, value, outlines)
    expect(drawing.strokes.some((s) => s.closed && s.points.length === 4)).toBe(true)
    // No fill color on the condition: the outline is not filled (the page shows through).
    expect(drawing.fills).toEqual([])
    const symbol = measurementDrawing(markup, value)
    expect(symbol.fills.length).toBe(1)
  })
})
