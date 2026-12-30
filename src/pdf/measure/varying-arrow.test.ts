/**
 * A slope arrow's plane, on the sheet's own outlines. Page mm in, real mm out.
 */
import { describe, expect, it } from 'vitest'
import { closedMeshVolumeMm3, slabMesh, type SlabSurfaceInput } from '../../geometry/slab-surface'
import type {
  PdfMeasureAreaGeometry,
  PdfMeasureVertex,
  PdfVaryingArrow,
} from '../model/measurement'
import {
  arrowEndValues,
  arrowPlane,
  arrowSlopeRadians,
  arrowState,
  ARROW_TEXTS,
  changedArrow,
  mappedArrows,
  respecifiedArrow,
} from './varying-arrow'
import { withoutVaryingArrow, withVaryingArrow } from './varying-arrow-edits'
import { foldNeededField } from './varying-folds'
import { varyingBottomAreaMm2, varyingRead, varyingSideAreaMm2 } from './varying-read'
import {
  varyingEdges,
  varyingLoopValues,
  varyingNeedsFold,
  varyingSurfaceInputs,
  varyingValueReader,
} from './varying-surface-input'

const volumeOf = (inputs: SlabSurfaceInput[]) =>
  inputs.reduce((sum, input) => sum + closedMeshVolumeMm3(slabMesh(input)), 0)

const points = (...at: [number, number][]): PdfMeasureVertex[] => at.map(([x, y]) => ({ x, y }))

const F18 = points([204.91, 564.769], [204.76, 650.579], [736.473, 650.576], [736.473, 564.848])
/** Across the band, from its 16' edge to its 3'-6" edge. */
const F18_ARROW: PdfVaryingArrow = {
  tail: { x: 470, y: 564.8 },
  head: { x: 470, y: 650.578 },
  specify: 'values',
  tailValue: 4876.8,
  headValue: 1066.8,
}
const L_SHAPE = points(
  [532.045, 508.599],
  [532.045, 465.413],
  [341.556, 465.413],
  [341.556, 551.784],
  [599.236, 551.784],
  [599.236, 508.599],
)
const L_ARROW: PdfVaryingArrow = {
  tail: { x: 450, y: 465.413 },
  head: { x: 450, y: 551.784 },
  specify: 'values',
  tailValue: 4876.8,
  headValue: 2438.4,
}
const arrowed = (
  loop: PdfMeasureVertex[],
  arrow: PdfVaryingArrow,
): Pick<PdfMeasureAreaGeometry, 'loops' | 'varyingArrows' | 'varyingFieldIds'> => ({
  loops: [loop],
  varyingFieldIds: ['depth'],
  varyingArrows: { depth: arrow },
})

