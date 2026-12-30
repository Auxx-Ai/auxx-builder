/** Faces split at their necks. */
import { describe, expect, it } from 'vitest'
import { PDF_ROOM_SPLIT } from '../../config/pdf-rooms-policy'
import { buildFaceMap, type FaceMap, faceAt } from './face-map'
import { regionPage } from './regions'
import { edgeDistance } from './room-split'
import { DrawnPage } from './test-fixtures'

/** Plans at 1:100: 1 mm on paper is 100 mm real. */
const RATIO = 100

const rect = (drawn: DrawnPage, x0: number, y0: number, x1: number, y1: number) =>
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

/** A sheet border well away from the plan, so the plan's outside is a closed face. */
const border = (drawn: DrawnPage) => rect(drawn, -60, -60, 200, 140)

const read = (drawn: DrawnPage) =>
  regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => RATIO })!

/** Maps with no gap closed, without and with neck splitting at the default door width. */
const maps = (drawn: DrawnPage, maxDoorRealMm: number = PDF_ROOM_SPLIT.maxDoorRealMm) => {
  const page = read(drawn)
  return {
    whole: buildFaceMap({ read: page, at: null, gapRealMm: null }),
    split: buildFaceMap({ read: page, at: null, gapRealMm: null, maxDoorRealMm }),
  }
}

const faceOf = (map: FaceMap, x: number, y: number) => {
  const label = faceAt(map, { x, y })
  expect(label).toBeGreaterThanOrEqual(0)
  return label
}

describe('splitting faces at their necks (RM-2)', () => {
  it('measures the distance to the nearest edge, the border not an edge', () => {
    // 5 × 3 cells, an edge in the middle column.
    const labels = Int32Array.from([0, 0, -1, 1, 1, 0, 0, -1, 1, 1, 0, 0, -1, 1, 1])
    const d = edgeDistance(labels, 5, 3)
    expect([...d.slice(0, 5)]).toEqual([6, 3, 0, 3, 6])
  })

  it('splits a corridor with three rooms off it through door openings into four rooms', () => {
    // Corridor 12 m × 1.5 m; three rooms 4 × 4 m above it, each through a 0.9 m opening.
    const drawn = new DrawnPage()
    rect(drawn, 0, 0, 120, 55)
    drawn
      .segment(0, 15, 15, 15)
      .segment(24, 15, 55, 15)
      .segment(64, 15, 95, 15)
      .segment(104, 15, 120, 15)
      .segment(40, 15, 40, 55)
      .segment(80, 15, 80, 55)
    border(drawn)
    const { whole, split } = maps(drawn)
    const points = [
      [60, 7],
      [20, 35],
      [60, 35],
      [100, 35],
    ]
    // Without splitting the corridor and the rooms are one face.
    expect(new Set(points.map(([x, y]) => faceOf(whole, x, y))).size).toBe(1)
    const labels = points.map(([x, y]) => faceOf(split, x, y))
    expect(new Set(labels).size).toBe(4)
    for (const label of labels) expect(split.faces[label].open).toBe(false)
    // One virtual door across each opening, about 0.9 m long on the wall line.
    expect(split.virtualDoors).toHaveLength(3)
    for (const door of split.virtualDoors) {
      expect(Math.hypot(door.b.x - door.a.x, door.b.y - door.a.y)).toBeGreaterThan(8)
      expect(Math.hypot(door.b.x - door.a.x, door.b.y - door.a.y)).toBeLessThan(11)
      expect(Math.abs((door.a.y + door.b.y) / 2 - 15)).toBeLessThan(3)
    }
    expect(split.key).not.toBe(whole.key)
    expect(split.maxDoorRealMm).toBe(PDF_ROOM_SPLIT.maxDoorRealMm)
  })

  it('closes a room leaking out through a storefront opening; the outside stays open', () => {
    // A room 6 × 4 m with a 1.5 m opening in its front wall, no sheet border: the outside leaks.
    const drawn = new DrawnPage()
    drawn.line([
      [20, 0],
      [0, 0],
      [0, 40],
      [60, 40],
      [60, 0],
      [35, 0],
    ])
    // Marks far off, so the window holds a wide outside around the room.
    drawn.segment(-80, -80, -79, -80).segment(140, 120, 141, 120)
    const { whole, split } = maps(drawn)
    const room = faceOf(whole, 30, 20)
    expect(whole.faces[room].open).toBe(true)
    const outside = faceAt(whole, { x: whole.window.minX + 1, y: whole.window.minY + 1 })
    expect(outside).toBe(room)
    const piece = faceOf(split, 30, 20)
    expect(split.faces[piece].open).toBe(false)
    const out = faceOf(split, split.window.minX + 1, split.window.minY + 1)
    expect(out).not.toBe(piece)
    expect(split.faces[out].open).toBe(true)
    expect(split.virtualDoors).toHaveLength(1)
    const [door] = split.virtualDoors
    expect(Math.abs(door.a.y) + Math.abs(door.b.y)).toBeLessThan(3)
    // From jamb to jamb, within a millimetre (four cells).
    expect(Math.abs(Math.min(door.a.x, door.b.x) - 20)).toBeLessThan(1)
    expect(Math.abs(Math.max(door.a.x, door.b.x) - 35)).toBeLessThan(1)
  })

  it('leaves an L-shaped room whole', () => {
    // Arms 3 m wide and 8 m long.
    const drawn = new DrawnPage()
    drawn.line(
      [
        [0, 0],
        [80, 0],
        [80, 30],
        [30, 30],
        [30, 80],
        [0, 80],
      ],
      {},
      true,
    )
    border(drawn)
    const { whole, split } = maps(drawn)
    const label = faceOf(split, 15, 15)
    expect(faceOf(split, 70, 15)).toBe(label)
    expect(faceOf(split, 15, 70)).toBe(label)
    expect(split.virtualDoors).toEqual([])
    expect(split.faces.length).toBe(whole.faces.length)
    expect(split.faces[label].cellCount).toBe(whole.faces[faceOf(whole, 15, 15)].cellCount)
  })

  it('does not split a 3 m opening at the default, but does at a wider door', () => {
    // Two rooms 5 × 5 m; the wall between them open for 3 m.
    const drawn = new DrawnPage()
    rect(drawn, 0, 0, 100, 50)
    drawn.segment(50, 0, 50, 10).segment(50, 40, 50, 50)
    border(drawn)
    const { split } = maps(drawn)
    expect(faceOf(split, 25, 25)).toBe(faceOf(split, 75, 25))
    expect(split.virtualDoors).toEqual([])
    const wide = maps(drawn, 3500).split
    expect(faceOf(wide, 25, 25)).not.toBe(faceOf(wide, 75, 25))
    expect(wide.virtualDoors).toHaveLength(1)
  })

  it('keeps a closet smaller than a room with its room', () => {
    // A room 5 × 4 m with a 1 × 1 m closet through a 0.8 m opening: 1 m² is under `minRoomM2`.
    const drawn = new DrawnPage()
    drawn.line([
      [50, 0],
      [0, 0],
      [0, 40],
      [50, 40],
    ])
    drawn.line([
      [50, 10],
      [60, 10],
      [60, 20],
      [50, 20],
    ])
    drawn.segment(50, 0, 50, 11).segment(50, 19, 50, 40)
    border(drawn)
    const { split } = maps(drawn)
    expect(faceOf(split, 55, 15)).toBe(faceOf(split, 25, 20))
    expect(split.virtualDoors).toEqual([])
  })
})
