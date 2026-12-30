/** Label places, offsets and leaders. */
import { plainNoteGeometry } from '../model/note'
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { testMarkup, testZone } from '../commands/test-fixtures'
import type { PdfLabelOffset } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureLengthGeometry } from '../model/measurement'
import { labelLeaderShows } from '../../geometry/label-leader'
import {
  LABEL_PLACE,
  type LabelPlace,
  labelDirection,
  labelIsAway,
  labelLeader,
  labelOffsetAt,
  labelPlaceOf,
  labelPoint,
  labelSnapHomeMm,
  plainLabelPlace,
  snappedLabelOffset,
  transformedLabelOffset,
} from './label-place'

const H = 2.5
const close = (actual: Point2, expected: Point2, digits = 6) => {
  expect(actual.x).toBeCloseTo(expected.x, digits)
  expect(actual.y).toBeCloseTo(expected.y, digits)
}
const placeOf = (markup: PdfMarkup, countReachMm?: number): LabelPlace => {
  const place = labelPlaceOf(markup, { textHeightMm: H, countReachMm })
  if (!place) throw new Error('no place')
  return place
}
/** The page point of `markup`'s label at `offset`. */
const pointOf = (markup: PdfMarkup, offset?: PdfLabelOffset) => labelPoint(placeOf(markup), offset)

const length = (a: Point2, b: Point2, offsetMm = 10) =>
  testMarkup('measure-length', { a, b, offsetMm }, 'len')
const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

describe('a Length with witness starts', () => {
  const across = (geometry: PdfMeasureLengthGeometry) => {
    const place = placeOf(testMarkup('measure-length', geometry, 'len'))
    if (place.frame.kind !== 'axes' || !place.witness) throw new Error('no witness range')
    return place.witness.across
  }
  const a = { x: 0, y: 0 }
  const b = { x: 100, y: 0 }

  it('reaches from the farthest start to the dimension line', () => {
    expect(across({ a, b, offsetMm: 10, witnessAMm: -5, witnessBMm: 4 })).toEqual([-15 - H, 0 + H])
    // Both starts past the dimension line.
    expect(across({ a, b, offsetMm: 10, witnessAMm: 16, witnessBMm: 13 })).toEqual([0 - H, 6 + H])
  })

  it('is as without them at 0', () => {
    expect(across({ a, b, offsetMm: 10, witnessAMm: 0, witnessBMm: 0 })).toEqual(
      across({ a, b, offsetMm: 10 }),
    )
    expect(across({ a, b, offsetMm: 10 })).toEqual([-10 - H, 0 + H])
  })
})

describe('round trips', () => {
  const markups: PdfMarkup[] = [
    length({ x: 0, y: 0 }, { x: 100, y: 0 }),
    testMarkup('measure-radius', { center: { x: 50, y: 50 }, radiusMm: 20, angleDeg: 30 }),
    testMarkup('measure-diameter', { center: { x: 50, y: 50 }, radiusMm: 20, angleDeg: 120 }),
    testMarkup('measure-angle', {
      vertex: { x: 0, y: 0 },
      a: { x: 50, y: 0 },
      b: { x: 0, y: 50 },
      radiusMm: 30,
    }),
    testMarkup('measure-arc-length', {
      center: { x: 0, y: 0 },
      radiusMm: 40,
      startDeg: 10,
      sweepDeg: 80,
      offsetMm: 8,
    }),
    testMarkup('measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 60 },
      ],
    }),
    testMarkup('measure-area', { loops: [square(0, 0, 100)] }),
    testMarkup('measure-count', { points: [{ x: 10, y: 10 }] }),
    testZone({ setId: 's', name: 'Z1', outline: square(0, 0, 50) }),
  ]
  it('round-trips offset ↔ point for every markup kind', () => {
    for (const markup of markups) {
      const place = placeOf(markup)
      const offset = { alongMm: 7, acrossMm: 4 }
      const point = labelPoint(place, offset)
      const back = labelOffsetAt(place, point)
      close(labelPoint(place, back), point)
      expect(labelPoint(place, undefined), markup.kind).toBe(place.home)
    }
  })
})

