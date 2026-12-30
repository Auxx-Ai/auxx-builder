/**
 * Slab region detection, stage 1: match lines read with their sheet and drawn as hard edges,
 * halftone strokes no edges, and a callout with no leader labelling the face it sits in.
 */
import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import { EDGE_CLASS, heavy, preparePage, shapeHash, strokeWeightMm } from './edge-classes'
import { buildFaceMap, faceAt } from './face-map'
import { readMatchLines } from './match-lines'
import { pointsBox } from './region-raster'
import {
  EDGE_CODE,
  OPENING_SEARCH,
  pickRegion,
  readOpenings,
  readOpeningsReport,
  readRegions,
  regionPage,
  stepDepthOf,
  stepThickness,
} from './regions'
import { segmentIndex } from './segment-index'
import { DrawnPage, run } from './test-fixtures'

const MATCH = { widthMm: 0.85, stroke: '#000000' }
const GRID = { widthMm: 0.13, stroke: '#000000' }

/**
 * A room 0..200 × 0..100 split at x = 120 by a match line 180 long (dashes drawn one per path, joined as
 * one line), a thin dash-dot gridline at x = 60, and what `extra` adds.
 */
function page(extra?: (drawn: DrawnPage, runs: PdfTextRun[]) => void) {
  const drawn = new DrawnPage().line(
    [
      [0, 0],
      [200, 0],
      [200, 100],
      [0, 100],
    ],
    {},
    true,
  )
  const runs: PdfTextRun[] = []
  extra?.(drawn, runs)
  const lines: [number, number, number, number, number[]][] = []
  // The match line: dashes 8 long, gaps 4, from y = -40 to 140.
  const first = drawn.segmentCount
  const dashes: number[] = []
  for (let y = -40; y < 140; y += 12) {
    drawn.segment(120, y, 120, Math.min(y + 8, 140), MATCH)
    dashes.push(first + dashes.length)
  }
  lines.push([120, -40, 120, 140, dashes])
  // The gridline: dash-dot, thin.
  const grid: number[] = []
  const start = drawn.segmentCount
  for (let y = -20; y < 120; y += 10) {
    drawn.segment(60, y, 60, y + 6, GRID)
    drawn.segment(60, y + 7.5, 60, y + 8, GRID)
    grid.push(start + grid.length, start + grid.length + 1)
  }
  lines.push([60, -20, 60, 120, grid])
  return { linework: drawn.linework(lines), runs }
}

describe('match lines', () => {
  it('reads a heavy phantom line with the sheet along it, not the gridline or a beam tag', () => {
    const { linework, runs } = page((_, texts) => {
      texts.push(run('SEE S2.B7B', 124, 40, 2.5, 90), run('B4', 116, 80))
    })
    const lines = readMatchLines(linework, runs)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ sheet: 'S2.B7B', confidence: 0.95 })
    expect(lines[0].a.x).toBeCloseTo(120)
  })

  it('takes a heavy phantom line without text at medium confidence; a bare tag names no sheet', () => {
    const { linework, runs } = page((_, texts) => texts.push(run('B4', 116, 80)))
    expect(readMatchLines(linework, runs)).toMatchObject([{ sheet: null, confidence: 0.6 }])
  })

  it('reads one whose dashes are each drawn twice: the gaps count, not the sum of the pieces', () => {
    const drawn = new DrawnPage()
    const dashes: number[] = []
    for (let y = -40; y < 140; y += 12)
      for (let copy = 0; copy < 2; copy++) {
        dashes.push(drawn.segmentCount)
        drawn.segment(120, y, 120, Math.min(y + 8, 140), MATCH)
      }
    const linework = drawn.linework([[120, -40, 120, 140, dashes]])
    expect(readMatchLines(linework, [run('MATCH LINE', 124, 40, 2.5, 90)])).toHaveLength(1)
  })
})

