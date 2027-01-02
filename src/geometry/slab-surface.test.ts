import { describe, expect, it } from 'vitest'
import { cross, distance, dot, signedArea, sub, type Point2 } from './vec2'
import { EPS } from './slab-plan-polygons'
import {
  isConvexLoop,
  joinedFaceAt,
  joinedSurfaceAt,
  joinedValleyLines,
  type SlabEdgeInput,
  type SlabFaceLine,
  type SlabMesh,
  type SlabSurfaceInput,
  slabContour,
  slabCovers,
  slabFaceAt,
  slabFaceLines,
  slabFaces,
  slabHeightRange,
  slabMesh,
  slabProfileAlong,
  slabRangeOver,
  slabReferenceAt,
  slabSurfaceProblem,
  slabTopAt,
  slabUndersideAt,
  slabVolumeBelow,
  weldCells,
} from './slab-surface'
import { closedMeshSection, closedMeshVolumeMm3, slabFootprint } from './slab-surface'
import { slabLayerInputs } from './slab-layer-inputs'

const deg = (value: number) => (value * Math.PI) / 180
const tan = (degrees: number) => Math.tan(deg(degrees))
const cos = (degrees: number) => Math.cos(deg(degrees))
const at = (x: number, y: number): Point2 => ({ x, y })
/** Counterclockwise from the lower left: edge 0 bottom, 1 right, 2 top, 3 left. */
const rectangle = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  at(x0, y0),
  at(x1, y0),
  at(x1, y1),
  at(x0, y1),
]
const PLATE = 2700
const roof = (
  outer: Point2[],
  edges: (SlabEdgeInput | undefined)[],
  more: Partial<SlabSurfaceInput> = {},
): SlabSurfaceInput => ({
  outer,
  edges,
  referenceMm: PLATE,
  thicknessMm: 200,
  layers: 'above',
  ...more,
})
const slope = (degrees: number, more: SlabEdgeInput = {}): SlabEdgeInput => ({
  slopeRadians: deg(degrees),
  ...more,
})
const gable = (degrees = 25, more: Partial<SlabSurfaceInput> = {}) =>
  roof(rectangle(0, 0, 6000, 6000), [slope(degrees), undefined, slope(degrees)], more)

const lineById = (lines: SlabFaceLine[], id: string): SlabFaceLine => {
  const line = lines.find((entry) => entry.id === id)
  if (!line) throw new Error(`no line ${id} in ${lines.map((entry) => entry.id).join(', ')}`)
  return line
}
/** The line's ends sorted by x, then y, so a test does not depend on its direction. */
const ends = (line: { a: readonly number[]; b: readonly number[] }) =>
  [line.a, line.b].sort((p, q) => p[0] - q[0] || p[1] - q[1])
const expectPoint = (actual: readonly number[], expected: number[]) =>
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 6))

/** Every edge is used once in each direction: closed and consistently oriented. */
function expectClosed(mesh: SlabMesh) {
  expect(mesh.indices.length).toBeGreaterThan(0)
  expect(mesh.indices.length % 3).toBe(0)
  const directed = new Map<string, number>()
  for (let index = 0; index < mesh.indices.length; index += 3)
    for (let corner = 0; corner < 3; corner += 1) {
      const key = `${mesh.indices[index + corner]}>${mesh.indices[index + ((corner + 1) % 3)]}`
      directed.set(key, (directed.get(key) ?? 0) + 1)
    }
  for (const [key, count] of directed) {
    expect(count, key).toBe(1)
    const [u, v] = key.split('>')
    expect(directed.get(`${v}>${u}`), `twin of ${key}`).toBe(1)
  }
}
/** Signed volume by the divergence theorem; positive when the triangles face outward. */
function volume(mesh: SlabMesh): number {
  let total = 0
  const point = (index: number) => mesh.positions.slice(index * 3, index * 3 + 3)
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => point(mesh.indices[index + corner]))
    total +=
      a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0])
  }
  return total / 6
}
const expectRatio = (actual: number, expected: number) =>
  expect(actual / expected).toBeCloseTo(1, 9)

describe('validation', () => {
  it('knows convex loops in either winding', () => {
    const square = rectangle(0, 0, 10, 10)
    expect(isConvexLoop(square)).toBe(true)
    expect(isConvexLoop([...square].reverse())).toBe(true)
    expect(isConvexLoop([at(0, 0), at(5, 0), at(10, 0), at(10, 10), at(0, 10)])).toBe(true)
    expect(isConvexLoop([at(0, 0), at(10, 0), at(10, 5), at(5, 5), at(5, 10), at(0, 10)])).toBe(
      false,
    )
    expect(isConvexLoop([at(0, 0), at(10, 0)])).toBe(false)
    expect(isConvexLoop([at(0, 0), at(5, 0), at(10, 0)])).toBe(false)
  })

  it('accepts flat, shed, gable and hip, and names what is wrong otherwise', () => {
    expect(slabSurfaceProblem(roof(rectangle(0, 0, 10, 10), []))).toBeNull()
    expect(slabSurfaceProblem(gable())).toBeNull()
    expect(slabSurfaceProblem(roof([at(0, 0), at(10, 0)], []))).toMatch(/three corners/)
    expect(slabSurfaceProblem(roof(rectangle(0, 0, 10, 10), [slope(90)]))).toMatch(/slope/i)
    expect(slabSurfaceProblem(roof(rectangle(0, 0, 10, 10), [slope(0)]))).toMatch(/slope/i)
    expect(
      slabSurfaceProblem(roof(rectangle(0, 0, 10, 10), [slope(10, { overhangMm: -1 })])),
    ).toMatch(/overhang/i)
    expect(slabSurfaceProblem(gable(25, { flatAboveMm: 0 }))).toMatch(/Flat above/)
    expect(slabSurfaceProblem(gable(25, { thicknessMm: -1 }))).toMatch(/thickness/i)
  })

  it('lets a hole cut through a roof with several slopes (ICR5)', () => {
    const hole = rectangle(1000, 1000, 2000, 2000),
      input = gable(25, { holes: [hole] })
    expect(slabSurfaceProblem(input)).toBeNull()
    expect(slabTopAt(input, at(1500, 1500))).toBeNull()
    expect(slabTopAt(input, at(4000, 1500))).toBe(slabTopAt(gable(), at(4000, 1500)))
  })
})

