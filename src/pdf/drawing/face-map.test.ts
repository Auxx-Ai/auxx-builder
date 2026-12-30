/** The face map of Fill area. */
import { describe, expect, it } from 'vitest'
import { PDF_FILL_AREA } from '../../config/pdf-policy'
import {
  boundariesHash,
  buildFaceMap,
  type FaceMap,
  type FaceSegment,
  faceAt,
  faceLeaks,
  faceMapKey,
  faceMapRings,
  faceMapView,
  faceMask,
} from './face-map'
import { pointsBox, ringArea } from './region-raster'
import { EDGE_CLASS } from './edge-classes'
import { regionPage } from './regions'
import { DrawnPage, run } from './test-fixtures'

/** A sheet border around the drawing, so the rooms are not the page's edge. */
const border = (drawn: DrawnPage) =>
  drawn.line(
    [
      [-50, -50],
      [250, -50],
      [250, 150],
      [-50, 150],
    ],
    {},
    true,
  )

const room = (drawn: DrawnPage, x0: number, y0: number, x1: number, y1: number) =>
  drawn.line(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    {},
    true,
  )

/** Rooms 0..100 and 100..200 by 0..100; the wall between them has a 10 mm gap at y 40..50 (1 m at 1:100). */
function rooms(extra?: (drawn: DrawnPage) => void) {
  const drawn = new DrawnPage()
  room(drawn, 0, 0, 200, 100)
  drawn.segment(100, 0, 100, 40).segment(100, 50, 100, 100)
  border(drawn)
  extra?.(drawn)
  return regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 100 })!
}

const faceOf = (map: FaceMap, x: number, y: number) => {
  const label = faceAt(map, { x, y })
  expect(label).toBeGreaterThanOrEqual(0)
  return label
}