describe('dimensions (LB17): offsets in the dimension line’s frame', () => {
  it('a Linear dimension’s label moves with its ends', () => {
    const offset = { alongMm: 20, acrossMm: 5 }
    close(pointOf(length({ x: 0, y: 0 }, { x: 100, y: 0 }), offset), { x: 70, y: 15 })
    // The end b moved: the dimension line turned 90°, its middle moved; the label follows.
    close(pointOf(length({ x: 0, y: 0 }, { x: 0, y: 100 }), offset), { x: -15, y: 70 })
    // The dimension line moved further off: the label goes with it.
    close(pointOf(length({ x: 0, y: 0 }, { x: 100, y: 0 }, 30), offset), { x: 70, y: 35 })
  })

  it('a Radius label follows the leader’s angle and length', () => {
    const at = (angleDeg: number, radiusMm: number) =>
      pointOf(testMarkup('measure-radius', { center: { x: 0, y: 0 }, radiusMm, angleDeg }), {
        alongMm: 0,
        acrossMm: 5,
      })
    close(at(0, 20), { x: 10, y: 5 })
    close(at(90, 40), { x: -5, y: 20 })
  })

  it('a Diameter label stands off the centre', () => {
    const markup = testMarkup('measure-diameter', {
      center: { x: 0, y: 0 },
      radiusMm: 20,
      angleDeg: 0,
    })
    close(pointOf(markup, { alongMm: 10, acrossMm: 0 }), { x: 10, y: 0 })
  })

  it('an Angle label stays along and off its arc when the arc grows', () => {
    const angle = (radiusMm: number, b: Point2) =>
      testMarkup('measure-angle', { vertex: { x: 0, y: 0 }, a: { x: 50, y: 0 }, b, radiusMm })
    const offset = { alongMm: 0, acrossMm: 5 }
    close(pointOf(angle(30, { x: 0, y: 50 }), offset), {
      x: 35 * Math.SQRT1_2,
      y: 35 * Math.SQRT1_2,
    })
    // The arc's radius moved by its grip: the label stays 5 mm off it.
    close(pointOf(angle(40, { x: 0, y: 50 }), offset), {
      x: 45 * Math.SQRT1_2,
      y: 45 * Math.SQRT1_2,
    })
    // The ray b turned to 180°: the middle is now 90°.
    close(pointOf(angle(30, { x: -50, y: 0.0001 }), offset), { x: 0, y: 35 }, 3)
    // Along the arc by a quarter of its length (radius 30 → 30·π/4 to the end of a 90° arc).
    close(pointOf(angle(30, { x: 0, y: 50 }), { alongMm: (30 * Math.PI) / 4, acrossMm: 0 }), {
      x: 0,
      y: 30,
    })
  })

  it('an Arc length label follows its centre, radius and sweep', () => {
    const arc = (center: Point2, startDeg: number) =>
      testMarkup('measure-arc-length', {
        center,
        radiusMm: 40,
        startDeg,
        sweepDeg: 90,
        offsetMm: 10,
      })
    const offset = { alongMm: 0, acrossMm: 4 }
    close(pointOf(arc({ x: 0, y: 0 }, 0), offset), { x: 54 * Math.SQRT1_2, y: 54 * Math.SQRT1_2 })
    close(pointOf(arc({ x: 10, y: 0 }, 90), offset), {
      x: 10 - 54 * Math.SQRT1_2,
      y: 54 * Math.SQRT1_2,
    })
  })
})

