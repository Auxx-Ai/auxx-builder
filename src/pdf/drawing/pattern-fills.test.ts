/**
 * Pattern fills for snapping: synthetic stipple, gravel, basket-weave earth, batt insulation and
 * brick and CMU courses (running and stack bond, two writings, 1/4" and 3" scales) are found; their
 * outlines, tables, muntins, siding, stair treads, dimension ticks, rows of small squares, rebar
 * circles, dashed lines, door swings and a drainage mat's zig-zag are not; and the snap provider
 * then snaps past the stipple to the outline.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { markupHistory } from '../commands/test-fixtures'
import { pdfSnapPoint } from '../snap/provider'
import { SNAP_CLASS } from '../snap/snap-class'
import {
  createLineworkIndex,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  noJoinedLines,
  type PageLinework,
} from '../view/linework-cache'
import { applyPatternFills, patternFillSegments } from './pattern-fills'
import { snapClassesOf } from './snap-classes'

interface Piece {
  a: Point2
  b: Point2
  /** Joined line index (a dash of a dashed line). */
  line?: number
  /** Recognized arc index. */
  arc?: number
}

interface Fixture {
  pieces: Piece[]
  lines: { a: Point2; b: Point2 }[]
  arcs: LineworkArc[]
}

const fixture = (): Fixture => ({ pieces: [], lines: [], arcs: [] })

function linework(f: Fixture): PageLinework {
  const n = f.pieces.length
  const coords = new Float64Array(4 * n)
  f.pieces.forEach((p, i) => coords.set([p.a.x, p.a.y, p.b.x, p.b.y], 4 * i))
  const lineCoords = new Float64Array(4 * f.lines.length)
  f.lines.forEach((l, i) => lineCoords.set([l.a.x, l.a.y, l.b.x, l.b.y], 4 * i))
  const both = LINEWORK_START_VERTEX | LINEWORK_END_VERTEX
  return {
    pageIndex: 0,
    segmentCount: n,
    coords,
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: Int32Array.from(f.pieces.map((p) => p.arc ?? -1)),
    segmentFlags: new Uint8Array(n).fill(both),
    arcs: f.arcs,
    groups: [],
    ...noJoinedLines(n),
    lineCount: f.lines.length,
    lines: lineCoords,
    lineGroups: new Int32Array(f.lines.length).fill(-1),
    lineFlags: new Uint8Array(f.lines.length).fill(both),
    segmentLines: Int32Array.from(f.pieces.map((p) => p.line ?? -1)),
    tooDense: false,
  }
}

/** A seeded random source (mulberry32), so the fixtures are the same every run. */
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const at = (o: Point2, x: number, y: number): Point2 => ({ x: o.x + x, y: o.y + y })
const polar = (o: Point2, r: number, t: number): Point2 => at(o, r * Math.cos(t), r * Math.sin(t))

/** A closed polygon as separate segments sharing their ends. */
function polygon(f: Fixture, points: Point2[], arc?: number) {
  points.forEach((p, i) =>
    f.pieces.push({
      a: p,
      b: points[(i + 1) % points.length],
      ...(arc !== undefined ? { arc } : {}),
    }),
  )
}

/** A polyline as separate segments sharing their ends. */
function polyline(f: Fixture, points: Point2[]) {
  for (let i = 1; i < points.length; i++) f.pieces.push({ a: points[i - 1], b: points[i] })
}

function rectangle(f: Fixture, x0: number, y0: number, x1: number, y1: number) {
  polygon(f, [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ])
}

/**
 * Concrete stipple (AutoCAD's AR-CONC as A5.02 draws it) in the box: ticks of 0.3 to 1.2 mm, small
 * triangles of three separate strokes and dots, about 0.3 marks per mm², kept 0.6 mm off the box.
 */
