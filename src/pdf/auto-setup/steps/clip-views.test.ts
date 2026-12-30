import { describe, expect, it } from 'vitest'
import { isSimplePolygon, polygonsOverlap } from '../../model/polygon'
import { boxOutline, clipInReadingOrder, gridOutline } from './clip-views'

const onGrid = (v: number) => Math.round(v * 100) / 100 === v

describe('clipInReadingOrder', () => {
  it('keeps outlines simple on the 0.01 mm grid when views almost share an edge', () => {
    const first = boxOutline({ minX: 0, minY: 0, maxX: 100.004, maxY: 50.003 })
    const second = boxOutline({ minX: 100, minY: 0, maxX: 200, maxY: 100 })
    const [a, b] = clipInReadingOrder(
      [
        { outline: first, label: '1' },
        { outline: second, label: '2' },
      ],
      [],
      0.25,
    )
    for (const result of [a, b]) {
      const outline = result.outline ?? []
      expect(isSimplePolygon(outline)).toBe(true)
      expect(outline.every((p) => onGrid(p.x) && onGrid(p.y))).toBe(true)
    }
    expect(polygonsOverlap(a.outline ?? [], b.outline ?? [])).toBe(false)
  })
})

describe('gridOutline', () => {
  it('drops repeated points and straight-through corners', () => {
    expect(
      gridOutline([
        { x: 0, y: 0 },
        { x: 50, y: 0.001 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 100.002, y: 100 },
        { x: 0, y: 100 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ])
  })

  it('is null for an outline with no area on the grid', () => {
    expect(
      gridOutline([
        { x: 0, y: 0 },
        { x: 100, y: 0.001 },
        { x: 0, y: 0.002 },
      ]),
    ).toBeNull()
  })
})
