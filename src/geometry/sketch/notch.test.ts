import { describe, expect, it } from 'vitest'
import type { SketchLoop } from '../../model/sketch'
import { analyzeLoops } from './loops'
import { loopsWithNotches, NOTCH_MESSAGES, notchIntoOutline } from './notch'

const rect = (id: string, x0: number, y0: number, x1: number, y1: number): SketchLoop => ({
  id,
  vertices: [
    { id: `${id}a`, x: x0, y: y0 },
    { id: `${id}b`, x: x1, y: y0 },
    { id: `${id}c`, x: x1, y: y1 },
    { id: `${id}d`, x: x0, y: y1 },
  ],
})

const ids = () => {
  let n = 0
  return () => `new${++n}`
}

const netArea = (loops: SketchLoop[]) => analyzeLoops(loops).netArea

describe('holes at the outline become notches', () => {
  const outline = rect('o', 0, 0, 8000, 6000)

  it('keeps a hole inside the outline as a hole', () => {
    const result = loopsWithNotches(outline, [rect('h', 1000, 1000, 2000, 2000)], ids(), 'floor')
    expect(result.notches).toBe(0)
    expect(result.loops.map((loop) => loop.id)).toEqual(['o', 'h'])
  })

  it('subtracts a hole that touches the outline from inside, keeping the other corners', () => {
    // A stair hole against the north edge.
    const result = loopsWithNotches(outline, [rect('s', 3000, 5000, 4000, 6000)], ids(), 'floor')
    expect(result.notches).toBe(1)
    expect(result.loops).toHaveLength(1)
    expect(netArea(result.loops)).toBeCloseTo(8000 * 6000 - 1000 * 1000)
    expect(result.loops[0].vertices.map((v) => v.id)).toEqual(
      expect.arrayContaining(['oa', 'ob', 'oc', 'od']),
    )
  })

  it('subtracts a hole that crosses the outline, and holes after it still apply', () => {
    const result = loopsWithNotches(
      outline,
      [rect('s', 7000, 2000, 9000, 3000), rect('h', 1000, 1000, 2000, 2000)],
      ids(),
      'floor',
    )
    expect(result.notches).toBe(1)
    expect(result.loops).toHaveLength(2)
    expect(netArea(result.loops)).toBeCloseTo(8000 * 6000 - 1000 * 1000 - 1000 * 1000)
  })

  it('refuses a hole that would split the outline in two, and one that covers it', () => {
    expect(() =>
      loopsWithNotches(outline, [rect('s', 3000, -500, 4000, 6500)], ids(), 'floor'),
    ).toThrow(NOTCH_MESSAGES.splits('floor'))
    expect(() =>
      loopsWithNotches(outline, [rect('s', -100, -100, 8100, 6100)], ids(), 'floor'),
    ).toThrow(NOTCH_MESSAGES.empty('floor'))
  })

  it('says none for a shape outside the outline (the caller judges it)', () => {
    expect(
      notchIntoOutline([{ ...outline, closed: true }], {
        ...rect('x', 9000, 0, 10000, 1000),
        closed: true,
      }),
    ).toEqual({ kind: 'none' })
  })
})