function stipple(f: Fixture, x0: number, y0: number, x1: number, y1: number, seed = 1) {
  const rnd = random(seed)
  const count = Math.round((x1 - x0) * (y1 - y0) * 0.3)
  const first = f.pieces.length
  for (let i = 0; i < count; i++) {
    const c = { x: x0 + 0.6 + rnd() * (x1 - x0 - 1.2), y: y0 + 0.6 + rnd() * (y1 - y0 - 1.2) }
    const kind = rnd()
    const t = rnd() * Math.PI
    if (kind < 0.7) {
      const half = (0.3 + rnd() * 0.9) / 2
      f.pieces.push({ a: polar(c, half, t + Math.PI), b: polar(c, half, t) })
    } else if (kind < 0.9) {
      const r = 0.3 + rnd() * 0.25
      polygon(
        f,
        [0, 1, 2].map((k) => polar(c, r, t + (k * 2 * Math.PI) / 3)),
      )
    } else f.pieces.push({ a: c, b: c })
  }
  return { first, end: f.pieces.length }
}

/** Gravel: pebbles of eight chords, 2.4 to 3.6 mm across, on a jittered 4 mm grid. */
function gravel(f: Fixture, x0: number, y0: number, cols: number, rows: number, seed = 2) {
  const rnd = random(seed)
  const first = f.pieces.length
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const c = { x: x0 + 2 + 4 * i + rnd() * 0.4, y: y0 + 2 + 4 * j + rnd() * 0.4 }
      const rx = 1.2 + rnd() * 0.6
      const ry = 1.2 + rnd() * 0.4
      const t0 = rnd() * Math.PI
      polygon(
        f,
        Array.from({ length: 8 }, (_, k) => {
          const t = t0 + (k * Math.PI) / 4
          return at(c, rx * Math.cos(t), ry * Math.sin(t))
        }),
      )
    }
  return { first, end: f.pieces.length }
}

/** Basket weave (earth): 6.35 mm blocks of three loose 6 mm strokes, alternating direction. */
function basketWeave(f: Fixture, x0: number, y0: number, cols: number, rows: number) {
  const first = f.pieces.length
  const size = 6.35
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const o = { x: x0 + i * size, y: y0 + j * size }
      for (const k of [1, 2, 3]) {
        const d = (k * size) / 4
        if ((i + j) % 2) f.pieces.push({ a: at(o, 0.175, d), b: at(o, 6.175, d) })
        else f.pieces.push({ a: at(o, d, 0.175), b: at(o, d, 6.175) })
      }
    }
  return { first, end: f.pieces.length }
}

/**
 * Batt insulation between faces at y0 and y0 + 23 (A5.59's loops): S-curves of eleven chords from
 * a cusp on one face to the next cusp on the other, and bulbs of sixteen chords between cusps on
 * one face, so four chords meet at every cusp.
 */
function batt(f: Fixture, x0: number, y0: number, loops: number) {
  const first = f.pieces.length
  const step = 8.7
  const h = 23
  const cusp = (k: number) => ({ x: x0 + k * step, y: k % 2 ? y0 + h : y0 })
  for (let k = 0; k < loops; k++) {
    const a = cusp(k)
    const b = cusp(k + 1)
    polyline(
      f,
      Array.from({ length: 12 }, (_, i) => {
        const t = i / 11
        return {
          x: a.x + (b.x - a.x) * t + 1.5 * Math.sin(2 * Math.PI * t),
          y: a.y + (b.y - a.y) * t,
        }
      }),
    )
  }
  for (let k = 0; k + 2 <= loops; k++) {
    const a = cusp(k)
    const b = cusp(k + 2)
    const sign = k % 2 ? -1 : 1
    polyline(
      f,
      Array.from({ length: 17 }, (_, i) => {
        const t = i / 16
        return { x: a.x + (b.x - a.x) * t, y: a.y + sign * 5.8 * Math.sin(Math.PI * t) }
      }),
    )
  }
  return { first, end: f.pieces.length }
}

