/**
 * Slabs whose outline has inside corners and several sloped edges: the surface read through
 * `slab-surface.ts`, and the wavefront against the lower envelope.
 */
import { describe, expect, it } from 'vitest'
import { propertySeeds } from '../test-support/property-seeds'
import { roofWavefront } from './roof-wavefront'
import { slabLayerInputs } from './slab-layer-inputs'
import {
  closedMeshVolumeMm3,
  planeZ,
  slabCovers,
  slabFaceAt,
  slabFaceLines,
  slabFaces,
  slabHeightRange,
  slabInsideCornerProblem,
  slabMesh,
  slabSurfaceAt,
  type SlabEdgeInput,
  type SlabMesh,
  type SlabSurfaceInput,
} from './slab-surface'
import { signedArea, type Point2 } from './vec2'

const deg = (angle: number) => (angle * Math.PI) / 180
/** Corners in meters. */
const outline = (text: string): Point2[] =>
  text.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number)
    return { x: x * 1000, y: y * 1000 }
  })
/** Slopes in degrees per edge (one for all; null for none), with more per edge. */
const roof = (
  outer: Point2[],
  slopes: number | readonly (number | null)[],
  edge: (index: number) => SlabEdgeInput = () => ({}),
  more: Partial<SlabSurfaceInput> = {},
): SlabSurfaceInput => ({
  outer,
  edges: outer.map((_, index) => {
    const angle = typeof slopes === 'number' ? slopes : slopes[index]
    return { ...(angle === null ? {} : { slopeRadians: deg(angle) }), ...edge(index) }
  }),
  referenceMm: 0,
  thicknessMm: 250,
  layers: 'above',
  ...more,
})

const L = outline('0,0 12,0 12,5 5,5 5,10 0,10')
const T = outline('0,0 14,0 14,6 9,6 9,11 5,11 5,6 0,6')
const U = outline('0,0 15,0 15,10 10,10 10,5 5,5 5,10 0,10')
const PLUS = outline('5,0 9,0 9,5 14,5 14,9 9,9 9,14 5,14 5,9 0,9 0,5 5,5')
const Z = outline('0,0 8,0 8,4 14,4 14,9 6,9 6,5 0,5')
/** Two wings that meet at 45°. */
const BENT = outline('0,0 10,0 15,5 11.4645,8.5355 7.9289,5 0,5')

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** A random right-angled outline without holes: cells of an uneven grid grown from one. */
function rightAngled(next: () => number, cells: number, size = 4): Point2[] {
  for (;;) {
    const filled = new Set(['2,2'])
    const has = (x: number, y: number) => filled.has(`${x},${y}`)
    while (filled.size < cells) {
      const x = 1 + Math.floor(next() * size),
        y = 1 + Math.floor(next() * size)
      if (has(x - 1, y) || has(x + 1, y) || has(x, y - 1) || has(x, y + 1)) filled.add(`${x},${y}`)
    }
    const lines = () => {
      const at = [0]
      for (let i = 0; i <= size + 1; i += 1) at.push(at[i] + 1000 * (1 + Math.floor(next() * 6)))
      return at
    }
    const xs = lines(),
      ys = lines()
    const after = new Map<string, string>()
    let sides = 0
    const side = (from: string, to: string) => {
      after.set(from, to)
      sides += 1
    }
    for (const cell of filled) {
      const [x, y] = cell.split(',').map(Number)
      if (!has(x, y - 1)) side(`${x},${y}`, `${x + 1},${y}`)
      if (!has(x + 1, y)) side(`${x + 1},${y}`, `${x + 1},${y + 1}`)
      if (!has(x, y + 1)) side(`${x + 1},${y + 1}`, `${x},${y + 1}`)
      if (!has(x - 1, y)) side(`${x},${y + 1}`, `${x},${y}`)
    }
    const [start] = after.keys()
    const ring = [start]
    for (let at = after.get(start)!; at !== start; at = after.get(at)!) ring.push(at)
    // Cells that touch at a corner only, or enclose a hole: another try.
    if (ring.length !== sides) continue
    const points = ring.map((key) => {
      const [x, y] = key.split(',').map(Number)
      return { x: xs[x], y: ys[y] }
    })
    return points.filter((p, i) => {
      const a = points[(i + points.length - 1) % points.length],
        b = points[(i + 1) % points.length]
      return !(a.x === p.x && p.x === b.x) && !(a.y === p.y && p.y === b.y)
    })
  }
}

