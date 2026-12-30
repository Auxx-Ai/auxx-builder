/**
 * The triangulated (shape) surface of `slab-surface.ts`: every point accessor reads the TIN, faces
 * are coplanar triangles merged, the other surface is flat (variable layer) or follows the top
 * vertically. Acceptance cases 4, 5, 8 and 13 at unit level.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from './vec2'
import {
  type SlabMesh,
  type SlabSurfaceInput,
  slabContour,
  slabFaceAt,
  slabFaceLines,
  slabFaces,
  slabHeightRange,
  slabMesh,
  slabProfileAlong,
  slabShapeLines,
  slabShapeTriangles,
  slabSurfaceAt,
  slabSurfaceProblem,
} from './slab-surface'

const at = (x: number, y: number): Point2 => ({ x, y })
const square = (size: number): Point2[] => [at(0, 0), at(size, 0), at(size, size), at(0, size)]

/** The 1.2 m shower of acceptance case 4: corners at 0, a drain at −20 mm in the middle. */
const shower = (flatOther = true): SlabSurfaceInput => ({
  outer: square(1200),
  referenceMm: 0,
  thicknessMm: 50,
  layers: 'below',
  shape: {
    outerOffsetsMm: [0, 0, 0, 0],
    points: [{ x: 600, y: 600, offsetMm: -20 }],
    ...(flatOther ? { variableLayer: 0 } : {}),
  },
})

/** Every undirected edge of a closed mesh is used by exactly two triangles, once each way. */
function closed(mesh: SlabMesh): boolean {
  const key = (i: number) =>
    `${mesh.positions[3 * i].toFixed(6)},${mesh.positions[3 * i + 1].toFixed(6)},${mesh.positions[3 * i + 2].toFixed(6)}`
  const directed = new Map<string, number>()
  for (let t = 0; t < mesh.indices.length; t += 3)
    for (let k = 0; k < 3; k += 1) {
      const e = `${key(mesh.indices[t + k])}>${key(mesh.indices[t + ((k + 1) % 3)])}`
      directed.set(e, (directed.get(e) ?? 0) + 1)
    }
  for (const [edge, count] of directed) {
    const [a, b] = edge.split('>')
    if (count !== 1 || directed.get(`${b}>${a}`) !== 1) return false
  }
  return true
}

/** Enclosed volume of a closed outward-facing mesh (divergence theorem). */
function volume(mesh: SlabMesh): number {
  let sum = 0
  const p = mesh.positions
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [i, j, k] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]]
    const [ax, ay, az] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
    const [bx, by, bz] = [p[3 * j], p[3 * j + 1], p[3 * j + 2]]
    const [cx, cy, cz] = [p[3 * k], p[3 * k + 1], p[3 * k + 2]]
    sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  return sum / 6
}