/** Inches on paper per foot of building: a scale, as paper mm per building inch. */
const scale = (inchesPerFoot: number) => (25.4 * inchesPerFoot) / 12

interface Masonry {
  /** Unit length and course height with its joint, mortar, paper mm. */
  unit: number
  course: number
  mortar: number
  units: number
  courses: number
  /** Running bond (half a unit) or stack bond. */
  bond: 'running' | 'stack'
  /**
   * How it is written: `lines` (Structural S4.31: one course line per course boundary, one head
   * joint per course between them) or `units` (Binding 1B A4.18: every unit its own rectangle).
   */
  style: 'lines' | 'units'
}

/**
 * A masonry wall elevation at (x0, y0) in its outline (the first four segments), with the joints and
 * course lines after it (`range`).
 */
function masonry(f: Fixture, x0: number, y0: number, m: Masonry) {
  const width = m.unit * m.units
  const height = m.course * m.courses
  rectangle(f, x0, y0, x0 + width, y0 + height)
  const first = f.pieces.length
  for (let r = 0; r < m.courses; r++) {
    const y = y0 + r * m.course
    const shift = m.bond === 'running' && r % 2 ? m.unit / 2 : 0
    if (m.style === 'lines') {
      if (r > 0) f.pieces.push({ a: { x: x0, y }, b: { x: x0 + width, y } })
      for (let x = x0 + shift + (shift ? 0 : m.unit); x < x0 + width - 0.01; x += m.unit)
        f.pieces.push({ a: { x, y }, b: { x, y: y + m.course } })
    } else {
      const g = m.mortar / 2
      const starts = [x0 + shift - (shift ? m.unit : 0)]
      while (starts[starts.length - 1] + m.unit < x0 + width - 0.01)
        starts.push(starts[starts.length - 1] + m.unit)
      for (const start of starts) {
        const a = Math.max(x0, start + g)
        const b = Math.min(x0 + width, start + m.unit - g)
        rectangle(f, a, y + g, b, y + m.course - g)
      }
    }
  }
  return { first, end: f.pieces.length }
}

/** Brick (8" by 2 2/3", 3/8" joints) and CMU (16" by 8") at a scale. */
const brick = (inchesPerFoot: number) => {
  const k = scale(inchesPerFoot)
  return { unit: 8 * k, course: (8 / 3) * k, mortar: 0.375 * k }
}
const cmu = (inchesPerFoot: number) => {
  const k = scale(inchesPerFoot)
  return { unit: 16 * k, course: 8 * k, mortar: 0.375 * k }
}

/** Marked joints and course lines inside the wall, away from its outline's courses and ends. */
const interior = (
  f: Fixture,
  marked: Uint8Array,
  range: { first: number; end: number },
  box: { x0: number; y0: number; x1: number; y1: number },
  mx: number,
  my: number,
) => {
  let n = 0
  let hit = 0
  for (let s = range.first; s < range.end; s++) {
    const { a, b } = f.pieces[s]
    const inside = [a, b].every(
      (p) => p.x > box.x0 + mx && p.x < box.x1 - mx && p.y > box.y0 + my && p.y < box.y1 - my,
    )
    if (!inside) continue
    n++
    hit += marked[s]
  }
  return n ? hit / n : 0
}

const share = (marked: Uint8Array, range: { first: number; end: number }) => {
  let n = 0
  for (let s = range.first; s < range.end; s++) n += marked[s]
  return n / (range.end - range.first)
}
const none = (marked: Uint8Array, range: { first: number; end: number }) =>
  marked.slice(range.first, range.end).every((v) => v === 0)

