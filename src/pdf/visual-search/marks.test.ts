import { describe, expect, it } from 'vitest'
import { conditionNameFor, countAsGroups, markTotals, markTotalsText, marksBySheet } from './marks'
import { doorTagHit, poseAt } from './tag-fixtures'

const hit = (pageIndex: number, x: number, mark: string | undefined, degrees = 0) =>
  doorTagHit(poseAt(x, 100, degrees), { pageIndex, ...(mark === undefined ? {} : { mark }) })

const HITS = [
  hit(0, 10, 'D10'),
  hit(0, 20, 'D2'),
  hit(0, 30, 'D1', 90),
  hit(1, 10, 'D1'),
  hit(1, 20, ''),
  hit(1, 30, 'D2'),
  hit(1, 40, undefined),
  hit(0, 40, ' D1 '),
]

describe('results by mark (P10)', () => {
  it('totals by mark in natural order, no tag last', () => {
    const totals = markTotals(HITS)
    expect(totals).toEqual([
      { mark: 'D1', count: 3 },
      { mark: 'D2', count: 2 },
      { mark: 'D10', count: 1 },
      { mark: '', count: 2 },
    ])
    expect(markTotalsText(totals)).toBe('D1 3, D2 2, D10 1, No tag 2')
    expect(markTotalsText([])).toBe('')
  })

  it('groups by sheet, then mark', () => {
    expect(marksBySheet(HITS)).toEqual([
      {
        documentId: 'doc',
        pageIndex: 0,
        total: 4,
        marks: [
          { mark: 'D1', count: 2 },
          { mark: 'D2', count: 1 },
          { mark: 'D10', count: 1 },
        ],
      },
      {
        documentId: 'doc',
        pageIndex: 1,
        total: 4,
        marks: [
          { mark: 'D1', count: 1 },
          { mark: 'D2', count: 1 },
          { mark: '', count: 2 },
        ],
      },
    ])
  })
})

describe('Count as by mark (SSR-D8)', () => {
  it('names a condition from the name and the mark', () => {
    expect(conditionNameFor('Door', 'D1')).toBe('Door D1')
    expect(conditionNameFor(' Door ', '')).toBe('Door')
    expect(conditionNameFor('', 'D1')).toBe('D1')
    expect(conditionNameFor('Door D1', 'd1')).toBe('Door D1')
    expect(conditionNameFor('D1', 'D1')).toBe('D1')
    expect(conditionNameFor('Door D1', 'D11')).toBe('Door D1 D11')
  })

  it('makes one condition per mark by default, reusing count conditions of that name', () => {
    const groups = countAsGroups(HITS, {
      baseName: 'Door',
      conditions: [
        { id: 'c-area', name: 'Door D2', kind: 'measure-area' },
        { id: 'c-d1', name: 'door d1', kind: 'measure-count' },
        { id: 'c-door', name: 'Door', kind: 'measure-count' },
      ],
    })
    expect(groups.map((g) => [g.name, g.conditionId, g.marks])).toEqual([
      ['Door D1', 'c-d1', ['D1']],
      ['Door D2', null, ['D2']],
      ['Door D10', null, ['D10']],
      ['Door', 'c-door', ['']],
    ])
    // One count geometry per page; points keep their marks and turn with their poses.
    const d1 = groups[0]
    expect(d1.pages.map((p) => p.pageIndex)).toEqual([0, 1])
    expect(d1.pages[0].geometry).toEqual({
      points: [
        { x: 30, y: 100 },
        { x: 40, y: 100 },
      ],
      rotations: [Math.PI / 2, 0],
      marks: ['D1', 'D1'],
    })
    // Untagged points save without marks or rotations.
    expect(groups[3].pages[0].geometry).toEqual({
      points: [
        { x: 20, y: 100 },
        { x: 40, y: 100 },
      ],
    })
  })

  it('makes one condition with marks when asked', () => {
    const [group, ...rest] = countAsGroups(HITS, { baseName: 'Door', marks: 'with-marks' })
    expect(rest).toEqual([])
    expect(group.name).toBe('Door')
    expect(group.conditionId).toBeNull()
    expect(group.marks).toEqual(['D1', 'D2', 'D10', ''])
    expect(group.pages.map((p) => p.geometry.marks)).toEqual([
      ['D10', 'D2', 'D1', 'D1'],
      ['D1', '', 'D2', ''],
    ])
  })
})
