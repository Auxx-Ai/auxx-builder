import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../../config/editor-policy'
import type { LineStyle } from '../../model/sketch'
import {
  chainSegments,
  cutChain,
  cutStretch,
  deleteSegment,
  deleteVertex,
  insertVertex,
  joinChains,
  moveVertex,
  reverseChain,
  type SketchChain,
  SketchEditError,
  setChainClosed,
  splitAtVertex,
  splitChainAtPoint,
  translateChain,
  translateSegment,
  zeroLengthSegments,
} from './chains'

type XY = [number, number]
const red: LineStyle = { color: '#ff0000' }
const blue: LineStyle = { color: '#0000ff' }
const green: LineStyle = { color: '#00ff00' }
const make = (
  id: string,
  points: XY[],
  closed = false,
  segmentStyles?: Record<string, LineStyle>,
): SketchChain & { name: string } => ({
  id,
  name: `Line ${id}`,
  closed,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
  ...(segmentStyles ? { segmentStyles } : {}),
})
const ids = (chain: SketchChain) => chain.vertices.map((v) => v.id)
const counter = (prefix: string) => {
  let n = 0
  return () => `${prefix}${n++}`
}
const open4 = () =>
  make(
    'l',
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
    false,
    { l0: red, l1: blue, l2: green },
  )
const closed4 = () =>
  make(
    'c',
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
    true,
    { c0: red, c3: blue },
  )

describe('chainSegments', () => {
  it('lists open and closed segments keyed by start vertex', () => {
    expect(chainSegments(open4()).map((s) => `${s.startVertexId}>${s.endVertexId}`)).toEqual([
      'l0>l1',
      'l1>l2',
      'l2>l3',
    ])
    expect(chainSegments(closed4()).map((s) => `${s.startVertexId}>${s.endVertexId}`)).toEqual([
      'c0>c1',
      'c1>c2',
      'c2>c3',
      'c3>c0',
    ])
  })
  it('finds zero-length segments', () => {
    const chain = make('z', [
      [0, 0],
      [TOL / 2, 0],
      [10, 0],
    ])
    expect(zeroLengthSegments(chain)).toEqual(['z0'])
  })
})

describe('insertVertex', () => {
  it('keeps the override on the first half and inherits on the second', () => {
    const original = open4()
    const result = insertVertex(original, 'l1', { x: 100, y: 50 }, 'n')
    expect(ids(result)).toEqual(['l0', 'l1', 'n', 'l2', 'l3'])
    expect(result.segmentStyles).toEqual({ l0: red, l1: blue, l2: green })
    expect(result.name).toBe('Line l')
    expect(ids(original)).toEqual(['l0', 'l1', 'l2', 'l3']) // immutable
  })
  it('inserts into the closing segment of a closed chain and uses a generator', () => {
    const result = insertVertex(closed4(), 'c3', { x: 0, y: 50 }, counter('g'))
    expect(ids(result)).toEqual(['c0', 'c1', 'c2', 'c3', 'g0'])
    expect(result.segmentStyles).toEqual({ c0: red, c3: blue })
  })
  it('rejects duplicate IDs, end vertices of open chains and zero-length halves', () => {
    expect(() => insertVertex(open4(), 'l1', { x: 100, y: 50 }, 'l2')).toThrow(SketchEditError)
    expect(() => insertVertex(open4(), 'l3', { x: 0, y: 150 }, 'n')).toThrow(/does not start/)
    expect(() => insertVertex(open4(), 'l1', { x: 100, y: 0 }, 'n')).toThrow(/zero-length/)
  })
})