describe('shape surface: shower drain (acceptance 4)', () => {
  it('falls to the drain while the underside stays flat', () => {
    const input = shower()
    expect(slabSurfaceProblem(input)).toBeNull()
    expect(slabSurfaceAt(input, 'top', at(600, 600))).toBeCloseTo(-20, 9)
    expect(slabSurfaceAt(input, 'top', at(0, 0))).toBeCloseTo(0, 9)
    expect(slabSurfaceAt(input, 'top', at(300, 600))).toBeCloseTo(-10, 9)
    expect(slabSurfaceAt(input, 'underside', at(600, 600))).toBeCloseTo(-50, 9)
    expect(slabSurfaceAt(input, 'underside', at(10, 1100))).toBeCloseTo(-50, 9)
    expect(slabSurfaceAt(input, 'top', at(1300, 600))).toBeNull()
    expect(slabHeightRange(input)).toEqual({
      top: { minMm: -20, maxMm: 0 },
      underside: { minMm: -50, maxMm: -50 },
    })
  })

  it('has one face per fall, each with its own slope towards the drain', () => {
    const input = shower()
    const faces = slabFaces(input, 'top')
    expect(faces).toHaveLength(4)
    for (const face of faces) {
      expect(face.edge).toBe('shape')
      expect(face.id).toMatch(/^s\d$/)
      expect(face.slopeRadians).toBeCloseTo(Math.atan(20 / 600), 12)
      expect(face.areaMm2).toBeCloseTo((1200 * 1200) / 4, 6)
    }
    const west = slabFaceAt(input, at(100, 600), 'top')
    expect(west?.downSlope?.x).toBeCloseTo(1, 12)
    expect(slabFaces(input, 'underside')).toHaveLength(1)
    // Valleys run from the corners to the drain; no slope line was saved.
    const shapeLines = slabShapeLines(input)
    expect(shapeLines.slopeLines).toEqual([])
    expect(shapeLines.foldLines).toHaveLength(4)
    const creases = slabFaceLines(input, 'top').filter((line) => line.faces.length === 2)
    expect(creases.map((line) => line.kind)).toEqual(['valley', 'valley', 'valley', 'valley'])
  })

  it('builds a closed solid whose volume is the slab less the fall', () => {
    const mesh = slabMesh(shower())
    expect(closed(mesh)).toBe(true)
    expect(volume(mesh)).toBeCloseTo(1200 * 1200 * 50 - (1200 * 1200 * 20) / 3, 3)
  })

  it('holds a drain deeper than the variable layer at its underside: no inverted solid', () => {
    const base = shower()
    const deep: SlabSurfaceInput = {
      ...base,
      shape: { ...base.shape!, points: [{ x: 600, y: 600, offsetMm: -80 }] },
    }
    // The 50 mm layer reaches 50 mm down at most: the drain sits on its flat underside.
    expect(slabSurfaceAt(deep, 'top', at(600, 600))).toBeCloseTo(-50, 9)
    expect(slabHeightRange(deep)?.top.minMm).toBeCloseTo(-50, 9)
    const mesh = slabMesh(deep)
    expect(closed(mesh)).toBe(true)
    expect(volume(mesh)).toBeCloseTo(1200 * 1200 * 50 - (1200 * 1200 * 50) / 3, 3)
    // Without a variable layer nothing is held: the stack follows the top down.
    const { variableLayer: _, ...follow } = deep.shape!
    expect(slabSurfaceAt({ ...deep, shape: follow }, 'top', at(600, 600))).toBeCloseTo(-80, 9)
  })

  it('without a variable layer the whole stack follows the top, measured vertically', () => {
    const input = shower(false)
    expect(slabSurfaceAt(input, 'underside', at(600, 600))).toBeCloseTo(-70, 9)
    expect(slabSurfaceAt(input, 'underside', at(0, 1200))).toBeCloseTo(-50, 9)
    const mesh = slabMesh(input)
    expect(closed(mesh)).toBe(true)
    expect(volume(mesh)).toBeCloseTo(1200 * 1200 * 50, 3)
  })

  it('profiles and contours through the drain', () => {
    const input = shower()
    expect(slabProfileAlong(input, at(0, 600), at(1200, 600), 'top')).toEqual([
      [
        { stationMm: 0, elevationMm: 0 },
        { stationMm: 600, elevationMm: expect.closeTo(-20, 9) },
        { stationMm: 1200, elevationMm: expect.closeTo(0, 9) },
      ],
    ])
    const contour = slabContour(input, 'top', -10)
    expect(contour).toHaveLength(4)
    for (const segment of contour) expect(segment.a[2]).toBe(-10)
  })
})

