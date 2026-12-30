/**
 * The edge classes added after 100 Main's A2.04: hatch fields of any size and wall ticks are hatch
 * (no edges, no wall bodies), fixture-sized closed clusters are marks, a stroke at the structure
 * weight is no arrow shaft, a heavy wall face broken by door openings stays solid, and a door leaf
 * drawn as a rectangle of separate strokes is the door's. Pages drawn at 1:50.
 */
import { describe, expect, it } from 'vitest'
import { EDGE_CLASS } from './edge-classes'
import { buildFaceMap, faceAt } from './face-map'
import { regionPage } from './regions'
import { DrawnPage } from './test-fixtures'

const RATIO = 50
const WALL = { widthMm: 0.5 }
const THIN = { widthMm: 0.13 }

const read = (page: DrawnPage, lines?: Parameters<DrawnPage['linework']>[0]) =>
  regionPage({ runs: [], linework: page.linework(lines), ratioAt: () => RATIO, openings: false })!

/** A room 0–100 × 0–80 drawn as one closed line. */
function room(): DrawnPage {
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
  return page
}

/** A swing door hinged at (40, 20) in a wall from (40, 0) to (40, 80) with an 18 mm opening. */
function withDoor(page: DrawnPage): DrawnPage {
  page.segment(40, 0, 40, 20, WALL)
  page.segment(40, 38, 40, 80, WALL)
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
  return page
}

/** 45° strokes `spacing` apart (across), each its own path, clipped to the box. */
function diagonalHatch(
  page: DrawnPage,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  spacing: number,
): number[] {
  const first = page.segmentCount
  const step = spacing * Math.SQRT2
  // Lines y = x + k.
  for (let k = box.minY - box.maxX + step / 2; k < box.maxY - box.minX; k += step) {
    const x0 = Math.max(box.minX, box.minY - k)
    const x1 = Math.min(box.maxX, box.maxY - k)
    if (x1 - x0 < 0.5) continue
    page.segment(x0, x0 + k, x1, x1 + k, THIN)
  }
  return Array.from({ length: page.segmentCount - first }, (_, i) => first + i)
}

describe('hatch fields and wall ticks (A2.04)', () => {
  it('a large diagonal hatch field is hatch: no wall bodies, one face, its boundary an edge', () => {
    const page = room()
    const boundary = page.segmentCount
    page.line(
      [
        [20, 20],
        [80, 20],
        [80, 60],
        [20, 60],
      ],
      THIN,
      true,
    )
    // Strokes 1.6 mm apart (80 mm at 1:50): each pair would be a wall body if they were lines.
    const hatch = diagonalHatch(page, { minX: 20, minY: 20, maxX: 80, maxY: 60 }, 1.6)
    expect(hatch.length).toBeGreaterThan(30)
    const r = read(page)
    for (const s of hatch) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.hatch)
    for (let s = boundary; s < boundary + 4; s++) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.line)
    expect(r.edges.wallBodies()).toHaveLength(0)
    const map = buildFaceMap({ read: r, at: null, gapRealMm: null })
    expect(faceAt(map, { x: 30, y: 50 })).toBe(faceAt(map, { x: 70, y: 25 }))
    expect(faceAt(map, { x: 30, y: 50 })).not.toBe(faceAt(map, { x: 10, y: 10 }))
  })

  it('a few parallel lines far apart stay lines', () => {
    const page = room()
    const first = page.segmentCount
    // From the floor's edge to the top, 7 mm apart across.
    for (let k = 0; k < 4; k++) page.segment(10 * k, 0, 10 * k + 20, 80, THIN)
    const r = read(page)
    for (let s = first; s < first + 4; s++) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.line)
  })

  it('ticks slanted across a wall are hatch; the wall is one body', () => {
    const page = room()
    const faces = page.segmentCount
    page.segment(0, 40, 100, 40, WALL)
    page.segment(0, 43, 100, 43, WALL)
    const ticks = page.segmentCount
    // A rated partition's ticks every 10 mm, each a bundle of three thin strokes at 60°.
    for (let x = 15; x <= 85; x += 10)
      for (let k = 0; k < 3; k++) page.segment(x + 0.1 * k, 40, x + 0.1 * k + 1.732, 43, THIN)
    const r = read(page)
    for (let s = ticks; s < page.segmentCount; s++)
      expect(r.edges.classOf(s)).toBe(EDGE_CLASS.hatch)
    expect(r.edges.classOf(faces)).toBe(EDGE_CLASS.line)
    expect(r.edges.classOf(faces + 1)).toBe(EDGE_CLASS.line)
    const bodies = r.edges.wallBodies()
    expect(bodies).toHaveLength(1)
    expect(bodies[0].thicknessRealMm).toBe(150)
    // No tick carried on across a room.
    const map = buildFaceMap({ read: r, at: null, gapRealMm: 1200 })
    expect(map.extensions).toHaveLength(0)
  })

  it('a wall with a slanted end is no tick', () => {
    const page = room()
    page.segment(0, 40, 50, 40, WALL)
    page.segment(0, 43, 51.732, 43, WALL)
    const end = page.segmentCount
    page.segment(50, 40, 51.732, 43, WALL)
    expect(read(page).edges.classOf(end)).toBe(EDGE_CLASS.line)
  })
})