describe('regions at match lines and halftone (stage 1)', () => {
  /** A "14" CONC SLAB" callout leadered to a dot at (30, 50), and a thin grey line across. */
  const callout = (drawn: DrawnPage, runs: PdfTextRun[]) => {
    runs.push(run('14" CONC SLAB', 10, 80), run('SEE S2.B7B', 124, 40, 2.5, 90))
    drawn.segment(30, 79, 30, 50.6)
    drawn.fill(
      [
        [
          [29.6, 49.6],
          [30.4, 49.6],
          [30.4, 50.4],
          [29.6, 50.4],
        ],
      ],
      '#000000',
    )
    // Halftone across the room: never an edge.
    drawn.segment(0, 30, 200, 30, { widthMm: 0.13, stroke: '#b3b3b3' })
  }

  it('the region stops at the match line and continues on its sheet; halftone does not cut it', () => {
    const { linework, runs } = page(callout)
    const result = readRegions({ runs, linework })
    expect(result.matchLines).toMatchObject([{ sheet: 'S2.B7B' }])
    const slab = result.callouts.find((c) => c.text === '14" CONC SLAB')!
    const candidate = slab.candidates[0]
    expect(candidate.status).toBe('closed')
    const box = pointsBox(candidate.outline)
    expect(box.maxX).toBeCloseTo(120, 0)
    expect(box.minY).toBeCloseTo(0, 0)
    expect(box.maxY).toBeCloseTo(100, 0)
    expect(candidate.closedBy).toContain('match')
    expect(candidate.continues).toEqual([{ sheet: 'S2.B7B' }])
  })

  it('a slab phrase with no leader labels the face it sits in, at medium confidence', () => {
    const { linework, runs } = page((drawn, texts) => {
      callout(drawn, texts)
      texts.push(run('12" CONC SLAB', 150, 50))
    })
    const slab = readRegions({ runs, linework }).callouts.find((c) => c.text === '12" CONC SLAB')!
    expect(slab.inFace).toBe(true)
    expect(slab.candidates[0].status).toBe('closed')
    const box = pointsBox(slab.candidates[0].outline)
    expect(box.minX).toBeCloseTo(120, 0)
    expect(box.maxX).toBeCloseTo(200, 0)
    expect(slab.confidence).toBeLessThanOrEqual(0.65)
  })
})

describe('Pick region (R6, R7)', () => {
  /** Rooms 0..100 and 100..200 by 0..100; the wall between them has a gap at y 40..50. */
  const rooms = () => {
    const drawn = new DrawnPage()
      .line(
        [
          [0, 0],
          [200, 0],
          [200, 100],
          [0, 100],
        ],
        {},
        true,
      )
      .segment(100, 0, 100, 40)
      .segment(100, 50, 100, 100)
      // A sheet border, so the rooms are not the page's edge.
      .line(
        [
          [-50, -50],
          [250, -50],
          [250, 150],
          [-50, 150],
        ],
        {},
        true,
      )
    // At 1:100: the 10 mm gap is a 1 m door.
    return regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 100 })!
  }

  it('fills the face at the point; a gap leaks and shows where', () => {
    const pick = pickRegion(rooms(), { x: 50, y: 50 })!
    expect(pick.candidate.status).toBe('closed')
    // Through the gap into the other room: both rooms.
    expect(pointsBox(pick.candidate.outline)).toMatchObject({ minX: 0, maxX: 200 })
    const inside = regionPage({
      runs: [],
      linework: new DrawnPage()
        .line(
          [
            [0, 0],
            [100, 0],
            [100, 100],
          ],
          {},
        )
        .linework(),
    })!
    const open = pickRegion(inside, { x: 60, y: 30 })!
    expect(open.candidate.status).toBe('open')
    expect(open.leaks.length).toBeGreaterThan(0)
  })

  it('closes a gap by chords up to a length, or by an edge the user draws', () => {
    const page = rooms()
    const chorded = pickRegion(page, { x: 50, y: 50 }, { maxChordRealMm: 1500 })!
    expect(chorded.candidate.status).toBe('closed')
    expect(pointsBox(chorded.candidate.outline).maxX).toBeCloseTo(100, 0)
    const drawnEdge = pickRegion(
      page,
      { x: 50, y: 50 },
      { extraEdges: [{ a: { x: 100, y: 35 }, b: { x: 100, y: 55 } }] },
    )!
    expect(pointsBox(drawnEdge.candidate.outline).maxX).toBeCloseTo(100, 0)
  })
})

describe('arrow shafts (pdf-fill-area.md)', () => {
  // A closed 0..100 room whose right wall (x 100) ends at y 60 where two short strokes run back from it
  // like an open arrowhead (an X'd box's diagonals meeting a slab edge on TOWER1 S2.02A).
  const drawn = (widthMm: number) =>
    new DrawnPage()
      .line(
        [
          [100, 60],
          [0, 60],
          [0, 0],
          [100, 0],
        ],
        { widthMm: 0.35 },
      )
      .segment(100, 0, 100, 60, { widthMm })
      .segment(100, 60, 103, 56, { widthMm: 0.17 })
      .segment(100, 60, 97, 56, { widthMm: 0.17 })

  it('a wall line meeting a V stays an edge; a thin shaft with a head is no edge', () => {
    const wall = regionPage({ runs: [], linework: drawn(0.35).linework() })!
    expect(pickRegion(wall, { x: 50, y: 30 })!.candidate.status).toBe('closed')
    const shaft = regionPage({ runs: [], linework: drawn(0.13).linework() })!
    expect(pickRegion(shaft, { x: 50, y: 30 })!.candidate.status).toBe('open')
  })
})

