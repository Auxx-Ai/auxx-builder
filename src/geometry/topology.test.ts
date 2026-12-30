import { describe, expect, it } from 'vitest'
import {
  containsPoint,
  nodeWalls,
  pointContainment,
  polygonizeWalls,
  type NodedEdge,
  type Region,
} from './topology'

const wall = (id: string, a: [number, number], b: [number, number]) => ({
  id,
  start: { x: a[0], y: a[1] },
  end: { x: b[0], y: b[1] },
})
/** An L-shaped room, a room with an enclosed island beside it, and a slanted cell. */
const derived = (): Region[] =>
  polygonizeWalls([
    wall('a', [0, 0], [4000, 0]),
    wall('b', [4000, 0], [4000, 2000]),
    wall('c', [4000, 2000], [2000, 2000]),
    wall('d', [2000, 2000], [2000, 4000]),
    wall('e', [2000, 4000], [0, 4000]),
    wall('f', [0, 4000], [0, 0]),
    wall('g', [4000, 0], [9000, 0]),
    wall('h', [9000, 0], [9000, 5000]),
    wall('i', [9000, 5000], [4000, 2000]),
    wall('j', [5500, 500], [7500, 500]),
    wall('k', [7500, 500], [7500, 1500]),
    wall('l', [7500, 1500], [5500, 1500]),
    wall('m', [5500, 1500], [5500, 500]),
    wall('n', [9000, 0], [12000, 3100]),
    wall('o', [12000, 3100], [9000, 5000]),
  ]).regions

describe('pointContainment', () => {
  it('answers as containsPoint for points in, on and around derived regions', () => {
    const regions = derived()
    expect(regions).toHaveLength(4)
    expect(regions.some((region) => region.holes.length)).toBe(true)
    let state = 3900
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    const points = Array.from({ length: 400 }, () => ({
      x: -1000 + next() * 14000,
      y: -1000 + next() * 7000,
    }))
    for (const region of regions)
      for (const ring of [region.shell, ...region.holes])
        ring.forEach((p, i) => {
          const q = ring[(i + 1) % ring.length],
            t = next()
          // Vertices, points on the boundary and points just off it.
          points.push(p, { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
          points.push({ x: p.x + 1e-6, y: p.y - 1e-6 }, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
        })
    let inside = 0
    for (const region of regions) {
      const contains = pointContainment(region)
      for (const point of points) {
        const expected = containsPoint(region, point)
        expect(contains(point)).toBe(expected)
        if (expected) inside++
      }
    }
    expect(inside).toBeGreaterThan(200)
  })
  it('refuses an invalid region on every test, as containsPoint does', () => {
    const bowtie = {
      shell: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
      holes: [],
    }
    const contains = pointContainment(bowtie)
    for (let i = 0; i < 2; i++) {
      expect(() => contains({ x: 1, y: 1 })).toThrow('Invalid polygon')
      expect(() => containsPoint(bowtie, { x: 1, y: 1 })).toThrow('Invalid polygon')
    }
  })
})

/** The noded pieces of one wall as `[startX, endX]` along a horizontal line, in x order. */
const piecesOf = (edges: readonly NodedEdge[], id: string) =>
  edges
    .filter((e) => e.sourceWallIds.includes(id))
    .map((e) => [Math.min(e.start.x, e.end.x), Math.max(e.start.x, e.end.x)])
    .sort((p, q) => p[0] - q[0])

describe('walls overlapping lengthwise (overlapping-walls.md OW6, OW8)', () => {
  const a = wall('a', [0, 0], [6000, 0]),
    b = wall('b', [3000, 0], [9000, 0])

  it('leaves an overlapping pair un-noded: both walls kept whole, in either order', () => {
    for (const input of [
      [a, b],
      [b, a],
    ]) {
      const edges = nodeWalls(input)
      expect(piecesOf(edges, 'a')).toEqual([[0, 6000]])
      expect(piecesOf(edges, 'b')).toEqual([[3000, 9000]])
    }
  })

  it('nodes each overlapping wall with a third wall crossing both', () => {
    const edges = nodeWalls([a, b, wall('c', [4500, -1000], [4500, 1000])])
    expect(piecesOf(edges, 'a')).toEqual([
      [0, 4500],
      [4500, 6000],
    ])
    expect(piecesOf(edges, 'b')).toEqual([
      [3000, 4500],
      [4500, 9000],
    ])
    expect(edges.filter((e) => e.sourceWallIds.includes('c'))).toHaveLength(2)
  })

  it('still never nodes walls of different levels', () => {
    const t = { ...wall('t', [3000, 0], [3000, 2000]), level: 'upper' }
    const edges = nodeWalls([a, { ...b, level: 'upper' }, t])
    expect(piecesOf(edges, 'a')).toEqual([[0, 6000]])
    expect(piecesOf(edges, 'b')).toEqual([[3000, 9000]])
    expect(edges.find((e) => e.sourceWallIds.includes('b'))?.level).toBe('upper')
  })

  // Three sides of a 9000 x 4000 rectangle; the fourth, along y = 0, is given per case.
  const sides = [
    wall('r', [9000, 0], [9000, 4000]),
    wall('t', [9000, 4000], [0, 4000]),
    wall('l', [0, 4000], [0, 0]),
  ]
  it('bounds one room by %s, counting the overlapped line once', () => {
    for (const [_, bottom] of [
      ['a duplicated wall', [wall('w', [0, 0], [9000, 0]), wall('curb', [0, 0], [9000, 0])]],
      ['a partially overlapping pair', [a, b]],
    ] as const) {
      const result = polygonizeWalls([...sides, ...bottom])
      expect(result.regions).toHaveLength(1)
      expect(result.regions[0].areaMm2).toBeCloseTo(9000 * 4000)
      expect(result.regions[0].holes).toHaveLength(0)
      expect(result.regions[0].sourceWallIds).toEqual(
        expect.arrayContaining(bottom.map((w) => w.id)),
      )
      expect(result.dangleCount + result.cutEdgeCount + result.invalidRingCount).toBe(0)
    }
  })
})
