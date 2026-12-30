import { describe, expect, it } from 'vitest'
import { PDF_WALL_PAIRS } from '../../config/pdf-policy'
import { snapClassesOf } from './snap-classes'
import { DrawnPage, run } from './test-fixtures'
import { hasWallPairs, keepWallPairs, readWallPairs } from './wall-pairs'

const RATIO = 100
/** A wall of two lines 3 mm apart, with `clutter` short strokes far from it. */
function wallPage(clutter = 0) {
  const page = new DrawnPage()
  page.segment(10, 10, 110, 10)
  page.segment(10, 13, 110, 13)
  for (let i = 0; i < clutter; i++) {
    const x = 300 + (i % 200) * 2
    const y = 300 + Math.floor(i / 200) * 2
    page.segment(x, y, x + 0.5, y)
  }
  return page.linework()
}
const classesOf = (linework: ReturnType<typeof wallPage>) =>
  snapClassesOf(linework, { runs: [], ratioAt: () => RATIO })

describe('readWallPairs', () => {
  it('pairs a page within the inline limit in place', () => {
    const { walls, truncated } = readWallPairs(wallPage(), RATIO)
    expect(truncated).toBe(false)
    expect(walls).toHaveLength(1)
    expect(walls[0].thicknessMm).toBeCloseTo(3)
  })
  it('does not pair a large page on the calling thread, however small the window', () => {
    const linework = wallPage(PDF_WALL_PAIRS.inlineSegments)
    const window = { minX: 20, minY: 9, maxX: 30, maxY: 14 }
    expect(readWallPairs(linework, RATIO, [], window)).toEqual({ walls: [], truncated: true })
  })
  it('reads a large page once it is prepared, limited to the window', () => {
    const linework = wallPage(PDF_WALL_PAIRS.inlineSegments)
    keepWallPairs(linework, RATIO, classesOf(linework), false)
    const near = readWallPairs(linework, RATIO, [], { minX: 20, minY: 9, maxX: 30, maxY: 14 })
    expect(near.truncated).toBe(false)
    expect(near.walls).toHaveLength(1)
    const far = readWallPairs(linework, RATIO, [], { minX: 300, minY: 300, maxX: 310, maxY: 310 })
    expect(far).toEqual({ walls: [], truncated: false })
  })
  it('does not answer a reading with text from walls classified without it', () => {
    const linework = wallPage()
    keepWallPairs(linework, RATIO, classesOf(linework), false)
    expect(hasWallPairs(linework, RATIO, false)).toBe(true)
    expect(hasWallPairs(linework, RATIO, true)).toBe(false)
    keepWallPairs(linework, RATIO, classesOf(linework), true)
    expect(hasWallPairs(linework, RATIO, true)).toBe(true)
    expect(readWallPairs(linework, RATIO, [run('A', 0, 0)]).walls).toHaveLength(1)
  })
  it('keeps a reading per scale', () => {
    const linework = wallPage()
    keepWallPairs(linework, RATIO, classesOf(linework), false)
    expect(hasWallPairs(linework, RATIO * 2, false)).toBe(false)
  })
})
