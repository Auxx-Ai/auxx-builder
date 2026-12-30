import { describe, expect, it } from 'vitest'
import {
  LABEL_LEADER,
  type LabelLeaderBox,
  type LabelLeaderFrame,
  type LabelLeaderInput,
  labelExtendsLine,
  labelLeader,
  labelLeaderPath,
  labelLeaderShows,
  leaderTarget,
} from './label-leader'
import { distance, type Point2, pointSegmentDistance } from './vec2'

/** Text 2.5 high; a label box 12 × 3 reading along +x. */
const H = 2.5
const HALF = { halfWidthMm: 6, halfHeightMm: 1.5 }
const X = { x: 1, y: 0 }
const box = (center: Point2, direction: Point2 = X): LabelLeaderBox => ({
  center,
  direction,
  ...HALF,
})

/** A 100 long dimension line on y = 0, home at its middle. */
const linear: LabelLeaderFrame = {
  kind: 'linear',
  home: { x: 0, y: 0 },
  along: X,
  across: { x: 0, y: 1 },
  witness: [
    { x: -50, y: 0 },
    { x: 50, y: 0 },
  ],
}

const input = (at: Point2, own: Partial<LabelLeaderInput> = {}): LabelLeaderInput => ({
  frame: linear,
  at,
  box: box(at),
  textHeightMm: H,
  shape: 'line',
  show: { rule: 'moved-away' },
  ...own,
})

const leaderPoints = (result: ReturnType<typeof labelLeader>): Point2[] => {
  if (result.kind !== 'leader') throw new Error(`expected a leader, got ${result.kind}`)
  return result.points
}

/** Strictly inside the box, shrunk by a hair so its edge counts as outside. */
const strictlyIn = (b: LabelLeaderBox, p: Point2) => {
  const d = { x: p.x - b.center.x, y: p.y - b.center.y }
  const u = d.x * b.direction.x + d.y * b.direction.y
  const v = -d.x * b.direction.y + d.y * b.direction.x
  return Math.abs(u) < b.halfWidthMm - 1e-6 && Math.abs(v) < b.halfHeightMm - 1e-6
}
/** On the box's edge (an Arc finds it by halving: within a hundredth of a millimetre). */
const onEdge = (b: LabelLeaderBox, p: Point2, tolerance = 0.01) => {
  const d = { x: p.x - b.center.x, y: p.y - b.center.y }
  const u = Math.abs(d.x * b.direction.x + d.y * b.direction.y)
  const v = Math.abs(-d.x * b.direction.y + d.y * b.direction.x)
  return (
    (Math.abs(u - b.halfWidthMm) < tolerance && v <= b.halfHeightMm + tolerance) ||
    (Math.abs(v - b.halfHeightMm) < tolerance && u <= b.halfWidthMm + tolerance)
  )
}

describe('labelLeader: order of the decision', () => {
  it('draws none at home or with Never', () => {
    expect(labelLeader(input(linear.home)).kind).toBe('none')
    expect(labelLeader(input({ x: 0, y: 30 }, { override: 'never' })).kind).toBe('none')
    expect(labelLeader(input({ x: 80, y: 0 }, { override: 'never' })).kind).toBe('none')
  })

  it('extends the line before any rule or shape', () => {
    for (const shape of ['line', 'arc', 'elbow'] as const)
      expect(labelLeader(input({ x: 80, y: 0 }, { shape, show: { shown: false } })).kind).toBe(
        'extend-line',
      )
  })

  it('follows a decision already taken', () => {
    const at = { x: 0, y: 30 }
    expect(labelLeader(input(at, { show: { shown: false } })).kind).toBe('none')
    expect(labelLeader(input(at, { show: { shown: true } })).kind).toBe('leader')
  })

  it('draws none while home lies in the text box', () => {
    const at = { x: 1, y: 1 }
    const wide = { ...box(at), halfWidthMm: 20, halfHeightMm: 5 }
    expect(labelLeader(input(at, { box: wide, show: { shown: true } })).kind).toBe('none')
  })

  it('ends every shape at home, from the box edge, never through the box (DLB4)', () => {
    for (const shape of ['line', 'arc', 'elbow'] as const)
      for (const at of [
        { x: 30, y: 20 },
        { x: -70, y: 15 },
        { x: 80, y: -12 },
        { x: 0, y: 30 },
      ]) {
        const result = labelLeader(input(at, { shape }))
        const points = leaderPoints(result)
        expect(result.kind === 'leader' && result.to).toEqual(linear.home)
        expect(points[points.length - 1]).toEqual(linear.home)
        expect(onEdge(box(at), points[0])).toBe(true)
        expect(points.some((p) => strictlyIn(box(at), p))).toBe(false)
      }
  })
})

