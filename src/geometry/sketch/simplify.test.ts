import { describe, expect, it } from 'vitest'
import { polygonArea, type Point2 } from '../vec2'
import {
  fewerNodes,
  isStraightNode,
  removeSpikes,
  sharpenCorners,
  simplifyChain,
  squareCorners,
  straightenSteps,
} from './simplify'

interface Vertex extends Point2 {
  id: string
  tag?: string
  bulge?: number
}

const SAFE = { deviationMm: 0.1, mergeDistanceMm: 0.25 }

const chainOf = (points: [number, number][], closed = true) => ({
  vertices: points.map(([x, y], i): Vertex => ({ id: `v${i}`, x, y })),
  closed,
})

const xy = (vertices: readonly Point2[]) => vertices.map((v) => [v.x, v.y])

/** The owner's outline (simplify-outline.html, `BASE`); the left edge's two parts differ in tags. */
const OWNER_OUTLINE: [number, number][] = [
  [60, 90],
  [180, 90],
  [300, 90],
  [395, 90],
  [400, 90],
  [520, 90],
  [526, 90],
  [640, 90],
  [700, 90],
  [712, 90],
  [712, 62],
  [800, 62],
  [800, 470],
  [745, 470],
  [745, 500],
  [700, 500],
  [700, 470],
  [424, 470],
  [420, 470],
  [60, 470],
  [60, 300],
]

const ownerChain = () => {
  const chain = chainOf(OWNER_OUTLINE)
  chain.vertices[19].tag = 'Concrete wall'
  chain.vertices[20].tag = 'Glazing'
  return chain
}
const sameTags = (chain: { vertices: readonly Vertex[] }) => (before: number, node: number) =>
  chain.vertices[before].tag === chain.vertices[node].tag

describe('simplifyChain (the safe cleanup, G2)', () => {
  it("removes the owner's ten straight and doubled nodes and keeps the tagged one (+7 cases)", () => {
    // removes the owner's ten straight and doubled nodes and keeps the tagged one
    {
      const chain = ownerChain()
      const {
        chain: out,
        indices,
        report,
      } = simplifyChain(chain, {
        ...SAFE,
        canMerge: sameTags(chain),
      })
      expect(report.removed).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 17, 18])
      expect(report.kept).toEqual([{ index: 20, reason: 'edge-data' }])
      expect(report.moved).toEqual([])
      expect(out.vertices).toHaveLength(11)
      expect(indices).toEqual([0, 9, 10, 11, 12, 13, 14, 15, 16, 19, 20])
      // Surviving vertices are the input objects, data and all.
      expect(out.vertices[9]).toBe(chain.vertices[19])
      expect(report.areaAfter).toBeCloseTo(report.areaBefore, 9)
      expect(report.lengthAfter).toBeCloseTo(report.lengthBefore, 9)
    }
    // removes the tagged node too when the edges may merge
    {
      const { report } = simplifyChain(ownerChain(), SAFE)
      expect(report.removed).toHaveLength(11)
      expect(report.kept).toEqual([])
    }
    // is idempotent
    {
      const chain = ownerChain()
      const first = simplifyChain(chain, { ...SAFE, canMerge: sameTags(chain) })
      const second = simplifyChain(first.chain, { ...SAFE, canMerge: sameTags(first.chain) })
      expect(second.report.removed).toEqual([])
      expect(second.chain.vertices).toEqual(first.chain.vertices)
    }
    // merges doubled nodes off the line, keeping the first edge’s data
    {
      const chain = chainOf([
        [0, 0],
        [100, 0],
        [100.1, 0.1],
        [100, 50],
        [0, 50],
      ])
      chain.vertices[0].tag = 'first'
      chain.vertices[1].tag = 'tiny'
      const { chain: out, report } = simplifyChain(chain, SAFE)
      expect(report.removed).toEqual([1])
      // The merged edge from vertex 0 runs to the survivor and keeps vertex 0's data.
      expect(out.vertices.map((v) => v.id)).toEqual(['v0', 'v2', 'v3', 'v4'])
      expect(out.vertices[0].tag).toBe('first')
    }
    // keeps both ends of an open line and the pinned node
    {
      const chain = chainOf(
        [
          [0, 0],
          [0.1, 0],
          [50, 0.05],
          [100, 0],
          [150, 0],
          [199.9, 0],
          [200, 0],
        ],
        false,
      )
      const { chain: out, report } = simplifyChain(chain, { ...SAFE, pinned: (i) => i === 3 })
      expect(xy(out.vertices)).toEqual([
        [0, 0],
        [100, 0],
        [200, 0],
      ])
      expect(report.kept).toEqual([{ index: 3, reason: 'pinned' }])
      expect(report.areaBefore).toBe(0)
      expect(report.lengthAfter).toBeCloseTo(200, 9)
    }
    // never merges an arc and keeps the nodes at its ends
    {
      const chain = chainOf([
        [0, 0],
        [50, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ])
      chain.vertices[1].bulge = 0.5
      const { report } = simplifyChain(chain, SAFE)
      expect(report.removed).toEqual([])
      const sketch = {
        vertices: [
          { id: 'a', x: 0, y: 0, curve: { kind: 'arc', bulge: 0.2 } },
          { id: 'b', x: 50, y: 0 },
          { id: 'c', x: 100, y: 0 },
          { id: 'd', x: 100, y: 100 },
        ],
        closed: true,
      }
      expect(simplifyChain(sketch, SAFE).report.removed).toEqual([])
    }
    // keeps a spike (that is Remove spikes’ job) and a closed chain’s least nodes
    {
      const spike = chainOf([
        [0, 0],
        [100, 0],
        [150, 0],
        [100, 0.05],
        [100, 100],
        [0, 100],
      ])
      // The node on the bottom edge goes; the spike's tip stays.
      expect(simplifyChain(spike, SAFE).report.removed).toEqual([1])
      const flat = chainOf([
        [0, 0],
        [50, 0],
        [100, 0],
        [100, 0.05],
      ])
      expect(simplifyChain(flat, SAFE).chain.vertices.length).toBeGreaterThanOrEqual(3)
    }
    // tests a straight node as region repair did
    {
      expect(isStraightNode({ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, 0)).toBe(true)
      expect(isStraightNode({ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 10, y: 0 }, 0)).toBe(false)
      expect(isStraightNode({ x: 0, y: 0 }, { x: 5, y: 0.2 }, { x: 10, y: 0 }, 0.1)).toBe(false)
    }
  })
})