describe('traced outlines along a drawn edge', () => {
  it("lies on the edge, not a zigzag of cells (an X'd slot under a half X'd box, S2.02A of TOWER1)", () => {
    // Page mm as read from the sheet: a slot X'd corner to corner, and above its left end a box
    // X'd the same way whose lower triangle opens into the slot (the box has no bottom side).
    const drawn = new DrawnPage()
      .line(
        [
          [622.68, 497.12],
          [663.45, 497.12],
          [663.45, 475.4],
          [601.01, 475.4],
          [601.01, 497.12],
          [601.01, 525.1],
          [622.68, 525.1],
          [622.68, 497.12],
        ],
        {},
      )
      .segment(601.01, 497.12, 663.45, 475.4)
      .segment(663.45, 497.12, 601.01, 475.4)
      .segment(622.68, 525.1, 601.01, 497.12)
      .segment(601.01, 525.1, 622.68, 497.12)
      // A sheet border, so the slot is not the page's edge.
      .line(
        [
          [550, 430],
          [720, 430],
          [720, 580],
          [550, 580],
        ],
        {},
        true,
      )
    const { openings } = readRegions({ runs: [], linework: drawn.linework() })
    const slot = openings.find((opening) => pointsBox(opening.outline).maxX > 660)!
    // The slot and the box's lower triangle: six corners, the apex at the box's X crossing.
    const corners = slot.outline.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])
    expect(corners).toHaveLength(6)
    expect(corners).toContainEqual([611.8, 511.1])
  })
})

describe("X'd openings (readOpenings)", () => {
  /** A sheet border, so nothing is the page's edge. */
  const border = (drawn: DrawnPage, x1 = 200, y1 = 200) =>
    drawn.line(
      [
        [0, 0],
        [x1, 0],
        [x1, y1],
        [0, y1],
      ],
      {},
      true,
    )

  it('takes the whole L for an X spanning one leg near its end', () => {
    const drawn = border(new DrawnPage())
      // An L with 15 mm legs, 60 mm overall.
      .line(
        [
          [20, 20],
          [80, 20],
          [80, 35],
          [35, 35],
          [35, 80],
          [20, 80],
        ],
        {},
        true,
      )
      // The X across the far end of the upright leg.
      .segment(20, 65, 35, 80)
      .segment(35, 65, 20, 80)
    const openings = readOpenings({ runs: [], linework: drawn.linework() })
    expect(openings).toHaveLength(1)
    expect(openings[0].areaMm2).toBeCloseTo(60 * 15 + 45 * 15, -1)
  })

  it("drops an X'd box inside an X'd void found before it", () => {
    const drawn = border(new DrawnPage())
      // The small X'd box first in the page's order, in a corner of the void.
      .line(
        [
          [25, 25],
          [35, 25],
          [35, 35],
          [25, 35],
        ],
        {},
        true,
      )
      .segment(25, 25, 35, 35)
      .segment(35, 25, 25, 35)
      .line(
        [
          [20, 20],
          [80, 20],
          [80, 60],
          [20, 60],
        ],
        {},
        true,
      )
      .segment(20, 20, 80, 60)
      .segment(80, 20, 20, 60)
    const openings = readOpenings({ runs: [], linework: drawn.linework() })
    expect(openings).toHaveLength(1)
    expect(openings[0].areaMm2).toBeCloseTo(60 * 40, -1)
    // The small box's diagonals stay with it (no edges of other readers).
    expect(openings[0].diagonals).toHaveLength(4)
  })

  it('shares the pair budget across the sheet and says when it ran out', () => {
    const drawn = border(new DrawnPage(), 460, 460)
    // A field of loose X's (no faces) in one corner, more than the budget, drawn first.
    const side = Math.ceil(Math.sqrt(OPENING_SEARCH.maxPairs + 25))
    for (let r = 0; r < side; r++)
      for (let c = 0; c < side; c++) {
        const x = 10 + 6 * c
        const y = 10 + 6 * r
        drawn.segment(x, y, x + 3, y + 3).segment(x + 3, y, x, y + 3)
      }
    // An X'd box far off, drawn last.
    drawn
      .line(
        [
          [400, 400],
          [440, 400],
          [440, 430],
          [400, 430],
        ],
        {},
        true,
      )
      .segment(400, 400, 440, 430)
      .segment(440, 400, 400, 430)
    const report = readOpeningsReport({ runs: [], linework: drawn.linework() })
    expect(report.truncated).toBe(true)
    expect(report.openings).toHaveLength(1)
    expect(pointsBox(report.openings[0].outline).minX).toBeCloseTo(400, 0)
  })

  it('is not truncated on an ordinary sheet', () => {
    const drawn = border(new DrawnPage())
      .line(
        [
          [20, 20],
          [60, 20],
          [60, 50],
          [20, 50],
        ],
        {},
        true,
      )
      .segment(20, 20, 60, 50)
      .segment(60, 20, 20, 50)
    const report = readOpeningsReport({ runs: [], linework: drawn.linework() })
    expect(report.truncated).toBe(false)
    expect(report.openings).toHaveLength(1)
  })
})

