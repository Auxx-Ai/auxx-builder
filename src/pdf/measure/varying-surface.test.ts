/**
 * The saved points through the engine (Test cases 1, 2, 4 and 6), pinned on `slabMesh`, so an
 * area's varying field and the builder's slab agree.
 */
import { describe, expect, it } from 'vitest'
import { closedMeshVolumeMm3, type SlabSurfaceInput, slabMesh } from '../../geometry/slab-surface'
import type { PdfMeasureVertex } from '../model/measurement'
import { foldNeededField } from './varying-folds'
import { varyingBottomAreaMm2, varyingIssueText, varyingRead } from './varying-read'
import { isPlanarValues, planeOfValues, varyingAverage, varyingRange } from './varying-surface'
import {
  sideSlopeRadians,
  sideSlopeRegionInput,
  varyingLoopValues,
  varyingNeedsFold,
  varyingPointsBelowZero,
  varyingSurfaceInputs,
  varyingValueReader,
} from './varying-surface-input'

const FT = 304.8
const CF = FT ** 3
const point = (x: number, y: number, depth?: number): PdfMeasureVertex => ({
  x: x * FT,
  y: y * FT,
  ...(depth === undefined ? {} : { varying: { depth: depth * FT } }),
})
const inputsOf = (
  loop: PdfMeasureVertex[],
  folds?: { a: PdfMeasureVertex; b: PdfMeasureVertex }[],
) => varyingSurfaceInputs({ loops: [loop], ...(folds ? { folds } : {}) }, 'depth', 1)!
const volumeCf = (inputs: SlabSurfaceInput[]) =>
  inputs.reduce((sum, input) => sum + closedMeshVolumeMm3(slabMesh(input)), 0) / CF