describe('the face map (FA-1)', () => {
  it('labels every face of the window once, the outside open', () => {
    const map = buildFaceMap({ read: rooms(), at: null, gapRealMm: null })
    expect(map.labels.length).toBe(map.cols * map.rows)
    // Through the door: both rooms are one face.
    const left = faceOf(map, 50, 50)
    expect(faceOf(map, 150, 50)).toBe(left)
    expect(map.faces[left].open).toBe(false)
    expect(map.faces[left].box.minX).toBeCloseTo(0, 0)
    expect(map.faces[left].box.maxX).toBeCloseTo(200, 0)
    // Between the rooms and the sheet border: closed; past the border: open, with its leaks.
    const between = faceOf(map, -20, 50)
    expect(between).not.toBe(left)
    expect(map.faces[between].open).toBe(false)
    const outside = faceAt(map, { x: map.window.minX + 0.1, y: map.window.minY + 0.1 })
    expect(map.faces[outside].open).toBe(true)
    expect(faceLeaks(map, outside).length).toBeGreaterThan(0)
    expect(faceLeaks(map, left)).toEqual([])
    // On a line: no face, unless a little slack is allowed.
    expect(faceAt(map, { x: 100, y: 20 })).toBe(-1)
    expect(faceAt(map, { x: 100, y: 20 }, 2)).toBeGreaterThanOrEqual(0)
  })

  it('closes a door gap with a chord up to the gap size (real mm at the scale)', () => {
    const read = rooms()
    const small = buildFaceMap({ read, at: null, gapRealMm: 500 })
    expect(faceOf(small, 50, 50)).toBe(faceOf(small, 150, 50))
    const map = buildFaceMap({ read, at: null, gapRealMm: 1100 })
    expect(map.gapMm).toBeCloseTo(11)
    expect(map.chords.length).toBeGreaterThan(0)
    const left = faceOf(map, 50, 50)
    const right = faceOf(map, 150, 50)
    expect(left).not.toBe(right)
    expect(map.faces[left].box.maxX).toBeCloseTo(100, 0)
  })

  it('caps the gap on paper, so a large scale bridges no more than a small one (RM-1)', () => {
    // At 1/4" = 1'-0" (1:48) a 20 mm doorway on paper: 1.2 m real would be 25 mm and close it.
    const drawn = new DrawnPage()
    room(drawn, 0, 0, 200, 100)
    drawn.segment(100, 0, 100, 40).segment(100, 60, 100, 100)
    border(drawn)
    const read = regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 48 })!
    const map = buildFaceMap({ read, at: null, gapRealMm: 1200 })
    expect(map.gapMm).toBeCloseTo(PDF_FILL_AREA.maxGapPaperMm)
    expect(faceOf(map, 150, 50)).toBe(faceOf(map, 50, 50))
    // The key is the real gap's: the cap is the same for every map.
    expect(map.key).toBe(buildFaceMap({ read, at: null, gapRealMm: 1200 }).key)
  })

  it('leaves out the gridlines it is given, even drawn solid (RM-1)', () => {
    // One room 0..200 by 0..100, a solid gridline across it at x 100 out past its walls.
    const drawn = new DrawnPage()
    room(drawn, 0, 0, 200, 100)
    drawn.segment(100, -30, 100, 130)
    border(drawn)
    const read = (gridLines: { a: { x: number; y: number }; b: { x: number; y: number } }[]) =>
      regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 100, gridLines })!
    const cut = buildFaceMap({ read: read([]), at: null, gapRealMm: 1200 })
    expect(faceOf(cut, 150, 50)).not.toBe(faceOf(cut, 50, 50))
    const line = { a: { x: 100, y: -30 }, b: { x: 100, y: 130 } }
    const map = buildFaceMap({ read: read([line]), at: null, gapRealMm: 1200 })
    const whole = faceOf(map, 50, 50)
    expect(faceOf(map, 150, 50)).toBe(whole)
    expect(map.faces[whole].open).toBe(false)
  })

  it('carries a line that stops short of a wall on to it before chords (SYM-2)', () => {
    const read = rooms((drawn) => drawn.segment(0, 70, 96, 70))
    const map = buildFaceMap({ read, at: null, gapRealMm: 1500 })
    expect(map.extensions).toHaveLength(1)
    expect(map.extensions[0].b.x).toBeCloseTo(100, 1)
    expect(faceOf(map, 50, 80)).not.toBe(faceOf(map, 50, 20))
    expect(buildFaceMap({ read, at: null, gapRealMm: null }).extensions).toEqual([])
  })

  it('splits a room along a boundary drawn in the session', () => {
    const read = rooms()
    const boundaries = [{ a: { x: 60, y: 0 }, b: { x: 60, y: 100 } }]
    const map = buildFaceMap({ read, at: null, gapRealMm: 1500, boundaries })
    expect(faceOf(map, 30, 50)).not.toBe(faceOf(map, 80, 50))
    expect(map.key).not.toBe(buildFaceMap({ read, at: null, gapRealMm: 1500 }).key)
  })

  it('keeps an open face open: it leaks out of the window', () => {
    const drawn = new DrawnPage().line(
      [
        [0, 0],
        [100, 0],
        [100, 100],
      ],
      {},
    )
    const map = buildFaceMap({
      read: regionPage({ runs: [], linework: drawn.linework() })!,
      at: null,
      gapRealMm: null,
    })
    const label = faceOf(map, 60, 30)
    expect(map.faces[label].open).toBe(true)
    expect(faceLeaks(map, label).length).toBeGreaterThan(0)
  })

  it('leaves a column standing in a room as a hole of the room, its inside a face of its own', () => {
    const read = rooms((drawn) =>
      drawn.fill([
        [
          [40, 60],
          [50, 60],
          [50, 70],
          [40, 70],
        ],
      ]),
    )
    const map = buildFaceMap({ read, at: null, gapRealMm: 1500 })
    const left = faceOf(map, 20, 20)
    const column = faceOf(map, 45, 65)
    expect(column).not.toBe(left)
    const [part, ...more] = faceMapRings(map, faceMask(map, left))
    expect(more).toEqual([])
    expect(part.holes.length).toBe(1)
    expect(ringArea(part.outer)).toBeGreaterThan(0)
    expect(ringArea(part.holes[0])).toBeLessThan(0)
    // About the room less the column (within the cells along the walls).
    const net = ringArea(part.outer) + ringArea(part.holes[0])
    expect(net).toBeGreaterThan(100 * 100 - 100 - 100 * 4 * map.cell * 2)
    expect(net).toBeLessThan(100 * 100)
    const hole = pointsBox(part.holes[0])
    expect(hole.minX).toBeCloseTo(40, 0)
    expect(hole.maxY).toBeCloseTo(70, 0)
    // The room and the column's inside: two parts (the column's edge between them), the column an
    // island in the room's hole.
    const both = faceMapRings(map, faceMask(map, [left, column]))
    expect(both.length).toBe(2)
    expect(both[0].holes.length).toBe(1)
    expect(both[1].holes).toEqual([])
    const island = pointsBox(both[1].outer)
    expect(island.minX).toBeGreaterThan(hole.minX)
    expect(island.maxX).toBeLessThan(hole.maxX)
    // Two rooms apart: two parts.
    expect(faceMapRings(map, faceMask(map, [left, faceOf(map, 150, 50)])).length).toBe(2)
  })

  it('does not split a face at a line that ends inside it (T-junctions, dangling pieces)', () => {
    const read = rooms((drawn) => {
      // A partition from the bottom wall stopping short of the top, and a leader in the air.
      drawn.segment(150, 0, 150, 70)
      drawn.segment(120, 80, 135, 90)
      // A full partition across the left room meeting both walls in Ts.
      drawn.segment(0, 30, 100, 30)
    })
    const map = buildFaceMap({ read, at: null, gapRealMm: 1500 })
    expect(faceOf(map, 120, 20)).toBe(faceOf(map, 180, 20))
    expect(faceOf(map, 128, 85)).toBe(faceOf(map, 180, 20))
    expect(faceOf(map, 50, 10)).not.toBe(faceOf(map, 50, 60))
  })

  it('takes the view holding the point as its window', () => {
    const drawn = new DrawnPage()
    room(drawn, 0, 0, 100, 100)
    room(drawn, 300, 0, 400, 100)
    const views = [
      { boxMm: { minX: -10, minY: -10, maxX: 110, maxY: 110 } },
      { boxMm: { minX: 290, minY: -10, maxX: 410, maxY: 110 } },
    ]
    const read = regionPage({ runs: [], linework: drawn.linework(), views })!
    const map = buildFaceMap({ read, at: { x: 350, y: 50 }, gapRealMm: null })
    expect(map.window).toEqual(views[1].boxMm)
    expect(faceAt(map, { x: 50, y: 50 })).toBe(-1)
    expect(map.faces[faceOf(map, 350, 50)].open).toBe(false)
    expect(faceMapView(views, { x: 350, y: 50 })).toBe(1)
    expect(faceMapView(views, { x: 200, y: 50 })).toBe(-1)
    expect(faceMapView(views, null)).toBe(-1)
  })

  it('keys maps by page, view, gap, boundaries, cell and necks', () => {
    const base = { pageKey: 'doc|p1', view: 0, gapRealMm: 1200 }
    const key = faceMapKey(base)
    // The door width split at necks; none and 0 are the same map.
    expect(faceMapKey({ ...base, maxDoorRealMm: 1800 })).not.toBe(key)
    expect(faceMapKey({ ...base, maxDoorRealMm: 0 })).toBe(key)
    expect(faceMapKey({ ...base, gapRealMm: 1000 })).not.toBe(key)
    expect(faceMapKey({ ...base, view: 1 })).not.toBe(key)
    expect(faceMapKey({ ...base, cellMm: 0.5 })).not.toBe(key)
    const edge = [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }]
    expect(faceMapKey({ ...base, boundaries: edge })).not.toBe(key)
    expect(boundariesHash(edge)).toBe(boundariesHash([{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }]))
    expect(boundariesHash(edge)).not.toBe(
      boundariesHash([{ a: { x: 1, y: 2 }, b: { x: 3, y: 5 } }]),
    )
    expect(boundariesHash([])).toBe('-')
  })

  describe('dimension lines (RM-1)', () => {
    const WALL = { widthMm: 0.5 }
    const THIN = { widthMm: 0.13 }
    /**
     * Rooms 0..100 and 100..200 by 0..100 drawn at the wall weight at 1/8" (96), a thin sheet border
     * and thin casework in the right room (the page's annotation weight); `extra` draws across the
     * left room at y 60 and returns its first segment.
     */
    function plan(extra: (drawn: DrawnPage) => number) {
      const drawn = new DrawnPage()
      room(drawn, 0, 0, 200, 100)
      drawn.line(
        [
          [0, 0],
          [200, 0],
          [200, 100],
          [0, 100],
        ],
        WALL,
        true,
      )
      drawn.segment(100, 0, 100, 40, WALL).segment(100, 50, 100, 100, WALL)
      drawn.line(
        [
          [-50, -50],
          [250, -50],
          [250, 150],
          [-50, 150],
        ],
        THIN,
        true,
      )
      for (let k = 0; k < 4; k++)
        drawn.line(
          [
            [170, 10 + 20 * k],
            [190, 10 + 20 * k],
            [190, 20 + 20 * k],
            [170, 20 + 20 * k],
          ],
          THIN,
          true,
        )
      const first = extra(drawn)
      // 31'-6" over 100 mm at 1/8": the text centred over the left room.
      const runs = [run(`31'-6"`, 45.5, 61)]
      return { read: regionPage({ runs, linework: drawn.linework(), ratioAt: () => 96 })!, first }
    }

    it('takes a tick-ended dimension line with its text across a room as annotation', () => {
      const { read, first } = plan((drawn) => {
        const first = drawn.segmentCount
        drawn.segment(0, 60, 100, 60, THIN)
        // Heavy ticks at 45° across the witness points, and the white mask behind the text whose
        // lower side lies just under the baseline.
        drawn.segment(-1, 59, 1, 61, { widthMm: 0.45 }).segment(99, 59, 101, 61, { widthMm: 0.45 })
        drawn.fill(
          [
            [
              [45, 60.9],
              [55, 60.9],
              [55, 64],
              [45, 64],
            ],
          ],
          '#ffffff',
        )
        return first
      })
      expect(read.edges.classOf(first)).toBe(EDGE_CLASS.annotation)
      expect(read.edges.classOf(first + 1)).toBe(EDGE_CLASS.annotation)
      expect(read.edges.classOf(first + 2)).toBe(EDGE_CLASS.annotation)
      const map = buildFaceMap({ read, at: null, gapRealMm: 1500 })
      expect(faceOf(map, 50, 30)).toBe(faceOf(map, 50, 80))
    })

    it('keeps a wall with a dimension text beside it as an edge', () => {
      const { read, first } = plan((drawn) => {
        const first = drawn.segmentCount
        drawn.segment(0, 60, 100, 60, WALL)
        return first
      })
      expect(read.edges.classOf(first)).toBe(EDGE_CLASS.line)
      const map = buildFaceMap({ read, at: null, gapRealMm: 1500 })
      expect(faceOf(map, 50, 30)).not.toBe(faceOf(map, 50, 80))
    })
  })

  // Comparing the whole map takes some seconds: more on a loaded machine than the default allows.
  it('is structured-cloneable', { timeout: 30_000 }, () => {
    const map = buildFaceMap({ read: rooms(), at: null, gapRealMm: 1500, pageKey: 'p' })
    const copy = structuredClone(map)
    expect(copy.labels).toEqual(map.labels)
    expect(copy.faces).toEqual(map.faces)
    expect(copy.key.startsWith('p|v-1|g1500')).toBe(true)
  })
})