// ── SYM-1 and SYM-2 ──────────────────────────────────

/** A room 0..200 × 0..100 inside a sheet border, at 1:100, with what `extra` adds. */
function symbolPage(
  extra?: (drawn: DrawnPage, runs: PdfTextRun[]) => void,
  style: Partial<{ widthMm: number; dashed: boolean }> = {},
) {
  const drawn = new DrawnPage()
    .line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      style,
      true,
    )
    .line(
      [
        [-50, -50],
        [250, -50],
        [250, 150],
        [-50, 150],
      ],
      {},
      true,
    )
  const runs: PdfTextRun[] = []
  extra?.(drawn, runs)
  return { drawn, runs }
}

const segmentsOf = (drawn: DrawnPage, draw: () => void) => {
  const first = drawn.segmentCount
  draw()
  return Array.from({ length: drawn.segmentCount - first }, (_, k) => first + k)
}

/** A slab step mark: a 6 mm line along y from x, with 8 short diagonals (unflagged hatch) under it. */
const stepMark = (drawn: DrawnPage, x: number, y: number) => {
  const line = segmentsOf(drawn, () => drawn.segment(x, y, x + 6, y, { widthMm: 0.08 }))
  const hatch = segmentsOf(drawn, () => {
    for (let k = 0; k < 8; k++)
      drawn.segment(x + 0.3 + 0.7 * k, y - 2, x + 2.3 + 0.7 * k, y, { widthMm: 0.08 })
  })
  return { line, hatch }
}