describe('a varying field on the slab surface engine', () => {
  it('case 1: a band, 17′-3″ run, 16′ to 8′, 1′ wide', () => {
    const inputs = inputsOf([
      point(0, 0, 16),
      point(17.25, 0, 8),
      point(17.25, 1, 8),
      point(0, 1, 16),
    ])
    expect(volumeCf(inputs)).toBeCloseTo(207, 2)
    expect(varyingAverage(inputs)! / FT).toBeCloseTo(12, 6)
    expect(varyingRange(inputs)!.minMm / FT).toBeCloseTo(8, 6)
    expect(varyingRange(inputs)!.maxMm / FT).toBeCloseTo(16, 6)
  })

  it('case 2: a triangle, wide side on the 16′ edge, point at 8′', () => {
    const inputs = inputsOf([point(0, 0, 16), point(0, 1, 16), point(17.25, 0.5, 8)])
    expect(volumeCf(inputs)).toBeCloseTo(115, 2)
    expect(varyingAverage(inputs)! / FT).toBeCloseTo(40 / 3, 6)
  })

  it('case 4: a corner off one plane depends on the fold', () => {
    const a = point(0, 0, 16)
    const b = point(10, 0, 8)
    const c = point(10, 10, 3.5)
    const d = point(0, 10, 3.5)
    expect(
      isPlanarValues(
        [a, b, c, d].map((p) => ({ x: p.x, y: p.y, value: p.varying!.depth as number })),
      ),
    ).toBe(false)
    const hip = inputsOf([a, b, c, d], [{ a, b: c }])
    const other = inputsOf([a, b, c, d], [{ a: b, b: d }])
    expect(volumeCf(hip)).toBeCloseTo(841.67, 1)
    expect(volumeCf(other)).toBeCloseTo(708.33, 1)
    expect(varyingAverage(hip)! / FT).toBeCloseTo(8.4167, 3)
  })

  it('reads a link’s last value, and a point with none from the plane of the others', () => {
    const inputs = inputsOf([
      point(0, 0, 16),
      { x: 17.25 * FT, y: 0, varying: { depth: { markupId: 'mat', valueMm: 8 * FT } } },
      point(17.25, 1, 8),
      point(0, 1, 16),
      point(0, 0.5),
    ])
    expect(volumeCf(inputs)).toBeCloseTo(207, 2)
  })

  it('is blank with too few values (VF29)', () => {
    const loop = [point(0, 0, 16), point(10, 0, 16), point(10, 10), point(0, 10)]
    expect(varyingSurfaceInputs({ loops: [loop] }, 'depth', 1)).toBeNull()
    expect(varyingSurfaceInputs({ loops: [loop] }, 'other', 1)).toBeNull()
  })

  describe('a value of exactly 0 (VF36)', () => {
    const closedAndFinite = (input: SlabSurfaceInput) => {
      const mesh = slabMesh(input)
      expect(mesh.positions.every(Number.isFinite)).toBe(true)
      const edges = new Map<string, number>()
      const at = (id: number) => mesh.positions.slice(3 * id, 3 * id + 3).join(',')
      for (let t = 0; t + 2 < mesh.indices.length; t += 3)
        for (const [u, v] of [
          [mesh.indices[t], mesh.indices[t + 1]],
          [mesh.indices[t + 1], mesh.indices[t + 2]],
          [mesh.indices[t + 2], mesh.indices[t]],
        ]) {
          const [p, q] = [at(u), at(v)]
          if (p === q) continue
          const key = p < q ? `${p}|${q}` : `${q}|${p}`
          edges.set(key, (edges.get(key) ?? 0) + (p < q ? 1 : -1))
        }
      // Every real edge is walked once each way, so the solid has no gap at the zero edge.
      expect([...edges.values()].every((count) => count === 0)).toBe(true)
    }

    it('a 10′ square, 16′ on one edge and 0 on the opposite: 800 CF, average 8′', () => {
      const inputs = inputsOf([
        point(0, 0, 16),
        point(0, 10, 16),
        point(10, 10, 0),
        point(10, 0, 0),
      ])
      expect(volumeCf(inputs)).toBeCloseTo(800, 6)
      expect(varyingAverage(inputs)! / FT).toBeCloseTo(8, 9)
      expect(varyingRange(inputs)).toEqual({ minMm: 0, maxMm: 16 * FT })
      closedAndFinite(inputs[0])
    })

    it('a triangle with one corner at 0', () => {
      const inputs = inputsOf([point(0, 0, 16), point(10, 0, 16), point(0, 10, 0)])
      expect(volumeCf(inputs)).toBeCloseTo((50 * 32) / 3, 6)
      expect(varyingAverage(inputs)! / FT).toBeCloseTo(32 / 3, 9)
      expect(varyingRange(inputs)!.minMm).toBe(0)
      closedAndFinite(inputs[0])
    })

    it('one corner at 0, off one plane, takes its fold', () => {
      const a = point(0, 0, 16)
      const b = point(10, 0, 8)
      const c = point(10, 10, 0)
      const d = point(0, 10, 3.5)
      expect(varyingNeedsFold({ loops: [[a, b, c, d]] }, 'depth')).toBe(true)
      const inputs = inputsOf([a, b, c, d], [{ a, b: c }])
      expect(volumeCf(inputs)).toBeCloseTo(400 + 325, 6)
      closedAndFinite(inputs[0])
    })

    it('a hole with a corner at 0, on the plane of the rest', () => {
      const depth = (x: number) => 16 - 1.6 * x
      const at = (x: number, y: number) => point(x, y, depth(x))
      const outer = [at(0, 0), at(10, 0), at(10, 10), at(0, 10)]
      const hole = [at(8, 4), at(8, 6), at(10, 6), at(10, 4)]
      const inputs = varyingSurfaceInputs({ loops: [outer, hole] }, 'depth', 1)!
      // 800 less the 2′ × 2′ hole, 9′ along: 1.6′ there.
      expect(volumeCf(inputs)).toBeCloseTo(800 - 4 * 1.6, 6)
      closedAndFinite(inputs[0])
    })

    it('all at 0 stays incomplete: there is no surface', () => {
      const geometry = {
        loops: [[point(0, 0, 0), point(10, 0, 0), point(10, 10, 0), point(0, 10, 0)]],
      }
      expect(varyingSurfaceInputs(geometry, 'depth', 1)).toBeNull()
      expect(varyingRead(geometry, 'depth').state).toBe('incomplete')
    })

    it('`[Bottom area]` counts the whole sloped face, up to the 0 edge', () => {
      const geometry = {
        loops: [[point(0, 0, 16), point(0, 10, 16), point(10, 10, 0), point(10, 0, 0)]],
      }
      expect(varyingBottomAreaMm2(geometry, 'depth', 1)! / FT ** 2).toBeCloseTo(
        10 * Math.hypot(10, 16),
        6,
      )
    })
  })

  describe('a point worked out from the plane of the others (VF36)', () => {
    const blank = (values: (number | undefined)[]) => ({
      loops: [
        [
          point(0, 0, values[0]),
          point(10, 0, values[1]),
          point(10, 10, values[2]),
          point(0, 10, values[3]),
        ],
      ],
    })

    it('below zero reads blank and flagged, not clamped; the saved values stay', () => {
      const geometry = blank([16, 8, 4, undefined])
      // 16 + 4 - 8 = 12 is fine; this one is 4 + 4 - 16 = -8.
      const low = blank([16, 4, undefined, 4])
      expect(varyingValueReader(geometry, 'depth')!(geometry.loops[0][3]) / FT).toBeCloseTo(12, 6)
      expect(varyingRead(geometry, 'depth').state).toBe('complete')
      expect(varyingPointsBelowZero(low, 'depth')).toBe(true)
      expect(varyingValueReader(low, 'depth')).toBeNull()
      expect(varyingSurfaceInputs(low, 'depth', 1)).toBeNull()
      expect(varyingLoopValues(low, 'depth')).toBeNull()
      expect(varyingRead(low, 'depth')).toEqual({
        state: 'below-zero',
        averageMm: null,
        minMm: null,
        maxMm: null,
      })
      expect(varyingIssueText('Depth', 'below-zero')).toBe(
        'Depth reads below 0 on this object. Change its values.',
      )
      expect(low.loops[0][0].varying!.depth).toBe(16 * FT)
      // Setting the point brings it back.
      expect(varyingRead(blank([16, 4, 0, 4]), 'depth').state).not.toBe('below-zero')
    })

    it('reaching 0 is complete, and exactly 0; below it by up to 1 % of the range too', () => {
      const exact = blank([16, 8, undefined, 8])
      expect(varyingValueReader(exact, 'depth')!(exact.loops[0][2])).toBe(0)
      expect(varyingRead(exact, 'depth')).toMatchObject({ state: 'complete', minMm: 0 })
      const mm = (value: number) => value / FT
      const inside = blank([mm(1000), mm(500 - 5), undefined, mm(500)])
      expect(varyingValueReader(inside, 'depth')!(inside.loops[0][2])).toBe(0)
      expect(varyingRead(inside, 'depth').state).toBe('complete')
      const past = blank([mm(1000), mm(500 - 15), undefined, mm(500)])
      expect(varyingRead(past, 'depth').state).toBe('below-zero')
    })

    it('an arc past zero between its points is flagged, as an arrow’s is', () => {
      const loop = [
        { x: 0, y: 0, varying: { depth: 2000 } },
        { x: 100, y: 0, bulge: 1, varying: { depth: 500 } },
        { x: 100, y: 100, varying: { depth: 500 } },
        { x: 0, y: 100, varying: { depth: 2000 } },
      ]
      expect(varyingRead({ loops: [loop] }, 'depth').state).toBe('below-zero')
      const noArc = loop.map(({ bulge: _bulge, ...rest }) => rest)
      expect(varyingRead({ loops: [noArc] }, 'depth').state).toBe('complete')
    })
  })

  it('takes a hole out, and scales from the page', () => {
    const outer = [point(0, 0, 10), point(4, 0, 10), point(4, 4, 10), point(0, 4, 10)]
    const hole = [point(1, 1, 10), point(1, 3, 10), point(3, 3, 10), point(3, 1, 10)]
    const inputs = varyingSurfaceInputs({ loops: [outer, hole] }, 'depth', 1)!
    expect(inputs).toHaveLength(1)
    expect(volumeCf(inputs)).toBeCloseTo((16 - 4) * 10, 1)
    expect(varyingSurfaceInputs({ loops: [outer] }, 'depth', 2)![0].outer[1].x).toBeCloseTo(
      8 * FT,
      6,
    )
  })

  it('case 6: Side slope 2:1 as a soffit region, 20′ square, 6′ down', () => {
    const loop = [point(20, 20), point(40, 20), point(40, 40), point(20, 40)]
    const region = sideSlopeRegionInput(loop, 6 * FT, 1, () => 2)
    expect(region.edgeRadians[0]).toBeCloseTo(Math.atan2(1, 2), 9)
    expect(sideSlopeRadians(undefined)).toBe(Math.PI / 2)
    const slab = (soffit: boolean): SlabSurfaceInput => ({
      outer: [
        { x: 0, y: 0 },
        { x: 60 * FT, y: 0 },
        { x: 60 * FT, y: 60 * FT },
        { x: 0, y: 60 * FT },
      ],
      referenceMm: 0,
      thicknessMm: FT,
      layers: 'below',
      ...(soffit ? { soffit: { regions: [region], layer: 0 } } : {}),
    })
    const added =
      closedMeshVolumeMm3(slabMesh(slab(true))) - closedMeshVolumeMm3(slabMesh(slab(false)))
    expect(added / CF).toBeCloseTo(6432, 0)
  })
})