/**
 * Rooms 0..100 and 100..200 by 0..100 at 1:100, the wall between them drawn twice (two pieces
 * either side of a door at y 40..50, joined as one line as the reader joins them), and a gridline
 * across both at y = 60 drawn as separate dashes, each drawn twice (as Block 6's A2.20 draws its
 * gridlines), joined as one line: `pattern` gives the dashes and gaps along it, repeated.
 */
function gridlinePage(pattern: number[]) {
  const drawn = new DrawnPage()
  room(drawn, 0, 0, 200, 100)
  border(drawn)
  const lines: [number, number, number, number, number[]][] = []
  const wall = drawn.segmentCount
  for (let k = 0; k < 2; k++) drawn.segment(100, 0, 100, 40).segment(100, 50, 100, 100)
  lines.push([100, 0, 100, 100, [wall, wall + 1, wall + 2, wall + 3]])
  const grid: number[] = []
  let x = -30
  for (let k = 0; x < 230; k = (k + 2) % pattern.length) {
    const to = Math.min(x + pattern[k], 230)
    for (let copy = 0; copy < 2; copy++) {
      grid.push(drawn.segmentCount)
      drawn.segment(x, 60, to, 60, { widthMm: 0.1 })
    }
    x = to + pattern[k + 1]
  }
  lines.push([-30, 60, 230, 60, grid])
  const read = regionPage({ runs: [], linework: drawn.linework(lines), ratioAt: () => 100 })!
  return { read, wall, grid }
}