describe('deleteVertex', () => {
  it('merges neighbors keeping the incoming segment override', () => {
    const result = deleteVertex(open4(), 'l1')!
    expect(ids(result)).toEqual(['l0', 'l2', 'l3'])
    expect(result.segmentStyles).toEqual({ l0: red, l2: green })
  })
  it('deleting an open end drops the end segment and its key', () => {
    expect(deleteVertex(open4(), 'l0')!.segmentStyles).toEqual({ l1: blue, l2: green })
    expect(deleteVertex(open4(), 'l3')!.segmentStyles).toEqual({ l0: red, l1: blue })
  })
  it('closed chain wraps', () => {
    const result = deleteVertex(closed4(), 'c0')!
    expect(ids(result)).toEqual(['c1', 'c2', 'c3'])
    expect(result.segmentStyles).toEqual({ c3: blue })
  })
  it('returns null below the minimum vertex count', () => {
    const triangle = make(
      't',
      [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      true,
    )
    expect(deleteVertex(triangle, 't0')).toBeNull()
    expect(
      deleteVertex(
        make('s', [
          [0, 0],
          [1, 0],
        ]),
        's0',
      ),
    ).toBeNull()
  })
  it('rejects a merge that collapses into a zero-length segment', () => {
    const chain = make('v', [
      [0, 0],
      [50, 50],
      [0, 0],
    ])
    expect(() => deleteVertex(chain, 'v1')).toThrow(/zero-length/)
  })
})

describe('deleteSegment', () => {
  it('splits an open chain into two lines', () => {
    const [first, second] = deleteSegment(open4(), 'l1', 'new')
    expect([first.id, ids(first)]).toEqual(['l', ['l0', 'l1']])
    expect([second.id, ids(second)]).toEqual(['new', ['l2', 'l3']])
    expect(first.segmentStyles).toEqual({ l0: red })
    expect(second.segmentStyles).toEqual({ l2: green })
    expect(second.name).toBe('Line l')
  })
  it('deleting an end segment shortens the line and keeps its ID', () => {
    const pieces = deleteSegment(open4(), 'l0', 'new')
    expect(pieces.map((p) => [p.id, ids(p)])).toEqual([['l', ['l1', 'l2', 'l3']]])
    expect(pieces[0].segmentStyles).toEqual({ l1: blue, l2: green })
  })
  it('deleting the only segment removes the line', () => {
    expect(
      deleteSegment(
        make('s', [
          [0, 0],
          [1, 0],
        ]),
        's0',
        'n',
      ),
    ).toEqual([])
  })
  it('opens a closed chain at the segment', () => {
    const [result] = deleteSegment(closed4(), 'c1', 'unused')
    expect(result.closed).toBe(false)
    expect(ids(result)).toEqual(['c2', 'c3', 'c0', 'c1'])
    expect(result.segmentStyles).toEqual({ c0: red, c3: blue })
    const [atClosing] = deleteSegment(closed4(), 'c3', 'unused')
    expect(ids(atClosing)).toEqual(['c0', 'c1', 'c2', 'c3'])
    expect(atClosing.segmentStyles).toEqual({ c0: red })
  })
})

describe('splitAtVertex', () => {
  it('splits an open chain into two lines sharing the point', () => {
    const [first, second] = splitAtVertex(open4(), 'l1', 'new')
    expect(ids(first)).toEqual(['l0', 'l1'])
    expect(ids(second)).toEqual(['l1', 'l2', 'l3'])
    expect(second.id).toBe('new')
    expect(first.segmentStyles).toEqual({ l0: red })
    expect(second.segmentStyles).toEqual({ l1: blue, l2: green })
  })
  it('re-keys the split vertex override when a new vertex ID is given', () => {
    const [, second] = splitAtVertex(open4(), 'l1', 'new', 'nv')
    expect(ids(second)).toEqual(['nv', 'l2', 'l3'])
    expect(second.segmentStyles).toEqual({ nv: blue, l2: green })
  })
  it('opens a closed chain at a vertex with a duplicate end', () => {
    const [result] = splitAtVertex(closed4(), 'c2', 'unused', 'dup')
    expect(result.closed).toBe(false)
    expect(ids(result)).toEqual(['c2', 'c3', 'c0', 'c1', 'dup'])
    expect(result.vertices.at(-1)).toEqual({ id: 'dup', x: 100, y: 100 })
    expect(result.segmentStyles).toEqual({ c0: red, c3: blue })
  })
  it('rejects open ends and closed splits without a new ID', () => {
    expect(() => splitAtVertex(open4(), 'l0', 'n')).toThrow(/interior/)
    expect(() => splitAtVertex(closed4(), 'c0', 'n')).toThrow(/new vertex ID/)
  })
})

describe('splitChainAtPoint', () => {
  const split = (chain: SketchChain, startVertexId: string, x: number, y: number) =>
    splitChainAtPoint(
      chain,
      { startVertexId, point: { x, y } },
      { newChainId: 'new', newVertexId: counter('v') },
    )
  it('inserts a vertex inside a segment and splits there', () => {
    const [first, second] = split(open4(), 'l1', 100, 40)
    expect([first.id, ids(first)]).toEqual(['l', ['l0', 'l1', 'v0']])
    expect([second.id, ids(second)]).toEqual(['new', ['v0', 'l2', 'l3']])
    expect(second.vertices[0]).toEqual({ id: 'v0', x: 100, y: 40 })
    // The first half keeps the split segment's override; the second half inherits the line style.
    expect(first.segmentStyles).toEqual({ l0: red, l1: blue })
    expect(second.segmentStyles).toEqual({ l2: green })
  })
  it('uses a vertex within the tolerance instead of inserting one', () => {
    const [first, second] = split(open4(), 'l1', 100, TOL / 2)
    expect(ids(first)).toEqual(['l0', 'l1'])
    expect(ids(second)).toEqual(['l1', 'l2', 'l3'])
  })
  it('refuses a point at an open end', () => {
    expect(() => split(open4(), 'l0', 0, 0)).toThrow(/inside the line/)
    expect(() => split(open4(), 'l2', 0, 100)).toThrow(SketchEditError)
  })
  it('opens a closed chain at the point', () => {
    const [result] = split(closed4(), 'c1', 100, 50)
    expect(result.closed).toBe(false)
    expect(ids(result)).toEqual(['v0', 'c2', 'c3', 'c0', 'c1', 'v1'])
    expect(result.vertices.at(-1)).toEqual({ id: 'v1', x: 100, y: 50 })
    expect(result.segmentStyles).toEqual({ c0: red, c3: blue })
  })
})

describe('cutChain', () => {
  const cut = (chain: SketchChain, a: [string, XY], b: [string, XY]) =>
    cutChain(
      chain,
      { startVertexId: a[0], point: { x: a[1][0], y: a[1][1] } },
      { startVertexId: b[0], point: { x: b[1][0], y: b[1][1] } },
      { newChainId: 'new', newVertexId: counter('v') },
    )
  const points = (chain: SketchChain) => chain.vertices.map((v): XY => [v.x, v.y])
  it('removes a stretch inside one segment, leaving the two outer parts (+7 cases)', () => {
    // removes a stretch inside one segment, leaving the two outer parts
    {
      const [first, second] = cut(open4(), ['l1', [100, 20]], ['l1', [100, 80]])
      expect([first.id, ids(first)]).toEqual(['l', ['l0', 'l1', 'v0']])
      expect([second.id, ids(second)]).toEqual(['new', ['v1', 'l2', 'l3']])
      expect(points(first).at(-1)).toEqual([100, 20])
      expect(points(second)[0]).toEqual([100, 80])
      expect(first.segmentStyles).toEqual({ l0: red, l1: blue })
      expect(second.segmentStyles).toEqual({ l2: green })
      // The picks may come in either order.
      const swapped = cut(open4(), ['l1', [100, 80]], ['l1', [100, 20]])
      expect(swapped.map(points)).toEqual([points(first), points(second)])
    }
    // removes everything between points on different segments (across corners)
    {
      const [first, second] = cut(open4(), ['l0', [50, 0]], ['l1', [100, 50]])
      expect(points(first)).toEqual([
        [0, 0],
        [50, 0],
      ])
      expect(points(second)).toEqual([
        [100, 50],
        [100, 100],
        [0, 100],
      ])
      expect(first.segmentStyles).toEqual({ l0: red })
      expect(second.segmentStyles).toEqual({ l2: green })
      const twoCorners = cut(open4(), ['l2', [50, 100]], ['l0', [50, 0]])
      expect(twoCorners.map(points)).toEqual([
        [
          [0, 0],
          [50, 0],
        ],
        [
          [50, 100],
          [0, 100],
        ],
      ])
      expect(twoCorners[1].segmentStyles).toBeUndefined()
    }
    // shortens the line when the cut starts at its end
    {
      const pieces = cut(open4(), ['l0', [0, 0]], ['l1', [100, 50]])
      expect(pieces).toHaveLength(1)
      expect([pieces[0].id, points(pieces[0])]).toEqual([
        'l',
        [
          [100, 50],
          [100, 100],
          [0, 100],
        ],
      ])
    }
    // leaves nothing when the cut covers the whole open line
    {
      expect(cut(open4(), ['l0', [0, 0]], ['l2', [0, 100]])).toEqual([])
    }
    // removes the shorter way round a closed chain
    {
      for (const [a, b] of [
        [
          ['c0', [50, 0]],
          ['c1', [100, 50]],
        ],
        [
          ['c1', [100, 50]],
          ['c0', [50, 0]],
        ],
      ] as [string, XY][][]) {
        const pieces = cut(closed4(), a, b)
        expect(pieces).toHaveLength(1)
        expect(pieces[0].closed).toBe(false)
        expect(pieces[0].id).toBe('c')
        // Either pick order removes the same 100 mm round the corner at (100, 0).
        expect(points(pieces[0])).toEqual([
          [100, 50],
          [100, 100],
          [0, 100],
          [0, 0],
          [50, 0],
        ])
        expect(pieces[0].segmentStyles).toEqual({ c0: red, c3: blue })
      }
    }
    // follows the chain direction from the first point when both ways are equal
    {
      const [forward] = cut(closed4(), ['c0', [50, 0]], ['c2', [50, 100]])
      expect(points(forward)).toEqual([
        [50, 100],
        [0, 100],
        [0, 0],
        [50, 0],
      ])
      const [backward] = cut(closed4(), ['c2', [50, 100]], ['c0', [50, 0]])
      expect(points(backward)).toEqual([
        [50, 0],
        [100, 0],
        [100, 100],
        [50, 100],
      ])
    }
    // refuses the same point twice and non-finite points
    {
      expect(() => cut(open4(), ['l1', [100, 50]], ['l1', [100, 50]])).toThrow(/two different/)
      expect(() => cut(open4(), ['l1', [100, 0]], ['l0', [100, 0]])).toThrow(SketchEditError)
      expect(() => cut(open4(), ['l1', [Number.NaN, 0]], ['l0', [50, 0]])).toThrow(/finite/)
    }
    // gives the removed stretch for the preview
    {
      const at = (startVertexId: string, x: number, y: number) => ({
        startVertexId,
        point: { x, y },
      })
      expect(cutStretch(closed4(), at('c0', 50, 0), at('c1', 100, 50))).toEqual([
        { x: 50, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 50 },
      ])
      expect(cutStretch(open4(), at('l2', 50, 100), at('l1', 100, 50))).toEqual([
        { x: 100, y: 50 },
        { x: 100, y: 100 },
        { x: 50, y: 100 },
      ])
    }
  })
})

describe('reverseChain', () => {
  it('re-keys styles to the new start vertex (open)', () => {
    const result = reverseChain(open4())
    expect(ids(result)).toEqual(['l3', 'l2', 'l1', 'l0'])
    // l0→l1 (red) is now l1→l0, keyed by l1.
    expect(result.segmentStyles).toEqual({ l1: red, l2: blue, l3: green })
    expect(reverseChain(result)).toEqual(open4())
  })
  it('re-keys styles on closed chains including the closing segment', () => {
    const result = reverseChain(closed4())
    expect(ids(result)).toEqual(['c3', 'c2', 'c1', 'c0'])
    expect(result.segmentStyles).toEqual({ c1: red, c0: blue })
  })
})

describe('setChainClosed', () => {
  it('closes with a new unstyled closing segment', () => {
    const result = setChainClosed(open4(), true)
    expect(result.closed).toBe(true)
    expect(result.segmentStyles).toEqual({ l0: red, l1: blue, l2: green })
    expect(chainSegments(result).at(-1)!.startVertexId).toBe('l3')
  })
  it('merges coincident ends when closing', () => {
    const chain = make(
      'm',
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, TOL / 2],
      ],
      false,
      { m2: red },
    )
    const result = setChainClosed(chain, true)
    expect(ids(result)).toEqual(['m0', 'm1', 'm2'])
    expect(result.segmentStyles).toEqual({ m2: red })
  })
  it('opening drops the closing segment key', () => {
    const result = setChainClosed(closed4(), false)
    expect(result.closed).toBe(false)
    expect(result.segmentStyles).toEqual({ c0: red })
  })
  it('rejects closing fewer than three points', () => {
    expect(() =>
      setChainClosed(
        make('s', [
          [0, 0],
          [1, 0],
        ]),
        true,
      ),
    ).toThrow(/three points/)
  })
})