describe('edge classes (SYM-1)', () => {
  it('a framed callout: the frame is annotation, never its leader; the slab is the whole room', () => {
    let frame: number[] = []
    const { drawn, runs } = symbolPage((d, texts) => {
      texts.push(run('8" SLAB', 90, 50))
      frame = segmentsOf(d, () =>
        d.line(
          [
            [89, 49],
            [101.5, 49],
            [101.5, 53.5],
            [89, 53.5],
          ],
          { widthMm: 0.08 },
          true,
        ),
      )
    })
    const linework = drawn.linework()
    const read = regionPage({ runs, linework, ratioAt: () => 100 })!
    for (const s of frame) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.annotation)
    const slab = readRegions({ runs, linework, ratioAt: () => 100 }).callouts[0]
    expect(slab.inFace).toBe(true)
    expect(slab.candidates[0].status).toBe('closed')
    expect(pointsBox(slab.candidates[0].outline)).toMatchObject({ minX: 0, maxX: 200 })
  })

  it('a step mark floating in the slab is a symbol and its hatch hatch; joined to a wall it is structure', () => {
    let floating = { line: [] as number[], hatch: [] as number[] }
    let joined = { line: [] as number[], hatch: [] as number[] }
    const { drawn, runs } = symbolPage((d) => {
      floating = stepMark(d, 40, 50)
      // A column fill the second mark's line runs into.
      d.fill([
        [
          [146, 40],
          [150, 40],
          [150, 60],
          [146, 60],
        ],
      ])
      joined = stepMark(d, 140, 50)
    })
    const read = regionPage({ runs, linework: drawn.linework(), ratioAt: () => 100 })!
    for (const s of floating.hatch) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.hatch)
    for (const s of floating.line) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.symbol)
    for (const s of joined.hatch) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.hatch)
    // Joined to the column, with hatch on one side: a step, an edge of its own kind.
    for (const s of joined.line) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.step)
    // Symbols are no edges: the floating mark does not split the room.
    expect(read.edges.kind[floating.line[0]]).toBe(0)
  })

  it('a closed shape without text (a column outline) floating in the slab stays structure', () => {
    let column: number[] = []
    const { drawn, runs } = symbolPage((d) => {
      column = segmentsOf(d, () =>
        d.line(
          [
            [50, 50],
            [54, 50],
            [54, 54],
            [50, 54],
          ],
          {},
          true,
        ),
      )
    })
    const read = regionPage({ runs, linework: drawn.linework() })!
    for (const s of column) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.line)
  })

  it('a heavy dashed floor plate is structure and closes the face map; a beam pair stays dashed', () => {
    let beam: number[] = []
    let plate: number[] = []
    const drawn = new DrawnPage()
    // Annotation weight 0.08 (the most used), structure 0.21: ticks far off and a core.
    for (let k = 0; k < 40; k++)
      drawn.segment(300 + 3 * k, 300, 301 + 3 * k, 301, { widthMm: 0.08 })
    drawn.line(
      [
        [80, 30],
        [120, 30],
        [120, 70],
        [80, 70],
      ],
      { widthMm: 0.21 },
      true,
    )
    plate = segmentsOf(drawn, () =>
      drawn.line(
        [
          [0, 0],
          [200, 0],
          [200, 100],
          [0, 100],
        ],
        { widthMm: 0.32, dashed: true },
        true,
      ),
    )
    beam = segmentsOf(drawn, () => {
      drawn.segment(10, 80, 70, 80, { widthMm: 0.32, dashed: true })
      drawn.segment(10, 83, 70, 83, { widthMm: 0.32, dashed: true })
    })
    drawn.line(
      [
        [-50, -50],
        [450, -50],
        [450, 350],
        [-50, 350],
      ],
      { widthMm: 0.21 },
      true,
    )
    const read = regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 100 })!
    for (const s of plate) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.structuralDashed)
    for (const s of beam) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.dashed)
    const map = buildFaceMap({ read, at: null, gapRealMm: null })
    expect(map.faces[faceAt(map, { x: 40, y: 20 })].open).toBe(false)
  })

  it('a structure pen whose width rounds up (0.635 mm, Mission Bay 12E) is heavy at float32', () => {
    // The page weight is counted from the style's double width (0.635 → 0.64); `PagePrep.widths`
    // holds the float32 0.63499999, which was below 0.64 − 0.005 before the widths were rounded.
    expect(Math.fround(0.635)).toBeLessThan(0.635)
    expect(strokeWeightMm(Math.fround(0.635))).toBe(0.64)
    expect(strokeWeightMm(0.635)).toBe(0.64)
    expect(strokeWeightMm(Math.fround(0.625))).toBe(0.63)
    const widths = Float32Array.of(Math.fround(0.635), Math.fround(0.625), 0)
    expect(heavy({ widths, structureMm: 0.64 }, 0)).toBe(true)
    expect(heavy({ widths, structureMm: 0.64 }, 1)).toBe(false)
    expect(heavy({ widths, structureMm: 0.64 }, 2)).toBe(false)
    expect(heavy({ widths, structureMm: null }, 0)).toBe(false)

    let plate: number[] = []
    let room: number[] = []
    const drawn = new DrawnPage()
    // Annotation weight 0.085 (the most used), structure 0.635: ticks far off, a core and a frame.
    for (let k = 0; k < 60; k++)
      drawn.segment(300 + 3 * k, 300, 301 + 3 * k, 301, { widthMm: 0.085 })
    room = segmentsOf(drawn, () =>
      drawn.line(
        [
          [80, 30],
          [120, 30],
          [120, 70],
          [80, 70],
        ],
        { widthMm: 0.635 },
        true,
      ),
    )
    plate = segmentsOf(drawn, () =>
      drawn.line(
        [
          [0, 0],
          [200, 0],
          [200, 100],
          [0, 100],
        ],
        { widthMm: 0.635, dashed: true },
        true,
      ),
    )
    drawn.line(
      [
        [-50, -50],
        [450, -50],
        [450, 350],
        [-50, 350],
      ],
      { widthMm: 0.635 },
      true,
    )
    const linework = drawn.linework()
    const prep = preparePage(linework, segmentIndex(linework, { curves: true }), [])
    expect(prep.structureMm).toBe(0.64)
    for (const s of room) {
      expect(prep.widths[s]).toBe(Math.fround(0.635))
      expect(heavy(prep, s)).toBe(true)
    }
    // A heavy dashed floor plate at that pen is structure (it was left dashed).
    const read = regionPage({ runs: [], linework, ratioAt: () => 100 })!
    for (const s of plate) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.structuralDashed)
  })

  it('shapes hash alike moved and turned; layers and ignores take lines out of the edges', () => {
    const vee = (d: DrawnPage, x: number, y: number, turn: number) => {
      const r = (px: number, py: number): [number, number] => [
        x + px * Math.cos(turn) - py * Math.sin(turn),
        y + px * Math.sin(turn) + py * Math.cos(turn),
      ]
      return segmentsOf(d, () => d.line([r(0, 0), r(3, 1.5), r(6, 0)], { widthMm: 0.1 }))
    }
    let a: number[] = []
    let b: number[] = []
    let partition: number[] = []
    const { drawn, runs } = symbolPage((d) => {
      a = vee(d, 20, 20, 0)
      b = vee(d, 60, 70, Math.PI / 2)
      partition = segmentsOf(d, () => d.segment(100, 0, 100, 100))
    })
    const linework = drawn.linework()
    const read = regionPage({ runs, linework })!
    expect(shapeHash(linework, a)).toBe(shapeHash(linework, b))
    expect(read.edges.signatureOf(a[0])).toBe(read.edges.signatureOf(b[0]))
    // The partition splits the room until it is ignored, by segment or by signature.
    expect(pickRegion(read, { x: 50, y: 50 })!.candidate.outline.length).toBeGreaterThan(0)
    expect(pointsBox(pickRegion(read, { x: 50, y: 50 })!.candidate.outline).maxX).toBeCloseTo(
      100,
      0,
    )
    const ignored = regionPage({ runs, linework, ignore: { segments: partition } })!
    expect(ignored.edges.classOf(partition[0])).toBe(EDGE_CLASS.ignored)
    expect(pointsBox(pickRegion(ignored, { x: 50, y: 50 })!.candidate.outline).maxX).toBeCloseTo(
      200,
      0,
    )
    // On an annotation layer.
    const layered = {
      ...linework,
      groups: [{ conditions: [], layerIds: ['oc7'] }],
      segmentGroups: linework.segmentGroups.map((g, s) => (s === partition[0] ? 0 : g)),
    }
    const onLayer = regionPage({ runs, linework: layered, layerNames: { oc7: 'S-ANNO-TEXT' } })!
    expect(onLayer.edges.classOf(partition[0])).toBe(EDGE_CLASS.annotation)
  })
})

