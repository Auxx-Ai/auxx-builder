import { describe, expect, it } from 'vitest'
import { readGrids } from './grids'
import { gridCrossings, locateMarks, markPattern, tagStackOf } from './marks'
import { textPhrases } from './text-phrases'
import { framingPlan, run } from './test-fixtures'

/*
 * Column marks on the framing plan of the fixtures (gridlines 1, 2, 3 at x = 50, 100, 160 and A, B
 * at y = 150, 100), each written just beside its column, and a schedule header far outside the
 * grid.
 */
function plan() {
  const page = framingPlan()
  const grids = readGrids({ runs: page.runs, linework: page.linework, ratio: 96 })
  const runs = [
    ...page.runs,
    run('C1', 102, 152, 2),
    run('C2', 162, 102, 2),
    run('C2', 52, 102, 2),
    // Half way between 2/B and 3/B: ambiguous.
    run('C3', 128.8, 100.5, 2),
    // A schedule's header beside the sheet's edge, outside the gridlines' area.
    run('C1', 300, 280, 2),
    run('C2', 320, 280, 2),
    run('NOTE', 120, 130, 2),
  ]
  return { runs, grids: grids.grids }
}

describe('locateMarks', () => {
  it('ties each mark to its nearest grid crossing', () => {
    const { runs, grids } = plan()
    const { marks, outside } = locateMarks({ runs, grids, pattern: markPattern('C\\d+')! })
    expect(outside).toBe(2)
    expect(marks.map((m) => [m.text, m.crossing?.grids.join('/'), m.ambiguous])).toEqual([
      ['C1', '2/A', false],
      ['C2', '3/B', false],
      ['C2', '1/B', false],
      ['C3', '2/B', true],
    ])
    expect(marks[0].crossing!.point).toEqual({ x: 100, y: 150 })
    expect(marks[0].crossing!.distanceMm).toBeLessThan(5)
  })

  it('leaves out the labels inside grid bubbles', () => {
    const { runs, grids } = plan()
    const { marks } = locateMarks({ runs, grids, pattern: markPattern('\\d+|[A-Z]')! })
    // Only the detail mark's number (in a circle that is no bubble) is left.
    expect(marks.map((m) => m.text)).toEqual(['3'])
    expect(marks[0].centre.x).toBeCloseTo(180, 0)
  })

  it('finds crossings only where both gridlines are drawn', () => {
    const { grids } = plan()
    expect(gridCrossings(grids).map((c) => c.grids.join('/'))).toEqual([
      '1/A',
      '1/B',
      '2/A',
      '2/B',
      '3/A',
      '3/B',
    ])
    const short = grids.map((g) => (g.name === '3' ? { ...g, start: { x: 160, y: 120 } } : g))
    expect(gridCrossings(short).map((c) => c.grids.join('/'))).not.toContain('3/B')
  })

  it('refuses no pattern but reads an invalid one as none', () => {
    expect(markPattern('C(')).toBeNull()
    expect(markPattern('C\\d+')!.test('c12')).toBe(true)
    expect(markPattern('C\\d+')!.test('C12A')).toBe(false)
  })
})

describe('stacked footing tags and ambiguous crossings (RY7)', () => {
  it('names the second crossing of an ambiguous mark', () => {
    const { runs, grids } = plan()
    const { marks } = locateMarks({ runs, grids, pattern: markPattern('C\\d+')! })
    const c3 = marks.find((m) => m.text === 'C3')!
    expect(c3.ambiguous).toBe(true)
    expect(c3.alsoNear?.grids.join('/')).toBe('3/B')
    expect(c3.alsoNear!.distanceMm).toBeLessThan(1.25 * c3.crossing!.distanceMm)
    expect(marks.find((m) => m.text === 'C1')!.alsoNear).toBeUndefined()
  })

  it('reads column type / footing mark / top of footing elevation as one tag', () => {
    // Three boxes stacked, 2.5 mm text, each line 4 mm under the one above.
    const runs = [
      run('C-A', 101, 108, 2.5),
      run('F8', 101.5, 104, 2.5),
      run(`199'-6"`, 99.5, 100, 2.5),
      // A lone footing tag, and one over a note that is no elevation.
      run('F9', 150, 104, 2.5),
      run('F10', 200, 104, 2.5),
      run('TYP.', 200, 100, 2.5),
    ]
    const phrases = textPhrases(runs)
    const of = (text: string) => tagStackOf(phrases.find((p) => p.text === text)!, phrases)
    expect(of('F8')).toEqual({ above: 'C-A', elevation: { text: `199'-6"`, mm: 60807.6 } })
    expect(of('F9')).toBeNull()
    expect(of('F10')).toBeNull()
    // RY8's foot mark after the inches reads too.
    const odd = textPhrases([run('F8', 101.5, 104, 2.5), run(`199'-6'`, 99.5, 100, 2.5)])
    expect(tagStackOf(odd[0], odd)).toEqual({ elevation: { text: `199'-6'`, mm: 60807.6 } })
  })
})
