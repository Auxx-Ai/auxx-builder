import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import type { DrawingTable } from '../drawing/table'
import { DrawnPage, run } from '../drawing/test-fixtures'
import { readLegend } from './legend'

const BOX = { minX: 0, minY: 0, maxX: 150, maxY: 100 }

/** A duplex receptacle: a circle with two bars through it. */
const duplex = (page: DrawnPage, x: number, y: number) => {
  page.circle(x, y, 2)
  page.segment(x - 0.7, y - 2.6, x - 0.7, y + 2.6)
  page.segment(x + 0.7, y - 2.6, x + 0.7, y + 2.6)
}

/** A legend in a frame: two columns, a heading, a wrapped description and a line type. */
function legend() {
  const page = new DrawnPage()
  const runs: PdfTextRun[] = []
  // The frame and the heading.
  page.line(
    [
      [0, 0],
      [150, 0],
      [150, 100],
      [0, 100],
    ],
    {},
    true,
  )
  runs.push(run('ELECTRICAL LEGEND', 5, 92, 3))
  // Column 1.
  duplex(page, 10, 80)
  runs.push(run('DUPLEX RECEPTACLE', 16, 79, 2.5))
  page.line(
    [
      [8, 63],
      [12, 63],
      [10, 67],
    ],
    {},
    true,
  )
  runs.push(run('- JUNCTION BOX', 16, 64, 2.5))
  // A hexagon with its tag inside, and a description on two lines.
  const hex: [number, number][] = []
  for (let k = 0; k < 6; k++)
    hex.push([10 + 3 * Math.cos((k * Math.PI) / 3), 50 + 3 * Math.sin((k * Math.PI) / 3)])
  page.line(hex, {}, true)
  runs.push(run('D1', 8.5, 49.2, 1.8))
  runs.push(run('DOOR TAG,', 16, 50.5, 2.5))
  runs.push(run('SEE DOOR SCHEDULE', 16, 46.5, 2.5))
  // A text symbol: a mark with no letters, then its description.
  runs.push({ ...run('$', 9, 34, 2.5), fontFamily: 'Symbol' })
  runs.push({ ...run('SINGLE POLE SWITCH', 16, 34, 2.5), fontFamily: 'sans-serif' })
  // A line type: dashes in a row, not a symbol.
  for (let x = 5; x < 15; x += 2) page.segment(x, 20, x + 1, 20)
  runs.push(run('EXISTING CONDUIT', 16, 19.2, 2.5))
  // Column 2.
  page.line(
    [
      [78, 78.5],
      [81, 78.5],
      [81, 81.5],
      [78, 81.5],
    ],
    {},
    true,
  )
  runs.push(run('SMOKE DETECTOR', 86, 79, 2.5))
  return { linework: page.linework(), runs }
}