const samples = (outer: readonly Point2[], count = 12): Point2[] => {
  const xs = outer.map((p) => p.x),
    ys = outer.map((p) => p.y)
  const [x, y] = [Math.min(...xs), Math.min(...ys)],
    [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y]
  return Array.from({ length: count * count }, (_, i) => ({
    x: x + (w * ((i % count) + 0.43)) / count,
    y: y + (h * (Math.floor(i / count) + 0.57)) / count,
  }))
}

/**
 * Half the widest square around `p`, sides along X and Y, in a right-angled outline. Where every
 * eave has one pitch, the highest of the hip roofs over all rectangles in the outline rises by it.
 */
const reach = (outer: readonly Point2[], p: Point2): number =>
  Math.min(
    ...outer.map((a, i) => {
      const b = outer[(i + 1) % outer.length]
      return Math.max(
        Math.min(a.x, b.x) - p.x,
        p.x - Math.max(a.x, b.x),
        Math.min(a.y, b.y) - p.y,
        p.y - Math.max(a.y, b.y),
      )
    }),
  )

const isClosed = ({ indices }: SlabMesh): boolean => {
  const open = new Set<string>()
  for (let t = 0; t < indices.length; t += 3)
    for (let k = 0; k < 3; k += 1) {
      const u = indices[t + k],
        v = indices[t + ((k + 1) % 3)]
      if (!open.delete(`${v}:${u}`)) open.add(`${u}:${v}`)
    }
  return indices.length > 0 && open.size === 0
}

/** What every accepted roof keeps (and the plan's checks). */
function expectRoof(input: SlabSurfaceInput, key: string): void {
  expect(slabInsideCornerProblem(input), key).toBeNull()
  const area =
    Math.abs(signedArea(input.outer)) -
    (input.holes ?? []).reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0)
  for (const surface of ['reference', 'top'] as const) {
    const faces = slabFaces(input, surface),
      byId = new Map(faces.map((face) => [face.id, face]))
    const hasOverhang =
      input.edges!.some((edge) => Boolean(edge?.overhangMm)) ||
      (input.holeEdges ?? []).some((loop) => (loop ?? []).some((edge) => Boolean(edge?.overhangMm)))
    if (!hasOverhang)
      expect(faces.reduce((sum, face) => sum + face.areaMm2, 0) / area, key).toBeCloseTo(1, 5)
    const lines = slabFaceLines(input, surface)
    expect(new Set(lines.map((line) => line.id)).size, key).toBe(lines.length)
    // Both faces of a line reach its ends at one height.
    for (const line of lines)
      for (const [x, y, z] of [line.a, line.b])
        for (const id of line.faces)
          expect(
            Math.abs(planeZ(byId.get(id)!.plane, { x, y }) - z),
            `${key} ${line.id}`,
          ).toBeLessThan(0.2)
  }
  const eaves = new Set(
    slabFaceLines(input).flatMap((line) => (line.kind === 'eave' ? [line.edge] : [])),
  )
  input.edges!.forEach((edge, index) => {
    if (edge!.slopeRadians !== undefined)
      expect(eaves.has(index), `${key} eave ${index}`).toBe(true)
  })
  expect(isClosed(slabMesh(input)), key).toBe(true)
}

const linesOf = (input: SlabSurfaceInput, kind: string) =>
  slabFaceLines(input).filter((line) => line.kind === kind)
const ends = (line: { a: readonly number[]; b: readonly number[] }) =>
  [line.a, line.b]
    .map((p) => p.map((value) => Math.round(value)))
    .sort((p, q) => p[0] - q[0] || p[1] - q[1])

