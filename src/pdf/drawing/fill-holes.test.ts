import { describe, expect, it } from 'vitest'
import { regionDepths, regionFilledArea } from '../model/region'
import { annotationIsland, holesOfPart, holesOfParts } from './fill-holes'

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]

// A 100 × 80 mm room at 1:100 (10 m × 8 m) with a 4 mm column (400 mm, 0.16 m²) and a 20 mm
// shaft (2 m, 4 m²) as islands.
const room = {
  outer: square(0, 0, 100).map((p) => ({ x: p.x, y: p.y * 0.8 })),
  inner: [square(10, 10, 4), square(50, 30, 20)],
}

describe('holesOfPart (FA-5, F8)', () => {
  it('keeps a column island as a hole with Columns as holes on', () => {
    const result = holesOfPart(room, { ratio: 100, columnsAsHoles: true })
    expect(result.geometry.loops).toHaveLength(3)
    expect(regionDepths(result.geometry.loops)).toEqual([0, 1, 1])
    expect(result.filled).toBe(0)
    expect(result.islands.map((island) => island.small)).toEqual([true, false])
    expect(result.islands[0].realAreaMm2).toBeCloseTo(160_000)
    expect(result.issues).toEqual([])
    // Every hole plain: no values saved.
    expect(result.geometry.holeFields).toBeUndefined()
    expect(regionFilledArea(result.geometry.loops)).toBeCloseTo(8000 - 16 - 400)
  })

  it('fills the column with the switch off and keeps the large shaft', () => {
    const result = holesOfPart(room, { ratio: 100, columnsAsHoles: false })
    expect(result.geometry.loops).toHaveLength(2)
    expect(result.filled).toBe(1)
    expect(result.islands[0].loop).toBeNull()
    expect(result.islands[1].loop).toBe(1)
    expect(regionFilledArea(result.geometry.loops)).toBeCloseTo(8000 - 400)
  })

  it('keeps a large shaft as a hole whatever the maximum size', () => {
    const result = holesOfPart(
      { outer: room.outer, inner: [room.inner[1]] },
      { ratio: 100, columnsAsHoles: false, maxHoleRealMm2: 3_000_000 },
    )
    expect(result.islands[0]).toMatchObject({ small: false, loop: 1 })
    const larger = holesOfPart(
      { outer: room.outer, inner: [room.inner[1]] },
      { ratio: 100, columnsAsHoles: false, maxHoleRealMm2: 5_000_000 },
    )
    expect(larger.islands[0]).toMatchObject({ small: true, loop: null })
  })

  it('keeps every island as a hole without a scale', () => {
    const result = holesOfPart(room, { ratio: null, columnsAsHoles: false })
    expect(result.geometry.loops).toHaveLength(3)
    expect(result.islands.every((island) => island.realAreaMm2 === null && !island.small)).toBe(
      true,
    )
  })

  it('fills noise islands and joins merged parts under the even-odd rule', () => {
    const result = holesOfParts(
      [
        { outer: square(0, 0, 50), inner: [square(10, 10, 0.1)] },
        { outer: square(100, 0, 50), inner: [] },
      ],
      { ratio: 100, columnsAsHoles: true },
    )
    expect(result.filled).toBe(1)
    expect(result.geometry.loops).toHaveLength(2)
    expect(regionDepths(result.geometry.loops)).toEqual([0, 0])
    expect(result.issues).toEqual([])
  })
})

describe('annotationIsland (F8): arrowheads, dots and tags are no holes', () => {
  const phrase = (x: number, y: number) =>
    ({ text: 'B4', box: { minX: x - 1, minY: y - 1, maxX: x + 1, maxY: y + 1 } }) as never

  it('fills a small island an annotation line ends at (an arrowhead, a dot)', () => {
    const head = square(10, 10, 1.5)
    expect(annotationIsland(head, { marks: Float64Array.from([11.5, 10.7]) })).toBe(true)
    expect(annotationIsland(head, { marks: Float64Array.from([40, 40]) })).toBe(false)
  })

  it('keeps a column a dimension line ends at, and fills a box holding text', () => {
    const column = square(10, 10, 8)
    expect(annotationIsland(column, { marks: Float64Array.from([10, 14]) })).toBe(false)
    expect(annotationIsland(column, { phrases: [phrase(14, 14)] })).toBe(true)
  })

  it('keeps a shaft labeled inside as a hole, and fills a boxed note of several lines', () => {
    const shaft = square(10, 10, 30)
    expect(annotationIsland(shaft, { phrases: [phrase(25, 14)] })).toBe(false)
    const lines = [14, 18, 22, 26, 30, 34].map(
      (y) => ({ text: 'NOTE', box: { minX: 12, minY: y - 1, maxX: 38, maxY: y + 1 } }) as never,
    )
    expect(annotationIsland(shaft, { phrases: lines })).toBe(true)
  })
})