describe('readLegend', () => {
  it('reads each symbol with the text to its right, in reading order', () => {
    const { linework, runs } = legend()
    const reading = readLegend({ linework, runs, boxMm: BOX, documentId: 'd', pageIndex: 0 })
    expect(reading.source).toBe('rows')
    expect(reading.rows.map((row) => [row.description, row.kind, row.tag])).toEqual([
      ['DUPLEX RECEPTACLE', 'vector', null],
      ['JUNCTION BOX', 'vector', null],
      ['DOOR TAG, SEE DOOR SCHEDULE', 'vector', 'D1'],
      ['SINGLE POLE SWITCH', 'text', null],
      ['SMOKE DETECTOR', 'vector', null],
    ])
  })

  it('makes one template per symbol from its box, the bars with the circle', () => {
    const { linework, runs } = legend()
    const [duplexRow, , door, text] = readLegend({
      linework,
      runs,
      boxMm: BOX,
      documentId: 'd',
      pageIndex: 3,
    }).rows
    // 24 pieces of the circle and the two bars.
    expect(duplexRow.template?.segments.length).toBe(26 * 4)
    expect(duplexRow.template?.arcRadii).toEqual([2])
    expect(duplexRow.template?.source).toMatchObject({ documentId: 'd', pageIndex: 3 })
    expect(duplexRow.boxMm.minX).toBeLessThan(8)
    expect(door.template?.tag?.literal).toBe('D1')
    expect(text.template?.kind).toBe('text')
    expect(text.template?.text?.chars).toBe('$')
  })

  it('leaves out what lies outside the box, and reads nothing on a page too dense', () => {
    const { linework, runs } = legend()
    const left = readLegend({
      linework,
      runs,
      boxMm: { minX: 0, minY: 0, maxX: 60, maxY: 100 },
      documentId: null,
      pageIndex: 0,
    })
    expect(left.rows.map((row) => row.description)).not.toContain('SMOKE DETECTOR')
    const dense = readLegend({
      linework: { ...linework, tooDense: true },
      runs,
      boxMm: BOX,
      documentId: null,
      pageIndex: 0,
    })
    expect(dense.tooDense).toBe(true)
    expect(dense.rows.map((row) => row.kind)).toEqual(['text'])
  })

  it('reads the rows of the tables pass where it found a table, its rules left out', () => {
    const page = new DrawnPage()
    const runs: PdfTextRun[] = []
    // A ruled table: columns at x = 0, 20, 100; rows every 10 mm from y = 60 down to 20.
    for (const y of [60, 50, 40, 30, 20]) page.segment(0, y, 100, y)
    for (const x of [0, 20, 100]) page.segment(x, 20, x, 60)
    runs.push(run('SYMBOL', 2, 54, 2.5), run('DESCRIPTION', 22, 54, 2.5))
    duplex(page, 10, 45)
    runs.push(run('DUPLEX', 22, 44, 2.5), run('RECEPTACLE', 50, 44, 2.5))
    page.circle(10, 35, 2.5)
    runs.push(run('FLOOR BOX', 22, 34, 2.5))
    // A row with no symbol: nothing to count.
    runs.push(run('NOTE ONLY', 22, 24, 2.5))
    const cell = (row: number, column: number, text: string, x: number, y: number) => ({
      row,
      column,
      text,
      boxMm: run(text, x, y, 2.5).boxMm,
    })
    const table: DrawingTable = {
      title: null,
      boxMm: { minX: 0, minY: 20, maxX: 100, maxY: 60 },
      ruled: true,
      rows: [],
      cells: [
        cell(0, 0, 'SYMBOL', 2, 54),
        cell(0, 1, 'DESCRIPTION', 22, 54),
        cell(1, 1, 'DUPLEX RECEPTACLE', 22, 44),
        cell(2, 1, 'FLOOR BOX', 22, 34),
        cell(3, 1, 'NOTE ONLY', 22, 24),
      ],
      confidence: 'high',
    }
    const reading = readLegend({
      linework: page.linework(),
      runs,
      boxMm: { minX: -1, minY: 15, maxX: 101, maxY: 70 },
      table,
      documentId: null,
      pageIndex: 0,
    })
    expect(reading.source).toBe('table')
    expect(reading.rows.map((row) => row.description)).toEqual(['DUPLEX RECEPTACLE', 'FLOOR BOX'])
    expect(reading.skipped).toEqual([])
  })

  it('lists a symbol with no text beside it as skipped', () => {
    const page = new DrawnPage()
    duplex(page, 10, 10)
    const reading = readLegend({
      linework: page.linework(),
      runs: [],
      boxMm: { minX: 0, minY: 0, maxX: 50, maxY: 20 },
      documentId: null,
      pageIndex: 0,
    })
    expect(reading.rows).toEqual([])
    expect(reading.skipped).toEqual([{ boxMm: expect.any(Object), reason: 'no-description' }])
  })

  it('leaves out the view’s title bubble and title when their box is given', () => {
    const page = new DrawnPage()
    page.circle(8, 92, 3)
    const runs = [run('E1', 7, 91, 2), run('LIGHTING LEGEND', 14, 91, 3)]
    duplex(page, 10, 70)
    runs.push(run('DUPLEX RECEPTACLE', 16, 69, 2.5))
    const input = { linework: page.linework(), runs, boxMm: BOX, documentId: null, pageIndex: 0 }
    expect(readLegend(input).rows.map((row) => row.description)).toEqual([
      'LIGHTING LEGEND',
      'DUPLEX RECEPTACLE',
    ])
    const titleBoxMm = { minX: 4, minY: 88, maxX: 45, maxY: 96 }
    expect(
      readLegend({ ...input, excludeMm: [titleBoxMm] }).rows.map((row) => row.description),
    ).toEqual(['DUPLEX RECEPTACLE'])
  })
})