/** Page mm and real mm, from the saved points of the owner's sheet, November 4. */
type Saved = readonly [number, number, number?]
const saved = (points: readonly Saved[]): PdfMeasureVertex[] =>
  points.map(([x, y, value]) => ({
    x,
    y,
    ...(value === undefined ? {} : { varying: { depth: value } }),
  }))
const valued = (points: readonly Saved[]) =>
  points.map(([x, y, value]) => ({ x, y, value: value! }))
/** Every order a closed outline can be listed in: each start, both ways round. */
const orders = <T>(points: readonly T[]) =>
  points.flatMap((_, at) => {
    const turned = [...points.slice(at), ...points.slice(0, at)]
    return [turned, [...turned].reverse()]
  })
const needsFold = (points: readonly Saved[]) =>
  varyingNeedsFold({ loops: [saved(points)] }, 'depth')

const BAND_F18: readonly Saved[] = [
  [204.91, 564.769, 4876.8],
  [204.76, 650.579, 1066.8],
  [736.473, 650.576, 1066.8],
  [736.473, 564.848, 4876.8],
]
const BAND_7F8: readonly Saved[] = [
  [736.473, 564.848, 2438.4],
  [736.473, 650.576, 1066.8],
  [832.484, 650.579, 1066.8],
  [832.484, 564.848, 2438.4],
]
const L_SHAPE: readonly Saved[] = [
  [532.045, 508.599],
  [532.045, 465.413, 4876.8],
  [341.556, 465.413, 4876.8],
  [341.556, 551.784, 2438.4],
  [599.236, 551.784, 2438.4],
  [599.236, 508.599],
]

