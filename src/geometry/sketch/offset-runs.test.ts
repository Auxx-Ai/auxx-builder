import { describe, expect, it } from 'vitest'
import type { SketchVertex } from '../../model/sketch'
import { arcGeometry } from './curves'
import { type SketchChain, SketchEditError } from './chains'
import {
  groupSelectedRuns,
  nearestOffsetRun,
  OFFSET_CURVED_NEIGHBOUR_REASON,
  OFFSET_NEIGHBOUR_REACH_REASON,
  OFFSET_RUN_DISTANCE_REASON,
  offsetRunsCopy,
  offsetRunsMove,
} from './offset-runs'
import { OFFSET_COLLAPSE_REASON, OFFSET_ELLIPSE_REASON, offsetChain } from './offset'

type XY = [number, number]
const chain = (id: string, points: XY[], closed = false): SketchChain => ({
  id,
  closed,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
})
const counter = (prefix: string) => {
  let next = 0
  return () => `${prefix}${next++}`
}
const ids = () => ({ newChainId: counter('newC'), newVertexId: counter('newV') })
const close = (actual: SketchChain, expected: [string, number, number][], places = 9) => {
  expect(actual.vertices.map((v) => v.id)).toEqual(expected.map(([id]) => id))
  actual.vertices.forEach((vertex, index) => {
    expect(vertex.x).toBeCloseTo(expected[index][1], places)
    expect(vertex.y).toBeCloseTo(expected[index][2], places)
  })
}
/** Counterclockwise, so left of each edge is inward and −1 is outward. */
const rectangle = (id = 'r') =>
  chain(
    id,
    [
      [0, 0],
      [1000, 0],
      [1000, 1000],
      [0, 1000],
    ],
    true,
  )
const refs = (chainId: string, ...startVertexIds: string[]) =>
  startVertexIds.map((startVertexId) => ({ chainId, startVertexId }))
const refused = (run: () => unknown, reason: string) => {
  expect(run).toThrow(SketchEditError)
  expect(run).toThrow(reason)
}
const move = (
  chains: SketchChain[],
  selected: { chainId: string; startVertexId: string }[],
  distance: number,
  side: 1 | -1,
) => offsetRunsMove(chains, groupSelectedRuns(chains, selected), distance, side, ids())

describe('groupSelectedRuns', () => {
  it('groups touching segments per chain, in chain order', () => {
    const line = chain('l', [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ])
    const runs = groupSelectedRuns(
      [line, rectangle()],
      [...refs('r', 'r2'), ...refs('l', 'l3', 'l0', 'l1', 'l0')],
    )
    expect(runs).toEqual([
      { chainId: 'l', startVertexIds: ['l0', 'l1'], whole: false },
      { chainId: 'l', startVertexIds: ['l3'], whole: false },
      { chainId: 'r', startVertexIds: ['r2'], whole: false },
    ])
  })

  it('keeps a run that wraps a closed chain start as one, in chain direction', () => {
    expect(groupSelectedRuns([rectangle()], refs('r', 'r0', 'r3'))).toEqual([
      { chainId: 'r', startVertexIds: ['r3', 'r0'], whole: false },
    ])
  })

  it('does not wrap an open chain', () => {
    const line = chain('l', [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ])
    expect(groupSelectedRuns([line], refs('l', 'l0', 'l2')).map((r) => r.startVertexIds)).toEqual([
      ['l0'],
      ['l2'],
    ])
  })

  it('flags a run covering a whole chain, closed or open', () => {
    const line = chain('l', [
      [0, 0],
      [1, 0],
    ])
    const runs = groupSelectedRuns(
      [rectangle(), line],
      [...refs('r', 'r1', 'r0', 'r3', 'r2'), ...refs('l', 'l0')],
    )
    expect(runs).toEqual([
      { chainId: 'r', startVertexIds: ['r0', 'r1', 'r2', 'r3'], whole: true },
      { chainId: 'l', startVertexIds: ['l0'], whole: true },
    ])
  })

  it('ignores a missing chain and a vertex that starts no segment', () => {
    const line = chain('l', [
      [0, 0],
      [1, 0],
      [2, 0],
    ])
    expect(groupSelectedRuns([line], [...refs('x', 'l0'), ...refs('l', 'l2', 'nope')])).toEqual([])
  })
})