describe('gable 6000 × 6000 at 25°, plate 2700 (RF02)', () => {
  const input = gable()
  const ridge = PLATE + 3000 * tan(25)

  it('reads the plate at the eaves and the ridge height on the centre line (+10 cases)', () => {
    // reads the plate at the eaves and the ridge height on the centre line
    {
      expect(slabUndersideAt(input, at(3000, 0))).toBeCloseTo(PLATE, 6)
      expect(slabUndersideAt(input, at(0, 6000))).toBeCloseTo(PLATE, 6)
      expect(slabUndersideAt(input, at(0, 3000))).toBeCloseTo(ridge, 6)
      expect(slabUndersideAt(input, at(3000, 3000))).toBeCloseTo(ridge, 6)
      expect(slabUndersideAt(input, at(6000, 3000))).toBeCloseTo(ridge, 6)
      expect(slabUndersideAt(input, at(1234, 1000))).toBeCloseTo(PLATE + 1000 * tan(25), 6)
      expect(slabReferenceAt(input, at(1234, 5000))).toBeCloseTo(PLATE + 1000 * tan(25), 6)
    }
    // is null outside the footprint
    {
      expect(slabUndersideAt(input, at(-1, 3000))).toBeNull()
      expect(slabTopAt(input, at(3000, 6001))).toBeNull()
      expect(slabCovers(input, at(3000, 6001))).toBe(false)
      expect(slabCovers(input, at(6000, 6000))).toBe(true)
    }
    // measures the thickness perpendicular to the planes
    {
      expect(slabTopAt(input, at(2000, 1000))).toBeCloseTo(
        PLATE + 1000 * tan(25) + 200 / cos(25),
        6,
      )
      expect(slabHeightRange(input)).toEqual({
        underside: { minMm: expect.closeTo(PLATE, 6), maxMm: expect.closeTo(ridge, 6) },
        top: {
          minMm: expect.closeTo(PLATE + 200 / cos(25), 6),
          maxMm: expect.closeTo(ridge + 200 / cos(25), 6),
        },
      })
    }
    // has two faces that share the footprint, with their directions
    {
      const faces = slabFaces(input)
      expect(faces.map((face) => face.id)).toEqual(['e0', 'e2'])
      expect(faces.map((face) => face.areaMm2)).toEqual([
        expect.closeTo(18e6, 3),
        expect.closeTo(18e6, 3),
      ])
      const [south, north] = faces
      expect(south.edge).toBe(0)
      expect(south.slopeRadians).toBeCloseTo(deg(25), 12)
      expect(south.downSlope).toEqual(at(0, -1))
      expect(south.eaveDirection).toEqual(at(1, 0))
      expect(north.downSlope).toEqual(at(0, 1))
      expect(north.eaveDirection).toEqual(at(-1, 0))
      expectPoint(south.normal, [0, -Math.sin(deg(25)), cos(25)])
      expect(south.plane.a * 100 + south.plane.b * 1000 + south.plane.c).toBeCloseTo(
        PLATE + 1000 * tan(25),
        6,
      )
      expect(slabFaceAt(input, at(100, 2999))?.id).toBe('e0')
      expect(slabFaceAt(input, at(100, 3001))?.id).toBe('e2')
      expect(slabFaceAt(input, at(100, 7000))).toBeNull()
    }
    // derives one ridge, two eaves and four gable lines
    {
      const lines = slabFaceLines(input)
      expect(lines.map((line) => `${line.kind} ${line.id}`).sort()).toEqual([
        'eave e0@o0',
        'eave e2@o2',
        'gable e0@o1',
        'gable e0@o3',
        'gable e2@o1',
        'gable e2@o3',
        'ridge e0|e2',
      ])
      const [from, to] = ends(lineById(lines, 'e0|e2'))
      expectPoint(from, [0, 3000, ridge])
      expectPoint(to, [6000, 3000, ridge])
      expect(lineById(lines, 'e0@o0').edge).toBe(0)
      const rake = ends(lineById(lines, 'e2@o1'))
      expectPoint(rake[0], [6000, 3000, ridge])
      expectPoint(rake[1], [6000, 6000, PLATE])
      const upper = ends(lineById(slabFaceLines(input, 'top'), 'e0|e2'))
      expectPoint(upper[0], [0, 3000, ridge + 200 / cos(25)])
    }
    // has a breakpoint at the ridge along a line across it
    {
      const [run, ...rest] = slabProfileAlong(input, at(3000, 1000), at(3000, 5000), 'underside')
      expect(rest).toEqual([])
      expect(run.map((point) => point.stationMm)).toEqual([0, expect.closeTo(2000, 6), 4000])
      expect(run[0].elevationMm).toBeCloseTo(PLATE + 1000 * tan(25), 6)
      expect(run[1].elevationMm).toBeCloseTo(ridge, 6)
      expect(run[2].elevationMm).toBeCloseTo(PLATE + 1000 * tan(25), 6)
    }
    // covers only the part of a line inside the footprint
    {
      const runs = slabProfileAlong(input, at(-1000, 1500), at(7000, 1500), 'top')
      expect(runs).toHaveLength(1)
      expect(runs[0].map((point) => point.stationMm)).toEqual([1000, 7000])
      expect(runs[0][0].elevationMm).toBeCloseTo(PLATE + 1500 * tan(25) + 200 / cos(25), 6)
      expect(slabProfileAlong(input, at(-1000, -10), at(7000, -10), 'top')).toEqual([])
    }
    // has a contour of two lines parallel to the ridge
    {
      const contour = slabContour(input, 'underside', PLATE + 1000)
      const offset = 1000 / tan(25)
      expect(contour.map((segment) => segment.face)).toEqual(['e0', 'e2'])
      expectPoint(ends(contour[0])[0], [0, offset, PLATE + 1000])
      expectPoint(ends(contour[0])[1], [6000, offset, PLATE + 1000])
      expectPoint(ends(contour[1])[0], [0, 6000 - offset, PLATE + 1000])
      expectPoint(ends(contour[1])[1], [6000, 6000 - offset, PLATE + 1000])
      expect(slabContour(input, 'underside', PLATE + 5000)).toEqual([])
      const atRidge = slabContour(input, 'underside', ridge)
      expect(atRidge).toHaveLength(1)
    }
    // reads the range over a rectangle across the ridge at its corners and the ridge
    {
      expect(slabRangeOver(input, 'underside', rectangle(1000, 2000, 2000, 4500))).toEqual({
        minMm: expect.closeTo(PLATE + 1500 * tan(25), 6),
        maxMm: expect.closeTo(ridge, 6),
      })
      expect(slabRangeOver(input, 'underside', rectangle(5000, 500, 9000, 1000).reverse())).toEqual(
        {
          minMm: expect.closeTo(PLATE + 500 * tan(25), 6),
          maxMm: expect.closeTo(PLATE + 1000 * tan(25), 6),
        },
      )
      expect(slabRangeOver(input, 'underside', rectangle(7000, 0, 8000, 1000))).toBeNull()
    }
    // builds a closed mesh with the analytic volume
    {
      const mesh = slabMesh(input)
      expectClosed(mesh)
      expectRatio(volume(mesh), (36e6 * 200) / cos(25))
      const below = slabVolumeBelow(input, 'underside', 0)
      expectClosed(below)
      expectRatio(volume(below), 36e6 * PLATE + 6000 * ((6000 * 3000 * tan(25)) / 2))
      expect(slabVolumeBelow(input, 'underside', PLATE + 1).indices).toEqual([])
    }
    // gives the same surface for a clockwise loop, with edges as given
    {
      // Clockwise from the lower left: edge 0 is the left side, edge 2 the right side.
      const clockwise = roof(
        [at(0, 0), at(0, 6000), at(6000, 6000), at(6000, 0)],
        [slope(25), undefined, slope(25)],
      )
      expect(slabUndersideAt(clockwise, at(3000, 100))).toBeCloseTo(ridge, 6)
      expect(slabUndersideAt(clockwise, at(1000, 100))).toBeCloseTo(PLATE + 1000 * tan(25), 6)
      const west = slabFaceAt(clockwise, at(1000, 100))
      expect(west?.id).toBe('e0')
      expect(west?.downSlope).toEqual(at(-1, 0))
      expect(west?.eaveDirection).toEqual(at(0, 1))
      expect(lineById(slabFaceLines(clockwise), 'e2@o2').kind).toBe('eave')
      expectClosed(slabMesh(clockwise))
    }
  })
})

