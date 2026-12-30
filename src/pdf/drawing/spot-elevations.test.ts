import { describe, expect, it } from 'vitest'
import { DrawnPage, run } from './test-fixtures'
import { readSpotElevations, slabTopAt } from './spot-elevations'

/**
 * Two slab zones split by a step line at x = 100 (ticks on its right), a spot elevation in each:
 * "EL -9' - 8"" with a leader to a dot at (60, 52), "-10' - 11"" with a leader without a dot;
 * a dimension string and a note that are no elevations.
 */
function plan() {
  const page = new DrawnPage()
  page.segment(100, 10, 100, 110)
  for (let y = 15; y <= 105; y += 10) page.segment(100, y, 102, y + 1)
  page.segment(37, 61, 60, 52).circle(60, 52, 0.5)
  page.segment(140, 61, 150, 40)
  const runs = [
    run(`EL -9' - 8"`, 20, 61.5, 2.5),
    run(`-10' - 11"`, 125, 61.5, 2.5),
    run(`31' - 0"`, 60, 100, 2.5),
    run('SLAB STEP', 105, 120, 2.5),
  ]
  return { linework: page.linework(), runs }
}

describe('spot elevations and slab steps (DI-3, IL-69)', () => {
  it('reads each elevation with the end of its leader', () => {
    const result = readSpotElevations(plan())
    expect(result.spots.map((spot) => [spot.text, spot.valueMm, spot.prefixed])).toEqual([
      [`EL -9' - 8"`, -2946.4, true],
      [`-10' - 11"`, -3327.4, false],
    ])
    const [first, second] = result.spots
    expect(first.target).toEqual({ x: 60, y: 52 })
    expect(first).toMatchObject({ dot: true, confidence: 'high' })
    expect(second.target).toEqual({ x: 150, y: 40 })
    expect(second).toMatchObject({ dot: false, confidence: 'medium' })
  })

  it('reads a step line by its ticks, and a point’s slab top on its side of it', () => {
    const result = readSpotElevations(plan())
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0]).toMatchObject({ ticks: 10, side: { x: 1, y: -0 } })
    expect(slabTopAt({ x: 80, y: 80 }, result).spot?.text).toBe(`EL -9' - 8"`)
    const right = slabTopAt({ x: 110, y: 50 }, result)
    expect(right.spot?.text).toBe(`-10' - 11"`)
    // Nearer to the left spot, but across the step.
    const across = slabTopAt({ x: 102, y: 52 }, result)
    expect(across.spot?.text).toBe(`-10' - 11"`)
    expect(across.nearestAcrossStep?.text).toBe(`EL -9' - 8"`)
  })

  it('reads metres on a metric drawing and leaves unsigned lengths alone', () => {
    const page = new DrawnPage()
    const runs = [run('+12.500', 10, 10), run('3600', 10, 30), run('EL. 100.250', 10, 50)]
    const result = readSpotElevations({ linework: page.linework(), runs, bare: 'm' })
    expect(result.spots.map((spot) => [spot.valueMm, spot.confidence])).toEqual([
      [12500, 'low'],
      [100250, 'low'],
    ])
  })

  it('reads metres written to the millimetre on a page of no known unit (DI-7)', () => {
    const page = new DrawnPage()
    const runs = [
      run('+12.500', 10, 10),
      run('FFL ±0.000', 10, 30),
      run('EL. 98.75', 10, 50),
      run('-2', 10, 70),
      run('3600', 10, 90),
      run(`TOS=-1'-6"`, 10, 110),
    ]
    const result = readSpotElevations({ linework: page.linework(), runs, bare: 'metres-to-mm' })
    expect(result.spots.map((spot) => [spot.text, spot.valueMm, spot.prefixed])).toEqual([
      ['+12.500', 12500, false],
      ['FFL ±0.000', 0, true],
      [`TOS=-1'-6"`, -457.2, true],
    ])
  })
  it('reads no spot from a signed length in a note sentence', () => {
    const page = new DrawnPage()
    const runs = [
      run(`+4'`, 10, 10),
      run('MIN.', 16, 10),
      run('SLAB STEPS DOWN TO', 10, 30),
      run(`+4'`, 40, 30),
      run(`-2'-0"`, 10, 50),
    ]
    const result = readSpotElevations({ linework: page.linework(), runs })
    expect(result.spots.map((spot) => spot.text)).toEqual([`-2'-0"`])
  })
})