describe('offsetRunsMove: angled neighbours (SOF12)', () => {
  it('moves one edge of a rectangle either way, the outline staying closed (+10 cases)', () => {
    // moves one edge of a rectangle either way, the outline staying closed
    {
      const rect = rectangle()
      const out = move([rect], refs('r', 'r0'), 100, -1)
      expect(out.chains).toHaveLength(1)
      expect(out.chains[0].closed).toBe(true)
      close(out.chains[0], [
        ['r0', 0, -100],
        ['r1', 1000, -100],
        ['r2', 1000, 1000],
        ['r3', 0, 1000],
      ])
      expect(out.selection).toEqual(refs('r', 'r0'))
      close(move([rect], refs('r', 'r0'), 100, 1).chains[0], [
        ['r0', 0, 100],
        ['r1', 1000, 100],
        ['r2', 1000, 1000],
        ['r3', 0, 1000],
      ])
    }
    // moves a run of two with a mitre inside it
    {
      const out = move([rectangle()], refs('r', 'r0', 'r1'), 100, -1)
      close(out.chains[0], [
        ['r0', 0, -100],
        ['r1', 1100, -100],
        ['r2', 1100, 1000],
        ['r3', 0, 1000],
      ])
    }
    // moves a run that wraps the start of a closed chain
    {
      const out = move([rectangle()], refs('r', 'r3', 'r0'), 100, -1)
      expect(out.chains[0].closed).toBe(true)
      close(out.chains[0], [
        ['r0', -100, -100],
        ['r1', 1000, -100],
        ['r2', 1000, 1000],
        ['r3', -100, 1000],
      ])
      expect(out.selection).toEqual(refs('r', 'r3', 'r0'))
    }
    // moves runs on two chains in one result, leaving other chains as they were
    {
      const other = chain('o', [
        [5000, 0],
        [6000, 0],
      ])
      const line = chain('l', [
        [0, 2000],
        [1000, 2000],
        [1000, 3000],
      ])
      const out = move([rectangle(), other, line], [...refs('r', 'r0'), ...refs('l', 'l0')], 100, 1)
      expect(out.chains).toHaveLength(3)
      expect(out.chains[1]).toBe(other)
      close(out.chains[0], [
        ['r0', 0, 100],
        ['r1', 1000, 100],
        ['r2', 1000, 1000],
        ['r3', 0, 1000],
      ])
      close(out.chains[2], [
        ['l0', 0, 2100],
        ['l1', 1000, 2100],
        ['l2', 1000, 3000],
      ])
    }
    // keeps an angled neighbour on its line, its far end fixed
    {
      const line = chain('l', [
        [0, 0],
        [1000, 0],
        [2000, 1000],
      ])
      // The neighbour is y = x − 1000: shorter to the left, longer to the right.
      close(move([line], refs('l', 'l0'), 100, 1).chains[0], [
        ['l0', 0, 100],
        ['l1', 1100, 100],
        ['l2', 2000, 1000],
      ])
      close(move([line], refs('l', 'l0'), 100, -1).chains[0], [
        ['l0', 0, -100],
        ['l1', 900, -100],
        ['l2', 2000, 1000],
      ])
    }
    // slides both ends of one neighbour between two runs
    {
      const shape = chain('s', [
        [0, 0],
        [1000, 0],
        [1000, 1000],
        [0, 1000],
      ])
      const out = move([shape], refs('s', 's0', 's2'), 100, 1)
      close(out.chains[0], [
        ['s0', 0, 100],
        ['s1', 1000, 100],
        ['s2', 1000, 900],
        ['s3', 0, 900],
      ])
    }
    // refuses a neighbour between two runs when it would reverse
    {
      const shape = chain('s', [
        [0, 0],
        [1000, 0],
        [1000, 1000],
        [0, 1000],
      ])
      refused(() => move([shape], refs('s', 's0', 's2'), 600, 1), OFFSET_COLLAPSE_REASON)
      refused(() => move([shape], refs('s', 's0', 's2'), 500, 1), OFFSET_COLLAPSE_REASON)
    }
    // refuses a neighbour that would collapse or reverse past its far end
    {
      const line = chain('l', [
        [0, 0],
        [1000, 0],
        [1000, 50],
      ])
      refused(() => move([line], refs('l', 'l0'), 50, 1), OFFSET_COLLAPSE_REASON)
      refused(() => move([line], refs('l', 'l0'), 100, 1), OFFSET_COLLAPSE_REASON)
      close(move([line], refs('l', 'l0'), 49, 1).chains[0], [
        ['l0', 0, 49],
        ['l1', 1000, 49],
        ['l2', 1000, 50],
      ])
    }
    // refuses a run segment that its neighbours would collapse
    {
      const triangle = chain(
        't',
        [
          [0, 0],
          [1000, 0],
          [500, 1000],
        ],
        true,
      )
      refused(() => move([triangle], refs('t', 't0'), 1000, 1), OFFSET_COLLAPSE_REASON)
    }
    // refuses a joint that would slide too far along a nearly in-line neighbour
    {
      const line = chain('l', [
        [0, 0],
        [1000, 0],
        [2000, 10],
      ])
      refused(() => move([line], refs('l', 'l0'), 100, -1), OFFSET_NEIGHBOUR_REACH_REASON)
    }
    // refuses a distance that is not above zero
    {
      for (const distance of [0, -100, Number.NaN])
        refused(() => move([rectangle()], refs('r', 'r0'), distance, 1), OFFSET_RUN_DISTANCE_REASON)
    }
  })
})