describe('shed, hip and two pitches (RF03)', () => {
  it('shed: one plane from the low edge', () => {
    const shed = roof(rectangle(0, 0, 6000, 6000), [slope(10)])
    expect(slabUndersideAt(shed, at(100, 0))).toBeCloseTo(PLATE, 6)
    expect(slabUndersideAt(shed, at(5000, 3000))).toBeCloseTo(PLATE + 3000 * tan(10), 6)
    expect(slabUndersideAt(shed, at(5000, 6000))).toBeCloseTo(PLATE + 6000 * tan(10), 6)
    expect(slabFaces(shed).map((face) => [face.id, face.areaMm2])).toEqual([['e0', 36e6]])
    expect(
      slabFaceLines(shed)
        .map((line) => `${line.kind} ${line.id}`)
        .sort(),
    ).toEqual(['eave e0@o0', 'gable e0@o1', 'gable e0@o2', 'gable e0@o3'])
    const mesh = slabMesh(shed)
    expectClosed(mesh)
    expect(mesh.indices.length / 3).toBe(12)
    expectRatio(volume(mesh), (36e6 * 200) / cos(10))
  })

  it('hip: equal pitches give hips at 45° in plan and a ridge between them', () => {
    const hip = roof(rectangle(0, 0, 8000, 6000), [slope(30), slope(30), slope(30), slope(30)])
    const ridge = PLATE + 3000 * tan(30)
    expect(slabUndersideAt(hip, at(4000, 3000))).toBeCloseTo(ridge, 6)
    expect(slabUndersideAt(hip, at(4000, 1500))).toBeCloseTo(PLATE + 1500 * tan(30), 6)
    expect(slabUndersideAt(hip, at(1000, 1000))).toBeCloseTo(PLATE + 1000 * tan(30), 6)
    expect(slabUndersideAt(hip, at(7500, 3000))).toBeCloseTo(PLATE + 500 * tan(30), 6)
    expect(slabFaceAt(hip, at(7000, 3000))?.id).toBe('e1')
    const faces = slabFaces(hip)
    expect(faces.map((face) => face.id)).toEqual(['e0', 'e1', 'e2', 'e3'])
    expect(faces[0].areaMm2).toBeCloseTo(15e6, 3)
    expect(faces[1].areaMm2).toBeCloseTo(9e6, 3)
    expect(faces.reduce((sum, face) => sum + face.areaMm2, 0)).toBeCloseTo(48e6, 3)
    expect(faces[1].polygon).toHaveLength(3)
    const lines = slabFaceLines(hip)
    expect(lines.filter((line) => line.kind === 'hip').map((line) => line.id)).toEqual([
      'e0|e1',
      'e0|e3',
      'e1|e2',
      'e2|e3',
    ])
    expect(lines.filter((line) => line.kind === 'eave')).toHaveLength(4)
    expect(lines.filter((line) => line.kind === 'gable')).toHaveLength(0)
    const [inner, corner] = ends(lineById(lines, 'e0|e1'))
    expectPoint(inner, [5000, 3000, ridge])
    expectPoint(corner, [8000, 0, PLATE])
    const top = ends(lineById(lines, 'e0|e2'))
    expect(lineById(lines, 'e0|e2').kind).toBe('ridge')
    expectPoint(top[0], [3000, 3000, ridge])
    expectPoint(top[1], [5000, 3000, ridge])
    const mesh = slabMesh(hip)
    expectClosed(mesh)
    // Both surfaces have the same faces, so the solid is the plan area times the vertical thickness.
    expectRatio(volume(mesh), (48e6 * 200) / cos(30))
  })

  it('two pitches: the ridge lies where the planes meet, and differs between the surfaces', () => {
    const mixed = roof(rectangle(0, 0, 6000, 6000), [slope(30), undefined, slope(45)])
    const meet = 6000 / (1 + tan(30))
    expect(slabUndersideAt(mixed, at(3000, meet))).toBeCloseTo(PLATE + meet * tan(30), 6)
    expect(slabUndersideAt(mixed, at(3000, meet))).toBeCloseTo(PLATE + (6000 - meet), 6)
    expect(slabUndersideAt(mixed, at(3000, 5000))).toBeCloseTo(PLATE + 1000, 6)
    expect(slabTopAt(mixed, at(3000, 1000))).toBeCloseTo(PLATE + 1000 * tan(30) + 200 / cos(30), 6)
    expect(slabTopAt(mixed, at(3000, 5500))).toBeCloseTo(PLATE + 500 + 200 / cos(45), 6)
    const lower = ends(lineById(slabFaceLines(mixed), 'e0|e2'))
    expectPoint(lower[0], [0, meet, PLATE + meet * tan(30)])
    // y·tan30 + t/cos30 = (6000 − y) + t/cos45
    const upperMeet = (6000 + 200 / cos(45) - 200 / cos(30)) / (1 + tan(30))
    const upper = ends(lineById(slabFaceLines(mixed, 'top'), 'e0|e2'))
    expectPoint(upper[0], [0, upperMeet, PLATE + upperMeet * tan(30) + 200 / cos(30)])
    const mesh = slabMesh(mixed)
    expectClosed(mesh)
    // Cross-section: the area under the top profile less the area under the underside profile.
    const under = (meet * meet * tan(30)) / 2 + (6000 - meet) ** 2 / 2
    const over =
      (upperMeet * upperMeet * tan(30)) / 2 +
      (upperMeet * 200) / cos(30) +
      (6000 - upperMeet) ** 2 / 2 +
      ((6000 - upperMeet) * 200) / cos(45)
    expectRatio(volume(mesh), 6000 * (over - under))
  })
})

describe('edge offset (RF22)', () => {
  it('raises a shed by the offset of its defining edge', () => {
    const shed = roof(rectangle(0, 0, 6000, 6000), [slope(10, { offsetMm: 600 })])
    expect(slabUndersideAt(shed, at(100, 0))).toBeCloseTo(PLATE + 600, 6)
    expect(slabUndersideAt(shed, at(100, 4000))).toBeCloseTo(PLATE + 600 + 4000 * tan(10), 6)
  })

  it('moves the ridge of a gable off centre', () => {
    const input = roof(rectangle(0, 0, 6000, 6000), [
      slope(25),
      undefined,
      slope(25, { offsetMm: 600 }),
    ])
    const meet = 3000 + 300 / tan(25)
    expect(slabUndersideAt(input, at(10, 6000))).toBeCloseTo(PLATE + 600, 6)
    expect(slabUndersideAt(input, at(10, 0))).toBeCloseTo(PLATE, 6)
    expect(slabUndersideAt(input, at(10, 5000))).toBeCloseTo(PLATE + 600 + 1000 * tan(25), 6)
    const [from, to] = ends(lineById(slabFaceLines(input), 'e0|e2'))
    expectPoint(from, [0, meet, PLATE + meet * tan(25)])
    expectPoint(to, [6000, meet, PLATE + meet * tan(25)])
    expect(slabFaces(input).map((face) => face.areaMm2 / 6000)).toEqual([
      expect.closeTo(meet, 6),
      expect.closeTo(6000 - meet, 6),
    ])
  })
})

describe('flat above (RF23)', () => {
  const input = gable(25, { flatAboveMm: 1000 })
  const edge = 1000 / tan(25)

  it('reads the slopes below the height and one flat strip above it', () => {
    expect(slabUndersideAt(input, at(3000, 1000))).toBeCloseTo(PLATE + 1000 * tan(25), 6)
    expect(slabUndersideAt(input, at(3000, edge))).toBeCloseTo(PLATE + 1000, 6)
    expect(slabUndersideAt(input, at(3000, 3000))).toBeCloseTo(PLATE + 1000, 6)
    expect(slabUndersideAt(input, at(3000, 3400))).toBeCloseTo(PLATE + 1000, 6)
    expect(slabTopAt(input, at(3000, 3000))).toBeCloseTo(PLATE + 1200, 6)
    const strip = slabFaceAt(input, at(3000, 3000))
    expect(strip?.id).toBe('flat')
    expect(strip?.edge).toBe('flat')
    expect(strip?.eaveDirection).toBeNull()
    expect(strip?.areaMm2).toBeCloseTo(6000 * (6000 - 2 * edge), 3)
  })

  it('has no ridge: the sloped faces end on the strip', () => {
    const lines = slabFaceLines(input)
    expect(lines.filter((line) => line.kind === 'ridge')).toEqual([])
    const [from, to] = ends(lineById(lines, 'e0|flat'))
    expect(lineById(lines, 'e0|flat').kind).toBe('flat-edge')
    expectPoint(from, [0, edge, PLATE + 1000])
    expectPoint(to, [6000, edge, PLATE + 1000])
    expect(lineById(lines, 'flat@o1').kind).toBe('flat-edge')
    expect(slabFaces(input).reduce((sum, face) => sum + face.areaMm2, 0)).toBeCloseTo(36e6, 3)
    expectClosed(slabMesh(input))
  })

  it('leaves no flat face when the planes meet below it', () => {
    const high = gable(25, { flatAboveMm: 5000 })
    expect(slabFaces(high).map((face) => face.id)).toEqual(['e0', 'e2'])
    expect(slabUndersideAt(high, at(3000, 3000))).toBeCloseTo(PLATE + 3000 * tan(25), 6)
  })
})

