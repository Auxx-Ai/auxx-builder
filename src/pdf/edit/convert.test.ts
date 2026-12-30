/** Duplicate as and Convert to: targets and geometry per pair. */
import { plainNoteGeometry } from '../model/note'
import { describe, expect, it } from 'vitest'
import { testLine, testMarkup, testRectangle, testTextBox } from '../commands/test-fixtures'
import { loopSignedArea } from '../measure/quantities'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import {
  bulgeThrough,
  convertedGeometry,
  convertTargets,
  ellipseVertices,
  flattenBulged,
  loopRectangle,
  PDF_CONVERT,
  pdfConvertActionId,
  pdfConvertTargetOf,
} from './convert'

const measure = (kind: PdfMarkup['kind'], geometry: unknown): PdfMarkup =>
  ({
    ...testMarkup('line', {
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
      lineEnds: ['none', 'none'],
    }),
    kind,
    geometry,
    typeId: `default-${kind}`,
    overrides: {},
  }) as unknown as PdfMarkup
const square: PdfMeasureVertex[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]
const polyline = (points: { x: number; y: number }[]) => testMarkup('polyline', { points })
const polygon = (points: { x: number; y: number }[]) => testMarkup('polygon', { points })
const ellipse = (widthMm: number, heightMm: number, rotationDeg = 0) =>
  testMarkup('ellipse', {
    box: { center: { x: 50, y: 50 }, widthMm, heightMm, rotationDeg },
    cloudy: false,
    arcLengthMm: 10,
  })
const area = (outer: PdfMeasureVertex[], cutouts: PdfMeasureVertex[][] = []) =>
  measure('measure-area', { loops: [outer, ...cutouts] })
const length = () =>
  measure('measure-length', { a: { x: 0, y: 0 }, b: { x: 30, y: 40 }, offsetMm: 5 })
const polylength = (points: PdfMeasureVertex[]) => measure('measure-polylength', { points })

describe('convert targets (D1)', () => {
  it('offers open paths among themselves, two-point kinds only for two vertices', () => {
    expect(convertTargets([testLine()], 'convert')).toEqual([
      'arrow',
      'polyline',
      'measure-length',
      'measure-polylength',
    ])
    const three = polyline([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ])
    expect(convertTargets([three], 'convert')).toEqual(['measure-polylength'])
    expect(convertTargets([three], 'duplicate')).toEqual(['measure-polylength'])
    const two = polyline([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ])
    expect(convertTargets([two], 'convert')).toContain('line')
  })

  it('offers closed shapes among themselves, open paths only to Duplicate as', () => {
    expect(convertTargets([testRectangle()], 'convert')).toEqual([
      'cloud',
      'polygon',
      'measure-area',
      'measure-perimeter',
    ])
    expect(convertTargets([testRectangle()], 'duplicate')).toEqual([
      'cloud',
      'polygon',
      'polyline',
      'measure-polylength',
      'measure-area',
      'measure-perimeter',
    ])
    expect(convertTargets([ellipse(20, 10)], 'convert')).not.toContain('rectangle')
    expect(convertTargets([polygon(square)], 'convert')).toContain('rectangle')
    expect(convertTargets([area([...square, { x: -5, y: 5 }])], 'convert')).not.toContain(
      'rectangle',
    )
  })

  it('offers closed shapes for a path that ends on its start, never for one that does not', () => {
    const closed = polylength([...square, { x: 0, y: 0.005 }])
    expect(convertTargets([closed], 'convert')).toEqual([
      'cloud',
      'polygon',
      'rectangle',
      'polyline',
      'measure-area',
      'measure-perimeter',
    ])
    expect(convertTargets([polyline([...square, { x: 0, y: 0 }])], 'convert')).toContain(
      'measure-area',
    )
    // Off by more than the tolerance, or too few corners to enclose anything: stays open.
    expect(convertTargets([polylength([...square, { x: 0, y: 0.5 }])], 'convert')).toEqual([
      'polyline',
    ])
    const back = polylength([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 0, y: 0 },
    ])
    expect(convertTargets([back], 'convert')).not.toContain('measure-area')
  })

  it('a closed Linear becomes an area of its loop, the repeated vertex dropped', () => {
    const bent: PdfMeasureVertex[] = [
      { x: 0, y: 0, bulge: 0.5 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 0, y: 0 },
    ]
    expect(convertedGeometry(polylength(bent), 'measure-area', 'convert')).toEqual({
      kind: 'measure-area',
      loops: { loops: [bent.slice(0, -1)] },
    })
    const polygonOf = convertedGeometry(polylength([...square, square[0]]), 'polygon', 'convert')
    expect(polygonOf).toEqual({ kind: 'polygon', points: square })
    expect(
      convertedGeometry(polylength([...square, square[0]]), 'rectangle', 'convert'),
    ).toMatchObject({ kind: 'rectangle', box: { widthMm: 10, heightMm: 10 } })
  })

  it('offers only targets every selected markup shares, none for other kinds', () => {
    expect(convertTargets([testLine(), testRectangle()], 'duplicate')).toEqual([
      'polyline',
      'measure-polylength',
    ])
    expect(convertTargets([testLine(), testRectangle()], 'convert')).toEqual([])
    expect(convertTargets([testRectangle(), polygon(square)], 'convert')).toEqual([
      'cloud',
      'polygon',
      'rectangle',
      'measure-area',
      'measure-perimeter',
    ])
    const note = testMarkup('note', plainNoteGeometry({ x: 0, y: 0 }, 'x'))
    expect(convertTargets([note], 'duplicate')).toEqual([])
    // Text box and callout become each other only.
    expect(convertTargets([testTextBox()], 'convert')).toEqual(['callout'])
    expect(convertTargets([testTextBox()], 'duplicate')).toEqual(['callout'])
    expect(convertTargets([testTextBox(), testLine()], 'duplicate')).toEqual([])
    expect(convertTargets([], 'convert')).toEqual([])
  })

  it('names the actions by mode and target', () => {
    expect(pdfConvertActionId('convert', 'measure-area')).toBe('convert-to-measure-area')
    expect(pdfConvertTargetOf('duplicate-as-line')).toBe('line')
    expect(pdfConvertTargetOf('modify-copy')).toBeUndefined()
  })
})