describe('a lifted home: the leader ends on the labelled line (DLB4, ATP15)', () => {
  /** Home lifted 3 off its line, as the builder stands text along the line (DRC4). */
  const LIFT = 3
  const liftedLinear: LabelLeaderFrame = { ...linear, home: { x: 0, y: LIFT } }
  const center = { x: 0, y: 0 }
  const arcFrame = (lift: number): LabelLeaderFrame => ({
    kind: 'arc',
    home: { x: (50 + lift) * Math.SQRT1_2, y: (50 + lift) * Math.SQRT1_2 },
    center,
    radiusMm: 50,
    middleRad: Math.PI / 4,
    halfSweepRad: Math.PI / 8,
    fullCircle: false,
  })
  const radialFrame = (lift: number): LabelLeaderFrame => ({
    kind: 'radial',
    home: { x: 40, y: lift },
    along: X,
    across: { x: 0, y: 1 },
    leader: [center, { x: 50, y: 0 }],
  })
  const lastOf = (points: Point2[]) => points[points.length - 1]

  it('ends every shape on the dimension line, the arc and the leader', () => {
    const cases: { frame: LabelLeaderFrame; at: Point2; offLine: (p: Point2) => number }[] = [
      { frame: liftedLinear, at: { x: 30, y: -20 }, offLine: (p) => Math.abs(p.y) },
      { frame: liftedLinear, at: { x: -20, y: 25 }, offLine: (p) => Math.abs(p.y) },
      {
        frame: arcFrame(LIFT),
        at: { x: 90, y: 10 },
        offLine: (p) => Math.abs(distance(p, center) - 50),
      },
      { frame: radialFrame(LIFT), at: { x: 30, y: 25 }, offLine: (p) => Math.abs(p.y) },
    ]
    for (const { frame, at, offLine } of cases)
      for (const shape of ['line', 'arc', 'elbow'] as const) {
        const result = labelLeader(input(at, { frame, shape, show: { shown: true } }))
        const end = lastOf(leaderPoints(result))
        expect(offLine(end)).toBeLessThan(1e-9)
        expect(result.kind === 'leader' && result.to).toEqual(end)
      }
  })

  it('ends at home moved straight across onto the line, not the nearest point elsewhere', () => {
    expect(leaderTarget(liftedLinear)).toEqual({ x: 0, y: 0 })
    const arcEnd = leaderTarget(arcFrame(LIFT))
    expect(arcEnd.x).toBeCloseTo(50 * Math.SQRT1_2, 9)
    expect(arcEnd.y).toBeCloseTo(50 * Math.SQRT1_2, 9)
    expect(leaderTarget(radialFrame(LIFT))).toEqual({ x: 40, y: 0 })
  })

  it('an Arc from a text below the line does not cross it before its end', () => {
    const big = { center: { x: 25, y: -12 }, direction: X, halfWidthMm: 15, halfHeightMm: 6 }
    const result = labelLeader(
      input(big.center, { frame: liftedLinear, box: big, shape: 'arc', show: { shown: true } }),
    )
    const points = leaderPoints(result)
    expect(lastOf(points).y).toBeCloseTo(0, 9)
    expect(points.slice(0, -1).every((p) => p.y < 0)).toBe(true)
  })

  it('a home already on its line ends at home itself', () => {
    for (const frame of [linear, arcFrame(0), radialFrame(0)]) {
      const at = { x: frame.home.x + 25, y: frame.home.y + 25 }
      const result = labelLeader(input(at, { frame, show: { shown: true } }))
      expect(lastOf(leaderPoints(result))).toEqual(frame.home)
    }
  })
})