describe('offsetRunsMove: in-line neighbours (SOF11)', () => {
  const straight = () =>
    chain('l', [
      [0, 0],
      [1000, 0],
      [2000, 0],
    ])

  it('leaves a gap on an open line when the run comes first (+8 cases)', () => {
    // leaves a gap on an open line when the run comes first
    {
      const out = move([straight()], refs('l', 'l0'), 100, 1)
      expect(out.chains).toHaveLength(2)
      expect(out.chains.map((c) => c.closed)).toEqual([false, false])
      expect(out.chains.map((c) => c.id)).toEqual(['l', 'newC0'])
      close(out.chains[0], [
        ['l0', 0, 100],
        ['newV0', 1000, 100],
      ])
      close(out.chains[1], [
        ['l1', 1000, 0],
        ['l2', 2000, 0],
      ])
      expect(out.selection).toEqual(refs('l', 'l0'))
    }
    // leaves a gap on an open line when the run comes last
    {
      const out = move([straight()], refs('l', 'l1'), 100, 1)
      close(out.chains[0], [
        ['l0', 0, 0],
        ['newV0', 1000, 0],
      ])
      close(out.chains[1], [
        ['l1', 1000, 100],
        ['l2', 2000, 100],
      ])
      expect(out.selection).toEqual(refs('newC0', 'l1'))
    }
    // opens a closed outline at a single gap, the other end staying joined
    {
      const outline = chain(
        'o',
        [
          [0, 0],
          [500, 0],
          [1000, 0],
          [1000, 1000],
          [0, 1000],
        ],
        true,
      )
      const out = move([outline], refs('o', 'o0'), 100, -1)
      expect(out.chains).toHaveLength(1)
      expect(out.chains[0].closed).toBe(false)
      close(out.chains[0], [
        ['o1', 500, 0],
        ['o2', 1000, 0],
        ['o3', 1000, 1000],
        ['o4', 0, 1000],
        ['o0', 0, -100],
        ['newV0', 500, -100],
      ])
    }
    // opens a closed outline at a gap on its first vertex
    {
      const outline = chain(
        'o',
        [
          [500, 0],
          [1000, 0],
          [1000, 1000],
          [0, 1000],
          [0, 0],
        ],
        true,
      )
      const out = move([outline], refs('o', 'o0'), 100, -1)
      expect(out.chains.map((c) => [c.id, c.closed])).toEqual([['o', false]])
      close(out.chains[0], [
        ['o0', 500, -100],
        ['o1', 1000, -100],
        ['o2', 1000, 1000],
        ['o3', 0, 1000],
        ['o4', 0, 0],
        ['newV0', 500, 0],
      ])
    }
    // splits a closed outline into open chains at two gaps
    {
      const outline = chain(
        'o',
        [
          [0, 0],
          [300, 0],
          [700, 0],
          [1000, 0],
          [1000, 1000],
          [0, 1000],
        ],
        true,
      )
      const out = move([outline], refs('o', 'o1'), 100, -1)
      expect(out.chains.map((c) => [c.id, c.closed])).toEqual([
        ['o', false],
        ['newC0', false],
      ])
      close(out.chains[0], [
        ['o2', 700, 0],
        ['o3', 1000, 0],
        ['o4', 1000, 1000],
        ['o5', 0, 1000],
        ['o0', 0, 0],
        ['newV0', 300, 0],
      ])
      close(out.chains[1], [
        ['o1', 300, -100],
        ['newV1', 700, -100],
      ])
      expect(out.selection).toEqual(refs('newC0', 'o1'))
    }
    // takes new ids only for a gap, and none when a refusal comes first
    {
      const newChainId = counter('c'),
        newVertexId = counter('v')
      const chains = [rectangle()]
      offsetRunsMove(chains, groupSelectedRuns(chains, refs('r', 'r0')), 100, 1, {
        newChainId,
        newVertexId,
      })
      expect([newChainId(), newVertexId()]).toEqual(['c0', 'v0'])
      const line = [
        chain('l', [
          [0, 0],
          [1000, 0],
          [2000, 0],
          [2000, 5],
        ]),
      ]
      expect(() =>
        offsetRunsMove(line, groupSelectedRuns(line, refs('l', 'l1')), 100, 1, {
          newChainId,
          newVertexId,
        }),
      ).toThrow(OFFSET_COLLAPSE_REASON)
      expect([newChainId(), newVertexId()]).toEqual(['c1', 'v1'])
    }
    // leaves a gap for a neighbour folded straight back over the run
    {
      const line = chain('l', [
        [0, 0],
        [1000, 0],
        [500, 0],
      ])
      const out = move([line], refs('l', 'l0'), 100, 1)
      close(out.chains[0], [
        ['l0', 0, 100],
        ['newV0', 1000, 100],
      ])
      close(out.chains[1], [
        ['l1', 1000, 0],
        ['l2', 500, 0],
      ])
    }
    // keeps each segment style and curve on its own segment across a split
    {
      const bulge = Math.tan(Math.PI / 8)
      const source: SketchChain = {
        id: 'l',
        closed: false,
        vertices: [
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 1000, y: 0 },
          { id: 'c', x: 2000, y: 0 },
        ],
        segmentStyles: { a: { color: 'red' }, b: { color: 'blue' } },
      }
      const out = move([source], refs('l', 'a'), 100, 1)
      expect(out.chains[0].segmentStyles).toEqual({ a: { color: 'red' } })
      expect(out.chains[1].segmentStyles).toEqual({ b: { color: 'blue' } })
      expect(source.segmentStyles).toEqual({ a: { color: 'red' }, b: { color: 'blue' } })

      const curved: SketchChain = {
        id: 'k',
        closed: false,
        vertices: [
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 1000, y: 0 },
          { id: 'c', x: 2000, y: 0, curve: { kind: 'arc', bulge } },
          { id: 'd', x: 3000, y: 1000 },
        ],
      }
      const split = move([curved], refs('k', 'a'), 100, 1)
      expect(split.chains[1].vertices.map((v) => v.id)).toEqual(['b', 'c', 'd'])
      expect(split.chains[1].vertices[1].curve).toEqual({ kind: 'arc', bulge })
      expect(split.chains[1].vertices[2].curve).toBeUndefined()
    }
    // keeps draft fields on a kept id and not on a new one
    {
      const source: SketchChain = {
        id: 'l',
        closed: false,
        vertices: [
          { id: 'a', x: 0, y: 0, bind: 'one' } as SketchVertex,
          { id: 'b', x: 1000, y: 0, bind: 'two' } as SketchVertex,
          { id: 'c', x: 2000, y: 0 },
        ],
      }
      const out = move([source], refs('l', 'a'), 100, 1)
      expect(out.chains[0].vertices[0]).toMatchObject({ id: 'a', bind: 'one' })
      expect(out.chains[0].vertices[1]).toEqual({ id: 'newV0', x: 1000, y: 100 })
      expect(out.chains[1].vertices[0]).toMatchObject({ id: 'b', bind: 'two', x: 1000, y: 0 })
    }
  })
})