describe('takeoff kinds (LB6, LB17)', () => {
  const linear = (points: Point2[]) => testMarkup('measure-polylength', { points })

  it('a Linear’s default place is the middle segment’s midpoint, along it', () => {
    const place = placeOf(
      linear([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 60 },
      ]),
    )
    close(place.home, { x: 50, y: 0 })
    expect(place.homeDirectionRad).toBeCloseTo(0)
  })

  it('a Linear’s label travels along its path when Edit sketch changes it', () => {
    const offset = { alongMm: 130, acrossMm: 3 }
    const before = linear([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
    ])
    // 130 along: 30 up the second segment, 3 to its left (−x).
    close(pointOf(before, offset), { x: 97, y: 30 })
    expect(labelDirection(placeOf(before), offset)).toBeCloseTo(Math.PI / 2)
    // A vertex moved: the first segment is now 80 long; 130 along is 50 up the second.
    const moved = linear([
      { x: 20, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
    ])
    close(pointOf(moved, offset), { x: 97, y: 50 })
    // The path got shorter than the offset: the label stays at its end.
    const short = linear([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ])
    close(pointOf(short, offset), { x: 100, y: 3 })
  })

  it('a Linear’s label follows a bulged segment', () => {
    const arc = linear([{ x: 0, y: 0, bulge: 1 } as Point2, { x: 100, y: 0 }])
    // A counterclockwise half circle bulges below the chord: its middle is (50, −50).
    close(placeOf(arc).home, { x: 50, y: -50 }, 4)
  })

  it('an Area’s label keeps its offset from its largest loop’s centroid', () => {
    const offset = { alongMm: 10, acrossMm: -5 }
    const area = (loops: Point2[][]) => testMarkup('measure-area', { loops })
    close(pointOf(area([square(0, 0, 100)]), offset), { x: 60, y: 45 })
    // Edit sketch moved the loop; a smaller hole was added: the largest loop's centroid leads.
    close(pointOf(area([square(10, 20, 100), square(40, 40, 10)]), offset), { x: 70, y: 65 })
    // A loop larger than the first was added: the label goes with it.
    close(pointOf(area([square(0, 0, 10), square(200, 0, 100)]), offset), { x: 260, y: 45 })
  })

  it('a Perimeter label follows its loop', () => {
    const markup = testMarkup('measure-perimeter', { loops: [square(50, 50, 20)] })
    close(pointOf(markup, { alongMm: 0, acrossMm: 30 }), { x: 60, y: 90 })
  })

  it('a Count’s label follows its first point, past its drawing', () => {
    const count = (points: Point2[]) => testMarkup('measure-count', { points })
    const reach = 2
    const homeOf = (markup: PdfMarkup) => placeOf(markup, reach).home
    const first = count([
      { x: 10, y: 10 },
      { x: 50, y: 50 },
    ])
    close(homeOf(first), { x: 10 + reach + LABEL_PLACE.textGap * H, y: 10 })
    const offset = { alongMm: 5, acrossMm: 5 }
    const at = (markup: PdfMarkup) => labelPoint(placeOf(markup, reach), offset)
    // The first point moved: the label moves with it.
    const moved = count([
      { x: 30, y: 15 },
      { x: 50, y: 50 },
    ])
    close(at(moved), { x: at(first).x + 20, y: at(first).y + 5 })
    // The first point deleted: the new first point leads.
    close(at(count([{ x: 50, y: 50 }])), { x: at(first).x + 40, y: at(first).y + 40 })
  })

  it('a zone’s label keeps its offset from its name point', () => {
    const zone = testZone({ setId: 's', name: 'Z', outline: square(0, 0, 40) })
    close(pointOf(zone, { alongMm: 30, acrossMm: 0 }), { x: 50, y: 20 })
  })

  it('kinds without a label place', () => {
    expect(labelPlaceOf(testMarkup('measure-count', { points: [] }), { textHeightMm: H })).toBe(
      null,
    )
    expect(
      labelPlaceOf(testMarkup('note', plainNoteGeometry({ x: 0, y: 0 }, 'x')), { textHeightMm: H }),
    ).toBe(null)
  })
})

describe('snap home (LB18)', () => {
  const place = placeOf(length({ x: 0, y: 0 }, { x: 100, y: 0 }))
  it('clears the offset near the default place', () => {
    const snap = labelSnapHomeMm(H)
    expect(snap).toBeCloseTo(LABEL_PLACE.snapHome * H)
    expect(snappedLabelOffset(place, { x: 51, y: 10.5 }, snap)).toBeUndefined()
    const offset = snappedLabelOffset(place, { x: 60, y: 10 }, snap)
    expect(offset?.alongMm).toBeCloseTo(10)
    expect(offset?.acrossMm).toBeCloseTo(0)
  })
  it('is at least a few pixels when zoomed out', () => {
    expect(labelSnapHomeMm(H, 1)).toBe(LABEL_PLACE.snapHomeMinPx)
  })
})

