import { describe, expect, it } from 'vitest'
import { readDimensions } from './dimensions'
import { compareGridNames, drawnCircles, gridInReal, readGrids } from './grids'
import { DrawnPage, framingPlan } from './test-fixtures'

const read = (options: Parameters<typeof framingPlan>[0] = {}, origin?: [string, string]) => {
  const { linework, runs, ratio } = framingPlan(options)
  const { dimensions } = readDimensions({ runs, linework, ratio })
  return readGrids({ runs, linework, dimensions, ratio, ...(origin ? { origin } : {}) })
}

describe('gridlines (IL-27, IL-38 read_grids)', () => {
  it('reads bubbles and their lines, leaving out view titles and detail marks', () => {
    const result = read()
    expect(result.grids.map((g) => g.name).sort(compareGridNames)).toEqual([
      '1',
      '2',
      '3',
      'A',
      'B',
    ])
    const one = result.grids.find((g) => g.name === '1')!
    expect(one).toMatchObject({ bubbles: 'end', lineFound: true, confidence: 'high' })
    expect(one.end.y).toBeCloseTo(196, 6)
    expect(one.start.y).toBeCloseTo(40, 6)
    expect(result.skipped.map((s) => s.reason).sort()).toEqual([
      'more than one line of text',
      'view title',
    ])
    expect(result.duplicates).toEqual([])
  })

  it('gives real coordinates from the first crossing and checks spacings against dimensions', () => {
    const result = read()
    expect(result.origin?.grids).toEqual(['1', 'A'])
    const frame = { ratio: 96, rotation: 0, origin: result.origin!.point }
    const two = gridInReal(result.grids.find((g) => g.name === '2')!, frame)!
    expect(two.start.x).toBeCloseTo(4800, 6)
    expect(two.end.y).toBeCloseTo(46 * 96, 6)
    const b = gridInReal(result.grids.find((g) => g.name === 'B')!, frame)!
    expect(b.end.y).toBeCloseTo(-4800, 6)
    const [numbers, letters] = result.families
    expect(numbers.names).toEqual(['1', '2', '3'])
    expect(numbers.spacings.map((s) => [s.from, s.to, Math.round(s.spacingMm!), s.agrees])).toEqual(
      [
        ['1', '2', 4800, true],
        ['2', '3', 5760, true],
      ],
    )
    expect(numbers.spacings[0].dimension?.text).toBe(`15' - 9"`)
    expect(letters.spacings[0]).toMatchObject({ from: 'A', to: 'B', agrees: true })
  })

  it('reports a spacing its dimension disagrees with and takes a named origin', () => {
    const result = read({ wrongSpacing: true }, ['3', 'b'])
    const spacing = result.families[0].spacings[1]
    expect(spacing.agrees).toBe(false)
    expect(result.grids.find((g) => g.name === '3')?.confidence).toBe('medium')
    expect(result.origin?.grids).toEqual(['3', 'B'])
  })

  it('joins two bubbles of one gridline, and splits two drawings of the same grid', () => {
    const page = new DrawnPage()
    const runs = []
    for (const x of [20, 120]) {
      // Gridline 5 with bubbles at both ends, drawn twice side by side.
      page.circle(x, 100, 3).circle(x, 10, 3).segment(x, 97, x, 13)
      runs.push({ ...centred('5', x, 100) }, centred('5', x, 10))
      page.circle(x + 40, 100, 3).segment(x + 40, 97, x + 40, 13)
      runs.push(centred('6', x + 40, 100))
    }
    const result = readGrids({ runs, linework: page.linework() })
    expect(result.grids.filter((g) => g.name === '5').map((g) => g.bubbles)).toEqual([
      'both',
      'both',
    ])
    expect(result.duplicates.sort()).toEqual(['5', '6'])
    expect(result.families.map((f) => f.names)).toHaveLength(2)
  })

  it('closes a circle drawn as two arcs on slightly different radii', () => {
    const lw = new DrawnPage().linework()
    const arcs = [
      {
        center: { x: 10, y: 10 },
        radiusMm: 4.81,
        startAngle: 0,
        sweep: -1.56,
        group: -1,
        firstSegment: 0,
        segmentCount: 0,
      },
      {
        center: { x: 10.1, y: 9.9 },
        radiusMm: 4.77,
        startAngle: 0,
        sweep: -4.71,
        group: -1,
        firstSegment: 0,
        segmentCount: 0,
      },
      {
        center: { x: 50, y: 10 },
        radiusMm: 4,
        startAngle: 0,
        sweep: 3,
        group: -1,
        firstSegment: 0,
        segmentCount: 0,
      },
    ]
    const circles = drawnCircles({ ...lw, arcs })
    expect(circles).toHaveLength(1)
    expect(circles[0].radiusMm).toBeCloseTo(4.79, 6)
  })

  it('lists gridlines by family, numbers then letters, each across by position (IL-64)', () => {
    const page = new DrawnPage()
    const runs: ReturnType<typeof centred>[] = []
    // Drawn in a muddled order: 11, B, 1, A, 2 (vertical 1, 2, 11 left to right; A below B).
    const vertical = (name: string, x: number) => {
      page.circle(x, 120, 3).segment(x, 117, x, 20)
      runs.push(centred(name, x, 120))
    }
    const horizontal = (name: string, y: number) => {
      page.circle(5, y, 3).segment(8, y, 140, y)
      runs.push(centred(name, 5, y))
    }
    vertical('11', 100)
    horizontal('B', 80)
    vertical('1', 20)
    horizontal('A', 40)
    vertical('2', 60)
    const result = readGrids({ runs, linework: page.linework() })
    expect(result.grids.map((g) => g.name)).toEqual(['1', '2', '11', 'A', 'B'])
    expect(result.families.map((f) => f.names)).toEqual([
      ['1', '2', '11'],
      ['A', 'B'],
    ])
  })
})

function centred(text: string, x: number, y: number) {
  const width = text.length * 2.5 * 0.6
  return {
    text,
    startMm: { x: x - width / 2, y: y - 0.875 },
    endMm: { x: x + width / 2, y: y - 0.875 },
    upMm: { x: 0, y: 2.5 },
    boxMm: { minX: x - width / 2, minY: y - 1.4, maxX: x + width / 2, maxY: y + 1.2 },
    endsLine: true,
  }
}