const alongGridline = (segments: readonly FaceSegment[]) =>
  segments.filter((s) => Math.abs(s.a.y - 60) < 0.5 && Math.abs(s.b.y - 60) < 0.5)

describe('dashes drawn as separate strokes (RM-1)', () => {
  it('a gridline of dashes drawn twice is one dashed line: no edge, no chords between its dashes', () => {
    const { read, wall, grid } = gridlinePage([12.7, 3.2])
    for (const s of grid) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.dashed)
    const map = buildFaceMap({ read, at: null, gapRealMm: PDF_FILL_AREA.defaultGapRealMm })
    expect(faceOf(map, 50, 30)).toBe(faceOf(map, 50, 80))
    expect(faceOf(map, 150, 30)).toBe(faceOf(map, 150, 80))
    expect(alongGridline(map.chords)).toEqual([])
    expect(alongGridline(map.extensions)).toEqual([])
    // The wall drawn twice keeps its one door: a line, the door closed by a chord.
    for (let s = wall; s < wall + 4; s++) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.line)
    expect(faceOf(map, 50, 30)).not.toBe(faceOf(map, 150, 30))
    expect(map.chords.some((chord) => chord.a.x === 100 && chord.b.x === 100)).toBe(true)
  })

  it('a dash-dot gridline drawn so is recognised: short dashes dashed, dots dash-dot', () => {
    for (const [pattern, cls] of [
      [[12.7, 3.2, 1.6, 3.2], EDGE_CLASS.dashed],
      [[12.7, 3.2, 0.2, 3.2], EDGE_CLASS.annotation],
    ] as const) {
      const { read, grid } = gridlinePage([...pattern])
      for (const s of grid) expect(read.edges.classOf(s)).toBe(cls)
      const map = buildFaceMap({ read, at: null, gapRealMm: PDF_FILL_AREA.defaultGapRealMm })
      expect(faceOf(map, 50, 30)).toBe(faceOf(map, 50, 80))
      expect(alongGridline(map.chords)).toEqual([])
    }
  })
})