describe('overhang', () => {
  it('extends an eave outward on its own plane and the gable end with it', () => {
    const input = roof(rectangle(0, 0, 6000, 6000), [
      slope(25, { overhangMm: 500 }),
      undefined,
      slope(25, { overhangMm: 500 }),
    ])
    expect(slabUndersideAt(input, at(3000, -500))).toBeCloseTo(PLATE - 500 * tan(25), 6)
    expect(slabUndersideAt(input, at(3000, 0))).toBeCloseTo(PLATE, 6)
    expect(slabCovers(input, at(0, -400))).toBe(true)
    expect(slabCovers(input, at(3000, -501))).toBe(false)
    expect(slabCovers(input, at(-1, 3000))).toBe(false)
    const eave = lineById(slabFaceLines(input), 'e0@o0')
    expect(eave.kind).toBe('eave')
    expectPoint(ends(eave)[0], [0, -500, PLATE - 500 * tan(25)])
    expectPoint(ends(eave)[1], [6000, -500, PLATE - 500 * tan(25)])
    expect(slabFaces(input).map((face) => face.areaMm2)).toEqual([
      expect.closeTo(21e6, 3),
      expect.closeTo(21e6, 3),
    ])
    expectClosed(slabMesh(input))
  })

  it('meets at a corner where the hip continues', () => {
    const over = slope(30, { overhangMm: 500 })
    const input = roof(rectangle(0, 0, 6000, 6000), [over, over, over, over])
    expect(slabCovers(input, at(-500, -500))).toBe(true)
    expect(slabUndersideAt(input, at(-500, -500))).toBeCloseTo(PLATE - 500 * tan(30), 6)
    const [corner, peak] = ends(lineById(slabFaceLines(input), 'e0|e3'))
    expectPoint(corner, [-500, -500, PLATE - 500 * tan(30)])
    expectPoint(peak, [3000, 3000, PLATE + 3000 * tan(30)])
    expect(slabFaces(input).reduce((sum, face) => sum + face.areaMm2, 0)).toBeCloseTo(49e6, 3)
  })

  it('moves gable ends out with their rakes and the ridge, each by its own overhang', () => {
    const eave = slope(25, { overhangMm: 400 })
    const ridgeZ = PLATE + 3000 * tan(25)
    for (const [east, west] of [
      [300, 300],
      [700, 0],
    ])
      for (const rafterCut of ['plumb', 'two-cut-plumb'] as const) {
        const key = `${east}/${west} ${rafterCut}`
        const input = roof(
          rectangle(0, 0, 6000, 6000),
          [eave, { overhangMm: east }, eave, { overhangMm: west }],
          { rafterCut, fasciaDepthMm: 150 },
        )
        expect(slabSurfaceProblem(input), key).toBeNull()
        const lines = slabFaceLines(input)
        const [from, to] = ends(lineById(lines, 'e0|e2'))
        expectPoint(from, [-west, 3000, ridgeZ])
        expectPoint(to, [6000 + east, 3000, ridgeZ])
        const rake = lineById(lines, 'e0@o1')
        expect(rake.kind, key).toBe('gable')
        expect(rake.cutFace, key).toBeUndefined()
        expectPoint(ends(rake)[0], [6000 + east, -400, PLATE - 400 * tan(25)])
        expectPoint(ends(rake)[1], [6000 + east, 3000, ridgeZ])
        // The eaves run on to the moved rakes, their cut faces with them.
        const cut = lineById(lines, 'e0@o0').cutFace!
        expect(ends(cut.top).map((p) => p[0])).toEqual([
          expect.closeTo(-west, 6),
          expect.closeTo(6000 + east, 6),
        ])
        const mesh = slabMesh(input)
        expectClosed(mesh)
        if (rafterCut === 'plumb')
          expectRatio(volume(mesh), ((6000 + east + west) * 6800 * 200) / cos(25))
      }
  })

  it("carries a shed's plane on over its high edge, in either winding", () => {
    const outer = rectangle(0, 0, 6000, 4000)
    for (const input of [
      roof(outer, [slope(10), undefined, { overhangMm: 500 }]),
      roof([...outer].reverse(), [{ overhangMm: 500 }, undefined, slope(10)]),
    ]) {
      expect(slabHeightRange(input)!.underside.maxMm).toBeCloseTo(PLATE + 4500 * tan(10), 6)
      expect(slabCovers(input, at(3000, 4499))).toBe(true)
      expect(slabCovers(input, at(3000, -1))).toBe(false)
    }
  })

  it('grows a flat roof level, keeps holes, and is ignored with a slope arrow', () => {
    const outer = rectangle(0, 0, 6000, 4000)
    const over = { overhangMm: 500 }
    const area = (input: SlabSurfaceInput) =>
      slabFaces(input).reduce((sum, face) => sum + face.areaMm2, 0)
    const flat = roof(outer, [over, over, over, over], {
      holes: [rectangle(1000, 1000, 2000, 2000)],
    })
    expect(area(flat)).toBeCloseTo(7000 * 5000 - 1e6, 3)
    expect(slabUndersideAt(flat, at(-499, -499))).toBeCloseTo(PLATE, 6)
    expectClosed(slabMesh(flat))
    const arrow = roof(outer, [over, over], { plane: { a: 0.1, b: 0, c: PLATE } })
    expect(area(arrow)).toBeCloseTo(6000 * 4000, 3)
  })

  it('leaves out a short edge its neighbours close over', () => {
    const chamfered = [at(0, 0), at(5900, 0), at(6000, 100), at(6000, 6000), at(0, 6000)]
    const input = roof(chamfered, [slope(25), { overhangMm: 300 }, undefined, slope(25)])
    expect(slabFaces(input).reduce((sum, face) => sum + face.areaMm2, 0)).toBeCloseTo(36e6, 3)
    expectClosed(slabMesh(input))
  })
})

describe('a sloped floor on an L-shaped loop with a hole (RF17)', () => {
  const outline = [
    at(0, 0),
    at(6000, 0),
    at(6000, 3000),
    at(3000, 3000),
    at(3000, 6000),
    at(0, 6000),
  ]
  const hole = rectangle(1000, 1000, 2000, 2000)
  const fall = Math.atan(0.02)
  const floor: SlabSurfaceInput = {
    outer: outline,
    holes: [hole],
    edges: [{ slopeRadians: fall }],
    referenceMm: 0,
    thicknessMm: 150,
    layers: 'below',
  }
  const vertical = 150 / Math.cos(fall)

  it('reads one plane at three points and nothing in the hole or the notch', () => {
    expect(slabSurfaceProblem(floor)).toBeNull()
    expect(slabTopAt(floor, at(5000, 2000))).toBeCloseTo(40, 6)
    expect(slabTopAt(floor, at(1000, 5000))).toBeCloseTo(100, 6)
    expect(slabTopAt(floor, at(2500, 500))).toBeCloseTo(10, 6)
    expect(slabReferenceAt(floor, at(2500, 500))).toBeCloseTo(10, 6)
    expect(slabUndersideAt(floor, at(2500, 500))).toBeCloseTo(10 - vertical, 6)
    expect(slabTopAt(floor, at(1500, 1500))).toBeNull()
    expect(slabTopAt(floor, at(5000, 5000))).toBeNull()
    expect(slabTopAt(floor, at(1000, 1500))).toBeCloseTo(30, 6)
  })

  it('refuses a second slope-defining edge', () => {
    const second = { ...floor, edges: [{ slopeRadians: fall }, { slopeRadians: fall }] }
    // A floor keeps the rule (ICR10): neither a hole nor an inside corner.
    expect(slabSurfaceProblem(second)).toMatch(/convex/)
    expect(slabSurfaceProblem({ ...second, holes: [] })).toMatch(/convex/)
  })

  it('has one face with the hole, and the range of the plane', () => {
    const [face, ...rest] = slabFaces(floor)
    expect(rest).toEqual([])
    expect(face.areaMm2).toBe(26e6)
    expect(face.regions[0].holes).toHaveLength(1)
    expect(slabHeightRange(floor)).toEqual({
      top: { minMm: 0, maxMm: expect.closeTo(120, 6) },
      underside: { minMm: expect.closeTo(-vertical, 6), maxMm: expect.closeTo(120 - vertical, 6) },
    })
    expect(slabRangeOver(floor, 'top', rectangle(500, 500, 2500, 2500))).toEqual({
      minMm: expect.closeTo(10, 6),
      maxMm: expect.closeTo(50, 6),
    })
    expect(slabRangeOver(floor, 'top', rectangle(1200, 1200, 1800, 1800))).toBeNull()
  })

  it('names the boundary lines of the outline and the hole', () => {
    const lines = slabFaceLines(floor)
    expect(lines.map((line) => `${line.kind} ${line.id}`).sort()).toEqual([
      'eave e0@o0',
      'gable e0@h0.0',
      'gable e0@h0.1',
      'gable e0@h0.2',
      'gable e0@h0.3',
      'gable e0@o1',
      'gable e0@o2',
      'gable e0@o3',
      'gable e0@o4',
      'gable e0@o5',
    ])
    const [from, to] = ends(lineById(lines, 'e0@o4'))
    expectPoint(from, [0, 6000, 120])
    expectPoint(to, [3000, 6000, 120])
  })

  it('splits a line across the hole into two runs', () => {
    const runs = slabProfileAlong(floor, at(500, 1500), at(2500, 1500), 'top')
    expect(runs.map((run) => run.map((point) => point.stationMm))).toEqual([
      [0, 500],
      [1500, 2000],
    ])
    const contour = slabContour(floor, 'top', 30)
    expect(contour.map(ends).map(([from, to]) => [from[0], to[0]])).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(1000, 6)],
      [expect.closeTo(2000, 6), expect.closeTo(6000, 6)],
    ])
  })

  it('builds a closed mesh around the hole with the analytic volume', () => {
    const mesh = slabMesh(floor)
    expectClosed(mesh)
    expectRatio(volume(mesh), 26e6 * vertical)
  })

  it('splits a concave single slope at the flat-above line', () => {
    const input = roof(outline, [slope(10)], { holes: [hole], flatAboveMm: 4000 * tan(10) })
    const faces = slabFaces(input)
    expect(faces.map((face) => face.id)).toEqual(['e0', 'flat'])
    expect(faces[0].areaMm2).toBeCloseTo(18e6 + 3e6 - 1e6, 3)
    expect(faces[1].areaMm2).toBeCloseTo(6e6, 3)
    expect(slabUndersideAt(input, at(1000, 5000))).toBeCloseTo(PLATE + 4000 * tan(10), 6)
    const [from, to] = ends(lineById(slabFaceLines(input), 'e0|flat'))
    expectPoint(from, [0, 4000, PLATE + 4000 * tan(10)])
    expectPoint(to, [3000, 4000, PLATE + 4000 * tan(10)])
    expectClosed(slabMesh(input))
  })
})