describe('pattern fills: found', () => {
  it('concrete stipple, but not its outline', () => {
    const f = fixture()
    rectangle(f, 0, 0, 60, 60)
    const field = stipple(f, 0, 0, 60, 60)
    const marked = patternFillSegments(linework(f))
    expect(share(marked, field)).toBeGreaterThan(0.97)
    expect(none(marked, { first: 0, end: 4 })).toBe(true)
  })

  it('a thin band of plaster stipple', () => {
    const f = fixture()
    rectangle(f, 0, 0, 120, 3)
    const field = stipple(f, 0, 0, 120, 3, 5)
    // Twice as dense as concrete: about 1 mark per mm².
    stipple(f, 0, 0, 120, 3, 6)
    stipple(f, 0, 0, 120, 3, 7)
    const marked = patternFillSegments(linework(f))
    expect(share(marked, field)).toBeGreaterThan(0.8)
    expect(none(marked, { first: 0, end: 4 })).toBe(true)
  })

  it('gravel', () => {
    const f = fixture()
    rectangle(f, 0, 0, 80, 20)
    const pebbles = gravel(f, 0, 0, 20, 5)
    expect(share(patternFillSegments(linework(f)), pebbles)).toBeGreaterThan(0.95)
  })

  it('basket-weave earth', () => {
    const f = fixture()
    const weave = basketWeave(f, 0, 0, 8, 8)
    expect(share(patternFillSegments(linework(f)), weave)).toBeGreaterThan(0.95)
  })

  it('batt insulation, but not the faces', () => {
    const f = fixture()
    f.pieces.push({ a: { x: -5, y: 0 }, b: { x: 180, y: 0 } })
    f.pieces.push({ a: { x: -5, y: 23 }, b: { x: 180, y: 23 } })
    const loops = batt(f, 0, 0, 20)
    const marked = patternFillSegments(linework(f))
    // The first and last loops, whose cusps join fewer chords, stay lines.
    expect(share(marked, loops)).toBeGreaterThan(0.85)
    expect(marked[0] + marked[1]).toBe(0)
  })
})