describe('shape surface: lines, outlines and determinism', () => {
  it('a channel drain along one wall is one plane, without fold lines (acceptance 5)', () => {
    const input: SlabSurfaceInput = {
      outer: [at(0, 0), at(2000, 0), at(2000, 1200), at(0, 1200)],
      referenceMm: 0,
      thicknessMm: 60,
      layers: 'below',
      shape: { outerOffsetsMm: [-15, -15, 0, 0], lines: [{ a: at(0, 0), b: at(2000, 0) }] },
    }
    expect(slabFaces(input, 'top')).toHaveLength(1)
    expect(slabShapeLines(input).foldLines).toEqual([])
    // The same channel through the middle: one plane each side, the line between them.
    const middle: SlabSurfaceInput = {
      ...input,
      outer: [at(0, 0), at(2000, 0), at(2000, 600), at(2000, 1200), at(0, 1200), at(0, 600)],
      shape: {
        outerOffsetsMm: [0, 0, -15, 0, 0, -15],
        lines: [{ a: at(0, 600), b: at(2000, 600) }],
      },
    }
    expect(slabFaces(middle, 'top')).toHaveLength(2)
    const lines = slabShapeLines(middle)
    expect(lines.foldLines).toEqual([])
    expect(lines.slopeLines).toEqual([{ a: [2000, 600, -15], b: [0, 600, -15] }])
  })

  it('triangulates a concave L-shape with a drain and a hole (acceptance 8)', () => {
    const outer = [
      at(0, 0),
      at(5000, 0),
      at(5000, 2000),
      at(2000, 2000),
      at(2000, 5000),
      at(0, 5000),
    ]
    const input: SlabSurfaceInput = {
      outer,
      holes: [[at(300, 3000), at(300, 3500), at(800, 3500), at(800, 3000)]],
      referenceMm: 100,
      thicknessMm: 80,
      layers: 'below',
      shape: {
        outerOffsetsMm: [0, 0, 0, 0, 0, 0],
        points: [{ x: 1000, y: 1000, offsetMm: -25 }],
        lines: [{ a: at(1000, 1000), b: at(5000, 0) }],
        variableLayer: 0,
      },
    }
    expect(slabSurfaceProblem(input)).toBeNull()
    expect(slabSurfaceAt(input, 'top', at(1000, 1000))).toBeCloseTo(75, 9)
    expect(slabSurfaceAt(input, 'top', at(3500, 3500))).toBeNull()
    expect(slabSurfaceAt(input, 'top', at(500, 3200))).toBeNull()
    const area = slabFaces(input, 'top').reduce((sum, face) => sum + face.areaMm2, 0)
    expect(area).toBeCloseTo(5000 * 5000 - 3000 * 3000 - 500 * 500, 3)
    expect(closed(slabMesh(input))).toBe(true)
    expect(slabShapeLines(input).slopeLines).toHaveLength(1)
  })

  it('interpolates heights along a tessellated curved edge', () => {
    // A quarter circle from (1000, 0) to (0, 1000), heights given at its end vertices only: the
    // adapter writes the interpolated heights of the pieces; the surface reads them as given.
    const arc: Point2[] = []
    const offsets: number[] = []
    for (let i = 0; i <= 8; i += 1) {
      const angle = (Math.PI / 2) * (i / 8)
      arc.push(at(1000 * Math.cos(angle), 1000 * Math.sin(angle)))
      offsets.push(-10 + 20 * (i / 8))
    }
    const input: SlabSurfaceInput = {
      outer: [at(0, 0), ...arc],
      referenceMm: 0,
      thicknessMm: 40,
      layers: 'below',
      shape: { outerOffsetsMm: [0, ...offsets] },
    }
    expect(slabSurfaceProblem(input)).toBeNull()
    expect(slabSurfaceAt(input, 'top', arc[4])).toBeCloseTo(0, 9)
    expect(closed(slabMesh(input))).toBe(true)
  })

  it('gives the same triangles every time (acceptance 13)', () => {
    const make = (): SlabSurfaceInput => ({
      ...shower(),
      shape: {
        outerOffsetsMm: [0, 5, 0, -5],
        points: [
          { x: 600, y: 600, offsetMm: -20 },
          { x: 200, y: 900, offsetMm: -8 },
        ],
        lines: [{ a: at(600, 600), b: at(1200, 1200) }],
      },
    })
    const first = slabShapeTriangles(make())
    expect(first.length).toBeGreaterThan(4)
    expect(slabShapeTriangles(make())).toEqual(first)
    expect(slabShapeLines(make())).toEqual(slabShapeLines(make()))
  })

  it('reports a shape it cannot build', () => {
    const outside = shower()
    outside.shape = { outerOffsetsMm: [0, 0, 0, 0], points: [{ x: 1500, y: 600, offsetMm: -1 }] }
    expect(slabSurfaceProblem(outside)).toMatch(/outside the floor/)
    expect(slabSurfaceAt(outside, 'top', at(600, 600))).toBeNull()
    const crossing = shower()
    crossing.shape = {
      outerOffsetsMm: [0, 0, 0, 0],
      lines: [
        { a: at(0, 0), b: at(1200, 1200) },
        { a: at(1200, 0), b: at(0, 1200) },
      ],
    }
    expect(slabSurfaceProblem(crossing)).toMatch(/cross/)
  })
})
