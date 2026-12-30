import { describe, expect, it } from 'vitest'
import type { DrawingLine } from './frame'
import { findTables, readTable, tagStackCells, titleAbove } from './table'
import { line, rectangle, SHEET, textRun } from './test-fixtures'

/*
 * Tables: a ruled schedule with a title row and a header of several lines, a schedule ruled every
 * few rows, a text-only level list in a region, and a plan grid that is not a table.
 */

/** A ruled grid: column edges `xs`, row edges `ys` (top first), every rule drawn. */
function grid(xs: number[], ys: number[]): DrawingLine[] {
  const top = ys[0]
  const bottom = ys[ys.length - 1]
  return [
    ...ys.map((y) => line(xs[0], y, xs[xs.length - 1], y)),
    ...xs.map((x) => line(x, bottom, x, top)),
  ]
}

const schedule = () => {
  // Title row 200-190 (one cell across), header 190-176, data rows of 6 mm.
  const xs = [100, 120, 160, 200]
  const rows = [176, 170, 164, 158]
  const lines = [
    line(100, 200, 200, 200),
    line(100, 200, 100, 190),
    line(200, 200, 200, 190),
    ...grid(xs, [190, ...rows]),
  ]
  const runs = [
    textRun('STUD RAIL SCHEDULE', 125, 193, 3),
    textRun('MARK', 102, 178, 2.5),
    textRun('NUMBER OF', 122, 185, 2.5),
    textRun('RAILS', 122, 181, 2.5),
    textRun('SPACING', 162, 178, 2.5),
    ...[
      ['R1', '4', '3'],
      ['R2', '5', '4'],
      ['R3', '6', '5'],
    ].flatMap(([mark, rails, spacing], i) => [
      textRun(mark, 102, 172 - i * 6, 2.5),
      textRun(rails, 122, 172 - i * 6, 2.5),
      textRun(spacing, 162, 172 - i * 6, 2.5),
    ]),
  ]
  return { runs, lines, ...SHEET }
}

describe('read_table reader', () => {
  it('reads a ruled schedule: title, a header of two lines, rows and columns', () => {
    const tables = findTables(schedule())
    expect(tables).toHaveLength(1)
    const [table] = tables
    expect(table).toMatchObject({ ruled: true, confidence: 'high', title: 'STUD RAIL SCHEDULE' })
    expect(table.rows).toEqual([
      ['MARK', 'NUMBER OF RAILS', 'SPACING'],
      ['R1', '4', '3'],
      ['R2', '5', '4'],
      ['R3', '6', '5'],
    ])
    expect(table.cells.find((cell) => cell.text === 'R2')).toMatchObject({ row: 2, column: 0 })
  })

  it('splits a ruled band whose cells hold the same aligned lines', () => {
    const lines = grid([100, 130, 160], [200, 194, 176])
    const runs = [
      textRun('LEVEL', 102, 196, 2.5),
      textRun('ELEV', 132, 196, 2.5),
      ...[0, 1, 2].flatMap((i) => [
        textRun(`L${i + 1}`, 102, 189 - i * 5, 2.5),
        textRun(`${(i + 1) * 10}' - 0"`, 132, 189 - i * 5, 2.5),
      ]),
    ]
    const table = readTable(
      { runs, lines, ...SHEET },
      { minX: 95, minY: 170, maxX: 165, maxY: 205 },
    )
    expect(table?.rows).toEqual([
      ['LEVEL', 'ELEV'],
      ['L1', '10\' - 0"'],
      ['L2', '20\' - 0"'],
      ['L3', '30\' - 0"'],
    ])
  })

  it('reads a list without rules in a region from its alignment', () => {
    const runs = [9, 10, 11].flatMap((level, i) => [
      textRun(`LEVEL ${level}`, 69, 139.5 - i * 6.2, 4.6),
      textRun(`${level * 10 + 1}' - 0"`, 89.2, 139.5 - i * 6.2, 4.6),
      textRun(`LEVEL ${level + 3}`, 111.5, 139.5 - i * 6.2, 4.6),
      textRun(`${(level + 3) * 10 + 1}' - 0"`, 131.7, 139.5 - i * 6.2, 4.6),
    ])
    const table = readTable(
      { runs, lines: [], ...SHEET },
      { minX: 60, minY: 120, maxX: 160, maxY: 146 },
    )
    expect(table).toMatchObject({ ruled: false, confidence: 'medium' })
    expect(table?.rows).toEqual([
      ['LEVEL 9', '91\' - 0"', 'LEVEL 12', '121\' - 0"'],
      ['LEVEL 10', '101\' - 0"', 'LEVEL 13', '131\' - 0"'],
      ['LEVEL 11', '111\' - 0"', 'LEVEL 14', '141\' - 0"'],
    ])
    expect(
      readTable(
        { runs: [textRun('ONE LINE', 70, 130)], lines: [], ...SHEET },
        { minX: 60, minY: 120, maxX: 160, maxY: 146 },
      ),
    ).toBeNull()
  })

  it('does not take a plan grid with scattered labels for a table', () => {
    // Uneven bays, dimension labels scattered in them.
    const xs = [100, 180, 230, 330, 380]
    const ys = [400, 330, 300, 220, 160]
    const runs = xs
      .slice(0, -1)
      .flatMap((x, i) =>
        ys
          .slice(0, -1)
          .flatMap((y, j) => [
            textRun(`${i + j}"`, x + 5, y - 10, 2.5),
            textRun(`${i * j}"`, x + 25, y - 10, 2.5),
            textRun('7"', x + 40, y - 10, 2.5),
          ]),
      )
    expect(
      findTables({ runs, lines: [...grid(xs, ys), ...rectangle(20, 20, 894, 590)], ...SHEET }),
    ).toEqual([])
  })
})

