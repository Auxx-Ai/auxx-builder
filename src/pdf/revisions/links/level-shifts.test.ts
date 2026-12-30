/**
 * Detection of levels renumbered between issues: rows by height with gaps, runs as one suggestion,
 * the skipped L13 both ways, no elevations, a basement range, and the manual edits.
 */
import { describe, expect, it } from 'vitest'
import { LEVEL_SHIFTS } from '../../../config/pdf-policy'
import { mapLevelName } from '../../../persistence/level-shifts'
import type { ProjectLevel } from '../../../persistence/project-levels'
import type { DocumentIndex } from '../../drawing-index/index-view'
import {
  applySuggestion,
  type IssueLevel,
  issueLevelsOf,
  levelCell,
  levelColumns,
  type LevelRow,
  levelRows,
  levelShiftSuggestions,
  linkLevels,
  markNotSameLevel,
  shiftFromHere,
} from './level-shifts'

const STOREY = 3_500
const issues = [
  { id: '80CD', name: '80CD', date: '2026-03-01' },
  { id: '100CD', name: '100CD', date: '2026-09-01' },
]
/** A level at floor `floor`'s height. */
const at = (name: string, floor: number): IssueLevel => ({
  name,
  elevations: [{ discipline: 'structural', elevationMm: floor * STOREY }],
})
const names = (rows: readonly LevelRow[]) =>
  rows.map((row) => `${row.older?.name ?? '—'}/${row.newer?.name ?? '—'}`)
const project = (changes = {}) => ({ issues, ...changes })

const level13 = {
  '80CD': [at('LEVEL 12', 12), at('LEVEL 13', 13), at('LEVEL 14', 14)],
  '100CD': [at('LEVEL 12', 12), at('LEVEL 14', 13), at('LEVEL 15', 14)],
}

describe('levelRows', () => {
  it('lines levels up by height, not by name, and says what differs (RL10)', () => {
    const rows = levelRows(project(), '100CD', '80CD', level13)
    expect(names(rows)).toEqual(['LEVEL 12/LEVEL 12', 'LEVEL 13/LEVEL 14', 'LEVEL 14/LEVEL 15'])
    expect(rows.map((row) => row.by)).toEqual(['height', 'height', 'height'])
    expect(rows.map((row) => row.step)).toEqual([null, 1, 1])
    expect(rows[0].problem).toBeNull()
    expect(rows[1].problem).toBe('L14 in 100CD is at L13’s height in 80CD')
  })

  it('leaves gaps where one issue has no level at that height, never against the elevations', () => {
    const rows = levelRows(project(), '100CD', '80CD', {
      '80CD': [at('LEVEL 1', 1), at('LEVEL 2', 2), at('LEVEL 3', 3)],
      '100CD': [at('LEVEL 1', 1), at('LEVEL 3', 3), at('LEVEL 4', 7)],
    })
    expect(names(rows)).toEqual(['LEVEL 1/LEVEL 1', 'LEVEL 2/—', 'LEVEL 3/LEVEL 3', '—/LEVEL 4'])
    expect(rows[1].newer).toBeNull()
  })

  it('takes elevations within the tolerance as one height, and no further', () => {
    const near = LEVEL_SHIFTS.elevationToleranceMm
    const of = (mm: number) => ({
      '80CD': [{ name: 'LEVEL 1', elevations: [{ discipline: null, elevationMm: 0 }] }],
      '100CD': [{ name: 'LEVEL 2', elevations: [{ discipline: null, elevationMm: mm }] }],
    })
    expect(names(levelRows(project(), '100CD', '80CD', of(near)))).toEqual(['LEVEL 1/LEVEL 2'])
    expect(levelRows(project(), '100CD', '80CD', of(near + 1))).toHaveLength(2)
  })

  it('compares one discipline’s elevations before any other’s', () => {
    const rows = levelRows(project(), '100CD', '80CD', {
      '80CD': [
        {
          name: 'LEVEL 2',
          elevations: [
            { discipline: 'structural', elevationMm: 3000 },
            { discipline: 'architectural', elevationMm: 3100 },
          ],
        },
      ],
      '100CD': [
        { name: 'LEVEL 2', elevations: [{ discipline: 'architectural', elevationMm: 3120 }] },
      ],
    })
    expect(rows).toHaveLength(1)
  })

  it('shows names mapped by a rule already applied as no problem', () => {
    const rows = levelRows(
      project({ levelShifts: [{ id: 's', issueId: '100CD', fromKey: '14', step: 1 }] }),
      '100CD',
      '80CD',
      level13,
    )
    expect(rows.map((row) => row.problem)).toEqual([null, null, null])
    expect(rows[1].newer).toMatchObject({ name: 'LEVEL 14', mappedName: 'LEVEL 13' })
  })

  it('keeps apart what the person split (RL13)', () => {
    const edit = markNotSameLevel(
      {},
      { issueId: '100CD', name: 'LEVEL 14', otherIssueId: '80CD', otherName: 'LEVEL 13' },
    )
    if ('refusal' in edit) throw new Error(edit.refusal)
    const rows = levelRows(project(edit), '100CD', '80CD', level13)
    expect(names(rows)).toContain('LEVEL 13/—')
    expect(names(rows)).toContain('—/LEVEL 14')
    expect(markNotSameLevel(edit, edit.levelsNotSame[0])).toEqual(edit)
  })
})