describe('offsetRunsMove: curves', () => {
  const bulge = Math.tan(Math.PI / 8)
  /** A line, then a quarter arc tangent to it about (1000, 1000), then `after`. */
  const withArc = (after?: XY): SketchChain => ({
    id: 'k',
    closed: false,
    vertices: [
      { id: 'k0', x: 0, y: 0 },
      { id: 'k1', x: 1000, y: 0, curve: { kind: 'arc', bulge } },
      { id: 'k2', x: 2000, y: 1000 },
      ...(after ? [{ id: 'k3', x: after[0], y: after[1] }] : []),
    ],
  })

  it('refuses a curved neighbour, whichever way it runs', () => {
    refused(() => move([withArc()], refs('k', 'k0'), 100, 1), OFFSET_CURVED_NEIGHBOUR_REASON)
    const ending: SketchChain = {
      id: 'e',
      closed: false,
      vertices: [
        { id: 'e0', x: 0, y: 0, curve: { kind: 'arc', bulge } },
        { id: 'e1', x: 1000, y: 1000 },
        { id: 'e2', x: 2000, y: 1000 },
      ],
    }
    refused(() => move([ending], refs('e', 'e1'), 100, 1), OFFSET_CURVED_NEIGHBOUR_REASON)
    const half: SketchChain = {
      id: 'h',
      closed: false,
      vertices: [
        { id: 'h0', x: 0, y: 0 },
        { id: 'h1', x: 1000, y: 0, curve: { kind: 'half-ellipse', ratio: 0.5, side: 1 } },
        { id: 'h2', x: 2000, y: 0 },
      ],
    }
    refused(() => move([half], refs('h', 'h0'), 100, 1), OFFSET_CURVED_NEIGHBOUR_REASON)
  })

  it('refuses a half-ellipse in the run', () => {
    const half: SketchChain = {
      id: 'h',
      closed: false,
      vertices: [
        { id: 'h0', x: 0, y: 0 },
        { id: 'h1', x: 1000, y: 0, curve: { kind: 'half-ellipse', ratio: 0.5, side: 1 } },
        { id: 'h2', x: 2000, y: 0 },
        { id: 'h3', x: 2000, y: 1000 },
      ],
    }
    refused(() => move([half], refs('h', 'h1'), 100, 1), OFFSET_ELLIPSE_REASON)
  })

  it('offsets a curve inside a run concentrically, a tangent neighbour leaving a gap', () => {
    const out = move([withArc([2000, 2000])], refs('k', 'k0', 'k1'), 100, 1)
    expect(out.chains).toHaveLength(2)
    close(out.chains[0], [
      ['k0', 0, 100],
      ['k1', 1000, 100],
      ['newV0', 1900, 1000],
    ])
    expect(out.chains[0].vertices[1].curve).toEqual({ kind: 'arc', bulge })
    expect(out.chains[0].vertices[2].curve).toBeUndefined()
    close(out.chains[1], [
      ['k2', 2000, 1000],
      ['k3', 2000, 2000],
    ])
  })

  it('ends a curve on an angled neighbour on the same circle', () => {
    const out = move([withArc([3000, 2000])], refs('k', 'k1'), 100, 1)
    const moved = out.chains[0]
    // Radius 900 about (1000, 1000) meets the neighbour's line y = x − 1000.
    const u = (1000 + Math.sqrt(1000 * 1000 - 4 * 95000)) / 2
    // The in-line first segment stays behind; the arc starts a new piece.
    expect(out.chains).toHaveLength(2)
    close(moved, [
      ['k0', 0, 0],
      ['newV0', 1000, 0],
    ])
    const piece = out.chains[1]
    // Six places: the circle-line meeting goes through a line extended by 1e7 mm.
    close(
      piece,
      [
        ['k1', 1000, 100],
        ['k2', 1000 + u, u],
        ['k3', 3000, 2000],
      ],
      6,
    )
    const curve = piece.vertices[0].curve
    if (curve?.kind !== 'arc') throw new Error('arc expected')
    const arc = arcGeometry(piece.vertices[0], piece.vertices[1], curve.bulge)
    expect(arc?.center.x).toBeCloseTo(1000, 6)
    expect(arc?.center.y).toBeCloseTo(1000, 6)
    expect(arc?.radius).toBeCloseTo(900, 6)
    expect(piece.vertices[1].curve).toBeUndefined()
  })

  it('moves an arc alone at an open end with its neighbour angled', () => {
    const chainWithCorner: SketchChain = {
      id: 'k',
      closed: false,
      vertices: [
        { id: 'k0', x: 1000, y: -1000 },
        { id: 'k1', x: 1000, y: 0, curve: { kind: 'arc', bulge } },
        { id: 'k2', x: 2000, y: 1000 },
      ],
    }
    const out = move([chainWithCorner], refs('k', 'k1'), 100, 1)
    expect(out.chains).toHaveLength(1)
    close(out.chains[0], [
      ['k0', 1000, -1000],
      ['k1', 1000, 100],
      ['k2', 1900, 1000],
    ])
    expect(out.chains[0].vertices[1].curve).toEqual({ kind: 'arc', bulge })
  })
})

