import { describe, expect, it } from 'vitest'
import { matchSheets, parseReference, referenceAt } from './references'
import { textRun } from './test-fixtures'
import type { SheetRead } from './title-block'

/*
 * Callouts and section marks: the forms a reference is written in, matching a sheet with or without
 * its discipline, and the mark at a point (a bubble's detail over sheet number).
 */

const sheet = (number: number, text: string): SheetRead => ({
  pageId: `p${number}`,
  number,
  sheetNumber: { text, boxMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 } },
  title: null,
  scale: null,
  confidence: 'high',
  titleBlockMm: null,
})

describe('resolve_reference reader', () => {
  it('parses the usual forms', () => {
    expect(parseReference('1/A3.50')).toEqual({ detail: '1', sheet: 'A3.50' })
    expect(parseReference('SEE 1/2.09')).toEqual({ detail: '1', sheet: '2.09' })
    expect(parseReference('3 / S4.01')).toEqual({ detail: '3', sheet: 'S4.01' })
    expect(parseReference('DETAIL 3 ON S4.01')).toEqual({ detail: '3', sheet: 'S4.01' })
    expect(parseReference('16 S3.11')).toEqual({ detail: '16', sheet: 'S3.11' })
    expect(parseReference('SEE SHEET A 223')).toEqual({ detail: null, sheet: 'A 223' })
    expect(parseReference('1/A 402')).toEqual({ detail: '1', sheet: 'A 402' })
    expect(parseReference('SEE S2.B8 FOR SHEET NOTES.')).toEqual({ detail: null, sheet: 'S2.B8' })
    expect(parseReference('see sheet 2.09')).toEqual({ detail: null, sheet: '2.09' })
  })

  it('does not read fractions, dimensions or words as references', () => {
    expect(parseReference('1/4"')).toBeNull()
    expect(parseReference('1/2')).toBeNull()
    expect(parseReference('3.5')).toBeNull()
    expect(parseReference('5\' - 0"')).toBeNull()
    expect(parseReference('TYPICAL')).toBeNull()
  })

  it('matches sheets exactly, else by their number without the discipline', () => {
    const sheets = [sheet(1, 'S2.09'), sheet(2, 'A2.09'), sheet(3, 'S4.01'), sheet(4, 'A-301')]
    expect(matchSheets('s4.01', sheets).map((item) => item.number)).toEqual([3])
    expect(matchSheets('A301', sheets).map((item) => item.number)).toEqual([4])
    expect(matchSheets('2.09', sheets).map((item) => item.number)).toEqual([1, 2])
    expect(matchSheets('4.02', sheets)).toEqual([])
  })

  it('reads a bubble at a point: the detail number over the sheet number', () => {
    const runs = [
      textRun('16', 349, 144, 3.4),
      textRun('S3.11', 347, 140, 3.4),
      textRun('H12', 360, 141, 3.4),
      textRun('SEE S3.07', 74, 145, 4.6),
    ]
    const known = (name: string) => ['S3.11', 'S3.07'].includes(name)
    expect(referenceAt(runs, { x: 350, y: 142 }, 10, known)).toMatchObject({
      reference: { detail: '16', sheet: 'S3.11' },
      text: '16/S3.11',
    })
    expect(referenceAt(runs, { x: 80, y: 146 }, 10, known)?.reference).toEqual({
      detail: null,
      sheet: 'S3.07',
    })
    // "H12" reads like a sheet number, but no sheet has it.
    expect(referenceAt(runs, { x: 363, y: 142 }, 2, known)?.reference.sheet).not.toBe('H12')
    expect(referenceAt(runs, { x: 600, y: 600 }, 10, known)).toBeNull()
  })
})
