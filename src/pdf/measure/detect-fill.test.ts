/**
 * Filled shapes near a point: a filled path's outline, its form (rectangle at its angle, circle
 * from its arcs, other), inside and near, the size and reach limits, path boundaries, and Detect
 * from drawing taking a filled shape under or near the point (`detectFootprint`'s `fill`).
 */
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import { createCalibration, defaultMeasureFormat } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { filledOutlineAt, filledShapesNear, onFilledShape } from './detect-fill'
import { detectFootprint } from './detect-footprint'
import { fillIndex, rectangleCorners } from './fill-test-fixtures'

const DEG = Math.PI / 180

describe('filledShapesNear (IL-76)', () => {
  it('reads a turned filled rectangle as a rectangle at its angle, holding the point', () => {
    const index = fillIndex([{ points: rectangleCorners({ x: 50, y: 50 }, 6, 12, 30) }])
    const [shape] = filledShapesNear(index, { x: 50.5, y: 50.5 }, 0, 40)
    expect(shape.distanceMm).toBe(0)
    expect(shape.areaMm2).toBeCloseTo(72, 6)
    if (shape.outline?.shape !== 'rectangular') throw new Error('expected a rectangle')
    expect(shape.outline.center.x).toBeCloseTo(50, 9)
    expect(shape.outline.center.y).toBeCloseTo(50, 9)
    expect(shape.outline.rotationRad).toBeCloseTo(30 * DEG, 9)
    expect(shape.outline.widthMm).toBeCloseTo(6, 9)
    expect(shape.outline.lengthMm).toBeCloseTo(12, 9)
  })

  it('reads a filled circle from its arc, and another form with no footprint', () => {
    const index = fillIndex([
      { circle: { center: { x: 20, y: 20 }, radiusMm: 3 } },
      {
        points: [
          { x: 40, y: 10 },
          { x: 46, y: 10 },
          { x: 43, y: 16 },
        ],
      },
    ])
    const [round] = filledShapesNear(index, { x: 21, y: 20 }, 0, 40)
    expect(round.outline).toEqual({ shape: 'round', center: { x: 20, y: 20 }, radiusMm: 3 })
    const [triangle] = filledShapesNear(index, { x: 43, y: 12 }, 0, 40)
    expect(triangle.outline).toBeNull()
    expect(onFilledShape(index, { x: 43, y: 12 }, 0, 40)).toBe(true)
  })

  it('keeps out outlines only stroked, shapes too large or too far, and splits touching paths', () => {
    const index = fillIndex([
      { points: rectangleCorners({ x: 10, y: 10 }, 4, 4), filled: false },
      { points: rectangleCorners({ x: 30, y: 10 }, 4, 4) },
      { points: rectangleCorners({ x: 34, y: 10 }, 4, 4) },
      { points: rectangleCorners({ x: 100, y: 100 }, 80, 80) },
    ])
    expect(filledShapesNear(index, { x: 10, y: 10 }, 1, 40)).toEqual([])
    expect(filledShapesNear(index, { x: 100, y: 100 }, 1, 40)).toEqual([])
    expect(filledShapesNear(index, { x: 30, y: 15 }, 0.5, 40)).toEqual([])
    // Two paths side by side are two shapes, the one holding the point first.
    const shapes = filledShapesNear(index, { x: 31, y: 10 }, 3, 40)
    expect(shapes.map((shape) => shape.distanceMm)).toEqual([0, 1])
    expect(shapes[0].start).not.toBe(shapes[1].start)
  })

  it('takes the smallest shape holding the point, else the nearest one accepted', () => {
    const index = fillIndex([
      { points: rectangleCorners({ x: 50, y: 50 }, 10, 10) },
      { points: rectangleCorners({ x: 50, y: 50 }, 4, 4) },
      { points: rectangleCorners({ x: 70, y: 50 }, 4, 8) },
      { points: rectangleCorners({ x: 80, y: 50 }, 6, 6) },
    ])
    const under = filledOutlineAt(index, { x: 51, y: 51 }, { maxSizeMm: 40 })
    expect(under?.inside).toBe(true)
    expect(under?.outline.shape === 'rectangular' && under.outline.widthMm).toBeCloseTo(4, 9)
    // Between the 4 × 8 and the 6 × 6: the nearest, or the one accepted.
    const point = { x: 74.5, y: 50 }
    expect(filledOutlineAt(index, point, { maxSizeMm: 40 })).toBeNull()
    const near = filledOutlineAt(index, point, { maxSizeMm: 40, reachMm: 3 })
    expect(near?.inside).toBe(false)
    expect(near?.outline.center).toEqual({ x: 70, y: 50 })
    const square = filledOutlineAt(index, point, {
      maxSizeMm: 40,
      reachMm: 3,
      accept: (outline) => outline.shape === 'rectangular' && Math.abs(outline.widthMm - 6) < 0.1,
    })
    expect(square?.outline.center.x).toBeCloseTo(80, 9)
  })
})

describe('detectFootprint with filled shapes (IL-76)', () => {
  const document = (): PdfDocument => {
    const { document } = markupHistory()
    const calibrated = structuredClone(document)
    calibrated.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: 48,
          source: { kind: 'preset', presetId: 'quarter' },
          format: defaultMeasureFormat('imperial'),
        },
        () => 'cal-1',
      ),
    )
    return calibrated
  }

  it('snaps to a filled shape near the point that no outline holds, at its angle and size', () => {
    const index = fillIndex([{ points: rectangleCorners({ x: 50, y: 50 }, 6, 12, 30) }])
    const point = { x: 50 + 6, y: 50 }
    const doc = document()
    const base = { document: doc, pageId: 'page-1', index, point, joinToleranceMm: 0.3 }
    expect(detectFootprint(base)).toBeNull()
    const found = detectFootprint({
      ...base,
      fill: (maxSizeMm) => filledOutlineAt(index, point, { maxSizeMm, reachMm: 4 }),
    })
    expect(found?.center.x).toBeCloseTo(50, 9)
    expect(found?.rotationRad).toBeCloseTo(30 * DEG, 9)
    if (found?.footprint.shape !== 'rectangular') throw new Error('expected a rectangle')
    expect(found.footprint.widthMm).toBeCloseTo(6 * 48, 6)
    expect(found.footprint.lengthMm).toBeCloseTo(12 * 48, 6)
  })
})
