import { describe, expect, it } from 'vitest'
import { parseColumnSize, readColumnSchedule } from './column-schedule'

/*
 * The layout of the TOWER1 S4.01 concrete column schedule as read_table returns it: a notes column,
 * the level column, the attribute column, then one column per mark; level names on the boundaries
 * between bands; sizes only where they change.
 */
const row = (note: string, level: string, attribute: string, ...marks: string[]) => [
  note,
  level,
  attribute,
  ...marks,
]
const ROWS = [
  row('', 'LEVEL', 'COLUMN MARK', 'C1', 'C2', 'C3'),
  row('', 'LEVEL 47', 'SIZE', '18"x48"', '', ''),
  row('', '', 'REINF', '(16) #8', '', ''),
  row('', 'LEVEL 46', 'SPLICE', '2\'-3"', '', ''),
  row('', '', 'SIZE', '21"x48"', '18"x48"', ''),
  row('', '', 'REINF', '(16) #8', '(16) #7', ''),
  row('', 'LEVEL 39', 'SPLICE', '2\'-3"', '1\'-11"', ''),
  row('', '', 'SIZE', '', '', '24"x36"'),
  row("f'c = 8,000 PSI", '', 'REINF', '', '', '(16) #7'),
  row('', 'LEVEL 34', 'SPLICE', '', '', '1\'-11"'),
  row('', '', 'SIZE', '24"x48"', '24"x48"', ''),
  row('', '', 'REINF', '(18) #8', '(18) #8', ''),
  row('', '', 'SPLICE', '2\'-3"', '2\'-3"', ''),
  row('', 'FDN', 'COL DWL', '(18) #8', '(18) #8', ''),
]

describe('readColumnSchedule', () => {
  it('retains exact size-cell source only when requested for inspection navigation', () => {
    const regular = readColumnSchedule(ROWS)!,
      withSource = readColumnSchedule(ROWS, true)!
    expect(regular.marks[0].segments[0]).not.toHaveProperty('sourceCell')
    expect(withSource.marks[0].segments[0].sourceCell).toEqual({ row: 10, column: 3 })
  })

  it('reads sizes per mark between level names, a blank continuing the size below', () => {
    const schedule = readColumnSchedule(ROWS)!
    expect(schedule).toMatchObject({
      headerRow: 0,
      levelColumn: 1,
      attributeColumn: 2,
      levels: ['LEVEL 47', 'LEVEL 46', 'LEVEL 39', 'LEVEL 34', 'FDN'],
    })
    const segments = Object.fromEntries(
      schedule.marks.map((m) => [m.mark, m.segments.map((s) => `${s.from}→${s.to} ${s.size}`)]),
    )
    expect(segments).toEqual({
      // 24×48 up to 34, a blank band (34-39) continues it, 21×48 at 39-46, 18×48 at 46-47.
      C1: ['FDN→LEVEL 39 24"x48"', 'LEVEL 39→LEVEL 46 21"x48"', 'LEVEL 46→LEVEL 47 18"x48"'],
      // 18×48 from 39 on, the blank band above continuing it to the top.
      C2: ['FDN→LEVEL 39 24"x48"', 'LEVEL 39→LEVEL 47 18"x48"'],
      // Nothing below: starts where its size is written.
      C3: ['LEVEL 34→LEVEL 47 24"x36"'],
    })
    expect(schedule.marks[0].segments[0]).toMatchObject({ widthMm: 609.6, depthMm: 1219.2 })
  })

  it('reads the bars of each segment, a blank continuing those below, and splits where they change (IL-68)', () => {
    const bars = (rows: string[][]) =>
      Object.fromEntries(
        readColumnSchedule(rows)!.marks.map((m) => [
          m.mark,
          m.segments.map((s) => `${s.from}→${s.to} ${s.reinf ?? '-'}`),
        ]),
      )
    expect(bars(ROWS)).toEqual({
      C1: ['FDN→LEVEL 39 (18) #8', 'LEVEL 39→LEVEL 46 (16) #8', 'LEVEL 46→LEVEL 47 (16) #8'],
      C2: ['FDN→LEVEL 39 (18) #8', 'LEVEL 39→LEVEL 47 (16) #7'],
      C3: ['LEVEL 34→LEVEL 47 (16) #7'],
    })
    // The same size with lighter bars higher up: two segments.
    expect(
      bars([
        ['LEVEL', 'ATTR', 'C1', 'C2'],
        ['ROOF', 'SIZE', '', ''],
        ['', 'REINF', '(8) #7', ''],
        ['LEVEL 9', 'SIZE', '24"x24"', '18"x18"'],
        ['', 'REINF', '(12) #9', '(4) #8'],
        ['LEVEL 1', '', '', ''],
      ]),
    ).toEqual({
      C1: ['LEVEL 1→LEVEL 9 (12) #9', 'LEVEL 9→ROOF (8) #7'],
      C2: ['LEVEL 1→ROOF (4) #8'],
    })
  })

  it('reads a schedule without an attribute column, one size row per band', () => {
    const schedule = readColumnSchedule([
      ['LEVEL', 'C1', 'C2'],
      ['ROOF', '', ''],
      ['', '600x600', '24" DIA'],
      ['LEVEL 9', '', ''],
      ['', '700x700', ''],
      ['LEVEL 1', '', ''],
    ])!
    expect(schedule.attributeColumn).toBeNull()
    expect(schedule.marks).toEqual([
      {
        mark: 'C1',
        segments: [
          { from: 'LEVEL 1', to: 'LEVEL 9', size: '700x700', widthMm: 700, depthMm: 700 },
          { from: 'LEVEL 9', to: 'ROOF', size: '600x600', widthMm: 600, depthMm: 600 },
        ],
      },
      {
        mark: 'C2',
        segments: [
          {
            from: 'LEVEL 9',
            to: 'ROOF',
            size: '24" DIA',
            widthMm: 609.6,
            depthMm: 609.6,
            diameterMm: 609.6,
          },
        ],
      },
    ])
  })

  it('is null for a table without marks or levels', () => {
    expect(
      readColumnSchedule([
        ['MARK', 'REINFORCING'],
        ['V1', '#6 @ 12"'],
      ]),
    ).toBeNull()
    expect(
      readColumnSchedule([
        ['C1', 'C2'],
        ['18"x48"', ''],
      ]),
    ).toBeNull()
  })

  it('parses sizes as written', () => {
    expect(parseColumnSize('24"x48"')).toEqual({ widthMm: 609.6, depthMm: 1219.2 })
    expect(parseColumnSize('24 x 36')).toEqual({ widthMm: 609.6, depthMm: 914.4 })
    expect(parseColumnSize('450x600')).toEqual({ widthMm: 450, depthMm: 600 })
    expect(parseColumnSize('(16) #8')).toBeNull()
  })
})