describe('extensions and strict chords (SYM-2)', () => {
  it('a line stopping short of a wall is extended to it before any chord', () => {
    const { drawn, runs } = symbolPage((d) => d.segment(0, 50, 196, 50))
    const read = regionPage({ runs, linework: drawn.linework(), ratioAt: () => 100 })!
    // Without closing gaps: one face; with them, the line is carried on to the wall.
    expect(pointsBox(pickRegion(read, { x: 50, y: 70 })!.candidate.outline).minY).toBeCloseTo(0, 0)
    const pick = pickRegion(read, { x: 50, y: 70 }, { maxChordRealMm: 1500 })!
    expect(pick.candidate.extensions).toHaveLength(1)
    expect(pick.candidate.extensions[0].b.x).toBeCloseTo(200, 1)
    expect(pick.candidate.chords).toEqual([])
    expect(pointsBox(pick.candidate.outline).minY).toBeCloseTo(50, 0)
  })

  /** Walls at x 100 (0..40) and x 100 + dx (50..100): a gap no extension closes. */
  const offsetGap = (dx: number, extra?: (d: DrawnPage, runs: PdfTextRun[]) => void) => {
    const { drawn, runs } = symbolPage((d, texts) => {
      d.segment(100, 0, 100, 40).segment(100 + dx, 50, 100 + dx, 100)
      extra?.(d, texts)
    })
    return regionPage({ runs, linework: drawn.linework(), ratioAt: () => 100 })!
  }
  const rightOf = (read: ReturnType<typeof offsetGap>) =>
    pointsBox(pickRegion(read, { x: 50, y: 70 }, { maxChordRealMm: 1500 })!.candidate.outline).maxX

  it('chords between structural ends, nearly square, and never across text', () => {
    expect(rightOf(offsetGap(1.5))).toBeLessThan(110)
    // 27° off the page's directions: refused on a drawing of right angles.
    expect(rightOf(offsetGap(5))).toBeCloseTo(200, 0)
    // A text phrase in the gap.
    expect(rightOf(offsetGap(1.5, (_, texts) => texts.push(run('A', 100, 44, 2))))).toBeCloseTo(
      200,
      0,
    )
  })
})