describe('a slope arrow reads one plane', () => {
  it('f18c8cc8 reads the volume of an exact rectangle of its plane, and needs no fold', () => {
    const geometry = arrowed(F18, F18_ARROW)
    expect(varyingNeedsFold(geometry, 'depth')).toBe(false)
    expect(foldNeededField(geometry)).toBeNull()
    expect(varyingRead(geometry, 'depth').state).toBe('complete')
    const ratio = 96
    const volume = volumeOf(varyingSurfaceInputs(geometry, 'depth', ratio)!)
    // The rectangle over the same mean width and run, with the plane's two depths.
    const exact = 531.64 * (650.578 - 564.8) * ratio ** 2 * ((4876.8 + 1066.8) / 2)
    expect(volume / exact).toBeCloseTo(1, 3)
  })

  it('the L-shape 98a0fe59 gets its notch points from the plane', () => {
    const geometry = arrowed(L_SHAPE, L_ARROW)
    const valueAt = varyingValueReader(geometry, 'depth')!
    const across = (y: number) => 4876.8 - ((y - 465.413) / (551.784 - 465.413)) * (4876.8 - 2438.4)
    for (const vertex of L_SHAPE) expect(valueAt(vertex)).toBeCloseTo(across(vertex.y), 6)
    // The notch stands halfway across.
    expect(valueAt(L_SHAPE[0])).toBeCloseTo(3657.6, 0)
    expect(varyingNeedsFold(geometry, 'depth')).toBe(false)
    expect(varyingRead(geometry, 'depth').state).toBe('complete')
    const read = varyingRead(geometry, 'depth')
    expect(read.minMm).toBeCloseTo(2438.4, 6)
    expect(read.maxMm).toBeCloseTo(4876.8, 6)
  })

  it('a dragged corner stays on the plane', () => {
    const moved = F18.map((vertex, at) => (at === 2 ? { x: 760, y: 620 } : vertex))
    const geometry = arrowed(moved, F18_ARROW)
    const value = varyingValueReader(geometry, 'depth')!(moved[2])
    const expected = 4876.8 + ((620 - 564.8) / (650.578 - 564.8)) * (1066.8 - 4876.8)
    expect(value).toBeCloseTo(expected, 6)
    expect(varyingNeedsFold(geometry, 'depth')).toBe(false)
  })

  it('a diagonal arrow reads the plane at each corner', () => {
    const square = points([0, 0], [100, 0], [100, 100], [0, 100])
    const arrow: PdfVaryingArrow = {
      tail: { x: 0, y: 0 },
      head: { x: 100, y: 100 },
      specify: 'values',
      tailValue: 3000,
      headValue: 1000,
    }
    const valueAt = varyingValueReader(arrowed(square, arrow), 'depth')!
    // Level across the arrow: the off-diagonal corners stand at the middle of its run.
    expect(square.map(valueAt).map((value) => Math.round(value))).toEqual([3000, 2000, 1000, 2000])
  })

  it('reaches past its ends, whatever part of the area it lies over', () => {
    const short: PdfVaryingArrow = {
      tail: { x: 450, y: 500 },
      head: { x: 450, y: 510 },
      specify: 'values',
      tailValue: 3000,
      headValue: 2900,
    }
    const valueAt = varyingValueReader(arrowed(L_SHAPE, short), 'depth')!
    expect(valueAt(L_SHAPE[1])).toBeCloseTo(3000 + (500 - 465.413) * 10, 6)
  })

  it('an arc reads the plane at its flattened points, along edges and in the 3D tile', () => {
    const arc = [
      { x: 0, y: 0 },
      { x: 100, y: 0, bulge: 0.5 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ]
    const arrow: PdfVaryingArrow = {
      tail: { x: 0, y: 0 },
      head: { x: 200, y: 0 },
      specify: 'values',
      tailValue: 3000,
      headValue: 1000,
    }
    const geometry = arrowed(arc, arrow)
    const at = (p: { x: number }) => 3000 - p.x * 10
    const flat = varyingLoopValues(geometry, 'depth')!
    flat[0].points.forEach((point, index) =>
      expect(flat[0].values[index]).toBeCloseTo(at(point), 6),
    )
    const edge = varyingEdges(geometry, 'depth', 1)!.find((each) => each.index === 1)!
    expect(edge.points.length).toBeGreaterThan(2)
    edge.points.forEach((point, index) => expect(edge.values[index]).toBeCloseTo(at(point), 6))
  })

  it('leaves another field’s fold out of the arrow’s surface', () => {
    const fold = { a: { x: 204.91, y: 564.769 }, b: { x: 736.473, y: 650.576 } }
    const geometry = { ...arrowed(F18, F18_ARROW), folds: [fold] }
    const [input] = varyingSurfaceInputs(geometry, 'depth', 1)!
    expect(input.shape?.lines).toBeUndefined()
  })

  it('a part of the area (a zone) reads its own average of the one plane', () => {
    const geometry = arrowed(points([0, 0], [100, 0], [100, 100], [0, 100]), {
      tail: { x: 0, y: 0 },
      head: { x: 0, y: 100 },
      specify: 'values',
      tailValue: 3000,
      headValue: 1000,
    })
    const lower = [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 50 },
        { x: 0, y: 50 },
      ],
    ]
    expect(varyingRead(geometry, 'depth', lower).averageMm).toBeCloseTo(2500, 6)
  })

  it('[Side area] and [Bottom area] read its surface', () => {
    const geometry = arrowed(F18, F18_ARROW)
    expect(varyingBottomAreaMm2(geometry, 'depth', 96)).toBeGreaterThan(0)
    expect(varyingSideAreaMm2(geometry, 'depth', 96, 1)).toBeGreaterThan(0)
  })
})