describe('joinChains', () => {
  const a = () =>
    make(
      'a',
      [
        [0, 0],
        [100, 0],
      ],
      false,
      { a0: red },
    )
  it('appends b forward at a.end–b.start', () => {
    const b = make(
      'b',
      [
        [100, 0],
        [100, 100],
        [0, 100],
      ],
      false,
      { b0: blue, b1: green },
    )
    const { chain, vertexIdMap } = joinChains(a(), b)
    expect(chain.id).toBe('a')
    expect(ids(chain)).toEqual(['a0', 'a1', 'b1', 'b2'])
    expect(chain.segmentStyles).toEqual({ a0: red, a1: blue, b1: green })
    expect(vertexIdMap).toEqual({ b0: 'a1', b1: 'b1', b2: 'b2' })
  })
  it('reverses b at a.end–b.end and re-keys its styles', () => {
    const b = make(
      'b',
      [
        [0, 100],
        [100, 100],
        [100, TOL / 2],
      ],
      false,
      { b0: blue, b1: green },
    )
    const { chain } = joinChains(a(), b)
    expect(ids(chain)).toEqual(['a0', 'a1', 'b1', 'b0'])
    // b1→b2 (green) becomes a1→b1; b0→b1 (blue) becomes b1→b0.
    expect(chain.segmentStyles).toEqual({ a0: red, a1: green, b1: blue })
  })
  it('prepends b at a.start–b.end and a.start–b.start', () => {
    const b = make('b', [
      [0, 100],
      [0, 0],
    ])
    expect(ids(joinChains(a(), b).chain)).toEqual(['b0', 'a0', 'a1'])
    const c = make('c', [
      [0, 0],
      [0, 100],
    ])
    expect(ids(joinChains(a(), c).chain)).toEqual(['c1', 'a0', 'a1'])
  })
  it('renames colliding vertex IDs through the generator', () => {
    const b: SketchChain = {
      id: 'b',
      closed: false,
      vertices: [
        { id: 'x', x: 100, y: 0 },
        { id: 'a0', x: 100, y: 100 },
      ],
      segmentStyles: { x: blue },
    }
    expect(() => joinChains(a(), b)).toThrow(/used by both/)
    const { chain, vertexIdMap } = joinChains(a(), b, counter('r'))
    expect(ids(chain)).toEqual(['a0', 'a1', 'r0'])
    expect(vertexIdMap).toEqual({ x: 'a1', a0: 'r0' })
    expect(chain.segmentStyles).toEqual({ a0: red, a1: blue })
  })
  it('rejects closed or non-touching lines', () => {
    expect(() => joinChains(a(), closed4())).toThrow(/open lines/)
    expect(() =>
      joinChains(
        a(),
        make('b', [
          [500, 0],
          [600, 0],
        ]),
      ),
    ).toThrow(/share an end/)
  })
})