describe('outlines with inside corners', () => {
  it('gives equal pitches the surface of the rectangles the outline is made of (ICR-A2)', () => {
    for (const [key, outer] of Object.entries({ L, T, U, PLUS, Z })) {
      const input = roof(outer, 30)
      expectRoof(input, key)
      for (const p of samples(outer)) {
        const z = slabSurfaceAt(input, 'reference', p)
        if (z !== null) expect(z, key).toBeCloseTo(reach(outer, p) * Math.tan(deg(30)), 3)
      }
    }
    expectRoof(roof(BENT, 30), 'bent')
    expect(linesOf(roof(PLUS, 30), 'valley')).toHaveLength(4)
    expect(linesOf(roof(BENT, 30), 'valley')).toHaveLength(1)
  })

  it('ends the ridge of a narrower wing in the higher slope, between a valley and a hip (ICR-A3)', () => {
    const input = roof(outline('0,0 12,0 12,7 4,7 4,12 0,12'), 30)
    const at = [2000, 5000, Math.round(2000 * Math.tan(deg(30)))]
    const meeting = slabFaceLines(input).filter((line) =>
      ends(line).some((end) => end.every((value, i) => value === at[i])),
    )
    expect(meeting.map((line) => line.kind).sort()).toEqual(['hip', 'ridge', 'valley'])
    expect(linesOf(input, 'ridge')).toHaveLength(2)
  })

  it('runs level ridges to both gable ends of an L, with one hip and one valley (ICR-A4)', () => {
    const input = roof(L, [30, null, 30, 30, null, 30])
    expectRoof(input, 'gables')
    const top = Math.round(2500 * Math.tan(deg(30)))
    expect(linesOf(input, 'ridge').map(ends)).toEqual([
      [
        [2500, 2500, top],
        [12000, 2500, top],
      ],
      [
        [2500, 2500, top],
        [2500, 10000, top],
      ],
    ])
    expect(linesOf(input, 'hip').map(ends)).toEqual([
      [
        [0, 0, 0],
        [2500, 2500, top],
      ],
    ])
    expect(linesOf(input, 'valley').map(ends)).toEqual([
      [
        [2500, 2500, top],
        [5000, 5000, 0],
      ],
    ])
  })

  it('moves the valley off the bisector toward the shallower wing (ICR-A5)', () => {
    const input = roof(L, [30, 30, 30, 45, 45, 45])
    expectRoof(input, 'pitches')
    const [valley] = linesOf(input, 'valley')
    const [low, high] = [valley.a, valley.b].sort((p, q) => p[2] - q[2])
    expect(low.slice(0, 2)).toEqual([5000, 5000])
    // Inward by the plan run of each slope for the same rise.
    expect((low[1] - high[1]) / (low[0] - high[0])).toBeCloseTo(
      Math.tan(deg(45)) / Math.tan(deg(30)),
      6,
    )
  })

  it('carries eaves at different heights, and names an edge its neighbors close over (ICR-A6)', () => {
    const raised = (mm: number, edges: number[]) => (index: number) =>
      edges.includes(index) ? { offsetMm: mm } : {}
    for (const mm of [300, -300]) {
      const input = roof(T, 30, raised(mm, [3, 4, 5]))
      expectRoof(input, `offset ${mm}`)
      for (const line of linesOf(input, 'eave'))
        expect(line.a[2], `eave ${line.edge}`).toBeCloseTo(
          [3, 4, 5].includes(line.edge!) ? mm : 0,
          2,
        )
    }
    // Brought down to the lower eaves, the notch's sides pass each other.
    const closed = slabInsideCornerProblem(roof(U, 30, raised(1600, [3, 4, 5])))
    expect(closed?.edge).toBe(4)
  })

  it('runs the valley to the inside corner of the overhang (ICR-A7)', () => {
    const input = roof(L, 30, () => ({ overhangMm: 400 }))
    expectRoof(input, 'overhang')
    const drop = Math.round(-400 * Math.tan(deg(30)))
    expect(linesOf(input, 'valley').flatMap(ends)).toContainEqual([5400, 5400, drop])
    // Steeper wings hang lower: each eave keeps its own height, and the faces still close.
    expectRoof(
      roof(L, [30, 30, 45, 45, 30, 30], () => ({ overhangMm: 400 })),
      'mixed overhang',
    )
  })

  it('cuts a U off level in one strip or in several (ICR-A8)', () => {
    const flat = (outer: Point2[], flatAboveMm: number) => {
      const input = roof(outer, 30, undefined, { flatAboveMm })
      expectRoof(input, `flat ${flatAboveMm}`)
      expect(slabHeightRange(input)!.underside.maxMm).toBeCloseTo(flatAboveMm, 3)
      return slabFaces(input).find((face) => face.edge === 'flat')!
    }
    expect(flat(U, 800).regions).toHaveLength(1)
    // Wide arms on a narrow base: the base's ridge stays under the cut.
    const arms = flat(outline('0,0 15,0 15,10 9,10 9,3 6,3 6,10 0,10'), 1200)
    expect(arms.regions).toHaveLength(2)
    expect(
      linesOf(roof(U, 30, undefined, { flatAboveMm: 800 }), 'flat-edge').every(
        (line) => line.faces.length === 2,
      ),
    ).toBe(true)
  })

  it('cuts holes without slopes through the faces', () => {
    // One in a wing's corner over the hip, one over the valley.
    const holes = [outline('1,1 2,1 2,2 1,2'), outline('3,3 3,4 4,4 4,3')]
    const input = roof(L, 30, undefined, { holes })
    expectRoof(input, 'holes')
    expect(slabSurfaceAt(input, 'reference', { x: 1500, y: 1500 })).toBeNull()
    expect(linesOf(input, 'valley')).toHaveLength(2)
  })

  it('refuses a gable end at an inside corner, naming it', () => {
    expect(slabInsideCornerProblem(roof(L, [30, 30, 30, null, 30, 30]))).toEqual({
      reason: 'gable',
      edge: 3,
    })
    expect(
      slabInsideCornerProblem(roof([...L].reverse(), [30, 30, null, 30, 30, 30]))?.reason,
    ).toBe('gable')
  })

  it('names one slope over two eaves one face, as a convex outline does', () => {
    const input = roof(T, 30)
    const beside = [
      { x: 12000, y: 5900 },
      { x: 2000, y: 5900 },
    ].map((p) => slabFaceAt(input, p)!.id)
    expect(beside[0]).toBe(beside[1])
  })

  it('reads the same roof from either winding', () => {
    const forward = roof(L, [20, 45, 35, 25, 60, 30])
    const backward: SlabSurfaceInput = {
      ...forward,
      outer: [...L].reverse(),
      edges: L.map((_, i) => forward.edges![(2 * L.length - 2 - i) % L.length]),
    }
    for (const p of samples(L))
      expect(slabSurfaceAt(backward, 'top', p) ?? -1).toBeCloseTo(
        slabSurfaceAt(forward, 'top', p) ?? -1,
        3,
      )
  })

  it('builds every layer and both rafter cuts of a roof with mixed pitches as closed solids', () => {
    const input = roof(L, [30, 30, 45, 45, 30, 30], () => ({ overhangMm: 400 }))
    const layers = slabLayerInputs(input, [15, 200, 35])
    for (const layer of layers) expect(isClosed(slabMesh(layer))).toBe(true)
    const volume = (slab: SlabSurfaceInput) => closedMeshVolumeMm3(slabMesh(slab))
    expect(layers.reduce((sum, layer) => sum + volume(layer), 0) / volume(input)).toBeCloseTo(1, 6)
    for (const rafterCut of ['two-cut-plumb', 'two-cut-square'] as const) {
      const cut = { ...input, rafterCut, fasciaDepthMm: 140 }
      expect(isClosed(slabMesh(cut)), rafterCut).toBe(true)
      expect(volume(cut)).toBeLessThan(volume(input))
    }
  })
})

