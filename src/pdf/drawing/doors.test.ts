/**
 * Swing doors close their openings, their arcs split no room, furniture is no edge, and wall bodies
 * come from two parallel faces. Pages drawn at 1:50 (a 900 mm door is an 18 mm swing on paper).
 */
import { describe, expect, it } from 'vitest'
import { circleThrough, pageDoorFlips } from './doors'
import { EDGE_CLASS } from './edge-classes'
import { buildFaceMap, faceAt } from './face-map'
import { regionPage } from './regions'
import { DrawnPage } from './test-fixtures'

const RATIO = 50
const WALL = { widthMm: 0.5 }
const THIN = { widthMm: 0.18 }

/**
 * Two rooms side by side, 0–40 and 40–100 by 0–80, with an opening in the wall between them from
 * y = 20 to y = 20 + `gap` (single lines for walls, so faces are only the rooms).
 */
function twoRooms(gap: number): DrawnPage {
  const page = new DrawnPage()
  page.line(
    [
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 80],
    ],
    WALL,
    true,
  )
  page.segment(40, 0, 40, 20, WALL)
  page.segment(40, 20 + gap, 40, 80, WALL)
  return page
}

const read = (page: DrawnPage) =>
  regionPage({ runs: [], linework: page.linework(), ratioAt: () => RATIO, openings: false })!

const mapOf = (page: DrawnPage) => {
  const r = read(page)
  return { read: r, map: buildFaceMap({ read: r, at: null, gapRealMm: null }) }
}

describe('swing doors (RM-3)', () => {
  it('fits a circle through three points', () => {
    const circle = circleThrough({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })!
    expect(circle.center.x).toBeCloseTo(0)
    expect(circle.center.y).toBeCloseTo(0)
    expect(circle.radius).toBeCloseTo(1)
  })

  it('without a door the two rooms are one face', () => {
    const { map } = mapOf(twoRooms(18))
    expect(faceAt(map, { x: 20, y: 40 })).toBe(faceAt(map, { x: 70, y: 40 }))
  })

  it('a single swing door closes its opening; its arc splits no room', () => {
    const page = twoRooms(18)
    // Hinged at (40, 20), the leaf open into the right room along +x, the swing back to the wall.
    page.line(
      [
        [40, 20],
        [58, 20],
        [58, 20.9],
        [40, 20.9],
      ],
      THIN,
      true,
    )
    page.arc(40, 20, 18, 0, 90, { style: THIN })
    const { read: r, map } = mapOf(page)
    expect(r.edges.doors).toHaveLength(1)
    const door = r.edges.doors[0]
    expect(door.kind).toBe('single')
    expect(door.widthRealMm).toBe(900)
    expect(door.hinge.x).toBeCloseTo(40, 1)
    expect(door.hinge.y).toBeCloseTo(20, 1)
    expect(door.jamb.b.x).toBeCloseTo(40, 1)
    expect(door.jamb.b.y).toBeCloseTo(38, 1)
    // It swings into the right room; seen from there (facing −x) the leaf closes to the viewer's
    // right (+y), so the hinge is on the left.
    expect(door.swing.x).toBeCloseTo(1)
    expect(door.hand).toBe('left')
    for (const s of door.segments) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.door)
    expect(r.edges.signatureOf(door.segments[0])).toBe('shape:door')
    // The rooms are apart, each closed; inside the swing and outside it are one room.
    const left = faceAt(map, { x: 20, y: 40 })
    const right = faceAt(map, { x: 70, y: 60 })
    expect(left).not.toBe(right)
    expect(map.faces[left].open).toBe(false)
    expect(map.faces[right].open).toBe(false)
    expect(faceAt(map, { x: 46, y: 26 })).toBe(right)
  })

  it('a double door closes its opening from hinge to hinge', () => {
    const page = twoRooms(36)
    // Hinges at (40, 20) and (40, 56), both leaves open into the right room, recognised arcs.
    page.segment(40, 20, 58, 20, THIN)
    page.segment(40, 56, 58, 56, THIN)
    page.arc(40, 20, 18, 0, 90, { recognised: true, style: THIN })
    page.arc(40, 56, 18, 0, -90, { recognised: true, style: THIN })
    const { read: r, map } = mapOf(page)
    expect(r.edges.doors).toHaveLength(1)
    const door = r.edges.doors[0]
    expect(door.kind).toBe('double')
    expect(door.leaves).toHaveLength(2)
    expect(door.widthRealMm).toBe(1800)
    expect(door.hand).toBeNull()
    expect(faceAt(map, { x: 20, y: 40 })).not.toBe(faceAt(map, { x: 70, y: 40 }))
  })

  it('an arc without a leaf, or too small for a door, is no door', () => {
    const page = twoRooms(18)
    page.arc(40, 20, 18, 0, 90, { style: THIN })
    page.segment(70, 10, 75, 10, THIN)
    page.arc(70, 10, 5, 0, 90, { style: THIN })
    expect(read(page).edges.doors).toHaveLength(0)
  })

  it('a furniture block in a room is no edge; one beside a wall is a fixture', () => {
    const page = twoRooms(18)
    page.segment(40, 20, 58, 20, THIN)
    page.arc(40, 20, 18, 0, 90, { style: THIN })
    // A 1 m × 0.5 m table in the middle of the right room, a counter 50 mm off the far wall.
    page.line(
      [
        [65, 45],
        [85, 45],
        [85, 55],
        [65, 55],
      ],
      THIN,
      true,
    )
    page.line(
      [
        [80, 70],
        [99, 70],
        [99, 79],
        [80, 79],
      ],
      THIN,
      true,
    )
    const firstTable = page.segmentCount - 8
    const firstCounter = page.segmentCount - 4
    const { read: r, map } = mapOf(page)
    expect(r.edges.classOf(firstTable)).toBe(EDGE_CLASS.symbol)
    expect(r.edges.symbolKindOf(firstTable)).toBe('furniture')
    expect(r.edges.symbolKindOf(firstCounter)).toBe('fixture')
    expect(faceAt(map, { x: 75, y: 50 })).toBe(faceAt(map, { x: 60, y: 30 }))
  })

  it('a closed block on a page without doors stays structure (a column, a pad)', () => {
    const page = twoRooms(18)
    page.line(
      [
        [65, 45],
        [85, 45],
        [85, 55],
        [65, 55],
      ],
      THIN,
      true,
    )
    const r = read(page)
    expect(r.edges.classOf(page.segmentCount - 1)).toBe(EDGE_CLASS.line)
  })
})