describe('marks, shafts, gapped faces and leaves (A2.04)', () => {
  it('a fixture-sized closed cluster on a page with doors is a mark; a column-sized box stays', () => {
    const page = withDoor(room())
    // A downlight 130 mm across (2.6 mm), and a 250 mm box (5 mm, a column; furniture from 300).
    const light = page.segmentCount
    page.line(
      Array.from({ length: 10 }, (_, k): [number, number] => [
        70 + 1.3 * Math.cos((k * Math.PI) / 5),
        50 + 1.3 * Math.sin((k * Math.PI) / 5),
      ]),
      { widthMm: 0.08 },
      true,
    )
    const box = page.segmentCount
    page.line(
      [
        [80, 60],
        [85, 60],
        [85, 65],
        [80, 65],
      ],
      { widthMm: 0.08 },
      true,
    )
    const r = read(page)
    expect(r.edges.doors).toHaveLength(1)
    expect(r.edges.classOf(light)).toBe(EDGE_CLASS.symbol)
    expect(r.edges.symbolKindOf(light)).toBe('mark')
    expect(r.edges.classOf(box)).toBe(EDGE_CLASS.line)
  })

  it('a stroke at the structure weight with a head at its end is no arrow shaft', () => {
    // Annotation weight 0.08 (the most strokes), structure weight 0.30: the face is 0.2999 wide.
    const page = new DrawnPage()
    for (let k = 0; k < 12; k++) page.segment(5, 5 + k, 8, 5 + k, { widthMm: 0.08 })
    page.line(
      [
        [0, 0],
        [100, 0],
        [100, 80],
        [0, 80],
      ],
      { widthMm: 0.3 },
      true,
    )
    const face = page.segmentCount
    page.segment(20, 40, 60, 40, { widthMm: 0.2999 })
    // An open head's two strokes back from its end.
    page.segment(60, 40, 59, 40.6, { widthMm: 0.08 })
    page.segment(60, 40, 59, 39.4, { widthMm: 0.08 })
    expect(read(page).edges.classOf(face)).toBe(EDGE_CLASS.line)
  })

  it('a heavy wall face broken by door openings is solid on a page with doors', () => {
    const page = withDoor(room())
    // A wall face from the wall at x = 40 in two pieces either side of an opening, joined into one
    // line with a gap (shorter than a heavy dashed floor plate).
    const first = page.segmentCount
    page.segment(40, 60, 50, 60, WALL)
    page.segment(54, 60, 64, 60, WALL)
    const r = read(page, [[40, 60, 64, 60, [first, first + 1]]])
    for (let s = first; s < first + 2; s++) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.line)
  })

  it('a leaf drawn as a rectangle of separate strokes is all the door', () => {
    const page = room()
    page.segment(40, 0, 40, 20, WALL)
    page.segment(40, 38, 40, 80, WALL)
    const leaf = page.segmentCount
    page.segment(40, 20, 58, 20, THIN)
    page.segment(58, 20, 58, 20.9, THIN)
    page.segment(58, 20.9, 40, 20.9, THIN)
    page.arc(40, 20, 18, 0, 90, { style: THIN })
    const r = read(page)
    expect(r.edges.doors).toHaveLength(1)
    for (let s = leaf; s < leaf + 3; s++) expect(r.edges.classOf(s)).toBe(EDGE_CLASS.door)
    // The wall's end at the hinge stays the wall's.
    expect(r.edges.classOf(0)).toBe(EDGE_CLASS.line)
  })
})