describe('rafter cuts at inside corners', () => {
  it('cuts every eave round the outline to one soffit, closing in the inside corner', () => {
    const base = roof(L, 30, () => ({ overhangMm: 400 }))
    const volume = (slab: SlabSurfaceInput) => closedMeshVolumeMm3(slabMesh(slab))
    const plumb = 250 / Math.cos(deg(30)),
      over = plumb - 140,
      reachMm = over / Math.tan(deg(30))
    const cut: SlabSurfaceInput = { ...base, rafterCut: 'two-cut-plumb', fasciaDepthMm: 140 }
    // A wedge along the eaves; at a depth d the outline is 8d shorter (five outside corners less
    // one inside).
    const perimeter = 2 * (12_800 + 10_800)
    const wedge = (perimeter * over * reachMm) / 2 - (8 * over * reachMm ** 2) / 6
    expect((volume(base) - volume(cut)) / wedge).toBeCloseTo(1, 6)
    // The fascia depth is the same on both sides of the inside corner, under one top line.
    const faces = slabFaceLines(cut).flatMap((line) =>
      line.edge === 2 || line.edge === 3 ? [line.cutFace!] : [],
    )
    expect(faces).toHaveLength(2)
    for (const { top, bottom } of faces) expect(top.a[2] - bottom.a[2]).toBeCloseTo(140, 6)
    const ends = faces.flatMap(({ top }) => [top.a, top.b])
    expect(ends.filter((p) => Math.hypot(p[0] - 5400, p[1] - 5400) < 0.1)).toHaveLength(2)
  })
})