describe('levelShiftSuggestions', () => {
  it('offers the skipped L13 as one rule, in words (RL11)', () => {
    const [suggestion, ...rest] = levelShiftSuggestions(project(), '100CD', '80CD', level13)
    expect(rest).toEqual([])
    expect(suggestion).toMatchObject({
      shift: { issueId: '100CD', fromKey: '14', step: 1 },
      renames: true,
      words: 'From L13 up, 100CD names each level one higher.',
      needsConfirm: false,
    })
    expect(suggestion.rowKeys).toHaveLength(2)
    expect(mapLevelName([{ ...suggestion.shift, id: 's' }], '100CD', 'LEVEL 15')).toBe('LEVEL 14')
  })

  it('goes the other way round: an earlier set that skipped, a later one that does not', () => {
    const [suggestion] = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': [at('LEVEL 12', 12), at('LEVEL 14', 13), at('LEVEL 15', 14)],
      '100CD': [at('LEVEL 12', 12), at('LEVEL 13', 13), at('LEVEL 14', 14)],
    })
    expect(suggestion).toMatchObject({
      shift: { issueId: '100CD', fromKey: '13', step: -1 },
      words: 'From L14 up, 100CD names each level one lower.',
    })
    const shift = { ...suggestion.shift, id: 's' }
    expect(mapLevelName([shift], '100CD', 'LEVEL 13')).toBe('LEVEL 14')
    expect(mapLevelName([shift], '100CD', 'LEVEL 12')).toBe('LEVEL 12')
  })

  it('offers nothing when the names agree, or once the rule is applied', () => {
    const same = { '80CD': [at('LEVEL 1', 1)], '100CD': [at('LEVEL 1', 1)] }
    expect(levelShiftSuggestions(project(), '100CD', '80CD', same)).toEqual([])
    const levelShifts = [{ id: 's', issueId: '100CD', fromKey: '14', step: 1 as const }]
    expect(levelShiftSuggestions(project({ levelShifts }), '100CD', '80CD', level13)).toEqual([])
  })

  it('a later issue numbered like a shifted one gets the same rule', () => {
    const levelShifts = [{ id: 's', issueId: '100CD', fromKey: '14', step: 1 as const }]
    const [suggestion] = levelShiftSuggestions(project({ levelShifts }), '120CD', '100CD', {
      '100CD': level13['100CD'],
      '120CD': level13['100CD'],
    })
    expect(suggestion?.shift).toMatchObject({ issueId: '120CD', fromKey: '14', step: 1 })
  })

  it('ends a run at the rows that agree again, and a gap does not break it', () => {
    const [suggestion] = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': [
        at('LEVEL 2', 2),
        at('LEVEL 3', 3),
        at('LEVEL 4', 4),
        at('LEVEL 5', 5),
        at('LEVEL 7', 7),
      ],
      '100CD': [at('LEVEL 2', 2), at('LEVEL 4', 3), at('LEVEL 6', 5), at('LEVEL 7', 7)],
    })
    expect(suggestion.shift).toEqual({
      issueId: '100CD',
      fromKey: '4',
      step: 1,
      throughKey: '6',
    })
  })

  it('makes one suggestion per run of one step, and none of a step past one', () => {
    const all = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': [
        at('LEVEL 1', 1),
        at('LEVEL 2', 2),
        at('LEVEL 3', 3),
        at('LEVEL 4', 4),
        at('ROOF', 5),
      ],
      '100CD': [
        at('LEVEL 2', 1),
        at('LEVEL 2A', 2),
        at('LEVEL 2B', 3),
        at('LEVEL 3', 4),
        at('TOP', 5),
      ],
    })
    expect(all.map((each) => each.shift.step)).toEqual([1, -1])
    const far = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': [at('LEVEL 1', 1)],
      '100CD': [at('LEVEL 3', 1)],
    })
    expect(far).toEqual([])
    expect(
      levelRows(project(), '100CD', '80CD', {
        '80CD': [at('LEVEL 1', 1)],
        '100CD': [at('LEVEL 3', 1)],
      })[0].problem,
    ).not.toBeNull()
  })

  it('reads a basement range downward from grade (B1 to B3 became B2 to B4)', () => {
    const [suggestion, ...rest] = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': [at('LEVEL B3', -3), at('LEVEL B2', -2), at('LEVEL B1', -1), at('LEVEL 1', 0)],
      '100CD': [at('LEVEL B4', -3), at('LEVEL B3', -2), at('LEVEL B2', -1), at('LEVEL 1', 0)],
    })
    expect(rest).toEqual([])
    expect(suggestion).toMatchObject({
      shift: { issueId: '100CD', fromKey: 'B2', step: -1, down: true },
      words: 'From B1 down, 100CD names each level one lower.',
    })
    const shift = { ...suggestion.shift, id: 's' }
    expect(mapLevelName([shift], '100CD', 'LEVEL B4')).toBe('LEVEL B3')
    expect(mapLevelName([shift], '100CD', 'LEVEL B2')).toBe('LEVEL B1')
    expect(mapLevelName([shift], '100CD', 'LEVEL 1')).toBe('LEVEL 1')
  })

  it('maps the older issue when the newer names are already the project’s', () => {
    const levels: ProjectLevel[] = level13['100CD'].map((each, order) => ({
      id: `id-${order}`,
      name: each.name,
      order,
      status: 'confirmed',
      elevations: [
        {
          discipline: 'structural',
          elevationMm: each.elevations?.[0].elevationMm ?? 0,
          source: 'user',
        },
      ],
    }))
    const [suggestion] = levelShiftSuggestions(project({ levels }), '100CD', '80CD', level13)
    expect(suggestion).toMatchObject({
      shift: { issueId: '80CD', fromKey: '13', step: -1 },
      renames: false,
      words: 'From L14 up, 80CD names each level one lower.',
    })
    const edit = applySuggestion({ levels, issues }, suggestion, { id: 's' })
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(edit.levels.map((each) => each.name)).toEqual(levels.map((each) => each.name))
  })
})

