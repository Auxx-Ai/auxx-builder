/** Fill area's selection: operations, modes and re-resolving faces. */
import { describe, expect, it } from 'vitest'
import { buildFaceMap, cellAt, type FaceMap, faceAt } from '../../drawing/face-map'
import { maskRings } from '../../drawing/region-raster'
import { regionPage } from '../../drawing/regions'
import { DrawnPage } from '../../drawing/test-fixtures'
import {
  bridgeMaskGaps,
  countCells,
  evaluateFillSelection,
  extendFillEvaluation,
  type FillOperation,
  fillOperationMode,
  maskParts,
  pathFaces,
  polygonCells,
} from './fill-selection'

/**
 * Three rooms along x (0..100, 100..200, 200..300 by 0..100) inside a sheet border; the wall at
 * x 100 is closed, the one at x 200 has a 10 mm gap at y 40..50 (1 m at 1:100).
 */
export function threeRooms() {
  const drawn = new DrawnPage()
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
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
  rect(0, 0, 300, 100)
  drawn.segment(100, 0, 100, 100)
  drawn.segment(200, 0, 200, 40).segment(200, 50, 200, 100)
  rect(-30, -30, 330, 130)
  return regionPage({ runs: [], linework: drawn.linework(), ratioAt: () => 100 })!
}

const mapOf = (gapRealMm: number | null): FaceMap =>
  buildFaceMap({ read: threeRooms(), at: null, gapRealMm, cellMm: 1, pageKey: 'p' })

const face = (
  seed: { x: number; y: number },
  mode: FillOperation['mode'] = 'add',
): FillOperation => ({
  mode,
  shape: { kind: 'face', seed },
})

const selected = (map: FaceMap, mask: Uint8Array, x: number, y: number) =>
  mask[cellAt(map, { x, y })] === 1

describe('fillOperationMode (F3)', () => {
  it('is New first, Add after, the bar or the modifiers otherwise', () => {
    expect(fillOperationMode(0, 'subtract', { alt: true })).toBe('new')
    expect(fillOperationMode(1, null)).toBe('add')
    expect(fillOperationMode(1, 'subtract')).toBe('subtract')
    expect(fillOperationMode(1, 'new')).toBe('new')
    expect(fillOperationMode(2, null, { shift: true })).toBe('add')
    expect(fillOperationMode(2, 'add', { alt: true })).toBe('subtract')
    expect(fillOperationMode(2, null, { shift: true, alt: true })).toBe('intersect')
  })
})

