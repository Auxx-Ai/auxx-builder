import { describe, expect, it } from 'vitest'
import { snapGridsToDimensions } from './grid-snap'

/* S2.09's 8-9 spacing measured 9,676.4 mm against its dimension 31'-9" = 9,677.4 mm. */
const vertical = (name: string, x: number) => ({
  name,
  start: { x, y: -10000 },
  end: { x, y: 5000 },
})
const horizontal = (name: string, y: number) => ({
  name,
  start: { x: -5000, y },
  end: { x: 30000, y },
})

describe('snapGridsToDimensions', () => {
  const lines = [
    vertical('7', 0),
    vertical('8', 9448.8),
    vertical('9', 19125.2),
    vertical('10', 24390),
    horizontal('B', 0),
    horizontal('C', -5336.2),
  ]
  const families = [
    {
      names: ['7', '8', '9', '10'],
      spacings: [
        { from: '7', to: '8', spacingMm: 9448.8, dimensionMm: 9448.8 },
        { from: '8', to: '9', spacingMm: 9676.4, dimensionMm: 9677.4 },
        // Disagrees by 130 mm: stays measured.
        { from: '9', to: '10', spacingMm: 5264.8, dimensionMm: 5134.8 },
      ],
    },
    {
      names: ['B', 'C'],
      spacings: [{ from: 'B', to: 'C', spacingMm: 5336.2, dimensionMm: 5334 }],
    },
  ]

  it('takes agreeing dimensions, keeps the rest measured and holds the origin gridlines', () => {
    const result = snapGridsToDimensions(lines, families, 25, ['7', 'B'])
    expect(result.lines.get('9')!.start.x).toBeCloseTo(19126.2, 6)
    expect(result.lines.get('9')!.end.x).toBeCloseTo(19126.2, 6)
    // 10 moves with 9: its own spacing is measured.
    expect(result.lines.get('10')!.start.x).toBeCloseTo(24391, 6)
    expect(result.lines.get('C')!.start.y).toBeCloseTo(-5334, 6)
    expect(result.lines.get('7')).toEqual(lines[0])
    expect(result.moved.has('7')).toBe(false)
    expect(result.moved.has('8')).toBe(false)
    expect(result.moved.get('9')!.x).toBeCloseTo(1, 6)
    expect(result.moved.get('9')!.y).toBeCloseTo(0, 6)
    expect(result.spacings.map((s) => [s.from, s.to, s.spacingMm, s.snapped])).toEqual([
      ['7', '8', 9448.8, true],
      ['8', '9', 9677.4, true],
      ['9', '10', expect.closeTo(5264.8, 6), false],
      ['B', 'C', 5334, true],
    ])
  })

  it('holds the named anchor even when it is not the first of its family', () => {
    const result = snapGridsToDimensions(lines, families, 25, ['9', 'B'])
    expect(result.lines.get('9')!.start.x).toBeCloseTo(19125.2, 6)
    expect(result.lines.get('8')!.start.x).toBeCloseTo(9447.8, 6)
    expect(result.lines.get('7')!.start.x).toBeCloseTo(-1, 6)
  })

  it('leaves a family with a name read twice as measured', () => {
    const twice = [...lines, vertical('8', 50000)]
    const result = snapGridsToDimensions(twice, families, 25, ['7', 'B'])
    expect(result.moved.has('9')).toBe(false)
    expect(result.lines.get('C')!.start.y).toBeCloseTo(-5334, 6)
  })
})