describe('whether a fold is needed: within 1 % of the range (VF-6, item 1)', () => {
  it('band f18c8cc8, 3.64 mm off with a 38 mm limit, needs none in any order', () => {
    for (const order of orders(BAND_F18)) {
      expect(isPlanarValues(valued(order))).toBe(true)
      expect(needsFold(order)).toBe(false)
    }
    // How far off it is, as the plan has it: from the plane of the other three corners.
    const plane = planeOfValues(valued(BAND_F18).slice(0, 3))!
    const [x, y, value] = BAND_F18[3]
    expect(Math.abs(plane.a * x + plane.b * y + plane.c - value!)).toBeCloseTo(3.64, 1)
  })

  it('band 7f85181d needs none in any order', () => {
    for (const order of orders(BAND_7F8)) expect(needsFold(order)).toBe(false)
  })

  it('the L-shape 98a0fe59 needs none, with its notch worked out, nudged or not', () => {
    for (const order of orders(L_SHAPE)) expect(needsFold(order)).toBe(false)
    // Each set point in turn, 0.08 page mm out of square.
    L_SHAPE.forEach((point, at) => {
      if (point[2] === undefined) return
      const nudged = L_SHAPE.map(
        (other, index): Saved => (index === at ? [other[0], other[1] + 0.08, other[2]] : other),
      )
      for (const order of orders(nudged)) expect(needsFold(order)).toBe(false)
    })
  })

  it('the notch reads the same plane whichever way the outline runs', () => {
    const notch = { x: 532.045, y: 508.599 }
    for (const order of orders(L_SHAPE)) {
      const read = varyingValueReader({ loops: [saved(order)] }, 'depth')!
      expect(read(notch)).toBeCloseTo(3657.6, 0)
    }
  })

  it('case 4, the true corner, still asks, in any order', () => {
    const corner = [
      [0, 0, 16 * FT],
      [10 * FT, 0, 8 * FT],
      [10 * FT, 10 * FT, 3.5 * FT],
      [0, 10 * FT, 3.5 * FT],
    ] as const
    for (const order of orders(corner)) {
      expect(isPlanarValues(valued(order))).toBe(false)
      expect(needsFold(order)).toBe(true)
    }
    expect(foldNeededField({ loops: [saved(corner)], varyingFieldIds: ['depth'] })).toBe('depth')
    expect(foldNeededField({ loops: [saved(BAND_F18)], varyingFieldIds: ['depth'] })).toBeNull()
  })

  it('the limit is 1 % of the range, off the plane of the other corners', () => {
    const square = (off: number) => [
      { x: 0, y: 0, value: 1000 },
      { x: 100, y: 0, value: 1000 },
      { x: 100, y: 100, value: 2000 + off },
      { x: 0, y: 100, value: 2000 },
    ]
    expect(isPlanarValues(square(9.9))).toBe(true)
    expect(isPlanarValues(square(10.2))).toBe(false)
  })

  it('never less than 0.01 mm, as a level object has no range', () => {
    const level = (off: number) => [
      { x: 0, y: 0, value: 1000 },
      { x: 100, y: 0, value: 1000 },
      { x: 100, y: 100, value: 1000 + off },
      { x: 0, y: 100, value: 1000 },
    ]
    expect(isPlanarValues(level(0))).toBe(true)
    expect(isPlanarValues(level(0.009))).toBe(true)
    expect(isPlanarValues(level(0.05))).toBe(false)
  })

  it('a thin first three points do not tip the plane', () => {
    // The first three nearly on one line, the middle one half a mm out on a 1000 mm range.
    const outline = [
      { x: 0, y: 0, value: 1000 },
      { x: 100, y: 0.001, value: 1000.5 },
      { x: 200, y: 0, value: 1000 },
      { x: 200, y: 100, value: 2000 },
      { x: 0, y: 100, value: 2000 },
    ]
    for (const order of orders(outline)) {
      expect(isPlanarValues(order)).toBe(true)
      const plane = planeOfValues(order)!
      expect(plane.a).toBeCloseTo(0, 3)
      expect(plane.b).toBeCloseTo(10, 3)
    }
  })

  it('points on one line have no plane, and always do', () => {
    const line = [
      { x: 0, y: 0, value: 1 },
      { x: 1, y: 1, value: 7 },
      { x: 2, y: 2, value: 3 },
      { x: 3, y: 3, value: 9 },
    ]
    expect(planeOfValues(line)).toBeNull()
    expect(isPlanarValues(line)).toBe(true)
  })

  it("the band takes the engine's triangles, its volume the mean depth over its area", () => {
    const inputs = varyingSurfaceInputs({ loops: [saved(BAND_F18)] }, 'depth', 96)!
    const volume = closedMeshVolumeMm3(slabMesh(inputs[0]))
    const plan = 531.7 * 85.77 * 96 * 96
    expect(volume / (plan * 2971.8)).toBeCloseTo(1, 2)
  })
})