describe('wall bodies (RM-3)', () => {
  it('reads a wall from two parallel faces: centerline and thickness', () => {
    const page = new DrawnPage()
    // A wall 200 mm thick (4 mm at 1:50), 3 m long (60 mm), and a room's far wall 2 m away.
    page.segment(10, 10, 70, 10, WALL)
    page.segment(10, 14, 70, 14, WALL)
    page.segment(10, 54, 70, 54, WALL)
    const bodies = read(page).edges.wallBodies()
    expect(bodies).toHaveLength(1)
    const [body] = bodies
    expect(body.thicknessMm).toBeCloseTo(4)
    expect(body.thicknessRealMm).toBe(200)
    expect(body.centerline).toHaveLength(2)
    for (const p of body.centerline) expect(p.y).toBeCloseTo(12)
    const xs = body.centerline.map((p) => p.x).sort((a, b) => a - b)
    expect(xs[0]).toBeCloseTo(10)
    expect(xs[1]).toBeCloseTo(70)
    expect(body.faces.map((face) => face.a.y).sort((a, b) => a - b)).toEqual([10, 14])
  })

  it('joins the pieces of one wall broken at a junction', () => {
    const page = new DrawnPage()
    page.segment(10, 10, 40, 10, WALL)
    page.segment(40, 10, 70, 10, WALL)
    page.segment(10, 14, 70, 14, WALL)
    const bodies = read(page).edges.wallBodies()
    expect(bodies).toHaveLength(1)
    expect(Math.abs(bodies[0].centerline[1].x - bodies[0].centerline[0].x)).toBeCloseTo(60)
  })
})

describe('a detected swing as a hosted door’s flips (schema 117, HD23)', () => {
  const wall = { start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }
  const single = (hinge: number, closed: number, swingY: number) => ({
    kind: 'single' as const,
    hinge: { x: hinge, y: 0 },
    jamb: { a: { x: hinge, y: 0 }, b: { x: closed, y: 0 } },
    swing: { x: 0, y: swingY },
  })

  it('saves no flips for a hinge at the wall’s start end swinging to its right', () => {
    expect(pageDoorFlips(single(1000, 1900, -1), wall)).toEqual({})
  })

  it('flips the facing for a swing to the wall’s left and the hand for a hinge toward its end', () => {
    expect(pageDoorFlips(single(1000, 1900, 1), wall)).toEqual({ facingFlipped: true })
    expect(pageDoorFlips(single(1900, 1000, -1), wall)).toEqual({ handFlipped: true })
    expect(pageDoorFlips(single(1900, 1000, 1), wall)).toEqual({
      handFlipped: true,
      facingFlipped: true,
    })
    // Against the wall's start: the same door on the reversed wall reads mirrored both ways.
    expect(pageDoorFlips(single(1000, 1900, -1), { start: wall.end, end: wall.start })).toEqual({
      handFlipped: true,
      facingFlipped: true,
    })
  })

  it('gives a double door its facing only', () => {
    expect(pageDoorFlips({ ...single(1000, 2800, 1), kind: 'double' }, wall)).toEqual({
      facingFlipped: true,
    })
  })

  it('saves the swing as not set without a detected swing', () => {
    expect(pageDoorFlips(null, wall)).toEqual({ swingSet: false })
    expect(pageDoorFlips(single(1000, 1900, 0), wall)).toEqual({ swingSet: false })
  })
})
