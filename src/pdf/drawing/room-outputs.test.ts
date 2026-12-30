/**
 * Wall centerline runs joined through L and T junctions and across doors, door centerlines and
 * areas, and a building's footprint. Pages drawn at 1:50 (a wall 200 mm thick is 4 mm on paper, a
 * 900 mm door an 18 mm swing).
 */
import { describe, expect, it } from 'vitest'
import { PDF_ROOM_OUTPUTS } from '../../config/pdf-policy'
import { regionPage } from './regions'
import { roomOutputs } from './room-outputs'
import { DrawnPage } from './test-fixtures'

const RATIO = 50
const WALL = { widthMm: 0.5 }
const THIN = { widthMm: 0.18 }

const outputsOf = (page: DrawnPage, footprint = false) => {
  const read = regionPage({
    runs: [],
    linework: page.linework(),
    ratioAt: () => RATIO,
    openings: false,
  })!
  const out = roomOutputs(read, { pageId: 'p1', footprint })
  expect(out.views).toHaveLength(1)
  return out.views[0]
}

describe('room outputs (RM-5)', () => {
  it('joins an L-shaped wall and a T into runs with their centerline lengths', () => {
    const page = new DrawnPage()
    // Wall A along y = 0–4 from x = 0 to 100, its inner face broken where wall C meets it.
    page.segment(0, 0, 100, 0, WALL)
    page.segment(4, 4, 48, 4, WALL)
    page.segment(52, 4, 100, 4, WALL)
    page.segment(100, 0, 100, 4, WALL)
    // Wall B along x = 0–4 up to y = 80: an L with A at the origin.
    page.segment(0, 0, 0, 80, WALL)
    page.segment(4, 4, 4, 80, WALL)
    page.segment(0, 80, 4, 80, WALL)
    // Wall C along x = 48–52 from A's inner face up to y = 60: a T.
    page.segment(48, 4, 48, 60, WALL)
    page.segment(52, 4, 52, 60, WALL)
    page.segment(48, 60, 52, 60, WALL)
    const view = outputsOf(page)
    const runs = [...view.wallRuns].sort((a, b) => b.lengthRealMm - a.lengthRealMm)
    expect(runs).toHaveLength(2)
    // A and B as one run round the corner at (2, 2): (100 − 2) + (80 − 2) paper mm.
    expect(runs[0].lengthRealMm).toBeCloseTo(176 * RATIO, 0)
    expect(runs[0].points).toHaveLength(3)
    expect(runs[0].points[1].x).toBeCloseTo(2)
    expect(runs[0].points[1].y).toBeCloseTo(2)
    expect(runs[0].thicknessRealMm).toBe(200)
    // C from A's centerline (y = 2) to its end: 58 paper mm.
    expect(runs[1].lengthRealMm).toBeCloseTo(58 * RATIO, 0)
    expect(view.totals.wallCenterlineRealMm).toBeCloseTo(234 * RATIO, 0)
    expect(view.totals.wallOpeningsRealMm).toBe(0)
    // Its faces: one loop round the walls, (100 + 80) × 2 + 2 × 56 paper mm.
    expect(view.wallFaces).toHaveLength(1)
    expect(view.wallFaces[0].lengthRealMm / RATIO).toBeCloseTo(472, -1)
  })

  it('a door: its centerline as long as it is wide, at the wall centre; its area at the default height', () => {
    const page = new DrawnPage()
    // A wall along x = 38–42 with an opening from y = 20 to 38.
    page.segment(38, 0, 38, 20, WALL)
    page.segment(42, 0, 42, 20, WALL)
    page.segment(38, 38, 38, 80, WALL)
    page.segment(42, 38, 42, 80, WALL)
    // Hinged at (42, 20) on the right face, the leaf open along +x, the swing back to the wall.
    page.line(
      [
        [42, 20],
        [60, 20],
        [60, 20.9],
        [42, 20.9],
      ],
      THIN,
      true,
    )
    page.arc(42, 20, 18, 0, 90, { style: THIN })
    const view = outputsOf(page)
    expect(view.doors).toHaveLength(1)
    const [door] = view.doors
    expect(door.kind).toBe('single')
    expect(door.widthRealMm).toBe(900)
    const { a, b } = door.centerline
    expect(Math.hypot(b.x - a.x, b.y - a.y) * RATIO).toBeCloseTo(900, 0)
    expect(a.x).toBeCloseTo(40)
    expect(b.x).toBeCloseTo(40)
    expect(door.heightRealMm).toBe(PDF_ROOM_OUTPUTS.doorHeightRealMm)
    expect(door.areaM2).toBeCloseTo((900 * 2134) / 1e6)
    expect(door.wallThicknessRealMm).toBe(200)
    expect(view.doorCounts).toEqual([{ kind: 'single', widthRealMm: 889, count: 1 }])
    // The wall runs on through its door: one run of 80 paper mm, 18 of them the opening.
    expect(view.wallRuns).toHaveLength(1)
    expect(view.wallRuns[0].lengthRealMm).toBeCloseTo(80 * RATIO, 0)
    expect(view.wallRuns[0].openingLengthRealMm).toBeCloseTo(900, 0)
    expect(view.wallRuns[0].doors).toBe(1)
  })

  it("a rectangular building's footprint is its outer wall outline", () => {
    const page = new DrawnPage()
    // Outer faces 0–200 × 0–160, inner 4–196 × 4–156: 10 m × 8 m at 1:50.
    page.line(
      [
        [0, 0],
        [200, 0],
        [200, 160],
        [0, 160],
      ],
      WALL,
      true,
    )
    page.line(
      [
        [4, 4],
        [196, 4],
        [196, 156],
        [4, 156],
      ],
      WALL,
      true,
    )
    const view = outputsOf(page, true)
    expect(view.footprint).not.toBeNull()
    expect(view.footprint!.parts).toHaveLength(1)
    // 10 m × 8 m, within a cell along the outline.
    expect(view.footprint!.areaM2).toBeGreaterThan(80 * 0.985)
    expect(view.footprint!.areaM2).toBeLessThan(80 * 1.015)
    expect(view.footprint!.perimeterRealMm).toBeCloseTo(36_000, -3)
    // The walls: one closed run on the centerline, 2 × (196 + 156) paper mm.
    expect(view.wallRuns).toHaveLength(1)
    expect(view.wallRuns[0].closed).toBe(true)
    expect(view.wallRuns[0].lengthRealMm).toBeCloseTo(704 * RATIO, 0)
    // Its faces: the outside and the inside loop.
    expect(view.wallFaces.filter((face) => face.outer)).toHaveLength(1)
    expect(view.wallFaces.filter((face) => !face.outer)).toHaveLength(1)
  })
})