describe('without elevations (RL17)', () => {
  const typical = (name: string): IssueLevel => ({
    name,
    grids: ['1', '2', '3', 'A', 'B'],
    viewTitles: [`${name} FRAMING PLAN`],
  })
  const list = (...numbers: number[]) => numbers.map((n) => typical(`LEVEL ${n}`))

  it('suggests from grids and view titles one floor apart, and asks', () => {
    const [suggestion, ...rest] = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': list(12, 13, 14),
      '100CD': list(12, 14, 15),
    })
    expect(rest).toEqual([])
    expect(suggestion).toMatchObject({
      shift: { issueId: '100CD', fromKey: '14', step: 1 },
      needsConfirm: true,
      words: 'From L13 up, 100CD names each level one higher.',
    })
  })

  it('reads a long tower above the skipped number as one run', () => {
    const from = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => start + i)
    const [suggestion] = levelShiftSuggestions(project(), '100CD', '80CD', {
      '80CD': list(...from(1, 30)),
      '100CD': list(...from(1, 12), ...from(14, 18)),
    })
    expect(suggestion?.shift).toMatchObject({ fromKey: '14', step: 1 })
    expect(suggestion?.rowKeys).toHaveLength(18)
  })

  it('leaves a bulletin of some floors alone, and an added floor', () => {
    expect(
      levelShiftSuggestions(project(), '100CD', '80CD', {
        '80CD': list(12, 13, 14, 15),
        '100CD': list(14, 15),
      }),
    ).toEqual([])
    expect(
      levelShiftSuggestions(project(), '100CD', '80CD', {
        '80CD': list(1, 2, 3),
        '100CD': list(1, 2, 3, 4),
      }),
    ).toEqual([])
  })

  it('a dropped floor stays a gap: equal counts of pairs go to the same names', () => {
    const rows = levelRows(project(), '100CD', '80CD', {
      '80CD': list(10, 11, 12, 13, 14),
      '100CD': list(10, 11, 12, 14),
    })
    expect(names(rows)).toContain('LEVEL 13/—')
    expect(rows.filter((row) => row.problem)).toEqual([])
  })

  it('wants evidence: with no plans to compare, different names are not one floor', () => {
    const bare = (...numbers: number[]) => numbers.map((n) => ({ name: `LEVEL ${n}` }))
    expect(
      levelShiftSuggestions(project(), '100CD', '80CD', {
        '80CD': bare(12, 13, 14),
        '100CD': bare(12, 14, 15),
      }),
    ).toEqual([])
  })

  it('wants more than one row', () => {
    expect(
      levelShiftSuggestions(project(), '100CD', '80CD', {
        '80CD': list(12, 14),
        '100CD': list(12, 13),
      }),
    ).toEqual([])
  })
})