describe('random outlines (ICR-A11)', () => {
  for (const seed of propertySeeds())
    it(`covers right-angled outlines once, heights agreeing, for seed ${seed}`, () => {
      const next = random(seed * 7919)
      for (let round = 0; round < 6; round += 1) {
        const outer = rightAngled(next, 5 + round)
        const key = `seed ${seed} round ${round}`
        const equal = roof(outer, 30)
        expectRoof(equal, key)
        for (const p of samples(outer, 6)) {
          const z = slabSurfaceAt(equal, 'reference', p)
          expect(z === null, key).toBe(!slabCovers(equal, p))
          if (z !== null) expect(z, key).toBeCloseTo(reach(outer, p) * Math.tan(deg(30)), 3)
        }
        const pitches = outer.map(() => 20 + next() * 25)
        expectRoof(roof(outer, pitches), `${key} pitches`)
        // Turned and rounded, its corners no longer close at one height.
        const angle = next() * 6,
          grid = 10 ** -Math.floor(next() * 7),
          far = next() * 1e6
        const turned = outer.map(({ x, y }) => ({
          x: Math.round((far + x * Math.cos(angle) - y * Math.sin(angle)) / grid) * grid,
          y: Math.round((far + x * Math.sin(angle) + y * Math.cos(angle)) / grid) * grid,
        }))
        const tilted = roof(turned, 30)
        expectRoof(tilted, `${key} grid ${grid}`)
        expect(slabHeightRange(tilted)!.underside.maxMm, key).toBeCloseTo(
          slabHeightRange(equal)!.underside.maxMm,
          -1,
        )
      }
    })
})

describe('the wavefront on convex outlines', () => {
  it('gives the lower envelope of the edge planes', () => {
    for (const seed of propertySeeds(12)) {
      const next = random(seed * 31)
      const count = 4 + (seed % 5)
      const outer = Array.from({ length: count }, (_, i) => {
        const angle = ((i + 0.8 * next()) / count) * 2 * Math.PI
        return { x: 8000 * Math.cos(angle), y: 5000 * Math.sin(angle) }
      })
      // Every third outline has a gable end, every second one a flat strip.
      const slopes = outer.map((_, i) => (seed % 3 === 0 && i === 1 ? null : 20 + next() * 25))
      const flatAboveMm = seed % 2 ? 900 : undefined
      const envelope = roof(outer, slopes, undefined, { flatAboveMm })
      const cells = roofWavefront(
        outer.map((a, index) => {
          const angle = slopes[index]
          return {
            a,
            b: outer[(index + 1) % outer.length],
            edge: index,
            ...(angle === null
              ? {}
              : { slope: { plane: index, eaveMm: 0, rise: Math.tan(deg(angle)) } }),
          }
        }),
        flatAboveMm,
      )
      if (!Array.isArray(cells)) throw new Error(`seed ${seed}: ${cells.reason}`)
      const area = cells.reduce((sum, { polygon }) => sum + signedArea(polygon), 0)
      expect(area / signedArea(outer), `seed ${seed}`).toBeCloseTo(1, 9)
      for (const { plane, polygon } of cells) {
        if (signedArea(polygon) < 1) continue
        const center = {
          x: polygon.reduce((sum, p) => sum + p.x, 0) / polygon.length,
          y: polygon.reduce((sum, p) => sum + p.y, 0) / polygon.length,
        }
        expect(slabFaceAt(envelope, center)?.edge, `seed ${seed}`).toBe(plane ?? 'flat')
      }
    }
  })
})