describe('convert geometry (the mapping)', () => {
  it('line, arrow and length share their two points', () => {
    expect(convertedGeometry(testLine(), 'measure-length', 'convert')).toEqual({
      kind: 'measure-length',
      a: { x: 10, y: 10 },
      b: { x: 50, y: 10 },
    })
    expect(convertedGeometry(length(), 'arrow', 'convert')).toEqual({
      kind: 'arrow',
      start: { x: 0, y: 0 },
      end: { x: 30, y: 40 },
    })
    expect(convertedGeometry(testLine(), 'measure-polylength', 'convert')).toEqual({
      kind: 'measure-polylength',
      points: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
      ],
    })
  })

  it('polyline and polylength share vertices; arcs flatten into a polyline', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    expect(convertedGeometry(polyline(points), 'measure-polylength', 'convert')).toEqual({
      kind: 'measure-polylength',
      points,
    })
    // A half circle of radius 5 from (0, 0) to (10, 0).
    const arc = polylength([
      { x: 0, y: 0, bulge: 1 },
      { x: 10, y: 0 },
    ])
    const flat = convertedGeometry(arc, 'polyline', 'convert')
    expect(flat?.kind).toBe('polyline')
    const flatPoints = flat && 'points' in flat ? flat.points : []
    expect(flatPoints.length).toBeGreaterThan(4)
    for (const p of flatPoints) expect(Math.hypot(p.x - 5, p.y)).toBeCloseTo(5, 6)
    expect(flatPoints.at(-1)).toEqual({ x: 10, y: 0 })
    // A two-vertex polylength becomes a line.
    expect(convertedGeometry(arc, 'line', 'convert')).toMatchObject({
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
    })
  })

  it('a rectangle gives its turned corners counter-clockwise', () => {
    const rectangle = testRectangle()
    if (rectangle.kind === 'rectangle') rectangle.geometry.box.rotationDeg = 90
    const converted = convertedGeometry(rectangle, 'measure-area', 'convert')
    expect(converted?.kind).toBe('measure-area')
    const outer = converted && 'loops' in converted ? converted.loops.loops[0] : []
    expect(outer).toHaveLength(4)
    expect(outer[0].x).toBeCloseTo(110)
    expect(outer[0].y).toBeCloseTo(80)
    expect(loopSignedArea(outer)).toBeCloseTo(800)
    const cloud = convertedGeometry(testRectangle(), 'cloud', 'convert')
    expect(cloud && 'points' in cloud ? cloud.points : []).toHaveLength(4)
  })

  it('a circle is four exact quarter arcs; an ellipse arcs within the tolerance', () => {
    const circle = ellipseVertices({
      center: { x: 50, y: 50 },
      widthMm: 20,
      heightMm: 20,
      rotationDeg: 0,
    })
    expect(circle).toHaveLength(4)
    for (const v of circle) expect(v.bulge).toBeCloseTo(Math.tan(Math.PI / 8), 9)
    expect(loopSignedArea(circle)).toBeCloseTo(Math.PI * 100, 6)
    const box = { center: { x: 50, y: 50 }, widthMm: 200, heightMm: 60, rotationDeg: 30 }
    const arcs = ellipseVertices(box)
    expect(arcs.length).toBeGreaterThanOrEqual(8)
    const trueArea = Math.PI * 100 * 30
    expect(Math.abs(loopSignedArea(arcs) - trueArea) / trueArea).toBeLessThan(0.001)
    // Every flattened point lies within the tolerance (plus the flattening's) of the ellipse.
    const a = (30 * Math.PI) / 180
    for (const p of flattenBulged(arcs, true)) {
      const dx = p.x - 50
      const dy = p.y - 50
      const x = dx * Math.cos(a) + dy * Math.sin(a)
      const y = -dx * Math.sin(a) + dy * Math.cos(a)
      const r = Math.hypot(x / 100, y / 30)
      // Radial distance in mm, roughly: the deviation along the ellipse's own scale.
      expect(Math.abs(r - 1) * 30).toBeLessThan(PDF_CONVERT.ellipseToleranceMm * 1.5)
    }
  })

  it('an ellipse flattens into a polygon or cloud', () => {
    const converted = convertedGeometry(ellipse(20, 20), 'polygon', 'convert')
    const points = converted && 'points' in converted ? converted.points : []
    expect(points.length).toBeGreaterThan(8)
    for (const p of points) expect(Math.hypot(p.x - 50, p.y - 50)).toBeCloseTo(10, 6)
  })

  it('polygons, clouds, areas and perimeters share their outer loop', () => {
    const converted = convertedGeometry(polygon(square), 'measure-perimeter', 'convert')
    expect(converted).toEqual({
      kind: 'measure-perimeter',
      loops: { loops: [square] },
    })
    const hole = [
      { x: 2, y: 2 },
      { x: 4, y: 2 },
      { x: 4, y: 4 },
    ]
    const withHole = area(square, [hole])
    expect(convertedGeometry(withHole, 'measure-perimeter', 'convert')).toEqual({
      kind: 'measure-perimeter',
      loops: { loops: [square, hole] },
    })
    // A region of several loops converts between area and perimeter only (a shape would lose
    // its other loops).
    expect(convertedGeometry(withHole, 'polygon', 'convert')).toBeNull()
  })

  it('a rectangle loop becomes a rectangle with its angle', () => {
    const turned = square.map((v) => ({ x: v.x * 0.6 - v.y * 0.8, y: v.x * 0.8 + v.y * 0.6 }))
    const box = loopRectangle(turned)
    expect(box?.widthMm).toBeCloseTo(10)
    expect(box?.heightMm).toBeCloseTo(10)
    expect(box?.rotationDeg).toBeCloseTo((Math.atan2(0.8, 0.6) * 180) / Math.PI)
    expect(box?.center.x).toBeCloseTo(-1)
    expect(box?.center.y).toBeCloseTo(7)
    expect(loopRectangle([...square.slice(0, 3), { x: 0, y: 10.5 }])).toBeNull()
    expect(convertedGeometry(area(square), 'rectangle', 'convert')).toMatchObject({
      kind: 'rectangle',
      box: { widthMm: 10, heightMm: 10 },
    })
  })

  it('a closed shape duplicates as an open path closed by its first vertex', () => {
    expect(convertedGeometry(polygon(square), 'polyline', 'convert')).toBeNull()
    expect(convertedGeometry(polygon(square), 'polyline', 'duplicate')).toEqual({
      kind: 'polyline',
      points: [...square, square[0]],
    })
    const rounded = area([
      { x: 0, y: 0, bulge: 1 },
      { x: 10, y: 0, bulge: 1 },
    ])
    expect(convertedGeometry(rounded, 'measure-polylength', 'duplicate')).toEqual({
      kind: 'measure-polylength',
      points: [
        { x: 0, y: 0, bulge: 1 },
        { x: 10, y: 0, bulge: 1 },
        { x: 0, y: 0 },
      ],
    })
  })

  it('finds the bulge of the arc through three points', () => {
    expect(bulgeThrough({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })).toBeCloseTo(1)
    expect(bulgeThrough({ x: -1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 })).toBeCloseTo(-1)
    expect(bulgeThrough({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 })).toBe(0)
  })
})
