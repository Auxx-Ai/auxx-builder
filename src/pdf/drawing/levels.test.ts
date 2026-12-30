import { describe, expect, it } from 'vitest'
import { readLevels } from './levels'
import { DrawnPage, run } from './test-fixtures'

/** An elevation at 1/8" = 1'-0": level lines every 12' (38.1 mm paper), tags at their right end. */
function elevation(options: { misplaced?: boolean } = {}) {
  const page = new DrawnPage()
  const runs = []
  const levels: [string, string, number][] = [
    ['B1', `-12' - 0"`, -3657.6],
    ['LEVEL 1', `0' - 0"`, 0],
    ['LEVEL 2', `12' - 0"`, 3657.6],
    ['ROOF', `24' - 0"`, 7315.2],
  ]
  for (const [name, text, mm] of levels) {
    let y = 100 + mm / 96
    if (options.misplaced && name === 'LEVEL 2') y += 10
    page.segment(20, y, 150, y)
    page.circle(153, y, 2)
    runs.push(run(name, 158, y + 0.5), run(text, 158, y - 3))
  }
  return { linework: page.linework(), runs }
}

describe('levels (IL-27, IL-38 read_levels)', () => {
  it('reads level tags with their lines and target symbols, by elevation', () => {
    const { linework, runs } = elevation()
    const result = readLevels({ runs, linework, ratio: 96 })
    expect(result.unique.map((u) => [u.name, Math.round(u.elevationMm)])).toEqual([
      ['B1', -3658],
      ['LEVEL 1', 0],
      ['LEVEL 2', 3658],
      ['ROOF', 7315],
    ])
    for (const level of result.levels) {
      expect(level).toMatchObject({ source: 'tag', symbol: true, confidence: 'high' })
      expect(level.line).not.toBeNull()
    }
    expect(result.conflicts).toEqual([])
  })

  it('marks a tag drawn at the wrong height low and leaves it out of the list', () => {
    const { linework, runs } = elevation({ misplaced: true })
    const result = readLevels({ runs, linework, ratio: 96 })
    expect(result.levels.find((l) => l.name === 'LEVEL 2')?.confidence).toBe('low')
    expect(result.unique.map((u) => u.name)).toEqual(['B1', 'LEVEL 1', 'ROOF'])
    // Without a scale the tags agree on one among themselves.
    const unscaled = readLevels({ runs, linework })
    expect(unscaled.levels.find((l) => l.name === 'LEVEL 2')?.confidence).toBe('low')
  })

  it('reads a reference elevation table, a one-line tag, and no plain dimensions', () => {
    const runs = [
      run('REFERENCE ELEVATION IS AS FOLLOWS:', 10, 110),
      run('LEVEL 9', 10, 100),
      run(`91' - 0"`, 30, 100),
      run('LEVEL 12', 60, 100),
      run(`121' - 0"`, 80, 100),
      run('LEVEL 10', 10, 94),
      run(`101' - 0"`, 30, 94),
      run(`MEZZANINE EL. 14'-6"`, 10, 60),
      run('BEAM', 10, 40),
      run(`5' - 0"`, 10, 36),
      run('14" MILD SLAB', 100, 40),
      run(`EL 20' - 0"`, 100, 36),
    ]
    const result = readLevels({ runs, linework: null })
    expect(result.levels.map((l) => [l.name, l.source])).toEqual([
      ['LEVEL 9', 'table'],
      ['LEVEL 12', 'table'],
      ['LEVEL 10', 'table'],
      ['MEZZANINE', 'tag'],
      ['', 'tag'],
    ])
    expect(result.unique.map((u) => u.name)).toEqual([
      'MEZZANINE',
      'LEVEL 9',
      'LEVEL 10',
      'LEVEL 12',
    ])
  })

  it('names conflicting elevations of one level', () => {
    const runs = [
      run('LEVEL', 10, 110),
      run('ELEVATION', 30, 110),
      run('LEVEL 3', 10, 100),
      run(`24' - 6"`, 30, 100),
      run('LEVEL 3', 10, 80),
      run(`25' - 0"`, 30, 80),
    ]
    expect(readLevels({ runs, linework: null }).conflicts).toEqual([
      { name: 'LEVEL 3', elevationsMm: [7468, 7620] },
    ])
  })
  it('reads a row as a level table’s only under a LEVEL or ELEV header (RY11)', () => {
    // A pile schedule: marks P6, P7 with lengths beside them, under MARK and LENGTH.
    const piles = [
      run('MARK', 10, 110),
      run('LENGTH', 30, 110),
      run('P6', 10, 100),
      run(`32' - 0"`, 30, 100),
      run('P7', 10, 94),
      run(`36' - 0"`, 30, 94),
    ]
    expect(readLevels({ runs: piles, linework: null }).levels).toEqual([])
    // The same rows under LEVEL and ELEV. are a level table.
    const table = [
      run('LEVEL', 10, 110),
      run('ELEV.', 30, 110),
      run('LEVEL 2', 10, 100),
      run(`12' - 0"`, 30, 100),
    ]
    expect(readLevels({ runs: table, linework: null }).levels).toEqual([
      expect.objectContaining({ name: 'LEVEL 2', source: 'table' }),
    ])
  })

  it('reads no level from a signed length in a note sentence', () => {
    const runs = [
      // The length a run of its own, a qualifier after it.
      run('SLAB', 10, 106),
      run(`+4'`, 10, 100),
      run('MIN.', 16, 100),
      // A sentence before it on its line.
      run('SLAB STEPS DOWN AT LEVEL 3 TO', 10, 80),
      run(`+4'`, 55, 80),
      // A sentence holding it, its unit spelled out.
      run('TOP OF SLAB +4 FEET', 10, 60),
      // A real tag beside them.
      run('LEVEL 2', 100, 106),
      run(`+12'-0"`, 100, 100),
    ]
    const result = readLevels({ runs, linework: null })
    expect(result.levels.map((l) => [l.name, Math.round(l.elevationMm)])).toEqual([
      ['LEVEL 2', 3658],
    ])
  })
})