describe('leaders (LB5, LB7, LB19)', () => {
  const dimension = placeOf(length({ x: 0, y: 0 }, { x: 100, y: 0 }))
  const options = { heightMm: H }

  it('a dimension label slid along between its witness lines draws none', () => {
    const offset = { alongMm: 30, acrossMm: 0 }
    expect(labelIsAway(dimension, offset, H)).toBe(false)
    expect(labelLeader(dimension, offset, options)).toBe(null)
  })

  it('a dimension label within its own height draws none', () => {
    expect(labelLeader(dimension, { alongMm: 0, acrossMm: H - 0.1 }, options)).toBe(null)
    expect(labelLeader(dimension, undefined, options)).toBe(null)
  })

  it('a dimension label outside its witness lines draws a plain line to its default place', () => {
    // Off the dimension line (on it, it would extend the line, DLB13).
    const leader = labelLeader(dimension, { alongMm: 70, acrossMm: 2 * H }, options)
    expect(leader?.end).toBe('line')
    expect(leader?.extendsLine).toBeUndefined()
    close(leader?.to ?? { x: NaN, y: NaN }, { x: 50, y: 10 })
    close(leader?.from ?? { x: NaN, y: NaN }, { x: 120, y: 10 + 2 * H })
    // Above the dimension line past the text height: outside the witness range too.
    expect(labelLeader(dimension, { alongMm: 0, acrossMm: 3 * H }, options)).not.toBe(null)
  })

  it('Never draws none', () => {
    expect(
      labelLeader(dimension, { alongMm: 70, acrossMm: 0 }, { ...options, leader: 'never' }),
    ).toBe(null)
  })

  it('runs from the label box’s edge', () => {
    const box = { center: { x: 120, y: 10 }, halfWidthMm: 5, halfHeightMm: 1, rotationRad: 0 }
    const leader = labelLeader(dimension, { alongMm: 70, acrossMm: 2 * H }, { ...options, box })
    close(leader?.from ?? { x: NaN, y: NaN }, { x: 115, y: 10 })
  })

  it('an Area label moved out ends in a dot on the nearest loop edge; inside, none', () => {
    const place = placeOf(testMarkup('measure-area', { loops: [square(0, 0, 100)] }))
    expect(labelLeader(place, { alongMm: 30, acrossMm: 30 }, options)).toBe(null)
    const leader = labelLeader(place, { alongMm: 80, acrossMm: 0 }, options)
    expect(leader?.end).toBe('dot')
    expect(leader?.dotRadiusMm).toBeCloseTo(LABEL_PLACE.leaderDot * H)
    close(leader?.to ?? { x: NaN, y: NaN }, { x: 100, y: 50 })
  })

  it('an Area label in a hole draws one to the hole’s edge', () => {
    const place = placeOf(
      testMarkup('measure-area', { loops: [square(0, 0, 100), square(60, 40, 20)] }),
    )
    const leader = labelLeader(place, { alongMm: 18, acrossMm: 0 }, options)
    close(leader?.to ?? { x: NaN, y: NaN }, { x: 60, y: 50 })
  })

  it('a Linear label moved off ends on the nearest point of its path', () => {
    const place = placeOf(
      testMarkup('measure-polylength', {
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      }),
    )
    const leader = labelLeader(place, { alongMm: 80, acrossMm: 20 }, options)
    expect(leader?.end).toBe('dot')
    close(leader?.to ?? { x: NaN, y: NaN }, { x: 80, y: 0 })
  })

  it('a Count label moved off ends on its first symbol’s edge', () => {
    const place = placeOf(testMarkup('measure-count', { points: [{ x: 0, y: 0 }] }), 2)
    const offset = labelOffsetAt(place, { x: 0, y: 20 })
    close(labelLeader(place, offset, options)?.to ?? { x: NaN, y: NaN }, { x: 0, y: 2 })
  })

  it('a plain markup’s generic place: a dot on its outline', () => {
    const outline = square(0, 0, 40)
    const place = plainLabelPlace({ x: 20, y: 20 }, 0, outline, true)
    expect(labelLeader(place, { alongMm: 5, acrossMm: 5 }, options)).toBe(null)
    const leader = labelLeader(place, { alongMm: 0, acrossMm: 40 }, options)
    close(leader?.to ?? { x: NaN, y: NaN }, { x: 20, y: 40 })
    const line = plainLabelPlace(
      { x: 20, y: 2 },
      0,
      [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ],
      false,
    )
    expect(labelLeader(line, { alongMm: 0, acrossMm: 10 }, options)?.end).toBe('dot')
  })
})