describe('translation and vertex moves', () => {
  it('translates the whole chain', () => {
    const result = translateChain(open4(), { x: 10, y: -5 })
    expect(result.vertices[2]).toEqual({ id: 'l2', x: 110, y: 95 })
    expect(result.segmentStyles).toEqual(open4().segmentStyles)
  })
  it('translates one segment and stretches neighbors', () => {
    const result = translateSegment(open4(), 'l1', { x: 50, y: 0 })
    expect(result.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [150, 0],
      [150, 100],
      [0, 100],
    ])
    const closing = translateSegment(closed4(), 'c3', { x: -10, y: 0 })
    expect(closing.vertices.map((v) => v.x)).toEqual([-10, 100, 100, -10])
  })
  it('moves a vertex and rejects zero-length results', () => {
    expect(moveVertex(open4(), 'l3', { x: 0, y: 200 }).vertices[3]).toEqual({
      id: 'l3',
      x: 0,
      y: 200,
    })
    expect(() => moveVertex(open4(), 'l3', { x: 100, y: 100 })).toThrow(/zero-length/)
    expect(() => moveVertex(open4(), 'zz', { x: 1, y: 1 })).toThrow(SketchEditError)
    expect(() => moveVertex(open4(), 'l0', { x: Number.NaN, y: 1 })).toThrow(/finite/)
  })
})