describe('titleAbove (DI-3)', () => {
  it('reads the title written just over a table frame, and nothing far above or beside it', () => {
    const frame = { minX: 100, minY: 100, maxX: 300, maxY: 200 }
    expect(
      titleAbove(frame, [textRun('DOOR', 110, 202, 4), textRun('SCHEDULE', 130, 202, 4)]),
    ).toBe('DOOR SCHEDULE')
    expect(titleAbove(frame, [textRun('NOTES', 110, 240, 4)])).toBeNull()
    expect(titleAbove(frame, [textRun('LEGEND', 400, 202, 4)])).toBeNull()
    expect(titleAbove(frame, [textRun('12', 110, 202, 4)])).toBeNull()
  })
})

/** A quarter turn counterclockwise about (300, 300): a sheet drawn turned on its page. */
const turn = (x: number, y: number) => ({ x: 600 - y, y: x })
const turnedLine = (l: DrawingLine): DrawingLine => ({
  a: turn(l.a.x, l.a.y),
  b: turn(l.b.x, l.b.y),
})
const turnedRun = (r: ReturnType<typeof textRun>) => {
  const at = turn(r.startMm.x, r.startMm.y)
  return textRun(r.text, at.x, at.y, Math.hypot(r.upMm.x, r.upMm.y), 90)
}

describe('tables of turned text (DI-10)', () => {
  it('reads a ruled schedule turned a quarter turn in its text frame: rows as drawn', () => {
    const upright = schedule()
    const tables = findTables({
      ...upright,
      runs: upright.runs.map(turnedRun),
      lines: upright.lines.map(turnedLine),
    })
    expect(tables).toHaveLength(1)
    expect(tables[0].title).toBe('STUD RAIL SCHEDULE')
    expect(tables[0].rows).toEqual(findTables(upright)[0].rows)
    // Its box is on the page: turned.
    const box = tables[0].boxMm
    expect(box.maxX - box.minX).toBeLessThan(box.maxY - box.minY)
  })
})

/** A column schedule drawn as text only, under its title, and a note naming it. */
function unruledColumns() {
  const runs = [
    textRun('CONCRETE COLUMN SCHEDULE', 120, 300, 3.5),
    textRun('SEE "CONCRETE COLUMN SCHEDULE" FOR SIZES.', 100, 400, 2.5),
    textRun('LEVEL', 100, 290, 2.5),
    textRun('COLUMN MARK', 115, 290, 2.5),
    ...['C1', 'C2', 'C3'].map((mark, i) => textRun(mark, 152 + i * 20, 290, 2.5)),
  ]
  const bands = [
    ['ROOF', '24" x 24"', '18" x 30"', '24" x 24"'],
    ['LEVEL 2', '24" x 24"', '', '30" x 30"'],
    ['LEVEL 1', '', '', ''],
  ]
  bands.forEach(([level, ...sizes], i) => {
    const y = 284 - i * 12
    runs.push(textRun(level, 100, y, 2.5), textRun('SIZE', 120, y - 6, 2.5))
    sizes.forEach((size, c) => {
      if (size) runs.push(textRun(size, 146 + c * 20, y - 6, 2.5))
    })
  })
  return { runs, lines: [], ...SHEET }
}

describe('schedules without rules (DI-10)', () => {
  it('reads the text under a schedule title as a table, and not a note naming it', () => {
    const tables = findTables(unruledColumns())
    expect(tables).toHaveLength(1)
    expect(tables[0]).toMatchObject({ title: 'CONCRETE COLUMN SCHEDULE', ruled: false })
    expect(tables[0].rows[0]).toEqual(['LEVEL', 'COLUMN MARK', 'C1', 'C2', 'C3'])
    expect(tables[0].rows[1]).toEqual(['ROOF', '', '', '', ''])
    expect(tables[0].rows[2]).toEqual(['', 'SIZE', '24" x 24"', '18" x 30"', '24" x 24"'])
  })

  it('reads it on a sheet turned on its page', () => {
    const upright = unruledColumns()
    const tables = findTables({ ...upright, runs: upright.runs.map(turnedRun) })
    expect(tables).toHaveLength(1)
    expect(tables[0].rows).toEqual(findTables(upright)[0].rows)
  })
})

describe('stacked tag boxes are no table (RY7)', () => {
  it('reads tag / tag / elevation cells as a stack', () => {
    expect(tagStackCells(['C-A', 'F8', `199'-6"`])).toBe(true)
    expect(tagStackCells(['F8', `199'-6'`])).toBe(true)
    expect(tagStackCells(['C-A', 'F8'])).toBe(false)
    expect(tagStackCells(['LEVEL', `199'-6"`])).toBe(false)
  })

  it('leaves out a one-column lattice of stacked tags, keeps a one-column list', () => {
    // Two stacks drawn touching: one column of six boxes 5 mm high.
    const ys = [130, 125, 120, 115, 110, 105, 100]
    const texts = ['C-A', 'F8', `199'-6"`, 'C-B', 'F9', `199'-0"`]
    const lines = grid([100, 120], ys)
    const runs = texts.map((text, i) => textRun(text, 102, ys[i] - 4, 2.5))
    const page = { ...SHEET, lines, runs }
    expect(findTables(page)).toEqual([])
    // A list of levels with their elevations is no stack of tags.
    expect(tagStackCells(['ROOF', `210'-0"`, 'LEVEL 2', `199'-6"`])).toBe(false)
  })
})