describe('pattern fills: kept', () => {
  it('stair treads (loose strokes all one way)', () => {
    const f = fixture()
    f.pieces.push({ a: { x: 0, y: 0 }, b: { x: 30, y: 30 } })
    for (let k = 0; k < 20; k++)
      f.pieces.push({ a: { x: 1.5 * k + 1, y: 1.5 * k }, b: { x: 1.5 * k + 6, y: 1.5 * k } })
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('dimension ticks and isolated small symbols', () => {
    const f = fixture()
    f.pieces.push({ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } })
    for (let k = 0; k <= 5; k++)
      f.pieces.push({ a: { x: 20 * k - 0.6, y: -0.6 }, b: { x: 20 * k + 0.6, y: 0.6 } })
    for (let k = 0; k < 4; k++)
      polygon(
        f,
        [0, 1, 2].map((i) => polar({ x: 10 + 25 * k, y: 10 }, 0.5, (i * 2 * Math.PI) / 3)),
      )
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('two columns of small squares', () => {
    const f = fixture()
    for (const x of [0, 6]) for (let k = 0; k < 6; k++) rectangle(f, x, 2 * k, x + 0.8, 2 * k + 0.8)
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('rebar circles the reader recognized', () => {
    const f = fixture()
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 5; j++) {
        const center = { x: 6 * i, y: 6 * j }
        const arc = f.arcs.length
        f.arcs.push({
          center,
          radiusMm: 0.6,
          startAngle: 0,
          sweep: 2 * Math.PI,
          group: -1,
          firstSegment: f.pieces.length,
          segmentCount: 12,
        })
        polygon(
          f,
          Array.from({ length: 12 }, (_, k) => polar(center, 0.6, (k * Math.PI) / 6)),
          arc,
        )
      }
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('dashed lines side by side', () => {
    const f = fixture()
    for (const [line, y] of [0, 2, 4, 6].entries()) {
      for (let k = 0; k < 40; k++)
        f.pieces.push({ a: { x: 2.5 * k, y }, b: { x: 2.5 * k + 1.5, y }, line })
      f.lines.push({ a: { x: 0, y }, b: { x: 99, y } })
    }
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('a pair of door swings and a drainage mat zig-zag', () => {
    const f = fixture()
    for (const sign of [1, -1]) {
      const hinge = { x: 20 + sign * 10, y: 0 }
      polyline(
        f,
        Array.from({ length: 21 }, (_, i) =>
          polar(hinge, 10, sign > 0 ? Math.PI - (i * Math.PI) / 40 : (i * Math.PI) / 40),
        ),
      )
    }
    polyline(
      f,
      Array.from({ length: 61 }, (_, i) => ({ x: 1.5 * i, y: 30 + (i % 2) * 1.5 })),
    )
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })
})

describe('pattern fills: classes and snapping', () => {
  // A 60 mm stipple field in its outline, a tick 0.12 mm inside the bottom edge.
  const f = fixture()
  rectangle(f, 0, 0, 60, 60)
  const tick = f.pieces.length
  f.pieces.push({ a: { x: 10, y: 0.12 }, b: { x: 10.8, y: 0.12 } })
  stipple(f, 0, 0, 60, 60, 3)
  const lw = linework(f)
  const before = new Uint8Array(lw.segmentCount).fill(SNAP_CLASS.line)
  const after = Uint8Array.from(before)
  applyPatternFills(lw, after)
  const index = createLineworkIndex(lw, () => undefined)
  const query = (point: Point2, classes: Uint8Array) => ({
    document: markupHistory().document,
    pageId: 'page-1',
    point,
    // Zoomed in: 0.02 mm per pixel, the 0.8 mm tick is 40 px.
    mmPerPixel: 0.02,
    content: {
      linework: () => ({ status: 'ready' as const, index }),
      snapClasses: () => classes,
    },
  })

  it('marks the stipple hatch and keeps the outline a line; ignored and SHX stay', () => {
    expect(after[tick]).toBe(SNAP_CLASS.hatch)
    expect(Array.from(after.slice(0, 4))).toEqual(Array(4).fill(SNAP_CLASS.line))
    const classes = Uint8Array.from(before)
    classes[tick] = SNAP_CLASS.ignored
    applyPatternFills(lw, classes, [tick + 1])
    expect(classes[tick]).toBe(SNAP_CLASS.ignored)
    // Left out of the detection (an SHX annotation box's stroke), so `applyShx` marks it `shx`.
    expect(classes[tick + 1]).toBe(SNAP_CLASS.line)
  })

  it('a field wins over the SHX detector, not over an SHX annotation box (R16)', () => {
    const g = fixture()
    rectangle(g, 0, 0, 80, 20)
    const pebbles = gravel(g, 0, 0, 20, 5)
    const glw = linework(g)
    const all = Array.from({ length: pebbles.end - pebbles.first }, (_, k) => pebbles.first + k)
    // The detector reads every pebble as text (A5.02's gravel rows); one pebble lies in a box.
    const boxed = all.slice(0, 8)
    const classes = snapClassesOf(glw, { runs: [], gridLines: [], shx: all, shxBoxed: boxed })
    for (const s of boxed) expect(classes[s]).toBe(SNAP_CLASS.shx)
    const rest = all.slice(8)
    const hatch = rest.filter((s) => classes[s] === SNAP_CLASS.hatch).length
    expect(hatch / rest.length).toBeGreaterThan(0.95)
    // Not in a field: the detector's strokes stay shx.
    expect(rest.filter((s) => classes[s] === SNAP_CLASS.shx).length).toBe(rest.length - hatch)
    // Without the split every stroke counts as the detector's.
    const unsplit = snapClassesOf(glw, { runs: [], gridLines: [], shx: all })
    expect(all.filter((s) => unsplit[s] === SNAP_CLASS.hatch).length / all.length).toBeGreaterThan(
      0.95,
    )
    // Outside any field, a detector stroke is still shx.
    const outline = snapClassesOf(glw, { runs: [], gridLines: [], shx: [0] })
    expect(outline[0]).toBe(SNAP_CLASS.shx)
  })

  it('over stipple near the outline it snaps to the outline', () => {
    const cursor = { x: 10.02, y: 0.1 }
    // Unclassified, the tick's end wins.
    const raw = pdfSnapPoint(query(cursor, before))
    expect(raw.glyph).toBe('endpoint')
    const snapped = pdfSnapPoint(query(cursor, after))
    expect(snapped.glyph).not.toBeNull()
    expect(snapped.point.y).toBeCloseTo(0, 6)
  })

  it('over stipple far from lines it snaps to nothing', () => {
    // On a stipple mark in the middle of the field.
    const s = 4 + Math.floor(f.pieces.length / 2)
    const p = f.pieces[s].a
    expect(pdfSnapPoint(query(p, before)).glyph).not.toBeNull()
    expect(pdfSnapPoint(query(p, after)).glyph).toBeNull()
  })
})

describe('pattern fills: masonry courses', () => {
  const cases: [
    string,
    ReturnType<typeof brick>,
    number,
    Masonry['style'],
    Masonry['bond'],
    number,
    number,
  ][] = [
    ['brick at 1/4", running bond, course lines', brick(0.25), 0.25, 'lines', 'running', 20, 30],
    [
      'brick at 1/4", running bond, every unit drawn',
      brick(0.25),
      0.25,
      'units',
      'running',
      20,
      30,
    ],
    ['brick at 3", running bond, every unit drawn', brick(3), 3, 'units', 'running', 6, 6],
    ['CMU at 1/4", running bond, course lines', cmu(0.25), 0.25, 'lines', 'running', 12, 12],
    ['CMU at 3", running bond, course lines', cmu(3), 3, 'lines', 'running', 5, 5],
    ['CMU at 1/4", stack bond, every unit drawn', cmu(0.25), 0.25, 'units', 'stack', 10, 8],
    ['brick at 3", stack bond, course lines', brick(3), 3, 'lines', 'stack', 6, 6],
  ]
  for (const [name, size, , style, bond, units, courses] of cases)
    it(name, () => {
      const f = fixture()
      const m = { ...size, units, courses, style, bond }
      const field = masonry(f, 10, 20, m)
      const marked = patternFillSegments(linework(f))
      const box = { x0: 10, y0: 20, x1: 10 + m.unit * units, y1: 20 + m.course * courses }
      // Inside the wall (a unit in from its ends) every joint and course line is hatch,
      expect(interior(f, marked, field, box, m.unit, m.course)).toBeGreaterThan(0.95)
      // its outline is not.
      expect(none(marked, { first: 0, end: 4 })).toBe(true)
    })
})

describe('pattern fills: not masonry', () => {
  it('a table drawn cell by cell with even columns, text in its cells', () => {
    const f = fixture()
    const text: { boxMm: { minX: number; minY: number; maxX: number; maxY: number } }[] = []
    for (let r = 0; r <= 10; r++) f.pieces.push({ a: { x: 0, y: 5 * r }, b: { x: 160, y: 5 * r } })
    for (let r = 0; r < 10; r++)
      for (let k = 0; k <= 8; k++) {
        f.pieces.push({ a: { x: 20 * k, y: 5 * r }, b: { x: 20 * k, y: 5 * r + 5 } })
        if (k < 8)
          text.push({
            boxMm: { minX: 20 * k + 2, minY: 5 * r + 1, maxX: 20 * k + 12, maxY: 5 * r + 4 },
          })
      }
    expect(patternFillSegments(linework(f), { text }).every((v) => v === 0)).toBe(true)
  })

  it('a table with uneven columns', () => {
    const f = fixture()
    const columns = [0, 30, 45, 80, 95, 140, 150]
    for (let r = 0; r <= 10; r++) f.pieces.push({ a: { x: 0, y: 5 * r }, b: { x: 150, y: 5 * r } })
    for (let r = 0; r < 10; r++)
      for (const x of columns) f.pieces.push({ a: { x, y: 5 * r }, b: { x, y: 5 * r + 5 } })
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('stair treads and risers in elevation', () => {
    const f = fixture()
    // 7" risers and 11" treads at 1/4": one riser per course.
    const k = scale(0.25)
    polyline(
      f,
      Array.from({ length: 33 }, (_, i) => {
        const step = Math.floor(i / 2)
        return { x: (step + (i % 2)) * 11 * k, y: (step + (i % 2 ? 1 : 0)) * 7 * k }
      }),
    )
    for (let i = 0; i < 16; i++)
      f.pieces.push({
        a: { x: i * 11 * k, y: (i + 1) * 7 * k },
        b: { x: (i + 1) * 11 * k, y: (i + 1) * 7 * k },
      })
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('a window with muntins', () => {
    const f = fixture()
    // 3 by 4 lites of 300 by 450 mm at 1/4" (taller than wide), each lite its own rectangle.
    const k = scale(0.25) / 25.4
    rectangle(f, 0, 0, 900 * k + 1, 1800 * k + 1)
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 4; j++)
        rectangle(
          f,
          0.5 + 300 * k * i,
          0.5 + 450 * k * j,
          0.5 + 300 * k * (i + 1) - 0.2,
          0.5 + 450 * k * (j + 1) - 0.2,
        )
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })

  it('lap siding and a wall elevation without coursing', () => {
    const f = fixture()
    rectangle(f, 0, 0, 120, 60)
    // Siding: courses with no head joints.
    for (let r = 1; r < 30; r++) f.pieces.push({ a: { x: 0, y: 2 * r }, b: { x: 60, y: 2 * r } })
    // A plain wall beside it with two control joints.
    rectangle(f, 60, 0, 120, 60)
    for (const x of [80, 100]) f.pieces.push({ a: { x, y: 0 }, b: { x, y: 60 } })
    expect(patternFillSegments(linework(f)).every((v) => v === 0)).toBe(true)
  })
})

describe('pattern fills: snapping over brick', () => {
  // Brick at 1/4" drawn unit by unit (A4.18) in its outline, zoomed in to 0.02 mm per pixel.
  const f = fixture()
  const m = {
    ...brick(0.25),
    units: 20,
    courses: 30,
    style: 'units' as const,
    bond: 'running' as const,
  }
  masonry(f, 0, 0, m)
  const lw = linework(f)
  const before = new Uint8Array(lw.segmentCount).fill(SNAP_CLASS.line)
  const after = Uint8Array.from(before)
  applyPatternFills(lw, after)
  const index = createLineworkIndex(lw, () => undefined)
  const query = (point: Point2, classes: Uint8Array) => ({
    document: markupHistory().document,
    pageId: 'page-1',
    point,
    mmPerPixel: 0.02,
    content: {
      linework: () => ({ status: 'ready' as const, index }),
      snapClasses: () => classes,
    },
  })

  it('near the outline it snaps to the outline, not to a joint or course line', () => {
    // 0.12 mm above the outline's bottom edge, at a head joint of the bottom course.
    const near = { x: 3 * m.unit + 0.02, y: 0.12 }
    // Unclassified, the bottom brick's edge or corner (0.1 mm up, half the mortar) wins.
    const raw = pdfSnapPoint(query(near, before))
    expect(raw.glyph).not.toBeNull()
    expect(raw.point.y).toBeGreaterThan(0.05)
    // Classified, the bricks offer nothing: the outline wins.
    const snapped = pdfSnapPoint(query(near, after))
    expect(snapped.glyph).not.toBeNull()
    expect(snapped.point.y).toBeCloseTo(0, 6)
  })

  it('over brick far from the outline it snaps to nothing', () => {
    const inside = { x: 3 * m.unit + 0.02, y: 10 * m.course + 0.12 }
    expect(pdfSnapPoint(query(inside, before)).glyph).not.toBeNull()
    expect(pdfSnapPoint(query(inside, after)).glyph).toBeNull()
  })
})