describe('manual edits (RL13)', () => {
  const saved = (): ProjectLevel[] =>
    ['LEVEL 12', 'LEVEL 13', 'LEVEL 14'].map((name, order) => ({
      id: `id-${order}`,
      name,
      order,
      status: 'confirmed',
    }))

  it('shifts this row and every row above', () => {
    const edit = shiftFromHere(
      { levels: saved(), issues },
      { issueId: '100CD', name: 'LEVEL 14', step: 1, direction: 'above' },
      { id: 's' },
    )
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(edit.levelShifts[0]).toMatchObject({ fromKey: '14', step: 1 })
    expect(edit.levelShifts[0].down).toBeUndefined()
    expect(edit.levels.map((each) => each.name)).toEqual(['LEVEL 12', 'LEVEL 14', 'LEVEL 15'])
  })

  it('shifts this row and every row below', () => {
    const edit = shiftFromHere(
      { levels: saved(), issues },
      { issueId: '100CD', name: 'LEVEL 13', step: -1, direction: 'below' },
      { id: 's', rename: false },
    )
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(mapLevelName(edit.levelShifts, '100CD', 'LEVEL 12')).toBe('LEVEL 13')
    expect(mapLevelName(edit.levelShifts, '100CD', 'LEVEL 14')).toBe('LEVEL 14')
  })

  it('refuses a name with no number', () => {
    expect(
      shiftFromHere({ issues }, { issueId: 'x', name: 'ROOF', step: 1, direction: 'above' }),
    ).toEqual({ refusal: 'ROOF has no number to shift.' })
  })

  it('links one level to another row, whatever the elevations read', () => {
    const edit = linkLevels(
      { levels: saved(), issues },
      { issueId: '100CD', name: 'PODIUM', toName: 'LEVEL 13' },
      { id: 'l' },
    )
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(edit.levels[1]).toMatchObject({ name: 'PODIUM', aliases: ['LEVEL 13'] })
    expect(mapLevelName(edit.levelShifts, '100CD', 'PODIUM')).toBe('LEVEL 13')
    const rows = levelRows(project({ levelShifts: edit.levelShifts }), '100CD', '80CD', {
      '80CD': [at('LEVEL 13', 13)],
      '100CD': [at('PODIUM', 9)],
    })
    expect(names(rows)).toEqual(['LEVEL 13/PODIUM'])
    expect(rows[0].problem).toBeNull()
  })
})

