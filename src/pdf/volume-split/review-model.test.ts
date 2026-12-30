import { describe, expect, it } from 'vitest'
import {
  mergeVolumeSplitRow,
  mergeVolumeSplitRowInto,
  moveVolumeSplitBoundary,
  type VolumeSplitPages,
  type VolumeSplitRow,
  volumeSplitPageText,
  volumeSplitRowsRefusal,
  volumeSplitSheetText,
  volumeSplitSpecs,
} from './review-model'

/* The Split by discipline review's rows. */

const SHEETS = ['G-001', 'G-002', 'M-101', 'M-102', 'A-501', 'M-103', 'E-101', 'E-102']
const pages: VolumeSplitPages = new Map(
  SHEETS.map((sheet, i) => [`p${i + 1}`, { pageNumber: i + 1, sheet }]),
)

const rows = (): VolumeSplitRow[] => [
  {
    id: 'general',
    name: 'Vol 2 – General',
    discipline: 'general',
    pageIds: ['p1', 'p2'],
    notes: [],
  },
  {
    id: 'mechanical',
    name: 'Vol 2 – Mechanical',
    discipline: 'mechanical',
    pageIds: ['p3', 'p4', 'p5', 'p6'],
    notes: ['A-501 on page 5 kept here (1 stray sheet)'],
  },
  {
    id: 'electrical',
    name: 'Vol 2 – Electrical',
    discipline: 'electrical',
    pageIds: ['p7', 'p8'],
    notes: [],
  },
]

const ids = (list: readonly VolumeSplitRow[] | null) =>
  list?.map((row) => [row.id, row.pageIds.join(',')])

describe('volume split review rows', () => {
  it('reads pages, sheets and the files with stray disciplines', () => {
    expect(volumeSplitPageText(['p3', 'p4', 'p6'], pages)).toBe('3–4, 6')
    expect(volumeSplitSheetText(['p3', 'p4', 'p5', 'p6'], pages)).toBe('M-101 – M-103')
    const specs = volumeSplitSpecs(rows(), pages)
    expect(specs[1]).toEqual({
      name: 'Vol 2 – Mechanical',
      discipline: 'mechanical',
      disciplines: ['mechanical', 'architectural'],
      pageIds: ['p3', 'p4', 'p5', 'p6'],
    })
    expect(specs[0]?.disciplines).toBeUndefined()
  })

  it('merges a row into the one above, notes kept', () => {
    const merged = mergeVolumeSplitRow(rows(), 'electrical', pages)
    expect(ids(merged)).toEqual([
      ['general', 'p1,p2'],
      ['mechanical', 'p3,p4,p5,p6,p7,p8'],
    ])
    expect(merged[1]?.notes).toHaveLength(1)
    expect(ids(mergeVolumeSplitRow(rows(), 'general', pages))).toEqual(ids(rows()))
  })

  it('moves a boundary by one sheet, never emptying a row', () => {
    expect(ids(moveVolumeSplitBoundary(rows(), 'mechanical', -1, pages))).toEqual([
      ['general', 'p1'],
      ['mechanical', 'p2,p3,p4,p5,p6'],
      ['electrical', 'p7,p8'],
    ])
    expect(ids(moveVolumeSplitBoundary(rows(), 'electrical', 1, pages))).toEqual([
      ['general', 'p1,p2'],
      ['mechanical', 'p3,p4,p5,p6,p7'],
      ['electrical', 'p8'],
    ])
    expect(moveVolumeSplitBoundary(rows(), 'general', -1, pages)).toBeNull()
    const once = moveVolumeSplitBoundary(rows(), 'mechanical', -1, pages)!
    expect(moveVolumeSplitBoundary(once, 'mechanical', -1, pages)).toBeNull()
  })

  it('refuses one file, blank or repeated names', () => {
    expect(volumeSplitRowsRefusal(rows())).toBeNull()
    expect(volumeSplitRowsRefusal(rows().slice(0, 1))).toMatch(/nothing to split/)
    expect(volumeSplitRowsRefusal([{ ...rows()[0]!, name: ' ' }, rows()[1]!])).toBe(
      'Every file needs a name.',
    )
    expect(volumeSplitRowsRefusal([rows()[0]!, { ...rows()[1]!, name: 'vol 2 – general' }])).toBe(
      'Two files have the same name.',
    )
  })

  it('merges a row into any other row by id (the agent’s mergeInto)', () => {
    const merged = mergeVolumeSplitRowInto(rows(), 'general', 'electrical', pages)
    expect(ids(merged)).toEqual([
      ['electrical', 'p1,p2,p7,p8'],
      ['mechanical', 'p3,p4,p5,p6'],
    ])
    expect(ids(mergeVolumeSplitRowInto(rows(), 'general', 'nope', pages))).toEqual(ids(rows()))
    expect(ids(mergeVolumeSplitRowInto(rows(), 'general', 'general', pages))).toEqual(ids(rows()))
  })
})