describe('transforms', () => {
  const offset = { alongMm: 4, acrossMm: 3 }
  const mirrorX = { a: -1, b: 0, c: 0, d: 1 }
  const quarter = { a: 0, b: 1, c: -1, d: 0 }

  it('page-axes offsets turn and mirror with the geometry', () => {
    expect(transformedLabelOffset('measure-area', offset, quarter)).toEqual({
      alongMm: -3,
      acrossMm: 4,
    })
    expect(transformedLabelOffset('measure-count', offset, mirrorX)).toEqual({
      alongMm: -4,
      acrossMm: 3,
    })
  })

  it('frame offsets keep their place; a mirror flips the side', () => {
    expect(transformedLabelOffset('measure-length', offset, quarter)).toEqual(offset)
    expect(transformedLabelOffset('measure-length', offset, mirrorX)).toEqual({
      alongMm: 4,
      acrossMm: -3,
    })
    expect(transformedLabelOffset('measure-angle', offset, mirrorX)).toEqual({
      alongMm: -4,
      acrossMm: 3,
    })
    expect(
      transformedLabelOffset('measure-polylength', offset, { a: 2, b: 0, c: 0, d: 2 }),
    ).toEqual({
      alongMm: 8,
      acrossMm: 6,
    })
  })

  it('a mirrored Linear dimension’s label lands on the mirrored point', () => {
    const before = length({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)
    // Mirrored across x = 0: a and b reflected, offsetMm negated (as `mirroredMarkup`).
    const after = length({ x: 0, y: 0 }, { x: -100, y: 0 }, -10)
    const p = pointOf(before, offset)
    close(pointOf(after, transformedLabelOffset('measure-length', offset, mirrorX)), {
      x: -p.x,
      y: p.y,
    })
  })
})

describe('arc leaders (LB32)', () => {
  const place = {
    frame: { kind: 'axes', origin: { x: 0, y: 0 }, angleRad: 0 },
    home: { x: 0, y: 0 },
    homeDirectionRad: 0,
    target: { kind: 'point', at: { x: 0, y: 0 } },
    leaderEnd: 'line',
  } as unknown as Parameters<typeof labelLeader>[0]
  const box = { center: { x: 60, y: 40 }, halfWidthMm: 10, halfHeightMm: 3, rotationRad: 0 }
  const leaderAt = (leader: 'away' | 'arc') =>
    labelLeader(place, { alongMm: 60, acrossMm: 40 }, { heightMm: 6, leader, box })

  it('keeps a line two points', () => {
    expect(leaderAt('away')?.points).toHaveLength(2)
  })

  it('bows clear of the straight line, from the box edge to the target', () => {
    const leader = leaderAt('arc')
    if (!leader) throw new Error('no leader')
    const { points } = leader
    expect(points[points.length - 1]).toEqual({ x: 0, y: 0 })
    expect(points[0]).toEqual(leader.from)
    const inBox = (p: { x: number; y: number }) =>
      Math.abs(p.x - 60) < 9.99 && Math.abs(p.y - 40) < 2.99
    expect(points.some(inBox)).toBe(false)
    const middle = points[Math.floor(points.length / 2)]
    const off = Math.abs(middle.x * 40 - middle.y * 60) / Math.hypot(60, 40)
    expect(off).toBeGreaterThan(5)
  })

  const arcAt = (dx: number, dy: number) => {
    const leader = labelLeader(
      place,
      { alongMm: dx, acrossMm: dy },
      { heightMm: 6, leader: 'arc', box: { ...box, center: { x: dx, y: dy } } },
    )
    if (!leader) throw new Error('no leader')
    return leader.points
  }

  it('leaves the label along a dimension line and drops into it, on either side', () => {
    for (const dx of [80, -80]) {
      const points = arcAt(dx, 40)
      const slope = (a: Point2, b: Point2) => Math.abs(a.y - b.y) / Math.abs(a.x - b.x)
      const [first, second] = points
      const [last, end] = points.slice(-2)
      expect(slope(first, second)).toBeLessThan(0.3)
      expect(slope(last, end)).toBeGreaterThan(0.8)
    }
  })

  it('draws the mirror image on the other side', () => {
    const right = arcAt(80, 40)
    const left = arcAt(-80, 40)
    expect(left).toHaveLength(right.length)
    right.forEach((point, i) => {
      expect(left[i].x).toBeCloseTo(-point.x, 6)
      expect(left[i].y).toBeCloseTo(point.y, 6)
    })
  })

  it('runs straight with the label square over the target, so a drag past it never jumps', () => {
    expect(arcAt(0, 40)).toHaveLength(2)
    const middle = (points: Point2[]) => points[Math.floor(points.length / 2)]
    expect(Math.abs(middle(arcAt(1, 40)).x - 0.5)).toBeLessThan(1)
  })

  it('bows an outline’s leader as the mirror image too', () => {
    const outline = {
      ...place,
      target: {
        kind: 'lines',
        lines: [
          [
            { x: -200, y: 0 },
            { x: 200, y: 0 },
          ],
        ],
        closed: false,
      },
    } as typeof place
    const at = (dx: number) => {
      const leader = labelLeader(
        outline,
        { alongMm: dx, acrossMm: 40 },
        { heightMm: 6, leader: 'arc', box: { ...box, center: { x: dx, y: 40 } } },
      )
      if (!leader) throw new Error('no leader')
      return leader.points
    }
    expect(at(80).length).toBeGreaterThan(2)
  })
})

describe('Extend line and Elbow through the shared engine (DLB12, DLB13)', () => {
  const dimension = placeOf(length({ x: 0, y: 0 }, { x: 100, y: 0 }))
  const box = { center: { x: 120, y: 12 }, halfWidthMm: 5, halfHeightMm: 1.5, rotationRad: 0 }

  it('a Length label slid along its line past a witness sits on the line extended to it', () => {
    const leader = labelLeader(dimension, { alongMm: 70, acrossMm: 0 }, { heightMm: H, box })
    expect(leader?.extendsLine).toBe(true)
    expect(leader?.end).toBe('line')
    const points = leader?.points ?? []
    close(points[0], { x: 100, y: 10 })
    const end = points[points.length - 1]
    expect(end.y).toBeCloseTo(10)
    expect(end.x).toBeCloseTo(box.center.x + box.halfWidthMm)
    // Never draws nothing, not even the extension.
    expect(
      labelLeader(dimension, { alongMm: 70, acrossMm: 0 }, { heightMm: H, leader: 'never', box }),
    ).toBeNull()
  })

  it('an Angle label slid along its arc past its span extends the arc', () => {
    const angle = placeOf(
      testMarkup('measure-angle', {
        vertex: { x: 0, y: 0 },
        a: { x: 100, y: 0 },
        b: { x: 0, y: 100 },
        radiusMm: 50,
      }),
    )
    // A quarter arc from 0° to 90°, its middle at 45°: 60° on along it is past 90°.
    const offset = { alongMm: (60 * Math.PI * 50) / 180, acrossMm: 0 }
    const leader = labelLeader(angle, offset, { heightMm: H, textHeightMm: H })
    expect(leader?.extendsLine).toBe(true)
    for (const p of leader?.points ?? []) expect(Math.hypot(p.x, p.y)).toBeCloseTo(50)
    close(leader?.points[0] ?? { x: NaN, y: NaN }, { x: 0, y: 50 })
  })

  it('no other kind extends: an Area label beside its edge keeps its leader', () => {
    const area = placeOf(testMarkup('measure-area', { loops: [square(0, 0, 100)] }))
    const leader = labelLeader(area, { alongMm: 80, acrossMm: 0 }, { heightMm: H })
    expect(leader?.extendsLine).toBeUndefined()
    expect(leader?.end).toBe('dot')
  })

  it('Elbow: along the dimension line, then square into the default place', () => {
    const leader = labelLeader(
      dimension,
      { alongMm: 70, acrossMm: 20 },
      { heightMm: H, leader: 'elbow', box: { ...box, center: { x: 120, y: 30 } } },
    )
    const [start, corner, end] = leader?.points ?? []
    expect(leader?.points).toHaveLength(3)
    close(start, { x: 115, y: 30 })
    close(corner, { x: 50, y: 30 })
    close(end, { x: 50, y: 10 })
  })

  it('the engine’s When moved away is LB19’s rule for a Length (the builder default)', () => {
    const geometry = { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, offsetMm: 10, witnessAMm: -4 }
    const place = placeOf(testMarkup('measure-length', geometry, 'len'))
    const frame = place.leaderFrame
    if (frame?.kind !== 'linear') throw new Error('no linear frame')
    // LB19's witness band, less the text height the engine grows it by.
    const banded = {
      ...frame,
      witnessAcross: [place.witness!.across[0] + H, place.witness!.across[1] - H] as const,
    }
    for (let along = -80; along <= 80; along += 7)
      for (let across = -30; across <= 30; across += 1.3) {
        const offset = { alongMm: along, acrossMm: across }
        const at = labelPoint(place, offset)
        const leaderBox = { center: at, direction: { x: 1, y: 0 }, halfWidthMm: 4, halfHeightMm: 1 }
        expect(labelLeaderShows(banded, at, leaderBox, 'moved-away', { textHeightMm: H })).toBe(
          labelIsAway(place, offset, H),
        )
      }
  })
})