describe('shapes (DLB1)', () => {
  const at = { x: 40, y: 20 }
  const to = linear.home

  it('Line: a shoulder along the reading direction from the side facing the target (+7 cases)', () => {
    // Line: a shoulder along the reading direction from the side facing the target
    {
      const [edge, shoulder, end] = labelLeaderPath(box(at), to, 'line', { textHeightMm: H })
      expect(edge).toEqual({ x: at.x - HALF.halfWidthMm, y: at.y })
      expect(shoulder.y).toBeCloseTo(at.y)
      expect(edge.x - shoulder.x).toBeCloseTo(LABEL_LEADER.shoulder * H)
      expect(end).toEqual(to)
      // The other side mirrors it.
      const [left] = labelLeaderPath(box({ x: -40, y: 20 }), to, 'line', { textHeightMm: H })
      expect(left.x).toBeCloseTo(-at.x + HALF.halfWidthMm)
    }
    // Line without a shoulder: straight from where the centre line leaves the box
    {
      const points = labelLeaderPath(box(at), to, 'line', { textHeightMm: H, shoulder: 0 })
      expect(points).toHaveLength(2)
      expect(onEdge(box(at), points[0])).toBe(true)
      // On the segment from the box's centre to the target.
      expect(pointSegmentDistance(points[0], at, to)).toBeLessThan(1e-9)
    }
    // Elbow: along the dimension line, then square into home
    {
      const points = labelLeaderPath(box(at), to, 'elbow', { textHeightMm: H, landing: X })
      expect(points).toHaveLength(3)
      const [start, corner, end] = points
      expect(start.y).toBeCloseTo(at.y)
      expect(corner.y).toBeCloseTo(at.y)
      expect(corner.x).toBeCloseTo(to.x)
      expect(end).toEqual(to)
      // Along a turned line too: the second leg square to it.
      const slope = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
      const [, c2, e2] = labelLeaderPath(box(at), to, 'elbow', { textHeightMm: H, landing: slope })
      expect((e2.x - c2.x) * slope.x + (e2.y - c2.y) * slope.y).toBeCloseTo(0)
    }
    // Elbow drops straight with the text square over its target
    {
      const above = { x: 2, y: 20 }
      const points = labelLeaderPath(box(above), to, 'elbow', { textHeightMm: H, landing: X })
      expect(points).toHaveLength(2)
      expect(points[0].y).toBeCloseTo(above.y - HALF.halfHeightMm)
    }
    // Arc: leaves along the line and drops into it, the mirror image on the other side
    {
      const right = labelLeaderPath(box({ x: 80, y: 40 }), to, 'arc', {
        textHeightMm: H,
        landing: X,
      })
      const left = labelLeaderPath(box({ x: -80, y: 40 }), to, 'arc', {
        textHeightMm: H,
        landing: X,
      })
      expect(right.length).toBeGreaterThan(2)
      const slope = (a: Point2, b: Point2) => Math.abs(a.y - b.y) / Math.abs(a.x - b.x)
      expect(slope(right[0], right[1])).toBeLessThan(0.3)
      expect(slope(right[right.length - 2], right[right.length - 1])).toBeGreaterThan(0.8)
      expect(left).toHaveLength(right.length)
      right.forEach((p, i) => {
        expect(left[i].x).toBeCloseTo(-p.x, 6)
        expect(left[i].y).toBeCloseTo(p.y, 6)
      })
    }
    // Arc: straight with the text square over its target, so a drag past never jumps
    {
      expect(
        labelLeaderPath(box({ x: 0, y: 40 }), to, 'arc', { textHeightMm: H, landing: X }),
      ).toHaveLength(2)
      const near = labelLeaderPath(box({ x: 1, y: 40 }), to, 'arc', { textHeightMm: H, landing: X })
      expect(Math.abs(near[Math.floor(near.length / 2)].x - 0.5)).toBeLessThan(1)
    }
    // Arc to an outline rises its share of the chord
    {
      const point = { center: { x: 60, y: 80 }, direction: X, halfWidthMm: 0, halfHeightMm: 0 }
      const points = labelLeaderPath(point, to, 'arc', { textHeightMm: H })
      const chord = distance(point.center, to)
      const rise = Math.max(...points.map((p) => pointSegmentDistance(p, point.center, to)))
      expect(rise).toBeCloseTo(LABEL_LEADER.arcBow * chord, 1)
      expect(distance(points[0], point.center)).toBeLessThan(1e-9)
    }
    // answers no path when the target is in the box
    {
      for (const shape of ['line', 'arc', 'elbow'] as const)
        expect(
          labelLeaderPath(box(at), { x: at.x + 1, y: at.y }, shape, { textHeightMm: H }),
        ).toEqual([])
    }
  })
})