describe('mask rings', () => {
  it('traces nested parts with their holes, outer loops counterclockwise and holes clockwise', () => {
    // 12 × 12 cells of 1 mm: a frame 0..12 (hole 2..10), an island 4..8 in it with a hole 5..7.
    const grid = { box: { minX: 0, minY: 0, maxX: 12, maxY: 12 }, cell: 1, cols: 12, rows: 12 }
    const mask = new Uint8Array(144)
    const inBox = (c: number, r: number, a: number, b: number) => c >= a && c < b && r >= a && r < b
    for (let r = 0; r < 12; r++)
      for (let c = 0; c < 12; c++)
        if (
          (inBox(c, r, 0, 12) && !inBox(c, r, 2, 10)) ||
          (inBox(c, r, 4, 8) && !inBox(c, r, 5, 7))
        )
          mask[r * 12 + c] = 1
    const parts = faceMapRings(grid, mask, 0.4)
    expect(parts.map((part) => part.holes.length)).toEqual([1, 1])
    expect(ringArea(parts[0].outer)).toBeCloseTo(144)
    expect(ringArea(parts[0].holes[0])).toBeCloseTo(-64)
    expect(ringArea(parts[1].outer)).toBeCloseTo(16)
    expect(ringArea(parts[1].holes[0])).toBeCloseTo(-4)
    expect(parts[0].cellCount).toBe(144 - 64)
  })
})