describe('flat slab', () => {
  const floor: SlabSurfaceInput = {
    outer: rectangle(0, 0, 4000, 3000),
    referenceMm: 100,
    thicknessMm: 250,
    layers: 'below',
  }

  it('is flat at the reference with the thickness below', () => {
    expect(slabTopAt(floor, at(10, 10))).toBe(100)
    expect(slabUndersideAt(floor, at(10, 10))).toBe(-150)
    expect(slabFaces(floor).map((face) => [face.id, face.slopeRadians, face.areaMm2])).toEqual([
      ['flat', 0, 12e6],
    ])
    expect(slabFaceLines(floor).map((line) => line.kind)).toEqual([
      'flat-edge',
      'flat-edge',
      'flat-edge',
      'flat-edge',
    ])
    const mesh = slabMesh(floor)
    expectClosed(mesh)
    expect(mesh.indices.length / 3).toBe(12)
    expectRatio(volume(mesh), 12e6 * 250)
    expect(slabContour(floor, 'top', 100)).toEqual([])
  })
})

describe('two overlapping gables on an L (RF04)', () => {
  // Main roof with its ridge along x at y = 3000; a narrower cross gable with its ridge along y at x = 5000.
  const main = roof(rectangle(0, 0, 9000, 6000), [slope(30), undefined, slope(30)])
  const wing = roof(rectangle(3000, -3000, 7000, 3000), [
    undefined,
    slope(30),
    undefined,
    slope(30),
  ])
  const both = [main, wing]

  it('reads the higher underside in the overlap', () => {
    expect(joinedSurfaceAt(both, 'underside', at(5000, 500))).toBeCloseTo(PLATE + 2000 * tan(30), 6)
    expect(joinedFaceAt(both, 'underside', at(5000.5, 500))).toMatchObject({
      index: 1,
      face: { id: 'e1' },
    })
    expect(joinedSurfaceAt(both, 'underside', at(3500, 2500))).toBeCloseTo(
      PLATE + 2500 * tan(30),
      6,
    )
    expect(joinedFaceAt(both, 'underside', at(3500, 2500))).toMatchObject({
      index: 0,
      face: { id: 'e0' },
    })
    expect(joinedSurfaceAt(both, 'underside', at(1000, 1000))).toBeCloseTo(
      PLATE + 1000 * tan(30),
      6,
    )
    expect(joinedSurfaceAt(both, 'underside', at(4000, -2000))).toBeCloseTo(
      PLATE + 1000 * tan(30),
      6,
    )
    expect(joinedSurfaceAt(both, 'top', at(4000, -2000))).toBeCloseTo(
      PLATE + 1000 * tan(30) + 200 / cos(30),
      6,
    )
    expect(joinedSurfaceAt(both, 'underside', at(1000, -1000))).toBeNull()
    expect(joinedFaceAt(both, 'underside', at(1000, -1000))).toBeNull()
  })

  it('has a valley on each side of the cross gable', () => {
    const valleys = joinedValleyLines(both, 'underside')
    expect(valleys.map((line) => line.id).sort()).toEqual(['0.e0|1.e1', '0.e0|1.e3'])
    const west = valleys.find((line) => line.id === '0.e0|1.e3')
    const east = valleys.find((line) => line.id === '0.e0|1.e1')
    if (!west || !east) throw new Error('missing valley')
    expectPoint(ends(west)[0], [3000, 0, PLATE])
    expectPoint(ends(west)[1], [5000, 2000, PLATE + 2000 * tan(30)])
    expectPoint(ends(east)[0], [5000, 2000, PLATE + 2000 * tan(30)])
    expectPoint(ends(east)[1], [7000, 0, PLATE])
    expect(west.kind).toBe('valley')
    expect(west.slabs).toEqual([0, 1])
  })
})

describe('meshes of mixed cases stay closed', () => {
  const lShape = [
    at(0, 0),
    at(3000, 0),
    at(6000, 0),
    at(6000, 3000),
    at(3000, 3000),
    at(3000, 6000),
    at(0, 6000),
  ]
  const cases: [string, SlabSurfaceInput][] = [
    [
      'hip with four pitches, overhangs, an offset and flat above',
      roof(
        rectangle(0, 0, 8000, 5000),
        [
          slope(20, { overhangMm: 300 }),
          slope(35, { overhangMm: 600 }),
          slope(28, { offsetMm: 250 }),
          slope(40, { overhangMm: 450 }),
        ],
        { flatAboveMm: 900, thicknessMm: 260 },
      ),
    ],
    [
      'three slope edges on a pentagon given clockwise',
      roof(
        [at(0, 0), at(-500, 3000), at(2500, 5200), at(6000, 3500), at(5000, 0)],
        [slope(22), undefined, slope(31), slope(27, { overhangMm: 400 })],
      ),
    ],
    [
      'one slope with overhang and flat above on an L with a collinear corner and two holes',
      roof(lShape, [slope(15, { overhangMm: 400 })], {
        holes: [rectangle(1000, 1000, 2000, 2000).reverse(), rectangle(4000, 500, 5000, 2500)],
        flatAboveMm: 500,
      }),
    ],
  ]
  it('%s', () => {
    for (const [_, input] of cases) {
      expect(slabSurfaceProblem(input)).toBeNull()
      const mesh = slabMesh(input)
      expectClosed(mesh)
      const above = slabVolumeBelow(input, 'top', 0),
        below = slabVolumeBelow(input, 'underside', 0)
      expectClosed(above)
      expectClosed(below)
      expect(volume(mesh)).toBeGreaterThan(0)
      expectRatio(volume(mesh), volume(above) - volume(below))
      // One millimetre more depth under a surface adds the plan area of the footprint.
      const planArea = volume(slabVolumeBelow(input, 'top', -1)) - volume(above)
      for (const surface of ['top', 'underside'] as const) {
        const faces = slabFaces(input, surface)
        expect(faces.reduce((sum, face) => sum + face.areaMm2, 0) / planArea).toBeCloseTo(1, 6)
      }
    }
  })
})