describe('courtyards: sloped edges on inner loops (RSL10, RSL-A8, RSL-A13)', () => {
  const courtRoof = (
    outer: Point2[],
    hole: Point2[],
    outerSlopes: number | readonly (number | null)[],
    holeSlopes: number | readonly (number | null)[],
    holeEdge: (index: number) => SlabEdgeInput = () => ({}),
    more: Partial<SlabSurfaceInput> = {},
  ): SlabSurfaceInput =>
    roof(outer, outerSlopes, undefined, {
      holes: [hole],
      holeEdges: [
        hole.map((_, index) => {
          const angle = typeof holeSlopes === 'number' ? holeSlopes : holeSlopes[index]
          return { ...(angle === null ? {} : { slopeRadians: deg(angle) }), ...holeEdge(index) }
        }),
      ],
      ...more,
    })

  it('RSL-A8: rectangular courtyard at uniform pitch has ridge halfway, valleys at yard corners, hips outside', () => {
    const outer = outline('0,0 20,0 20,16 0,16')
    const yard = outline('5,5 5,11 15,11 15,5')
    const input = courtRoof(outer, yard, 30, 30)
    expectRoof(input, 'rectangular courtyard')
    const faces = slabFaces(input)
    expect(faces).toHaveLength(8)
    expect(faces.filter((f) => f.hole === 0)).toHaveLength(4)
    expect(faces.filter((f) => f.hole === undefined)).toHaveLength(4)
    const lines = slabFaceLines(input)
    expect(lines.filter((l) => l.kind === 'ridge')).toHaveLength(4)
    expect(lines.filter((l) => l.kind === 'valley')).toHaveLength(4)
    expect(lines.filter((l) => l.kind === 'hip')).toHaveLength(4)
    expect(lines.filter((l) => l.kind === 'eave')).toHaveLength(8)
    const ridgeZ = 2500 * Math.tan(deg(30))
    expect(slabHeightRange(input)!.underside.maxMm).toBeCloseTo(ridgeZ, 3)
    // Ridge halfway between outer (y=0) and yard (y=5) at y=2.5
    expect(slabSurfaceAt(input, 'reference', { x: 10000, y: 2500 })).toBeCloseTo(ridgeZ, 3)
    // Inside the yard is uncovered
    expect(slabSurfaceAt(input, 'reference', { x: 10000, y: 8000 })).toBeNull()
  })

  it('supports courtyard + Break (annular flat top), L-outline + courtyard, and hole overhangs', () => {
    const outer = outline('0,0 20,0 20,16 0,16')
    const yard = outline('5,5 5,11 15,11 15,5')
    // Courtyard + Break below the ridge height gives an annular flat face (one region with one hole)
    const withBreak = courtRoof(outer, yard, 30, 30, undefined, { flatAboveMm: 800 })
    expectRoof(withBreak, 'courtyard + break')
    const flat = slabFaces(withBreak).find((f) => f.edge === 'flat')
    expect(flat).toBeDefined()
    expect(flat!.regions).toHaveLength(1)
    expect(flat!.regions[0].holes).toHaveLength(1)
    expect(slabHeightRange(withBreak)!.underside.maxMm).toBeCloseTo(800, 3)

    // L-outline + courtyard
    const lOuter = outline('0,0 22,0 22,14 12,14 12,22 0,22')
    const lYard = outline('4,4 4,10 10,10 10,4')
    const lCourt = courtRoof(lOuter, lYard, 30, 30)
    expectRoof(lCourt, 'L + courtyard')
    expect(slabFaceLines(lCourt).filter((l) => l.kind === 'valley').length).toBeGreaterThanOrEqual(
      5,
    )

    // Hole overhangs expand inward into the yard opening (10x6m yard shrinks to 9x5m -> 275 m²)
    const overhang = courtRoof(outer, yard, 30, 30, () => ({ overhangMm: 500 }))
    expectRoof(overhang, 'courtyard overhang')
    expect(
      slabFaces(overhang).reduce((sum, face) => sum + face.areaMm2, 0) / (275 * 1e6),
    ).toBeCloseTo(1, 5)
    expect(slabCovers(overhang, { x: 5250, y: 8000 })).toBe(true)
    expect(slabCovers(overhang, { x: 5750, y: 8000 })).toBe(false)
    expect(slabSurfaceAt(overhang, 'reference', { x: 5500, y: 8000 })).toBeCloseTo(
      -500 * Math.tan(deg(30)),
      3,
    )
    // Overhang wider than half the yard vanishes and names the hole edge
    const vanished = courtRoof(outer, yard, 30, 30, () => ({ overhangMm: 3500 }))
    expect(slabInsideCornerProblem(vanished)).toMatchObject({ reason: 'vanishes', hole: 0 })
  })

  it('handles mixed sloped/plain inner edges: accepts valid and refuses height jumps naming the edge', () => {
    const outer = outline('0,0 20,0 20,16 0,16')
    // Refused: rectangular courtyard with one plain edge causes a height jump
    const yard = outline('5,5 5,11 15,11 15,5')
    const broken = courtRoof(outer, yard, 30, [null, 30, 30, 30])
    const problem = slabInsideCornerProblem(broken)
    expect(problem?.reason).toBe('jump')

    // Valid: U-shaped courtyard whose plain edge lies between two convex roof corners (inner notch)
    const uYard = outline('4,4 4,12 8,12 8,9 12,9 12,12 16,12 16,4')
    // Edge 3 is (8,9) -> (12,9), between two convex roof corners
    const validMixed = courtRoof(outer, uYard, 30, [30, 30, 30, null, 30, 30, 30, 30])
    expect(slabInsideCornerProblem(validMixed)).toBeNull()
    expectRoof(validMixed, 'valid mixed courtyard')
  })

  it('roofWavefront accepts multi-loop input directly and preserves total plan area', () => {
    const outer = outline('0,0 20,0 20,16 0,16')
    const yard = outline('5,5 5,11 15,11 15,5')
    const rise = Math.tan(deg(30))
    const toEdges = (pts: Point2[], offset: number) =>
      pts.map((a, i) => ({
        a,
        b: pts[(i + 1) % pts.length],
        edge: i,
        slope: { plane: offset + i, eaveMm: 0, rise },
      }))
    for (const flatMm of [Infinity, 800]) {
      const cells = roofWavefront([toEdges(outer, 0), toEdges(yard, 4)], flatMm)
      if (!Array.isArray(cells)) throw new Error(`wavefront failed: ${cells.reason}`)
      const area = cells.reduce((sum, { polygon }) => sum + signedArea(polygon), 0)
      expect(area / (signedArea(outer) + signedArea(yard))).toBeCloseTo(1, 9)
    }
  })

  it('RSL-A13: random right-angled outlines with a courtyard cover plan once and agree in height', () => {
    for (const seed of propertySeeds()) {
      const next = random(seed * 104729)
      for (let round = 0; round < 3; round += 1) {
        // 5x5 uneven grid with a 1-cell border around a 1x1 or 2x1 courtyard hole
        const xs = [0],
          ys = [0]
        for (let i = 0; i < 5; i += 1) {
          xs.push(xs[i] + 1000 * (2 + Math.floor(next() * 4)))
          ys.push(ys[i] + 1000 * (2 + Math.floor(next() * 4)))
        }
        const hx0 = 1 + Math.floor(next() * 2),
          hy0 = 1 + Math.floor(next() * 2)
        const hx1 = hx0 + 1 + (next() < 0.5 && hx0 < 3 ? 1 : 0),
          hy1 = hy0 + 1 + (next() < 0.5 && hy0 < 3 ? 1 : 0)
        // Outer loop: full 5x5 grid with optional corner notch away from the hole
        const outer: Point2[] =
          round % 2 === 0
            ? [
                { x: xs[0], y: ys[0] },
                { x: xs[5], y: ys[0] },
                { x: xs[5], y: ys[5] },
                { x: xs[0], y: ys[5] },
              ]
            : [
                { x: xs[0], y: ys[0] },
                { x: xs[5], y: ys[0] },
                { x: xs[5], y: ys[4] },
                { x: xs[4], y: ys[4] },
                { x: xs[4], y: ys[5] },
                { x: xs[0], y: ys[5] },
              ]
        // CW hole strictly inside the outer outline
        const hole: Point2[] = [
          { x: xs[hx0], y: ys[hy0] },
          { x: xs[hx0], y: ys[hy1] },
          { x: xs[hx1], y: ys[hy1] },
          { x: xs[hx1], y: ys[hy0] },
        ]
        const key = `RSL-A13 seed ${seed} round ${round}`
        const uniform = courtRoof(outer, hole, 30, 30)
        expectRoof(uniform, key)
        // Varied pitches
        const oPitches = outer.map(() => 22 + next() * 20)
        const hPitches = hole.map(() => 22 + next() * 20)
        const varied = courtRoof(outer, hole, oPitches, hPitches)
        if (!slabInsideCornerProblem(varied)) expectRoof(varied, `${key} varied`)
        // With Break below ridge
        const ridge = slabHeightRange(uniform)!.underside.maxMm
        if (ridge > 400) {
          const withBreak = courtRoof(outer, hole, 30, 30, undefined, {
            flatAboveMm: ridge * 0.6,
          })
          expectRoof(withBreak, `${key} break`)
        }
      }
    }
  })
})