describe('whole-chain runs', () => {
  it('moves a whole chain exactly as offsetChain with kept ids', () => {
    const rect = rectangle()
    const selected = refs('r', 'r0', 'r1', 'r2', 'r3')
    const runs = groupSelectedRuns([rect], selected)
    expect(runs[0].whole).toBe(true)
    const out = offsetRunsMove([rect], runs, 100, -1, ids())
    expect(out.chains[0]).toEqual(offsetChain(rect, 100, -1, {}, { keepIds: true }))
    expect(out.selection).toEqual(selected)
  })

  it('keeps the closed copy of a whole chain with Copy on', () => {
    const rect = rectangle()
    const runs = groupSelectedRuns([rect], refs('r', 'r0', 'r1', 'r2', 'r3'))
    const out = offsetRunsCopy([rect], runs, 100, -1, ids())
    expect(out.chains[0]).toBe(rect)
    expect(out.chains[1].closed).toBe(true)
    close(out.chains[1], [
      ['newV0', -100, -100],
      ['newV1', 1100, -100],
      ['newV2', 1100, 1100],
      ['newV3', -100, 1100],
    ])
  })
})

describe('offsetRunsCopy', () => {
  it('adds an open chain with new ids, originals untouched', () => {
    const rect: SketchChain = {
      ...rectangle(),
      segmentStyles: { r0: { color: 'red' }, r3: { color: 'blue' }, r2: { color: 'green' } },
    }
    const snapshot = structuredClone(rect)
    const runs = groupSelectedRuns([rect], refs('r', 'r3', 'r0'))
    const out = offsetRunsCopy([rect], runs, 100, -1, ids())
    expect(out.chains[0]).toBe(rect)
    expect(rect).toEqual(snapshot)
    const copy = out.chains[1]
    expect(copy.id).toBe('newC0')
    expect(copy.closed).toBe(false)
    close(copy, [
      ['newV0', -100, 1000],
      ['newV1', -100, -100],
      ['newV2', 1000, -100],
    ])
    expect(copy.segmentStyles).toEqual({ newV0: { color: 'blue' }, newV1: { color: 'red' } })
    expect(out.selection).toEqual(refs('newC0', 'newV0', 'newV1'))
  })

  it('gives one copy per run and needs no neighbour to be straight', () => {
    const bulge = Math.tan(Math.PI / 8)
    const curved: SketchChain = {
      id: 'k',
      closed: false,
      vertices: [
        { id: 'k0', x: 0, y: 0 },
        { id: 'k1', x: 1000, y: 0, curve: { kind: 'arc', bulge } },
        { id: 'k2', x: 2000, y: 1000 },
        { id: 'k3', x: 2000, y: 2000 },
      ],
    }
    const out = offsetRunsCopy(
      [curved],
      groupSelectedRuns([curved], refs('k', 'k0', 'k2')),
      100,
      1,
      ids(),
    )
    expect(out.chains).toHaveLength(3)
    close(out.chains[1], [
      ['newV0', 0, 100],
      ['newV1', 1000, 100],
    ])
    close(out.chains[2], [
      ['newV2', 1900, 1000],
      ['newV3', 1900, 2000],
    ])
    const arcCopy = offsetRunsCopy(
      [curved],
      groupSelectedRuns([curved], refs('k', 'k1')),
      100,
      1,
      ids(),
    ).chains[1]
    close(arcCopy, [
      ['newV0', 1000, 100],
      ['newV1', 1900, 1000],
    ])
    expect(arcCopy.vertices[0].curve).toEqual({ kind: 'arc', bulge })
    expect(arcCopy.vertices[1].curve).toBeUndefined()
  })

  it('refuses before taking ids', () => {
    const newChainId = counter('c'),
      newVertexId = counter('v')
    const rect = rectangle()
    const runs = groupSelectedRuns([rect], refs('r', 'r0'))
    expect(() => offsetRunsCopy([rect], runs, 0, 1, { newChainId, newVertexId })).toThrow(
      OFFSET_RUN_DISTANCE_REASON,
    )
    expect([newChainId(), newVertexId()]).toEqual(['c0', 'v0'])
  })
})