describe('straightenSteps', () => {
  it("folds the owner's top step onto the top edge and fills the bottom notch", () => {
    const chain = ownerChain()
    const { chain: out, report } = straightenSteps(chain, {
      ...SAFE,
      canMerge: sameTags(chain),
      stepMm: 35,
    })
    expect(xy(out.vertices)).toEqual([
      [60, 90],
      [800, 90],
      [800, 470],
      [60, 470],
      [60, 300],
    ])
    expect(report.kept).toEqual([{ index: 20, reason: 'edge-data' }])
    expect(report.areaAfter).toBeCloseTo(
      polygonArea(xy(out.vertices).map(([x, y]) => ({ x, y }))),
      9,
    )
    expect(report.areaAfter).not.toBeCloseTo(report.areaBefore, 3)
  })

  it('leaves steps at or over the value and refuses a pinned one', () => {
    const chain = ownerChain()
    expect(straightenSteps(chain, { ...SAFE, stepMm: 20 }).chain.vertices).toHaveLength(10)
    const pinned = straightenSteps(chain, {
      ...SAFE,
      stepMm: 35,
      pinned: (i) => i === 11,
    })
    expect(pinned.report.kept).toContainEqual({ index: 9, reason: 'pinned' })
    expect(xy(pinned.chain.vertices)).toContainEqual([800, 62])
  })

  it('refuses a step whose shorter neighbour ends an open line', () => {
    const line = chainOf(
      [
        [0, 0],
        [1000, 0],
        [1000, 20],
        [1100, 20],
      ],
      false,
    )
    const { chain: out, report } = straightenSteps(line, { ...SAFE, stepMm: 50 })
    expect(out.vertices).toHaveLength(4)
    expect(report.kept).toEqual([{ index: 1, reason: 'refused' }])
  })
})

describe('sharpenCorners', () => {
  const chamfered = () =>
    chainOf([
      [0, 0],
      [950, 0],
      [1000, 50],
      [1000, 600],
      [0, 600],
    ])

  it('replaces a short chamfer by the corner of its neighbours', () => {
    const { chain: out, report } = sharpenCorners(chamfered(), { ...SAFE, edgeMm: 100 })
    expect(xy(out.vertices)).toEqual([
      [0, 0],
      [1000, 0],
      [1000, 600],
      [0, 600],
    ])
    expect(report.removed).toEqual([1])
    expect(report.moved).toEqual([2])
    expect(report.areaAfter).toBeCloseTo(600_000, 6)
  })

  it('refuses a corner farther than three times the value', () => {
    const chain = chainOf([
      [0, 0],
      [1000, 0],
      [1010, 3],
      [2000, 10],
      [2000, 600],
      [0, 600],
    ])
    const { chain: out, report } = sharpenCorners(chain, { ...SAFE, edgeMm: 100 })
    expect(out.vertices).toHaveLength(6)
    expect(report.kept).toEqual([{ index: 1, reason: 'refused' }])
  })

  it('keeps the edge when both merges would join different data', () => {
    const chain = chamfered()
    chain.vertices[1].tag = 'chamfer'
    const { chain: out, report } = sharpenCorners(chain, {
      ...SAFE,
      edgeMm: 100,
      canMerge: sameTags(chain),
    })
    expect(out.vertices).toHaveLength(5)
    expect(report.kept).toEqual([{ index: 1, reason: 'edge-data' }])
  })
})