describe('evaluating the operations (FA-2)', () => {
  const map = mapOf(null)

  it('adds faces, subtracts them and intersects with a polygon', () => {
    const added = evaluateFillSelection(map, [
      face({ x: 50, y: 50 }, 'new'),
      face({ x: 150, y: 50 }),
    ])
    expect(selected(map, added.mask, 50, 50)).toBe(true)
    expect(selected(map, added.mask, 150, 50)).toBe(true)
    // Through the gap the second and third rooms are one face.
    expect(selected(map, added.mask, 250, 50)).toBe(true)
    // The walls stay out: three rooms' parts are two (the first room, and the two joined).
    expect(maskParts(map, added.mask)).toHaveLength(2)

    const cut = evaluateFillSelection(map, [
      face({ x: 50, y: 50 }, 'new'),
      face({ x: 150, y: 50 }),
      face({ x: 50, y: 50 }, 'subtract'),
    ])
    expect(selected(map, cut.mask, 50, 50)).toBe(false)
    expect(selected(map, cut.mask, 150, 50)).toBe(true)

    const box = [
      { x: 20, y: 20 },
      { x: 160, y: 20 },
      { x: 160, y: 80 },
      { x: 20, y: 80 },
    ]
    const crossed = evaluateFillSelection(map, [
      face({ x: 50, y: 50 }, 'new'),
      face({ x: 150, y: 50 }),
      { mode: 'intersect', shape: { kind: 'polygon', points: box } },
    ])
    expect(selected(map, crossed.mask, 50, 50)).toBe(true)
    expect(selected(map, crossed.mask, 10, 50)).toBe(false)
    expect(selected(map, crossed.mask, 250, 50)).toBe(false)
    // The intersect keeps only the faces' cells inside the box: not the wall at x 100.
    expect(selected(map, crossed.mask, 100.5, 50)).toBe(false)
  })

  it('a New operation replaces what came before', () => {
    const result = evaluateFillSelection(map, [
      face({ x: 50, y: 50 }, 'new'),
      face({ x: 150, y: 50 }, 'new'),
    ])
    expect(selected(map, result.mask, 50, 50)).toBe(false)
    expect(selected(map, result.mask, 150, 50)).toBe(true)
  })

  it('finds every face again from its seed when the gap size changes (F7)', () => {
    const operations = [face({ x: 150, y: 50 }, 'new')]
    const open = evaluateFillSelection(mapOf(null), operations)
    expect(selected(mapOf(null), open.mask, 250, 50)).toBe(true)
    const closedMap = mapOf(1200)
    const closed = evaluateFillSelection(closedMap, operations)
    expect(closed.key).toBe(closedMap.key)
    expect(selected(closedMap, closed.mask, 150, 50)).toBe(true)
    expect(selected(closedMap, closed.mask, 250, 50)).toBe(false)
    expect(closed.cells).toBeLessThan(open.cells)
  })

  it('leaves out an open face unless the operation takes it anyway', () => {
    const outside = { x: map.window.minX + 0.5, y: map.window.minY + 0.5 }
    expect(map.faces[faceAt(map, outside)].open).toBe(true)
    const refused = evaluateFillSelection(map, [
      { mode: 'new', shape: { kind: 'face', seed: outside } },
    ])
    expect(refused.cells).toBe(0)
    expect(refused.resolved[0].openFace).toBe(faceAt(map, outside))
    const taken = evaluateFillSelection(map, [
      { mode: 'new', shape: { kind: 'face', seed: outside, takeOpen: true } },
    ])
    expect(taken.cells).toBeGreaterThan(0)
    // A seed outside the window misses.
    const missed = evaluateFillSelection(map, [face({ x: -1000, y: -1000 }, 'new')])
    expect(missed.resolved[0].missed).toBe(true)
  })

  it('extends an evaluation by one operation as evaluating the whole list does', () => {
    const first = evaluateFillSelection(map, [face({ x: 50, y: 50 }, 'new')])
    const extended = extendFillEvaluation(map, first, face({ x: 150, y: 50 }))
    const whole = evaluateFillSelection(map, [
      face({ x: 50, y: 50 }, 'new'),
      face({ x: 150, y: 50 }),
    ])
    expect(extended.cells).toBe(whole.cells)
    expect(extended.resolved).toHaveLength(2)
    // The first evaluation is not changed.
    expect(first.cells).toBe(countCells(first.mask))
    expect(first.cells).toBeLessThan(whole.cells)
  })
})

describe('shapes', () => {
  const map = mapOf(null)

  it('a polygon takes the cells whose centres it holds, even-odd with its holes', () => {
    const square = [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
      { x: 10, y: 30 },
    ]
    const hole = [
      { x: 15, y: 15 },
      { x: 20, y: 15 },
      { x: 20, y: 20 },
      { x: 15, y: 20 },
    ]
    expect(countCells(polygonCells(map, [square]))).toBe(400)
    expect(countCells(polygonCells(map, [square, hole]))).toBe(375)
  })

  it('a stroke takes the closed faces it crosses, each once', () => {
    const faces = pathFaces(map, [
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 50, y: 60 },
    ])
    expect(faces).toEqual([faceAt(map, { x: 50, y: 50 }), faceAt(map, { x: 150, y: 50 })])
    // Beyond the sheet border the face is open: never taken by a stroke.
    expect(pathFaces(map, [{ x: map.window.minX + 0.5, y: map.window.minY + 0.5 }])).toEqual([])
  })

  it('traces a cropped mask as the whole grid does', () => {
    const result = evaluateFillSelection(map, [face({ x: 50, y: 50 }, 'new')])
    const cropped = maskParts(map, result.mask)
    const whole = maskRings(map, result.mask)
    expect(cropped).toHaveLength(1)
    expect(cropped[0].cellCount).toBe(whole[0].cellCount)
    expect(cropped[0].outer).toEqual(whole[0].outer)
  })
})

describe('bridgeMaskGaps (Merge, FA-3)', () => {
  // One row: face 0, a wall of two edge cells, face 1, one edge cell, then a cell of face 2.
  const labels = Int32Array.from([0, 0, -1, -1, 1, 1, -1, 2])
  const grid = { cols: 8, rows: 1, labels }

  it('fills the line between two selected faces, not one beside an unselected face', () => {
    const mask = Uint8Array.from([1, 1, 0, 0, 1, 1, 0, 0])
    expect([...bridgeMaskGaps(grid, mask, 3)]).toEqual([1, 1, 1, 1, 1, 1, 0, 0])
  })

  it('leaves lines thicker than the bridge', () => {
    const mask = Uint8Array.from([1, 1, 0, 0, 1, 1, 0, 0])
    expect([...bridgeMaskGaps(grid, mask, 1)]).toEqual([...mask])
  })
})
