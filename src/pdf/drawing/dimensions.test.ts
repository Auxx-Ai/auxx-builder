import { describe, expect, it } from 'vitest'
import { agreedRatio, readDimensions } from './dimensions'
import { DrawnPage, framingPlan, run } from './test-fixtures'

describe('dimension strings (IL-38 read_dimensions)', () => {
  it('matches each dimension string to its line and the ticks around it', () => {
    const { linework, runs } = framingPlan()
    const { dimensions } = readDimensions({ runs, linework, ratio: 96 })
    const byText = (text: string) => dimensions.filter((d) => d.text === text)
    const [first, side] = byText(`15' - 9"`)
    expect(first.witness).toEqual([
      { x: 50, y: 185 },
      { x: 100, y: 185 },
    ])
    expect(first.paperMm).toBeCloseTo(50, 6)
    expect(first.measuredMm).toBeCloseTo(4800, 6)
    expect(first.confidence).toBe('high')
    // The turned dimension beside A-B.
    expect(side.witness?.map((p) => [p.x, p.y])).toEqual([
      [30, 100],
      [30, 150],
    ])
    expect(byText(`18' - 11"`)[0].witness?.map((p) => p.x)).toEqual([100, 160])
  })

  it('finds no witness for a note over a line without ticks, and flags a value off the scale', () => {
    const { linework, runs } = framingPlan({ wrongSpacing: true })
    const { dimensions } = readDimensions({ runs, linework, ratio: 96 })
    const note = dimensions.find((d) => d.text === '7"')!
    expect(note.witness).toBeNull()
    expect(note.confidence).toBe('low')
    expect(dimensions.find((d) => d.text === `25' - 0"`)?.confidence).toBe('low')
  })

  it('infers the scale the dimensions agree on, snapped to a standard scale', () => {
    const { linework, runs } = framingPlan()
    const result = readDimensions({ runs, linework })
    expect(result.ratioFromDimensions).toBe(96)
    expect(result.dimensions.find((d) => d.text === `15' - 9"`)?.confidence).toBe('high')
    expect(agreedRatio([96.1, 95.9, 96.05, 3, 7, 12])).toBe(96)
    expect(agreedRatio([96, 48])).toBeNull()
    // A cluster holds ratios within 1.5 % of each other: two groups 2.5 % apart do not agree
    // (the real set's clusters are at most 1.1 % wide).
    expect(agreedRatio([95.9, 96, 96.1, 98.4, 98.5, 98.6])).toBeNull()
    expect(agreedRatio([95.9, 96, 96.1, 97.2])).toBe(96)
  })

  it('reads a line broken around its text and an arrow-ended dimension, in a box only', () => {
    const page = new DrawnPage()
    // Broken line 0..40 and 60..100 at y = 10, extension lines at the ends.
    page.segment(0, 10, 40, 10).segment(60, 10, 100, 10)
    page.segment(0, 5, 0, 10).segment(100, 5, 100, 10)
    // Elsewhere: a dimension with arrowheads (filled triangles at both tips).
    page.segment(0, 50, 100, 50)
    page
      .fill([
        [
          [0, 50],
          [3, 51],
          [3, 49],
        ],
      ])
      .fill([
        [
          [100, 50],
          [97, 51],
          [97, 49],
        ],
      ])
    const runs = [run('8\' - 4"', 44, 9.4), run('2500', 44, 50.8)]
    const { dimensions } = readDimensions({
      runs,
      linework: page.linework(),
      bare: 'mm',
      box: { minX: -10, minY: 0, maxX: 110, maxY: 30 },
    })
    expect(dimensions).toHaveLength(1)
    expect(dimensions[0].witness?.map((p) => p.x)).toEqual([0, 100])
    expect(dimensions[0].impliedRatio).toBeCloseTo(25.4, 6)
    const all = readDimensions({ runs, linework: page.linework(), bare: 'mm' })
    expect(all.dimensions[1].witness?.map((p) => p.x)).toEqual([0, 100])
    expect(all.dimensions[1].valueMm).toBe(2500)
  })
})