describe('weldCells spatial-grid parity (HMD-5)', () => {
  /** Independent O(edges × points) reference matching weldCells' exact edge-insertion contract. */
  function referenceInsertVertices(
    points: readonly Point2[],
    rings: readonly number[][],
  ): number[][] {
    return rings.map((inputRing) => {
      const ring: number[] = []
      for (let index = 0; index < inputRing.length; index += 1) {
        const u = inputRing[index],
          v = inputRing[(index + 1) % inputRing.length],
          p = points[u],
          q = points[v]
        ring.push(u)
        const len = distance(p, q)
        const minX = Math.min(p.x, q.x) - EPS,
          maxX = Math.max(p.x, q.x) + EPS,
          minY = Math.min(p.y, q.y) - EPS,
          maxY = Math.max(p.y, q.y) + EPS
        const between: { id: number; station: number }[] = []
        for (let id = 0; id < points.length; id += 1) {
          const w = points[id]
          if (id === u || id === v || w.x < minX || w.x > maxX || w.y < minY || w.y > maxY) continue
          if (Math.abs(cross(sub(q, p), sub(w, p))) > EPS * len) continue
          const station = dot(sub(w, p), sub(q, p)) / len
          if (station > EPS && station < len - EPS) between.push({ id, station })
        }
        between.sort((s, t) => s.station - t.station)
        for (const entry of between) ring.push(entry.id)
      }
      return ring
    })
  }

  it('matches linear scan bit-for-bit on dense multi-cell grids with diagonal and EPS-boundary T-junctions', () => {
    const footprint = rectangle(0, 0, 12000, 12000)
    const cells: { plane: number; polygon: Point2[] }[] = []
    // Coarse diagonal triangles spanning the full slab (their edges cross dozens of fine vertices).
    cells.push({ plane: 0, polygon: [at(0, 0), at(12000, 0), at(12000, 12000)] })
    cells.push({ plane: 1, polygon: [at(0, 0), at(12000, 12000), at(0, 12000)] })
    // Fine subdivided sub-cells along the diagonal and edges (> 60 points, exercising the spatial grid).
    for (let i = 0; i < 12; i += 1) {
      const a = i * 1000,
        b = (i + 1) * 1000
      // Points sitting directly on the main diagonal (x = y) plus EPS/2 perturbation on alternate steps.
      const offset = i % 2 === 0 ? EPS * 0.4 : 0
      cells.push({
        plane: 0,
        polygon: [at(a + offset, a), at(b, a), at(b, b)],
      })
      // Point strictly outside EPS (2 * EPS off the bottom edge y = 0) must not split y = 0.
      cells.push({
        plane: 1,
        polygon: [at(a + 200, EPS * 3), at(a + 800, EPS * 3), at(a + 500, 400)],
      })
    }
    const planes: Parameters<typeof weldCells>[2] = [
      {
        id: 'e0',
        edge: 0,
        a: 0,
        b: 0,
        c: 0,
        slopeRadians: 0,
        downSlope: null,
        eaveDirection: null,
      },
      {
        id: 'e1',
        edge: 1,
        a: 0.1,
        b: -0.05,
        c: 100,
        slopeRadians: 0.1,
        downSlope: null,
        eaveDirection: null,
      },
    ]
    const prepared = { footprint, holes: [] as Point2[][] } as Parameters<typeof weldCells>[0]
    const partition = weldCells(prepared, cells, planes)
    expect(partition.points.length).toBeGreaterThan(40)

    // Re-run reference insertion on the already-conforming rings: must be an exact fixed point,
    // AND re-run on the raw un-split corner rings of the two large diagonal triangles to prove
    // every T-junction vertex (including EPS/2 perturbed ones, excluding 3*EPS ones) was inserted.
    const expectedFromCoarse = referenceInsertVertices(partition.points, [
      [0, 1, 2],
      [0, 2, 3],
    ])
    expect(partition.cells[0].ring).toEqual(expectedFromCoarse[0])
    expect(partition.cells[1].ring).toEqual(expectedFromCoarse[1])
    // Main diagonal edge (0 -> 2) received all intermediate diagonal vertices.
    expect(partition.cells[0].ring.length).toBeGreaterThan(10)
    // Conforming invariant: reference pass over every output cell produces identical rings.
    expect(
      referenceInsertVertices(
        partition.points,
        partition.cells.map((cell) => cell.ring),
      ),
    ).toEqual(partition.cells.map((cell) => cell.ring))
  })

  it('handles high-aspect-ratio corridor slabs with multiple holes and sloped faces', () => {
    const outer = rectangle(-50000, -1000, 50000, 1000)
    const holes: Point2[][] = []
    for (let i = 0; i < 14; i += 1) {
      const x = -45000 + i * 7000
      holes.push(rectangle(x, -400, x + 2000, 400).reverse())
    }
    const input = roof(outer, [slope(15), undefined, undefined, undefined], {
      holes,
      flatAboveMm: 350,
      thicknessMm: 220,
    })
    expect(slabSurfaceProblem(input)).toBeNull()
    const mesh = slabMesh(input)
    expectClosed(mesh)
    expect(volume(mesh)).toBeGreaterThan(0)
  })
})