// ── SYM-3: steps between thicknesses ───────────────────────────────────────────────────────────

/** Short diagonals (unflagged hatch) along y = `y` from x0 to x1, on the side `dy` (±1). */
const hatchAlongX = (drawn: DrawnPage, x0: number, x1: number, y: number, dy: number) => {
  for (let x = x0 + 0.3; x + 1.5 <= x1; x += 0.7)
    drawn.segment(x, y, x + 1.5, y + 1.5 * dy, { widthMm: 0.08 })
}
/** The same along x = `x` from y0 to y1, on the side `dx` (±1). */
const hatchAlongY = (drawn: DrawnPage, y0: number, y1: number, x: number, dx: number) => {
  for (let y = y0 + 0.3; y + 1.5 <= y1; y += 0.7)
    drawn.segment(x, y, x + 1.5 * dx, y + 1.5, { widthMm: 0.08 })
}

describe('steps between thicknesses (SYM-3)', () => {
  it('reads depth texts', () => {
    expect(stepDepthOf('2"')).toBeCloseTo(50.8)
    expect(stepDepthOf('1 1/2"')).toBeCloseTo(38.1)
    expect(stepDepthOf('2" DEPR')).toBeCloseTo(50.8)
    expect(stepDepthOf('3/4"')).toBeCloseTo(19.1, 0)
    expect(stepDepthOf('50')).toBe(50)
    expect(stepDepthOf('50 MM')).toBe(50)
    expect(stepDepthOf('8" SLAB')).toBeNull()
    expect(stepDepthOf('B4')).toBeNull()
    expect(stepThickness(254, -50.8)).toBe(203.2)
    // 8" − 3/4" reads as a callout's 7 1/4" does.
    expect(stepThickness(203.2, -stepDepthOf('3/4"')!)).toBe(Math.round(7.25 * 25.4 * 10) / 10)
  })

  it('a step line joined to the walls, hatched on its low side, closes both faces; the thickness passes across', () => {
    let step: number[] = []
    const { drawn, runs } = symbolPage((d, texts) => {
      step = segmentsOf(d, () => d.segment(100, 0, 100, 100))
      hatchAlongY(d, 0, 100, 100, -1)
      texts.push(run('2"', 90, 55), run('10" SLAB', 140, 50))
    })
    const linework = drawn.linework()
    const input = { runs, linework, ratioAt: () => 100 }
    const read = regionPage(input)!
    for (const s of step) {
      expect(read.edges.classOf(s)).toBe(EDGE_CLASS.step)
      expect(read.edges.kind[s]).toBe(EDGE_CODE.step)
    }
    const result = readRegions(input)
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0]).toMatchObject({ depthMm: 50.8, depthText: '2"' })
    expect(result.steps[0].lowSide.x).toBeCloseTo(-1)
    const slab = result.callouts.find((c) => !c.fromStep)!
    expect(slab.candidates[0].status).toBe('closed')
    expect(slab.candidates[0].closedBy).toContain('step')
    expect(pointsBox(slab.candidates[0].outline)).toMatchObject({ minX: 100, maxX: 200 })
    // The hatched side: 10" − 2" = 8", a proposal at medium confidence marked from the step.
    const stepped = result.callouts.find((c) => c.fromStep)!
    expect(stepped.thicknessMm).toBe(203.2)
    expect(stepped.fromStep).toMatchObject({ thicknessMm: 254, depthMm: 50.8, side: 'low' })
    expect(stepped.confidence).toBeGreaterThanOrEqual(0.5)
    expect(stepped.confidence).toBeLessThan(0.8)
    expect(stepped.candidates[0].status).toBe('closed')
    expect(pointsBox(stepped.candidates[0].outline)).toMatchObject({ minX: 0, maxX: 100 })
  })

  it('a step profile across an edge: the edge is the step, the profile a symbol, the low face the hatched arm’s', () => {
    let edge: number[] = []
    let arms: number[] = []
    const { drawn, runs } = symbolPage((d, texts) => {
      edge = segmentsOf(d, () => d.segment(100, 0, 100, 100))
      // The Z: the left arm 3 mm further toward the hatch (+y) than the right one.
      arms = segmentsOf(d, () => {
        d.segment(94, 50, 100, 50, { widthMm: 0.08 })
        d.segment(100, 47, 106, 47, { widthMm: 0.08 })
      })
      hatchAlongX(d, 94, 100, 50, 1)
      hatchAlongX(d, 100, 106, 47, 1)
      texts.push(run('2"', 103, 53), run('8" SLAB', 30, 20))
    })
    const input = { runs, linework: drawn.linework(), ratioAt: () => 100 }
    const read = regionPage(input)!
    for (const s of edge) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.step)
    for (const s of arms) expect(read.edges.classOf(s)).toBe(EDGE_CLASS.symbol)
    const result = readRegions(input)
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].lowSide.x).toBeCloseTo(-1)
    expect(result.steps[0].at.x).toBeCloseTo(100)
    // The 8" face is the low one: the other side is 10".
    const stepped = result.callouts.find((c) => c.fromStep)!
    expect(stepped.thicknessMm).toBe(254)
    expect(stepped.fromStep).toMatchObject({ side: 'high' })
    expect(pointsBox(stepped.candidates[0].outline)).toMatchObject({ minX: 100, maxX: 200 })
  })

  it('a hatched band between two lines is no step; nor is a face a callout labels given one', () => {
    const { drawn, runs } = symbolPage((d, texts) => {
      d.segment(100, 0, 100, 100)
      d.segment(102, 0, 102, 100)
      hatchAlongY(d, 0, 100, 100, 1)
      d.segment(60, 0, 60, 100)
      hatchAlongY(d, 0, 100, 60, -1)
      texts.push(run('2"', 64, 55), run('10" SLAB', 140, 50), run('8" SLAB', 75, 50))
    })
    const result = readRegions({ runs, linework: drawn.linework(), ratioAt: () => 100 })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].a.x).toBeCloseTo(60)
    // The face beyond the band has its own callout; the one left of the step has none.
    const derived = result.callouts.filter((c) => c.fromStep)
    expect(derived).toHaveLength(1)
    expect(derived[0].thicknessMm).toBe(152.4)
    expect(pointsBox(derived[0].candidates[0].outline)).toMatchObject({ minX: 0, maxX: 60 })
  })
})

