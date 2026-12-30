import { describe, expect, it } from 'vitest'
import type { PkgPage, TakeoffPackage } from '../../../import/takeoff-package'
import {
  fileStem,
  matchDrawingGroup,
  numberedImage,
  preMatchTakeoffPages,
  sheetNumbers,
  type TakeoffMatchFile,
  takeoffDrawingGroups,
  takeoffMatchesOf,
} from './match'

const page = (
  key: string,
  name: string,
  drawingKey: string | null,
  drawingPageIndex = 0,
): PkgPage => ({
  key,
  name,
  drawingKey,
  drawingPageIndex,
  sizeIn: { width: 42, height: 30 },
  rotation: 0,
  deskew: 0,
  calibration: null,
})

const pdf = (fileId: string, fileName: string, labels: (string | null)[]): TakeoffMatchFile => ({
  fileId,
  fileName,
  pages: labels.map((label) => ({ label, widthMm: 762, heightMm: 1066.8, rotation: 90 })),
})

/** Block 12E's shape: numbered images of one PDF, a multi-page drawing, sheets named A201 … */
function project(): Pick<TakeoffPackage, 'pages' | 'drawings'> {
  return {
    drawings: [
      { key: 'd:1', path: 'X:\\Converted\\Block 12E(1).tif', fileName: 'Block 12E(1).tif' },
      { key: 'd:2', path: 'X:\\Converted\\Block 12E(5).tif', fileName: 'Block 12E(5).tif' },
      { key: 'd:3', path: 'X:\\Stairs - A500-A509.pdf', fileName: 'Stairs - A500-A509.pdf' },
      { key: 'd:4', path: 'X:\\Converted\\Arch(12).tif', fileName: 'Arch(12).tif' },
    ],
    pages: [
      page('p:1', 'FND/L1', 'd:1'),
      page('p:5', 'L5', 'd:2'),
      page('p:s1', 'Stairs (1)', 'd:3', 0),
      page('p:s3', 'Stairs (3)', 'd:3', 2),
      page('p:a', 'A201 - Level 2', 'd:4'),
      page('p:none', 'Page 9', null),
    ],
  }
}

describe('names and sheet numbers', () => {
  it('reads stems, numbered images and sheet numbers', () => {
    expect(fileStem('X:\\Jobs\\Struct.PDF')).toBe('struct')
    expect(numberedImage('Block 12E(3).tif')).toEqual({ base: 'block 12e', number: 3 })
    expect(numberedImage('Block 12E.tif')).toBeNull()
    expect(numberedImage('(3).tif')).toBeNull()
    expect(sheetNumbers('A201 - Level 2 Plan, S-202.1')).toEqual(['A201', 'S202.1'])
    expect(sheetNumbers('FND/L1')).toEqual([])
    expect(sheetNumbers(null)).toEqual([])
  })
})

describe('pre-matching', () => {
  it('matches by file name, numbered image and sheet number, and leaves the rest', () => {
    const files = [
      pdf(
        'f:struct',
        'Block 12E.pdf',
        Array.from({ length: 15 }, () => null),
      ),
      pdf(
        'f:stairs',
        'Stairs - A500-A509.pdf',
        Array.from({ length: 11 }, () => null),
      ),
      pdf('f:arch', 'Mission Bay - Arch.pdf', ['A100', 'A201', 'A202']),
    ]
    const choices = preMatchTakeoffPages(project(), files)
    expect(Object.fromEntries(choices)).toEqual({
      'p:1': { fileId: 'f:struct', pageIndex: 0, reason: 'numbered-image' },
      'p:5': { fileId: 'f:struct', pageIndex: 4, reason: 'numbered-image' },
      'p:s1': { fileId: 'f:stairs', pageIndex: 0, reason: 'file-name' },
      'p:s3': { fileId: 'f:stairs', pageIndex: 2, reason: 'file-name' },
      'p:a': { fileId: 'f:arch', pageIndex: 1, reason: 'sheet-number' },
    })
  })

  it('skips a page past the file and a sheet number two pages carry', () => {
    const files = [
      pdf('f:struct', 'Block 12E.pdf', [null, null]),
      pdf('f:arch', 'Arch.pdf', ['A201', 'A201']),
    ]
    const choices = preMatchTakeoffPages(project(), files)
    expect(choices.get('p:1')?.pageIndex).toBe(0)
    expect(choices.has('p:5')).toBe(false)
    expect(choices.has('p:a')).toBe(false)
  })

  it('takes a page label only when it is a sheet number alone', () => {
    const files = [pdf('f:arch', 'Set.pdf', ['A201 Level 2 Floor Plan Enlarged', '7'])]
    expect(preMatchTakeoffPages(project(), files).has('p:a')).toBe(false)
  })
})

describe('drawing groups and matches', () => {
  it('groups numbered images of one PDF and matches a group by page number', () => {
    const groups = takeoffDrawingGroups(project())
    expect(groups.map((group) => [group.label, group.pages.length])).toEqual([
      ['Block 12E(1…5).tif', 2],
      ['Stairs - A500-A509.pdf', 2],
      ['Arch(12).tif', 1],
    ])
    const struct = pdf('f:struct', 'Struct.pdf', [null, null, null, null, null])
    const matched = matchDrawingGroup(groups[0], struct)
    expect(Object.fromEntries(matched)).toEqual({
      'p:1': { fileId: 'f:struct', pageIndex: 0, reason: 'by-hand' },
      'p:5': { fileId: 'f:struct', pageIndex: 4, reason: 'by-hand' },
    })
    expect(matchDrawingGroup(groups[2], struct).size).toBe(0)
  })

  it('gives the builder each match with its page geometry; blank choices are left out', () => {
    const files = [pdf('f:struct', 'Struct.pdf', [null, null])]
    const matches = takeoffMatchesOf(
      new Map([
        ['p:1', { fileId: 'f:struct', pageIndex: 1, reason: 'by-hand' as const }],
        ['p:5', null],
        ['p:a', { fileId: 'f:gone', pageIndex: 0, reason: 'by-hand' as const }],
      ]),
      files,
    )
    expect(Object.fromEntries(matches)).toEqual({
      'p:1': { fileId: 'f:struct', pageIndex: 1, widthMm: 762, heightMm: 1066.8, rotation: 90 },
    })
  })
})