describe('slab-surface-rafter-cut', () => {
  // Rafter cuts at a roof's eaves. A gable roof over 10 m × 6 m: edges 0 (y = 0) and 2 (y = 6000)
  // slope at 30° with a 600 mm overhang, edges 1 and 3 are gable ends at x = 10000 and x = 0. A
  // section square to eave 0 is the plane x = const, `d` = y + 600 inward of it.
  const SLOPE = Math.PI / 6
  const THICKNESS = 250
  const OVERHANG = 600
  const tan = Math.tan(SLOPE),
    sin = Math.sin(SLOPE),
    cos = Math.cos(SLOPE)
  const UNDER_AT_EAVE = 2700 - OVERHANG * tan
  const TOP_AT_EAVE = UNDER_AT_EAVE + THICKNESS / cos

  const gable = (extra: Partial<SlabSurfaceInput> = {}): SlabSurfaceInput => ({
    outer: [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
      { x: 10000, y: 6000 },
      { x: 0, y: 6000 },
    ],
    edges: [
      { slopeRadians: SLOPE, overhangMm: OVERHANG },
      undefined,
      { slopeRadians: SLOPE, overhangMm: OVERHANG },
    ],
    referenceMm: 2700,
    thicknessMm: THICKNESS,
    layers: 'above',
    ...extra,
  })

  /** Every directed edge is matched by its reverse: the mesh is closed and consistently turned. */
  function expectClosed(mesh: SlabMesh): void {
    const edges = new Map<string, number>()
    for (let t = 0; t < mesh.indices.length; t += 3)
      for (let k = 0; k < 3; k += 1) {
        const u = mesh.indices[t + k],
          v = mesh.indices[t + ((k + 1) % 3)]
        edges.set(`${u}:${v}`, (edges.get(`${u}:${v}`) ?? 0) + 1)
      }
    for (const [key, count] of edges) {
      const [u, v] = key.split(':')
      expect(edges.get(`${v}:${u}`), key).toBe(count)
    }
  }

  /** The mesh's vertices on the gable end x = 0 near eave 0, as [d, z]. */
  function eaveSection(mesh: SlabMesh): [number, number][] {
    const points: [number, number][] = []
    for (let i = 0; i < mesh.positions.length; i += 3)
      if (Math.abs(mesh.positions[i]) < 1e-6 && mesh.positions[i + 1] < -OVERHANG + 400)
        points.push([mesh.positions[i + 1] + OVERHANG, mesh.positions[i + 2]])
    return points
  }

  const hasPoint = (points: [number, number][], d: number, z: number): boolean =>
    points.some(([pd, pz]) => Math.abs(pd - d) < 1e-6 && Math.abs(pz - z) < 1e-6)

  /** Area of a polygon of [d, z] points (shoelace). */
  const area = (points: [number, number][]): number =>
    Math.abs(
      points.reduce((sum, [x, y], i) => {
        const [u, v] = points[(i + 1) % points.length]
        return sum + x * v - u * y
      }, 0) / 2,
    )

  const LENGTH = 10000

  describe('rafter cut', () => {
    it('draws a roof without a cut, a plumb cut and a two-cut without depth exactly as before (+8 cases)', () => {
      // draws a roof without a cut, a plumb cut and a two-cut without depth exactly as before
      {
        const before = slabMesh(gable())
        expect(slabMesh(gable({ rafterCut: 'plumb' }))).toEqual(before)
        expect(slabMesh(gable({ rafterCut: 'plumb', fasciaDepthMm: 100 }))).toEqual(before)
        expect(slabMesh(gable({ rafterCut: 'two-cut-plumb' }))).toEqual(before)
        expect(slabVolumeBelow(gable({ rafterCut: 'plumb' }), 'underside', 0)).toEqual(
          slabVolumeBelow(gable(), 'underside', 0),
        )
      }
      // cuts Two cut - plumb: a vertical fascia face, then a level soffit back to the underside
      {
        const depth = 200
        const mesh = slabMesh(gable({ rafterCut: 'two-cut-plumb', fasciaDepthMm: depth }))
        expectClosed(mesh)
        const soffit = TOP_AT_EAVE - depth,
          soffitEnd = (soffit - UNDER_AT_EAVE) / tan
        const section = eaveSection(mesh)
        expect(hasPoint(section, 0, TOP_AT_EAVE)).toBe(true)
        expect(hasPoint(section, 0, soffit)).toBe(true)
        expect(hasPoint(section, soffitEnd, soffit)).toBe(true)
        // The plumb cut's lower corner is gone.
        expect(hasPoint(section, 0, UNDER_AT_EAVE)).toBe(false)
        // The soffit is level: a downward triangle at the soffit's height.
        expect(downwardAt(mesh, soffit)).toBe(true)
        const notch = area([
          [0, soffit],
          [soffitEnd, soffit],
          [0, UNDER_AT_EAVE],
        ])
        expect(closedMeshVolumeMm3(mesh)).toBeCloseTo(
          closedMeshVolumeMm3(slabMesh(gable())) - 2 * notch * LENGTH,
          -2,
        )
      }
      // cuts Two cut - square: a face square to the roof, measured along it, then the soffit
      {
        const depth = 200
        const mesh = slabMesh(gable({ rafterCut: 'two-cut-square', fasciaDepthMm: depth }))
        expectClosed(mesh)
        const corner: [number, number] = [depth * sin, TOP_AT_EAVE - depth * cos]
        const soffitEnd = (corner[1] - UNDER_AT_EAVE) / tan
        const section = eaveSection(mesh)
        expect(hasPoint(section, 0, TOP_AT_EAVE)).toBe(true)
        expect(hasPoint(section, ...corner)).toBe(true)
        expect(hasPoint(section, soffitEnd, corner[1])).toBe(true)
        // No side face at the outline: the cut starts at the top's edge.
        expect(section.filter(([d]) => Math.abs(d) < 1e-6)).toHaveLength(1)
        // The face is square to the roof and `depth` long.
        const face = [corner[0], corner[1] - TOP_AT_EAVE]
        expect(face[0] * cos + face[1] * sin).toBeCloseTo(0, 9)
        expect(Math.hypot(face[0], face[1])).toBeCloseTo(depth, 9)
        expect(downwardAt(mesh, corner[1])).toBe(true)
        const notch = area([[0, TOP_AT_EAVE], corner, [soffitEnd, corner[1]], [0, UNDER_AT_EAVE]])
        expect(closedMeshVolumeMm3(mesh)).toBeCloseTo(
          closedMeshVolumeMm3(slabMesh(gable())) - 2 * notch * LENGTH,
          -2,
        )
      }
      // closes a hip roof whose eaves meet at the corners
      {
        const edge = { slopeRadians: SLOPE, overhangMm: OVERHANG }
        const hip = (extra: Partial<SlabSurfaceInput> = {}) =>
          gable({
            edges: [edge, { ...edge, slopeRadians: SLOPE / 2 }, edge, edge],
            ...extra,
          })
        const whole = closedMeshVolumeMm3(slabMesh(hip()))
        for (const rafterCut of ['two-cut-plumb', 'two-cut-square'] as const) {
          const mesh = slabMesh(hip({ rafterCut, fasciaDepthMm: 150 }))
          expectClosed(mesh)
          expect(closedMeshVolumeMm3(mesh)).toBeLessThan(whole)
        }
      }
      // keeps the gable ends vertical
      {
        for (const rafterCut of ['two-cut-plumb', 'two-cut-square'] as const) {
          const mesh = slabMesh(gable({ rafterCut, fasciaDepthMm: 150 }))
          for (let i = 0; i < mesh.positions.length; i += 3) {
            expect(mesh.positions[i]).toBeGreaterThanOrEqual(-1e-9)
            expect(mesh.positions[i]).toBeLessThanOrEqual(LENGTH + 1e-9)
          }
        }
      }
      // clamps a fascia depth larger than the cut face
      {
        expect(slabMesh(gable({ rafterCut: 'two-cut-plumb', fasciaDepthMm: 5000 }))).toEqual(
          slabMesh(gable()),
        )
        expect(slabMesh(gable({ rafterCut: 'two-cut-square', fasciaDepthMm: 5000 }))).toEqual(
          slabMesh(gable({ rafterCut: 'two-cut-square', fasciaDepthMm: THICKNESS })),
        )
        // Absent: the thickness, a square face through the whole roof.
        expect(slabMesh(gable({ rafterCut: 'two-cut-square' }))).toEqual(
          slabMesh(gable({ rafterCut: 'two-cut-square', fasciaDepthMm: THICKNESS })),
        )
      }
      // cuts the join volume under the underside, not the underside the point queries read
      {
        const input = gable({ rafterCut: 'two-cut-plumb', fasciaDepthMm: 200 })
        const between =
          closedMeshVolumeMm3(slabVolumeBelow(input, 'top', 0)) -
          closedMeshVolumeMm3(slabVolumeBelow(input, 'underside', 0))
        expect(between).toBeCloseTo(closedMeshVolumeMm3(slabMesh(input)), -2)
        expect(slabUndersideAt(input, { x: 5000, y: -OVERHANG })).toBeCloseTo(UNDER_AT_EAVE, 6)
      }
      // cuts each layer by the whole roof’s cut (slabLayerInputs)
      {
        for (const cut of [
          { rafterCut: 'two-cut-square', fasciaDepthMm: 200 },
          { rafterCut: 'two-cut-plumb', fasciaDepthMm: 120 },
        ] as const) {
          const whole = gable(cut)
          // Top to bottom: 100 mm over 150 mm; the cut reaches into both.
          let sum = 0
          for (const layer of slabLayerInputs(whole, [100, 150])) {
            const mesh = slabMesh(layer)
            expectClosed(mesh)
            sum += closedMeshVolumeMm3(mesh)
          }
          expect(sum).toBeCloseTo(closedMeshVolumeMm3(slabMesh(whole)), -2)
        }
        // A roof without a cut: the layers carry no cut keys.
        for (const layer of slabLayerInputs(gable(), [100, 150])) {
          expect(layer).not.toHaveProperty('rafterCutAboveMm')
          expect(layer).not.toHaveProperty('rafterCutBelowMm')
        }
      }
      // reports each eave’s cut face in slabFaceLines
      {
        const eave = (input: SlabSurfaceInput) =>
          slabFaceLines(input).find((line) => line.kind === 'eave' && line.edge === 0)!.cutFace!
        const plumb = eave(gable())
        expect(plumb.top.a[2]).toBeCloseTo(TOP_AT_EAVE, 9)
        expect(plumb.bottom.a[2]).toBeCloseTo(UNDER_AT_EAVE, 9)
        expect(plumb.bottom.a[1]).toBeCloseTo(-OVERHANG, 9)

        const twoCut = eave(gable({ rafterCut: 'two-cut-plumb', fasciaDepthMm: 200 }))
        expect(twoCut.top).toEqual(plumb.top)
        expect(twoCut.bottom.a[2]).toBeCloseTo(TOP_AT_EAVE - 200, 9)
        expect(twoCut.bottom.b[1]).toBeCloseTo(-OVERHANG, 9)

        const square = eave(gable({ rafterCut: 'two-cut-square', fasciaDepthMm: 200 }))
        for (const end of ['a', 'b'] as const) {
          expect(square.bottom[end][1]).toBeCloseTo(-OVERHANG + 200 * sin, 9)
          expect(square.bottom[end][2]).toBeCloseTo(TOP_AT_EAVE - 200 * cos, 9)
          expect(square.bottom[end][0]).toBeCloseTo(square.top[end][0], 9)
        }
        // Gable ends have no cut face.
        expect(
          slabFaceLines(gable()).filter((line) => line.kind === 'gable' && line.cutFace),
        ).toHaveLength(0)
      }
    })
  })

  /** Whether some triangle at height `z` faces straight down (a level soffit). */
  function downwardAt(mesh: SlabMesh, z: number): boolean {
    const p = mesh.positions
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [i, j, k] = [0, 1, 2].map((n) => 3 * mesh.indices[t + n])
      if (![i, j, k].every((v) => Math.abs(p[v + 2] - z) < 1e-6)) continue
      const nz = (p[j] - p[i]) * (p[k + 1] - p[i + 1]) - (p[j + 1] - p[i + 1]) * (p[k] - p[i])
      if (nz < -1e-6) return true
    }
    return false
  }

  describe('courtyard holeEdges (RSL10)', () => {
    const outer = rectangle(0, 0, 16000, 12000)
    const hole = rectangle(4000, 3000, 12000, 9000).reverse()
    const courtyard = (layers: 'above' | 'below'): SlabSurfaceInput => ({
      outer,
      holes: [hole],
      edges: [slope(30), slope(30), slope(30), slope(30)],
      holeEdges: [[slope(30), slope(30), slope(30), slope(30)]],
      referenceMm: PLATE,
      thicknessMm: 200,
      layers,
    })

    it('accepts sloped inner loops on roofs and refuses them on floors', () => {
      expect(slabSurfaceProblem(courtyard('above'))).toBeNull()
      expect(slabSurfaceProblem(courtyard('below'))).toBeTruthy()
      const faces = slabFaces(courtyard('above'))
      expect(faces.filter((f) => f.hole === 0).map((f) => f.id)).toEqual([
        'h0.0',
        'h0.1',
        'h0.2',
        'h0.3',
      ])
      const eaves = slabFaceLines(courtyard('above')).filter((l) => l.kind === 'eave')
      expect(eaves).toHaveLength(8)
      expectClosed(slabMesh(courtyard('above')))
    })
  })
})

