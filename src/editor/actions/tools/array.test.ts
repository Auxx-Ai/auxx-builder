import { describe, expect, it } from 'vitest'
import {
  ARRAY_COUNT_REASON,
  arrayDisplacements,
  parseArrayCount,
  connectedArrayCountAt,
  connectedArrayGripPoint,
} from './array'

describe('arrayDisplacements', () => {
  it('spacing repeats the picked step; fit divides the picked span and ends on it', () => {
    expect(arrayDisplacements({ x: 1000, y: -500 }, { count: 3, mode: 'spacing' })).toEqual([
      { x: 1000, y: -500 },
      { x: 2000, y: -1000 },
    ])
    expect(arrayDisplacements({ x: 1000, y: 0 }, { count: 4, mode: 'fit' })).toEqual([
      { x: 1000 / 3, y: 0 },
      { x: 2000 / 3, y: 0 },
      { x: 1000, y: 0 },
    ])
    expect(arrayDisplacements({ x: 0, y: 700 }, { count: 2, mode: 'fit' })).toEqual([
      { x: 0, y: 700 },
    ])
  })

  it('refuses invalid counts and displacements', () => {
    for (const count of [1, 101, 2.5, Number.NaN])
      expect(() => arrayDisplacements({ x: 1, y: 0 }, { count, mode: 'spacing' })).toThrow(
        ARRAY_COUNT_REASON,
      )
    expect(() => arrayDisplacements({ x: Infinity, y: 0 }, { count: 3, mode: 'fit' })).toThrow()
  })

  it('parses the typed count', () => {
    expect(parseArrayCount(' 5 ')).toBe(5)
    for (const text of ['', '1', '101', '2.5', '-3', 'x']) expect(parseArrayCount(text)).toBeNull()
  })
})

describe('grip', () => {
  describe('connected array count grip (FM12)', () => {
    const anchor = [10, 0, 0] as const
    const step = [100, 0, 0] as const
    it('stands one step past the last copy', () => {
      expect(connectedArrayGripPoint(anchor, step, 4)).toEqual([410, 0, 0])
    })
    it('sets the count from the pointer along the step, rounded and clamped', () => {
      expect(connectedArrayCountAt(anchor, step, [410, 50, 0])).toBe(4)
      expect(connectedArrayCountAt(anchor, step, [640, 0, 0])).toBe(6)
      expect(connectedArrayCountAt(anchor, step, [-500, 0, 0])).toBe(1)
      expect(connectedArrayCountAt(anchor, step, [1e6, 0, 0], 20)).toBe(20)
      expect(connectedArrayCountAt(anchor, [0, 0, 0], [500, 0, 0])).toBeNull()
    })
  })
})