describe('squareCorners', () => {
  const skewed = () =>
    chainOf([
      [0, 0],
      [2000, 0],
      [1990, 500],
      [10, 505],
    ])

  it('squares edges to the longest edge, which stays on its line', () => {
    const { chain: out, report } = squareCorners(skewed(), {
      ...SAFE,
      angleRadians: (2 * Math.PI) / 180,
    })
    const [a, b, c, d] = out.vertices
    expect(a.y).toBeCloseTo(0, 9)
    expect(b.y).toBeCloseTo(0, 9)
    expect(b.x).toBeCloseTo(c.x, 9)
    expect(c.y).toBeCloseTo(d.y, 9)
    expect(d.x).toBeCloseTo(a.x, 9)
    expect(a.x).toBeCloseTo(5, 9)
    expect(c.y).toBeCloseTo(502.5, 9)
    expect(report.moved).toEqual([0, 1, 2, 3])
  })

  it('leaves corners outside the angle and keeps a pinned node', () => {
    const steep = chainOf([
      [0, 0],
      [2000, 0],
      [1900, 500],
      [0, 500],
    ])
    const result = squareCorners(steep, { ...SAFE, angleRadians: (2 * Math.PI) / 180 })
    expect(xy(result.chain.vertices)).toEqual(xy(steep.vertices))
    const pinned = squareCorners(skewed(), {
      ...SAFE,
      angleRadians: (2 * Math.PI) / 180,
      pinned: (i) => i === 2,
    })
    expect(xy(pinned.chain.vertices)[2]).toEqual([1990, 500])
    expect(pinned.report.moved).not.toContain(2)
  })

  it('straightens a near-180° corner and the cleanup removes it', () => {
    const chain = chainOf([
      [0, 0],
      [1000, 0],
      [2000, 10],
      [2000, 500],
      [0, 500],
    ])
    const { chain: out, report } = squareCorners(chain, {
      ...SAFE,
      angleRadians: (2 * Math.PI) / 180,
      referenceRadians: 0,
    })
    expect(out.vertices).toHaveLength(4)
    expect(report.removed).toEqual([1])
  })
})

describe('fewerNodes', () => {
  const wave = (count: number, amplitude: number) =>
    Array.from({ length: count }, (_, i): [number, number] => [i * 10, amplitude * Math.sin(i)])

  it('drops nodes within the tolerance on an open line, keeping its ends', () => {
    const line = chainOf(wave(21, 0.2), false)
    const { chain: out, report } = fewerNodes(line, { ...SAFE, toleranceMm: 0.5 })
    expect(xy(out.vertices)).toEqual([xy(line.vertices)[0], xy(line.vertices)[20]])
    expect(report.removed).toHaveLength(19)
  })

  it('works on closed outlines and stops at pinned nodes and arcs', () => {
    const top = wave(21, 0.2)
    const outline = chainOf([...top, [200, 100], [0, 100]])
    const { chain: out } = fewerNodes(outline, { ...SAFE, toleranceMm: 0.5 })
    expect(out.vertices).toHaveLength(4)
    const pinned = fewerNodes(outline, { ...SAFE, toleranceMm: 0.5, pinned: (i) => i === 7 })
    expect(pinned.chain.vertices).toHaveLength(5)
    outline.vertices[10].bulge = 0.1
    const arced = fewerNodes(outline, { ...SAFE, toleranceMm: 0.5 })
    expect(arced.indices).toContain(10)
    expect(arced.indices).toContain(11)
  })

  it('keeps nodes whose edges carry different data', () => {
    const outline = chainOf([...wave(21, 0.2), [200, 100], [0, 100]])
    for (const v of outline.vertices.slice(12)) v.tag = 'b'
    const { indices } = fewerNodes(outline, {
      ...SAFE,
      toleranceMm: 0.5,
      canMerge: sameTags(outline),
    })
    expect(indices).toContain(12)
  })
})

describe('removeSpikes', () => {
  it('removes an out-and-back fold and what is left straight', () => {
    const chain = chainOf([
      [0, 0],
      [100, 0],
      [150, 0],
      [100, 0.05],
      [100, 100],
      [0, 100],
    ])
    const { chain: out, report } = removeSpikes(chain, SAFE)
    expect(xy(out.vertices)).toEqual([
      [0, 0],
      [100, 0.05],
      [100, 100],
      [0, 100],
    ])
    expect(report.removed).toEqual([1, 2])
  })

  it('keeps a wide fold and a pinned spike', () => {
    const wide = chainOf([
      [0, 0],
      [100, 0],
      [150, 0],
      [100, 5],
      [100, 100],
      [0, 100],
    ])
    expect(removeSpikes(wide, SAFE).report.removed).not.toContain(2)
    const chain = chainOf([
      [0, 0],
      [100, 0],
      [150, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ])
    const { report } = removeSpikes(chain, { ...SAFE, pinned: (i) => i === 2 })
    expect(report.kept).toContainEqual({ index: 2, reason: 'pinned' })
  })
})