describe('edges square to the slope', () => {
  const square = { cut: 'square' as const }
  const PITCH = 30
  const outline = rectangle(0, 0, 6000, 4000)
  const inDepth = (mesh: SlabMesh) => {
    // Heights over the underside's own plane, back in the slab's frame: a box when all is square.
    const n = [0, -Math.sin(deg(PITCH)), Math.cos(deg(PITCH))]
    const along = [0, Math.cos(deg(PITCH)), Math.sin(deg(PITCH))]
    const range = (axis: readonly number[]) => {
      const values: number[] = []
      for (let i = 0; i < mesh.positions.length; i += 3)
        values.push(axis.reduce((sum, value, k) => sum + value * mesh.positions[i + k], 0))
      return Math.max(...values) - Math.min(...values)
    }
    return { deep: range(n), long: range(along) }
  }
  /** One plane rising along +y, as a slope arrow's or as its low edge's. */
  const planes: Record<string, (edges: (SlabEdgeInput | undefined)[]) => SlabSurfaceInput> = {
    arrow: (edges) => roof(outline, edges, { plane: { a: 0, b: tan(PITCH), c: PLATE } }),
    eave: ([low, ...rest]) => roof(outline, [slope(PITCH, low), ...rest]),
    floor: (edges) =>
      roof(outline, edges, { plane: { a: 0, b: tan(PITCH), c: PLATE }, layers: 'below' }),
  }
  const sloped = 4000 / cos(PITCH)

  it('makes a sloped plane with square low and high edges a box in its own frame', () => {
    for (const [key, of] of Object.entries(planes)) {
      const input = of([square, square, square, undefined])
      const mesh = slabMesh(input)
      expectClosed(mesh)
      const { deep, long } = inDepth(mesh)
      expect(deep, key).toBeCloseTo(200, 6)
      expect(long, key).toBeCloseTo(sloped, 6)
      expectRatio(closedMeshVolumeMm3(mesh), 6000 * sloped * 200)
      // The edge line is the top one: the surfaces and lines keep the outline.
      expect(slabFootprint(input)).toEqual(slabFootprint(of([])))
      expectRatio(volume(slabMesh(of([]))), 6000 * 4000 * (200 / cos(PITCH)))
    }
  })

  it('cuts one edge alone, over a corner, a step and beside a hole', () => {
    const cases: Record<string, SlabSurfaceInput> = {
      high: planes.arrow([undefined, undefined, square]),
      low: planes.arrow([square]),
      skewed: roof(
        [at(0, 0), at(6000, 0), at(6000, 5000), at(0, 3000)],
        [undefined, undefined, square],
        {
          plane: { a: 0, b: tan(PITCH), c: PLATE },
        },
      ),
      step: roof(
        [at(0, 0), at(6000, 0), at(6000, 4000), at(3000, 4000), at(0, 4000)],
        [undefined, undefined, square],
        { plane: { a: 0, b: tan(PITCH), c: PLATE } },
      ),
      hole: {
        ...planes.arrow([square, undefined, square]),
        holes: [rectangle(1000, 1000, 2000, 2000)],
      },
    }
    const shift = 200 * Math.sin(deg(PITCH))
    for (const [key, input] of Object.entries(cases)) {
      const mesh = slabMesh(input)
      expectClosed(mesh)
      const ys = mesh.positions.filter((_, i) => i % 3 === 1)
      const high = key === 'skewed' ? null : 4000 + (key === 'low' ? 0 : shift)
      if (high !== null) expect(Math.max(...ys), key).toBeCloseTo(high, 6)
    }
  })

  it('cuts every layer by the whole slab and leaves what joins read consistent', () => {
    for (const of of Object.values(planes)) {
      const input = of([square, undefined, square])
      const whole = closedMeshVolumeMm3(slabMesh(input))
      const layers = slabLayerInputs(input, [50, 120, 30]).map((layer) => slabMesh(layer))
      layers.forEach(expectClosed)
      expectRatio(
        layers.reduce((sum, mesh) => sum + closedMeshVolumeMm3(mesh), 0),
        whole,
      )
      const below = (['top', 'underside'] as const).map((side) => slabVolumeBelow(input, side, 0))
      below.forEach(expectClosed)
      expectRatio(volume(below[0]) - volume(below[1]), whole)
    }
  })

  it('gives each square edge its face and the section its solid', () => {
    const input = planes.arrow([square, undefined, square])
    const high = slabFaceLines(input, 'top').find((line) => line.edge === 2)!.cutFace!
    expect(high.top.a[1]).toBeCloseTo(4000, 6)
    expect(high.bottom.a[1]).toBeCloseTo(4000 + 200 * Math.sin(deg(PITCH)), 6)
    expect(high.top.a[2] - high.bottom.a[2]).toBeCloseTo(200 * cos(PITCH), 6)
    expect(slabFaceLines(input).find((line) => line.edge === 1)?.cutFace).toBeUndefined()
    const [ring, ...others] = closedMeshSection(slabMesh(input), at(3000, -500), at(3000, 5000))
    expect(others).toEqual([])
    const area = signedArea(ring.map(({ u, z }) => ({ x: u, y: z })))
    expectRatio(area, sloped * 200)
  })

  it('goes before the rafter cut of the roof, whose other eaves keep theirs', () => {
    const both = gable(PITCH, { rafterCut: 'two-cut-plumb', fasciaDepthMm: 100 })
    const own = { ...both, edges: [slope(PITCH, square), undefined, slope(PITCH)] }
    expectClosed(slabMesh(own))
    const faceOf = (edge: number) =>
      slabFaceLines(own, 'top').find((line) => line.kind === 'eave' && line.edge === edge)!.cutFace!
    expect(faceOf(0).bottom.a[1]).toBeCloseTo(200 * Math.sin(deg(PITCH)), 6)
    expect(faceOf(2).top.a[2] - faceOf(2).bottom.a[2]).toBeCloseTo(100, 6)
    // A square ridge over a two-cut eave: the soffit runs in level under the solid.
    const shed = roof(outline, [slope(PITCH), undefined, square], {
      rafterCut: 'two-cut-plumb',
      fasciaDepthMm: 100,
    })
    const mesh = slabMesh(shed)
    expectClosed(mesh)
    const zs = mesh.positions.filter((_, i) => i % 3 === 2)
    expect(Math.min(...zs)).toBeCloseTo(PLATE + 200 / cos(PITCH) - 100, 6)
    const layers = slabLayerInputs(shed, [80, 120]).map((layer) => slabMesh(layer))
    layers.forEach(expectClosed)
    expectRatio(
      layers.reduce((sum, layer) => sum + closedMeshVolumeMm3(layer), 0),
      closedMeshVolumeMm3(mesh),
    )
  })

  it('changes nothing on a flat slab or a gable end between several slopes', () => {
    const flat = roof(outline, [square, square])
    expect(slabMesh(flat)).toEqual(slabMesh(roof(outline, [])))
    const ends = gable(PITCH, { edges: [slope(PITCH), square, slope(PITCH), square] })
    expect(slabMesh(ends)).toEqual(slabMesh(gable(PITCH)))
  })
})