describe('slab type tags and tables (RY9, RY10)', () => {
  /** "ST1" leadered to a dot at (30, 50) in the room left of the match line. */
  const tagged = (drawn: DrawnPage, runs: PdfTextRun[]) => {
    runs.push(run('ST1', 25, 80))
    drawn.segment(30, 79, 30, 50.6)
    drawn.fill(
      [
        [
          [29.6, 49.6],
          [30.4, 49.6],
          [30.4, 50.4],
          [29.6, 50.4],
        ],
      ],
      '#000000',
    )
  }
  const schedule = {
    tag: 'ST1',
    thicknessMm: 152.4,
    title: 'SLAB SCHEDULE',
    row: 1,
  }

  it("reads a slab schedule's key as a callout of its row's thickness, at medium confidence", () => {
    const { linework, runs } = page(tagged)
    const typeTags = new Map([['ST1', schedule]])
    const slab = readRegions({ runs, linework, typeTags }).callouts.find((c) => c.text === 'ST1')!
    expect(slab).toMatchObject({
      role: 'slab',
      thicknessMm: 152.4,
      certainty: 0.75,
      typeTag: { tag: 'ST1', schedule },
    })
    expect(slab.candidates[0].status).toBe('closed')
    // Never high (pre-checked): the thickness is the schedule's, not written at the tag.
    expect(slab.confidence).toBeGreaterThan(0)
    expect(slab.confidence).toBeLessThan(0.8)
    // No schedule on the page: the tag is kept with no thickness, for the project's to give.
    const open = readRegions({ runs, linework }).callouts.find((c) => c.text === 'ST1')!
    expect(open).toMatchObject({ thicknessMm: null, typeTag: { tag: 'ST1' } })
    expect(open.typeTag?.schedule).toBeUndefined()
  })

  it("leaves out text inside the page's tables", () => {
    const { linework, runs } = page((drawn, texts) => {
      texts.push(run('12" CONC SLAB', 150, 50))
      tagged(drawn, texts)
    })
    const all = readRegions({ runs, linework }).callouts.map((c) => c.text)
    expect(all).toContain('12" CONC SLAB')
    const table = { minX: 140, minY: 40, maxX: 200, maxY: 60 }
    const kept = readRegions({ runs, linework, excludeBoxes: [table] }).callouts.map((c) => c.text)
    expect(kept).not.toContain('12" CONC SLAB')
    expect(kept).toContain('ST1')
  })
})