describe('issueLevelsOf', () => {
  const box = { minX: 0, minY: 0, maxX: 1, maxY: 1 }
  const index = (documentId: string, pageId: string, level: string, mm: number) =>
    ({
      documentId,
      sheets: [
        {
          entryId: `sheet:${pageId}`,
          pageId,
          sheetNumber: `S-${pageId}`,
          discipline: 'structural',
          views: [
            {
              entryId: 'v',
              id: 'v',
              title: `${level} FRAMING PLAN`,
              kind: 'plan',
              planType: 'framing',
              level,
              boxMm: box,
              grids: { names: ['1', 'A'] },
            },
          ],
        },
      ],
      levels: [
        {
          pageId,
          levels: [{ name: level, elevationMm: mm, source: 'tag', boxMm: box, confidence: 'high' }],
        },
      ],
    }) as unknown as DocumentIndex

  it('gathers what each issue’s pages read, and leaves out pages of no issue', () => {
    const read = issueLevelsOf(
      [
        index('d1', 'p1', 'LEVEL 13', 100),
        index('d2', 'p2', 'LEVEL 14', 100),
        index('d3', 'p3', 'LEVEL 9', 5),
      ],
      [
        { revisions: [{ documentId: 'd1', pageId: 'p1', issueId: '80CD' }] },
        { revisions: [{ documentId: 'd2', pageId: 'p2', issueId: '100CD' }] },
      ],
    )
    expect(Object.keys(read).sort()).toEqual(['100CD', '80CD'])
    expect(read['100CD']).toEqual([
      {
        name: 'LEVEL 14',
        elevations: [{ discipline: 'structural', elevationMm: 100 }],
        sheets: ['S-p2'],
        grids: ['1', 'A'],
        viewTitles: ['LEVEL 14 FRAMING PLAN'],
      },
    ])
    expect(names(levelRows(project(), '100CD', '80CD', read))).toEqual(['LEVEL 13/LEVEL 14'])
  })
})

describe('the table of disciplines', () => {
  const level = (
    name: string,
    elevations: NonNullable<IssueLevel['elevations']>,
  ): LevelRow['newer'] => ({ level: { name, elevations }, name, mappedName: name })
  const row = (older: LevelRow['older'], newer: LevelRow['newer']): LevelRow => ({
    key: 'k',
    older,
    newer,
    by: 'height',
    step: null,
    problem: null,
  })
  const floor = level('L1', [
    { discipline: 'architectural', elevationMm: 3000 },
    { discipline: 'mechanical', elevationMm: 3000 },
    { discipline: 'structural', elevationMm: 2925 },
  ])

  it('has a column for every discipline read, in the list’s order, unknown last', () => {
    const other = level('L2', [
      { discipline: null, elevationMm: 6000 },
      { discipline: 'civil', elevationMm: 6000 },
    ])
    expect(levelColumns([row(floor, null), row(null, other)])).toEqual([
      'architectural',
      'structural',
      'civil',
      'mechanical',
      null,
    ])
  })

  it('marks the height most of the floor does not read', () => {
    const cells = row(null, floor)
    expect(levelCell(cells, 'architectural')).toEqual({
      elevationMm: 3000,
      wasMm: null,
      differs: false,
    })
    expect(levelCell(cells, 'structural')?.differs).toBe(true)
  })

  it('says what the older issue read where it changed, not for a rounding', () => {
    const older = level('L1', [
      { discipline: 'architectural', elevationMm: 2990 },
      { discipline: 'mechanical', elevationMm: 3000.5 },
    ])
    expect(levelCell(row(older, floor), 'architectural')?.wasMm).toBe(2990)
    expect(levelCell(row(older, floor), 'mechanical')?.wasMm).toBeNull()
  })

  it('reads the older issue where only it has the discipline; none is no cell', () => {
    const older = level('L1', [{ discipline: 'civil', elevationMm: 2900 }])
    expect(levelCell(row(older, floor), 'civil')?.elevationMm).toBe(2900)
    expect(levelCell(row(older, floor), 'electrical')).toBeNull()
  })
})