describe('blank and flagged (VF29, VF36)', () => {
  it('blank until each value is given', () => {
    const { tailValue: _tail, ...noTail } = F18_ARROW
    const { headValue: _head, ...noHead } = F18_ARROW
    for (const arrow of [noTail, noHead]) {
      const geometry = arrowed(F18, arrow)
      expect(varyingValueReader(geometry, 'depth')).toBeNull()
      expect(varyingRead(geometry, 'depth')).toMatchObject({ state: 'incomplete', averageMm: null })
      expect(varyingNeedsFold(geometry, 'depth')).toBe(false)
    }
  })

  it('a value below zero over the outline is blank and flagged, not clamped, not refused', () => {
    const short: PdfVaryingArrow = {
      tail: { x: 470, y: 564.8 },
      head: { x: 470, y: 600 },
      specify: 'values',
      tailValue: 1000,
      headValue: 100,
    }
    const geometry = arrowed(F18, short)
    expect(arrowState(short, geometry.loops)).toBe('below-zero')
    expect(varyingValueReader(geometry, 'depth')).toBeNull()
    expect(varyingSurfaceInputs(geometry, 'depth', 1)).toBeNull()
    expect(varyingRead(geometry, 'depth')).toEqual({
      state: 'below-zero',
      averageMm: null,
      minMm: null,
      maxMm: null,
    })
    // An outline edit can bring it back: the arrow itself is untouched.
    const inside = points([300, 565], [300, 590], [500, 590], [500, 565])
    expect(varyingRead(arrowed(inside, short), 'depth').state).toBe('complete')
  })

  it('reaching exactly 0 is a wedge, complete and reading 0', () => {
    const arrow = { ...F18_ARROW, headValue: 0 }
    const square = points([470, 564.8], [480, 564.8], [480, 650.578], [470, 650.578])
    const geometry = arrowed(square, arrow)
    expect(arrowState(arrow, geometry.loops)).toBe('complete')
    expect(varyingValueReader(geometry, 'depth')!(square[2])).toBe(0)
    const read = varyingRead(geometry, 'depth')
    expect(read).toMatchObject({ state: 'complete', minMm: 0 })
    expect(read.maxMm).toBeCloseTo(4876.8, 6)
    expect(read.averageMm).toBeCloseTo(4876.8 / 2, 6)
    expect(arrowEndValues(arrow).head).toBe(0)
  })

  it('below zero by up to 1 % of the range reads 0; past it is flagged', () => {
    const square = points([0, 0], [100, 0], [100, 100], [0, 100])
    const falling = (tail: number, headAt: number): PdfVaryingArrow => ({
      tail: { x: 50, y: 0 },
      head: { x: 50, y: headAt },
      specify: 'values',
      tailValue: tail,
      headValue: 0,
    })
    // 1000 to 0 by 99.5 reaches about -5 at the far edge, the range about 1005: the limit is 10.05.
    const near = falling(1000, 99.5)
    expect(arrowState(near, [square])).toBe('complete')
    expect(varyingValueReader(arrowed(square, near), 'depth')!(square[2])).toBe(0)
    expect(varyingRead(arrowed(square, near), 'depth').minMm).toBe(0)
    // By 98.5 it reaches about -15.2, past its limit of about 10.15.
    expect(arrowState(falling(1000, 98.5), [square])).toBe('below-zero')
    // A range of 0.5 has 1 % of 0.005, so the 0.01 mm floor holds: -0.005 reads 0, -0.056 does not.
    expect(arrowState(falling(0.5, 99), [square])).toBe('complete')
    expect(arrowState(falling(0.5, 90), [square])).toBe('below-zero')
  })

  it('16′ to 0 across f18c8cc8 is complete, whatever the outline’s small error', () => {
    // Its far corner lies past the arrow's head by 0.001 page mm: about -0.06 mm before settling.
    const geometry = arrowed(F18, { ...F18_ARROW, headValue: 0 })
    expect(varyingRead(geometry, 'depth')).toMatchObject({ state: 'complete', minMm: 0 })
    expect(varyingNeedsFold(geometry, 'depth')).toBe(false)
    const after = withoutVaryingArrow(geometry, 'depth')
    expect(after.loops[0][1].varying?.depth).toBe(0)
    expect(varyingRead(after, 'depth')).toMatchObject({ state: 'complete', minMm: 0 })
  })

  it('an L reaching 0 at its far edge', () => {
    const loop = points([0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20])
    const arrow: PdfVaryingArrow = {
      tail: { x: 0, y: 5 },
      head: { x: 20, y: 5 },
      specify: 'values',
      tailValue: 16,
      headValue: 0,
    }
    const geometry = arrowed(loop, arrow)
    const read = varyingRead(geometry, 'depth')
    expect(read.state).toBe('complete')
    expect(read.minMm).toBe(0)
    expect(read.maxMm).toBe(16)
    // 200 at 8 and 100 at 12, over 300.
    expect(read.averageMm).toBeCloseTo(2800 / 300, 9)
    expect(volumeOf(varyingSurfaceInputs(geometry, 'depth', 1)!)).toBeCloseTo(2800, 6)
    const mesh = slabMesh(varyingSurfaceInputs(geometry, 'depth', 1)![0])
    expect(mesh.positions.every(Number.isFinite)).toBe(true)
    expect(varyingSideAreaMm2(geometry, 'depth', 1, 1)).toBeCloseTo(
      // Each edge's length × its own mean value.
      20 * 8 + 10 * 0 + 10 * 4 + 10 * 8 + 10 * 12 + 20 * 16,
      6,
    )
  })

  it('an arc reaching below zero between its points counts too', () => {
    const arc = [
      { x: 0, y: 0 },
      { x: 100, y: 0, bulge: 1 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ]
    const arrow: PdfVaryingArrow = {
      tail: { x: 0, y: 0 },
      head: { x: 100, y: 0 },
      specify: 'values',
      tailValue: 2000,
      headValue: 500,
    }
    // At the bulge's far point, 150 along: 2000 - 15 * 150 is below zero; the saved points are not.
    const noArc = arc.map(({ x, y }) => ({ x, y }))
    expect(arrowState(arrow, [noArc])).toBe('complete')
    expect(arrowState(arrow, [arc])).toBe('below-zero')
  })
})

describe('Specify Slope', () => {
  const slope: PdfVaryingArrow = {
    tail: { x: 0, y: 0 },
    head: { x: 10, y: 0 },
    specify: 'slope',
    tailValue: 1000,
    slopeRadians: Math.atan(0.5),
    runRatio: 100,
  }
  const square = points([0, 0], [10, 0], [10, 10], [0, 10])

  it('rises over the real run, by the page’s scale', () => {
    const valueAt = varyingValueReader(arrowed(square, slope), 'depth')!
    // 10 page mm at 1:100 is 1000 real mm, at 1 in 2 a rise of 500.
    expect(valueAt(square[1])).toBeCloseTo(1500, 6)
    expect(valueAt(square[3])).toBeCloseTo(1000, 6)
  })

  it('a negative slope falls', () => {
    const falling = { ...slope, slopeRadians: -Math.atan(0.5) }
    expect(varyingValueReader(arrowed(square, falling), 'depth')!(square[1])).toBeCloseTo(500, 6)
  })

  it('with no scale it is blank and flagged as needing one', () => {
    const { runRatio: _ratio, ...unscaled } = slope
    const geometry = arrowed(square, unscaled)
    expect(arrowPlane(unscaled)).toBeNull()
    expect(varyingRead(geometry, 'depth').state).toBe('needs-scale')
    expect(varyingValueReader(geometry, 'depth')).toBeNull()
  })

  it('without a slope it reads incomplete', () => {
    const { slopeRadians: _slope, ...blank } = slope
    expect(varyingRead(arrowed(square, blank), 'depth').state).toBe('incomplete')
  })

  it('switching Specify keeps the plane', () => {
    const values = respecifiedArrow(slope, 'values', 100)
    expect(values).toMatchObject({ specify: 'values', tailValue: 1000 })
    expect(values.headValue).toBeCloseTo(1500, 6)
    expect(values.runRatio).toBeUndefined()
    const back = respecifiedArrow(values, 'slope', 100)
    expect(back.slopeRadians).toBeCloseTo(Math.atan(0.5), 9)
    expect(back.headValue).toBeUndefined()
    expect(arrowSlopeRadians(values, null)).toBeNull()
    expect(respecifiedArrow(values, 'slope', null).slopeRadians).toBeUndefined()
  })
})

describe('one or the other per field', () => {
  const valued = F18.map((vertex, at) => ({
    ...vertex,
    varying: { depth: at < 2 ? 3000 : 1000, height: 500 },
  }))
  const base: PdfMeasureAreaGeometry = { loops: [valued], varyingFieldIds: ['depth', 'height'] }

  it('drawing clears that field’s point values and no other', () => {
    const { geometry, cleared } = withVaryingArrow(base, 'depth', F18_ARROW)
    expect(cleared).toBe(true)
    expect(geometry.loops[0].map((vertex) => vertex.varying)).toEqual(
      valued.map(() => ({ height: 500 })),
    )
    expect(geometry.varyingFieldIds).toEqual(['depth', 'height'])
  })

  it('turns a field on that was not varying', () => {
    const { geometry } = withVaryingArrow({ loops: [F18] }, 'depth', F18_ARROW)
    expect(geometry.varyingFieldIds).toEqual(['depth'])
  })

  it('folds that answer only that field go; those another field needs stay', () => {
    const fold = { a: { x: 204.91, y: 564.769 }, b: { x: 736.473, y: 650.576 } }
    const only = withVaryingArrow({ ...base, folds: [fold] }, 'depth', F18_ARROW)
    expect(only.geometry.folds).toBeUndefined()
    const offPlane = F18.map((vertex, at) => ({
      ...vertex,
      varying: { depth: 2000, height: [16, 8, 3.5, 3.5][at] * 304.8 },
    }))
    const kept = withVaryingArrow(
      { loops: [offPlane], varyingFieldIds: ['depth', 'height'], folds: [fold] },
      'depth',
      F18_ARROW,
    )
    expect(kept.geometry.folds).toEqual([fold])
  })

  it('a later arrow keeps the folds', () => {
    const fold = { a: { x: 204.91, y: 564.769 }, b: { x: 736.473, y: 650.576 } }
    const again = withVaryingArrow(
      { ...base, folds: [fold], varyingArrows: { depth: F18_ARROW } },
      'depth',
      { ...F18_ARROW, head: { x: 480, y: 650 } },
    )
    expect(again.geometry.folds).toEqual([fold])
  })

  it('removing the arrow leaves the same values on the points, and the same volume', () => {
    const geometry: PdfMeasureAreaGeometry = { ...arrowed(L_SHAPE, L_ARROW) }
    const before = varyingValueReader(geometry, 'depth')!
    const volume = volumeOf(varyingSurfaceInputs(geometry, 'depth', 96)!)
    const after = withoutVaryingArrow(geometry, 'depth')
    expect(after.varyingArrows).toBeUndefined()
    after.loops[0].forEach((vertex, at) => expect(vertex.varying?.depth).toBe(before(L_SHAPE[at])))
    expect(varyingNeedsFold(after, 'depth')).toBe(false)
    expect(volumeOf(varyingSurfaceInputs(after, 'depth', 96)!) / volume).toBeCloseTo(1, 9)
  })

  it('removing an arrow that reaches 0 writes exactly 0 on the points', () => {
    const square = points([0, 0], [100, 0], [100, 100], [0, 100])
    const arrow: PdfVaryingArrow = {
      tail: { x: 50, y: 0 },
      head: { x: 50, y: 100 - 0.0005 },
      specify: 'values',
      tailValue: 1000,
      headValue: 0,
    }
    const after = withoutVaryingArrow({ ...arrowed(square, arrow) }, 'depth')
    expect(after.loops[0].map((vertex) => vertex.varying?.depth)).toEqual([1000, 1000, 0, 0])
    expect(varyingRead(after, 'depth')).toMatchObject({ state: 'complete', minMm: 0, maxMm: 1000 })
  })

  it('Specify Values takes a head of 0 from a plane reaching it', () => {
    const slope: PdfVaryingArrow = {
      tail: { x: 0, y: 0 },
      head: { x: 10, y: 0 },
      specify: 'slope',
      tailValue: 1000,
      slopeRadians: -Math.atan(1),
      runRatio: 100,
    }
    expect(respecifiedArrow(slope, 'values', 100).headValue).toBe(0)
  })

  it('removing an arrow that reads blank writes nothing', () => {
    const blank: PdfVaryingArrow = {
      tail: { x: 470, y: 564.8 },
      head: { x: 470, y: 600 },
      specify: 'values',
      tailValue: 1000,
      headValue: 100,
    }
    const after = withoutVaryingArrow({ ...arrowed(F18, blank) }, 'depth')
    expect(after.loops[0].every((vertex) => vertex.varying === undefined)).toBe(true)
    expect(varyingRead(after, 'depth').state).toBe('incomplete')
  })

  it('maps its ends', () => {
    expect(
      mappedArrows({ depth: F18_ARROW }, ({ x, y }) => ({ x: x + 1, y: y * 2 })).depth,
    ).toMatchObject({ tail: { x: 471, y: 1129.6 }, head: { x: 471, y: 1301.156 } })
  })
})

describe('a change to an arrow’s fields (VF39)', () => {
  const arrow: PdfVaryingArrow = {
    specify: 'values',
    tail: { x: 0, y: 0 },
    head: { x: 100, y: 0 },
    tailValue: 3000,
    headValue: 1000,
  }

  it('takes exactly 0 (VF36) and refuses below it, an end at a time', () => {
    expect(changedArrow(arrow, { end: 'head', value: 0 }, null)).toMatchObject({ headValue: 0 })
    expect(changedArrow(arrow, { end: 'tail', value: 0 }, null)).toMatchObject({ tailValue: 0 })
    expect(changedArrow(arrow, { end: 'head', value: -1 }, null)).toEqual({
      refusal: ARROW_TEXTS.negative,
    })
  })

  it('a blank end is cleared, and a picked end holds its link', () => {
    expect(changedArrow(arrow, { end: 'head', value: null }, null)).not.toHaveProperty('headValue')
    const link = { markupId: 'n1', valueMm: 2500 }
    expect(changedArrow(arrow, { end: 'tail', value: link }, null)).toMatchObject({
      tailValue: link,
    })
  })

  it('a slope carries the page’s scale, and vertical is refused', () => {
    const slope = changedArrow(arrow, { slopeRadians: 0.1 }, 96)
    expect(slope).toMatchObject({ slopeRadians: 0.1, runRatio: 96 })
    expect(changedArrow(arrow, { slopeRadians: Math.PI / 2 }, 96)).toEqual({
      refusal: ARROW_TEXTS.slopeRange,
    })
  })
})
