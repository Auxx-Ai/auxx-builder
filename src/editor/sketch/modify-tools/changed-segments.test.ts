import { describe, expect, it } from 'vitest'
import type { SketchChain, SketchCurve } from '../../../geometry/sketch'
import { changedSegments } from './changed-segments'

type At = [x: number, y: number, curve?: SketchCurve]

const chain = (id: string, closed: boolean, points: At[]): SketchChain => ({
  id,
  closed,
  vertices: points.map(([x, y, curve], index) => ({
    id: `${id}${index}`,
    x,
    y,
    ...(curve ? { curve } : {}),
  })),
})
const ends = (segments: ReturnType<typeof changedSegments>) =>
  segments.map((s) => [s.start.x, s.start.y, s.end.x, s.end.y])
const arc = (bulge: number): SketchCurve => ({ kind: 'arc', bulge })

const room = chain('r', true, [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
])

describe('changedSegments', () => {
  it('nothing changed: nothing (+5 related cases)', () => {
    {
      // nothing changed: nothing
      expect(changedSegments([room], [room])).toEqual([])
    }
    {
      // a pushed edge: it and the neighbours that stretch, not the side opposite
      const pushed = chain('r', true, [
        [0, -2],
        [10, -2],
        [10, 10],
        [0, 10],
      ])
      expect(ends(changedSegments([room], [pushed]))).toEqual([
        [0, -2, 10, -2],
        [10, -2, 10, 10],
        [0, 10, 0, -2],
      ])
    }
    {
      // a copy: only the new chain
      const copy = chain('c', false, [
        [0, -2],
        [10, -2],
      ])
      expect(ends(changedSegments([room], [room, copy]))).toEqual([[0, -2, 10, -2]])
    }
    {
      // a copy exactly on a line still counts
      const copy = chain('c', false, [
        [0, 0],
        [10, 0],
      ])
      expect(ends(changedSegments([room], [room, copy]))).toEqual([[0, 0, 10, 0]])
    }
    {
      // a segment that went away is not a change
      const opened = chain('r', false, [
        [0, 0],
        [10, 0],
        [10, 10],
      ])
      expect(changedSegments([room], [opened])).toEqual([])
    }
    {
      // counts: two copies on one line, one of them new
      const line = (id: string) =>
        chain(id, false, [
          [0, 0],
          [10, 0],
        ])
      expect(ends(changedSegments([line('a')], [line('a'), line('b')]))).toEqual([[0, 0, 10, 0]])
    }
  })

  it('a gap: stationary segments under new ids and a new start are not changes', () => {
    const line = chain('l', true, [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ])
    const opened = chain('new', false, [
      [5, -2],
      [10, -2],
      [10, 10],
      [0, 10],
      [0, 0],
      [5, 0],
    ])
    expect(ends(changedSegments([line], [opened]))).toEqual([
      [5, -2, 10, -2],
      [10, -2, 10, 10],
    ])
  })

  it('keeps a changed curve, and tells a curve from a straight line on the same ends', () => {
    const straight = chain('a', false, [
      [0, 0],
      [10, 0],
    ])
    const curved = chain('a', false, [
      [0, 0, arc(0.5)],
      [10, 0],
    ])
    const flatter = chain('a', false, [
      [0, 0, arc(0.25)],
      [10, 0],
    ])
    expect(changedSegments([straight], [curved])[0].curve).toEqual(arc(0.5))
    expect(changedSegments([curved], [curved])).toEqual([])
    expect(changedSegments([curved], [flatter])[0].curve).toEqual(arc(0.25))
  })

  it("a number's noise is not a change", () => {
    const plain = chain('a', false, [
      [0, 0],
      [10, 0],
    ])
    const noisy = chain('a', false, [
      [1e-9, 0],
      [10, -1e-9],
    ])
    expect(changedSegments([plain], [noisy])).toEqual([])
  })
})