describe('one side across runs', () => {
  it('finds the nearest run and the side the point is on', () => {
    const rect = rectangle()
    const line = chain('l', [
      [0, 5000],
      [1000, 5000],
    ])
    const runs = groupSelectedRuns([rect, line], [...refs('r', 'r0', 'r2'), ...refs('l', 'l0')])
    expect(nearestOffsetRun([rect, line], runs, { x: 500, y: -50 })).toMatchObject({
      run: { chainId: 'r', startVertexIds: ['r0'] },
      startVertexId: 'r0',
      side: -1,
      distanceMm: 50,
    })
    expect(nearestOffsetRun([rect, line], runs, { x: 500, y: 900 })).toMatchObject({
      run: { chainId: 'r', startVertexIds: ['r2'] },
      side: 1,
    })
    expect(nearestOffsetRun([rect, line], runs, { x: 500, y: 4000 })).toMatchObject({
      run: { chainId: 'l' },
      side: -1,
    })
    expect(nearestOffsetRun([rect], [], { x: 0, y: 0 })).toBeNull()
  })

  it('names the segment of a longer run nearest the point', () => {
    const rect = rectangle()
    const runs = groupSelectedRuns([rect], refs('r', 'r0', 'r1'))
    expect(nearestOffsetRun([rect], runs, { x: 1100, y: 500 })).toMatchObject({
      startVertexId: 'r1',
      side: -1,
    })
  })

  it('sends edges of one outline the same way, outward from any of them', () => {
    const rect = rectangle()
    const runs = groupSelectedRuns([rect], refs('r', 'r0', 'r2'))
    const side = nearestOffsetRun([rect], runs, { x: 500, y: -10 })?.side
    expect(side).toBe(-1)
    const out = offsetRunsMove([rect], runs, 100, side as 1 | -1, ids())
    close(out.chains[0], [
      ['r0', 0, -100],
      ['r1', 1000, -100],
      ['r2', 1000, 1100],
      ['r3', 0, 1100],
    ])
    // Inward from the same outline: both edges come in.
    const inward = nearestOffsetRun([rect], runs, { x: 500, y: 10 })?.side as 1 | -1
    close(offsetRunsMove([rect], runs, 100, inward, ids()).chains[0], [
      ['r0', 0, 100],
      ['r1', 1000, 100],
      ['r2', 1000, 900],
      ['r3', 0, 900],
    ])
  })

  it('follows the chain direction: a clockwise outline swaps which side is outward', () => {
    const clockwise = chain(
      'c',
      [
        [0, 0],
        [0, 1000],
        [1000, 1000],
        [1000, 0],
      ],
      true,
    )
    const runs = groupSelectedRuns([clockwise], refs('c', 'c0', 'c2'))
    const side = nearestOffsetRun([clockwise], runs, { x: -10, y: 500 })?.side as 1 | -1
    expect(side).toBe(1)
    close(offsetRunsMove([clockwise], runs, 100, side, ids()).chains[0], [
      ['c0', -100, 0],
      ['c1', -100, 1000],
      ['c2', 1100, 1000],
      ['c3', 1100, 0],
    ])
  })
})