describe('labelExtendsLine (DLB2, DLB15)', () => {
  it('extends a linear dimension line from the passed witness to the text box’s far side, never past it', () => {
    for (const side of [1, -1]) {
      const at = { x: side * 80, y: 0 }
      const points = labelExtendsLine(linear, at, box(at), H)
      if (!points) throw new Error('no extension')
      expect(points[0]).toEqual({ x: side * 50, y: 0 })
      const end = points[points.length - 1]
      expect(end.y).toBeCloseTo(0)
      expect(side * end.x).toBeCloseTo(80 + HALF.halfWidthMm)
    }
  })

  it('needs the text on the line and past a witness', () => {
    const near = { x: 80, y: 0.9 * LABEL_LEADER.extendLineReach * H }
    expect(labelExtendsLine(linear, near, box(near), H)).not.toBeNull()
    const off = { x: 80, y: 1.1 * LABEL_LEADER.extendLineReach * H }
    expect(labelExtendsLine(linear, off, box(off), H)).toBeNull()
    const between = { x: 40, y: 0 }
    expect(labelExtendsLine(linear, between, box(between), H)).toBeNull()
  })

  it('measures "on the line" from home, wherever home stands off it', () => {
    const raised = { ...linear, home: { x: 0, y: 3 } }
    const at = { x: 80, y: 3 }
    const points = labelExtendsLine(raised, at, box(at), H)
    expect(points?.[0]).toEqual({ x: 50, y: 0 })
  })

  const arc: LabelLeaderFrame = {
    kind: 'arc',
    home: { x: 0, y: 100 },
    center: { x: 0, y: 0 },
    radiusMm: 100,
    middleRad: Math.PI / 2,
    halfSweepRad: Math.PI / 6,
    fullCircle: false,
  }

  it('extends an arc along its circle from the span end past the box', () => {
    const turn = Math.PI / 2 + Math.PI / 3
    const at = { x: 100 * Math.cos(turn), y: 100 * Math.sin(turn) }
    const b = box(at)
    const points = labelExtendsLine(arc, at, b, H)
    if (!points) throw new Error('no extension')
    for (const p of points) expect(distance(p, arc.center)).toBeCloseTo(100)
    const endRad = Math.PI / 2 + Math.PI / 6
    expect(points[0].x).toBeCloseTo(100 * Math.cos(endRad))
    expect(points[0].y).toBeCloseTo(100 * Math.sin(endRad))
    // Its far end reaches the box's farthest corner, angularly, and stops there.
    const angle = (p: Point2) => Math.atan2(p.y, p.x)
    const last = angle(points[points.length - 1])
    const corners = [-1, 1].flatMap((dx) =>
      [-1, 1].map((dy) => angle({ x: at.x + dx * 6, y: at.y + dy * 1.5 })),
    )
    expect(last).toBeCloseTo(Math.max(...corners))
  })

  it('never extends a full circle, or an arc text off its radius', () => {
    const at = { x: -100, y: 0 }
    expect(labelExtendsLine({ ...arc, fullCircle: true }, at, box(at), H)).toBeNull()
    const off = { x: -110, y: 0 }
    expect(labelExtendsLine(arc, off, box(off), H)).toBeNull()
  })

  it('extends a radial leader past its curve end', () => {
    const radial: LabelLeaderFrame = {
      kind: 'radial',
      home: { x: 25, y: 0 },
      along: X,
      across: { x: 0, y: 1 },
      leader: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
      ],
    }
    const at = { x: 70, y: 0 }
    const points = labelExtendsLine(radial, at, box(at), H)
    expect(points?.[0]).toEqual({ x: 50, y: 0 })
    expect(points?.[1].x).toBeCloseTo(70 + HALF.halfWidthMm)
    const inside = { x: 40, y: 0 }
    expect(labelExtendsLine(radial, inside, box(inside), H)).toBeNull()
  })
})

describe('labelLeaderShows (DLB3, DLB16)', () => {
  const shows = (at: Point2, rule: Parameters<typeof labelLeaderShows>[3], frame = linear) =>
    labelLeaderShows(frame, at, box(at), rule, { textHeightMm: H })

  it('moved away: outside the witness band and past its own height from home', () => {
    expect(shows({ x: 0, y: 3 * H }, 'moved-away')).toBe(true)
    expect(shows({ x: 30, y: 0.5 * H }, 'moved-away')).toBe(false)
    expect(shows({ x: 0, y: 0.9 * H }, 'moved-away')).toBe(false)
    expect(shows({ x: 70, y: 0 }, 'moved-away')).toBe(true)
    // The witness band covers the witness lines down to the measured items.
    const band = { ...linear, witnessAcross: [-20, 0] as const }
    expect(shows({ x: 0, y: -15 }, 'moved-away', band)).toBe(false)
    expect(shows({ x: 0, y: -15 }, 'moved-away')).toBe(true)
  })

  it('moved away: the whole block’s height', () => {
    const at = { x: 0, y: 3 * H }
    const sizes = { textHeightMm: H, blockHeightMm: 4 * H }
    expect(labelLeaderShows(linear, at, box(at), 'moved-away', sizes)).toBe(false)
  })

  it('beyond witness lines: the whole box past a witness', () => {
    expect(shows({ x: 0, y: 30 }, 'beyond-witness-lines')).toBe(false)
    expect(shows({ x: 52, y: 10 }, 'beyond-witness-lines')).toBe(false)
    expect(shows({ x: 50 + HALF.halfWidthMm + 1, y: 10 }, 'beyond-witness-lines')).toBe(true)
  })

  it('away from origin: past a text height', () => {
    expect(shows({ x: 0, y: 0.9 * H }, 'away-from-origin')).toBe(false)
    expect(shows({ x: 0, y: 1.1 * H }, 'away-from-origin')).toBe(true)
  })

  it('none: never', () => {
    expect(shows({ x: 0, y: 30 }, 'none')).toBe(false)
    expect(labelLeader(input({ x: 0, y: 30 }, { show: { rule: 'none' } })).kind).toBe('none')
  })
})
