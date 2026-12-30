/**
 * Levels renumbered between issues (project schema 42): the rule on names, reading a name by its
 * issue, applying and removing with the project's names and the validators.
 */
import { describe, expect, it } from 'vitest'
import {
  applyLevelShift,
  type LevelShift,
  levelMappingOf,
  levelOfIssueName,
  levelOlderNames,
  levelShiftsErrors,
  levelsNotSameErrors,
  mapLevelName,
  nameAtRank,
  removeLevelShift,
} from './level-shifts'
import {
  createProjectDocument,
  type ProjectDocument,
  projectDocumentErrors,
  readProjectDocument,
  reviseProjectDocument,
} from './project-document'
import { levelOfName, type ProjectLevel, projectLevelsErrors } from './project-levels'

const level = (name: string, order: number, id = `id-${order}`): ProjectLevel => ({
  id,
  name,
  order,
  status: 'confirmed',
})
const tower = (): ProjectLevel[] =>
  ['LEVEL 12', 'LEVEL 13', 'LEVEL 14', 'LEVEL 15'].map((name, at) =>
    level(name, at, `id-${12 + at}`),
  )
const skipped13: LevelShift = { id: 's1', issueId: '100CD', fromKey: '14', step: 1 }
const issues = [
  { id: '80CD', date: '2026-03-01' },
  { id: '100CD', date: '2026-09-01' },
]
const named = (levels: readonly ProjectLevel[]) => levels.map((each) => each.name)

describe('mapLevelName', () => {
  const shifts = [skipped13]

  it('maps the skipped-13 issue onto the project, and only from its first level up', () => {
    expect(mapLevelName(shifts, '100CD', 'LEVEL 12')).toBe('LEVEL 12')
    expect(mapLevelName(shifts, '100CD', 'LEVEL 14')).toBe('LEVEL 13')
    expect(mapLevelName(shifts, '100CD', 'L15')).toBe('L14')
    expect(mapLevelName(shifts, '100CD', 'LEVEL 14M')).toBe('LEVEL 13M')
    expect(mapLevelName(shifts, '100CD', 'ROOF')).toBe('ROOF')
  })

  it('is scoped to one issue', () => {
    expect(mapLevelName(shifts, '80CD', 'LEVEL 14')).toBe('LEVEL 14')
    expect(mapLevelName(shifts, null, 'LEVEL 14')).toBe('LEVEL 14')
    expect(mapLevelName(undefined, '100CD', 'LEVEL 14')).toBe('LEVEL 14')
  })

  it('goes the other way with step −1, and stops at through', () => {
    const down: LevelShift[] = [
      { id: 's', issueId: 'x', fromKey: '13', step: -1, throughKey: '15' },
    ]
    expect(mapLevelName(down, 'x', 'LEVEL 12')).toBe('LEVEL 12')
    expect(mapLevelName(down, 'x', 'LEVEL 13')).toBe('LEVEL 14')
    expect(mapLevelName(down, 'x', 'LEVEL 15')).toBe('LEVEL 16')
    expect(mapLevelName(down, 'x', 'LEVEL 16')).toBe('LEVEL 16')
  })

  it('reads a basement by rank: one higher is a smaller number, and it stays in its family', () => {
    const basement: LevelShift[] = [{ id: 's', issueId: 'x', fromKey: 'B2', step: -1, down: true }]
    expect(mapLevelName(basement, 'x', 'LEVEL B3')).toBe('LEVEL B2')
    expect(mapLevelName(basement, 'x', 'B2')).toBe('B1')
    expect(mapLevelName(basement, 'x', 'B1')).toBe('B1')
    expect(mapLevelName(basement, 'x', 'P3')).toBe('P3')
    expect(mapLevelName(basement, 'x', 'LEVEL 3')).toBe('LEVEL 3')
  })

  it('adds up an issue’s shifts on the name as read, and a link wins', () => {
    const two: LevelShift[] = [
      skipped13,
      { id: 's2', issueId: '100CD', fromKey: '20', step: 1 },
      { id: 's3', issueId: '100CD', fromKey: '30', toName: 'PODIUM' },
    ]
    expect(mapLevelName(two, '100CD', 'LEVEL 19')).toBe('LEVEL 18')
    expect(mapLevelName(two, '100CD', 'LEVEL 21')).toBe('LEVEL 19')
    expect(mapLevelName(two, '100CD', 'LEVEL 30')).toBe('PODIUM')
  })

  it('writes a name in its own words, or plainly where those cannot carry the number', () => {
    expect(nameAtRank('LEVEL 02', 1)).toBe('LEVEL 3')
    expect(nameAtRank('BASEMENT 2', 1)).toBe('BASEMENT 1')
    expect(nameAtRank('21ST FLOOR', -1)).toBe('LEVEL 20')
    expect(nameAtRank('SECOND FLOOR', 1)).toBe('LEVEL 3')
    expect(nameAtRank('B1', 1)).toBeNull()
    expect(nameAtRank('ROOF', 1)).toBeNull()
  })
})

describe('applying a shift', () => {
  const project = () => ({ levels: tower(), issues })
  const applied = () => {
    const edit = applyLevelShift(project(), skipped13, { id: 's1' })
    if ('refusal' in edit) throw new Error(edit.refusal)
    return edit
  }

  it('renames the levels it reaches to the newest names (RL16), valid as saved', () => {
    const { levels } = applied()
    expect(named(levels)).toEqual(['LEVEL 12', 'LEVEL 14', 'LEVEL 15', 'LEVEL 16'])
    expect(levels.map((each) => each.id)).toEqual(['id-12', 'id-13', 'id-14', 'id-15'])
    expect(projectLevelsErrors(levels)).toEqual([])
  })

  it('keeps the older names: as aliases where they name no other level, else on the rule', () => {
    const { levels, levelShifts } = applied()
    const [, thirteen, fourteen] = levels
    expect(thirteen.aliases).toEqual(['LEVEL 13'])
    expect(fourteen.aliases).toBeUndefined()
    expect(levelOlderNames(fourteen, levelShifts)).toEqual(['LEVEL 14'])
    expect(levelOlderNames(thirteen, levelShifts)).toEqual([])
  })

  it('reads each issue’s names as its own floors, nothing merged or duplicated', () => {
    const { levels, levelShifts } = applied()
    const of = (issue: string | null, name: string) =>
      levelOfIssueName(levels, levelShifts, issue, name)?.id
    expect(of('100CD', 'LEVEL 14')).toBe('id-13')
    expect(of('100CD', 'LEVEL 16')).toBe('id-15')
    expect(of('80CD', 'LEVEL 13')).toBe('id-13')
    expect(of('80CD', 'LEVEL 14')).toBe('id-14')
    expect(of('80CD', 'LEVEL 15')).toBe('id-15')
    expect(of('100CD', 'LEVEL 12')).toBe('id-12')
    expect(of('100CD', 'id-14')).toBe('id-14')
    // A number no level had before the rules is nobody's, though one shows that name now.
    expect(of('80CD', 'LEVEL 16')).toBeUndefined()
    // Typed with no issue, a name reads what the project shows.
    expect(levelOfName(levels, 'LEVEL 14')?.id).toBe('id-13')
  })

  it('gives Revision links the same level for both issues’ names (RL14)', () => {
    const { levels, levelShifts } = applied()
    const mapping = levelMappingOf({ levels, levelShifts })
    expect(mapping('100CD', 'LEVEL 14')).toBe(mapping('80CD', 'LEVEL 13'))
    expect(mapping('100CD', 'LEVEL 14')).not.toBe(mapping('80CD', 'LEVEL 14'))
    const unsaved = levelMappingOf({ levelShifts: [skipped13] })
    expect(unsaved('100CD', 'LEVEL 14')).toBe('name:13')
    expect(unsaved('80CD', 'LEVEL 13')).toBe('name:13')
    expect(unsaved('80CD', ' ')).toBeNull()
  })

  it('removing it restores every name and alias, as saved before', () => {
    const start = tower()
    start[1].aliases = ['L13', 'THIRTEENTH FLOOR']
    const edit = applyLevelShift({ levels: start, issues }, skipped13, { id: 's1' })
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(edit.levels[1]).toMatchObject({ name: 'LEVEL 14' })
    expect(edit.levels[2].aliases).toBeUndefined()
    const back = removeLevelShift({ ...edit, issues }, 's1')
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.levels).toEqual(start)
    expect(back.levelShifts).toEqual([])
  })

  it('keeps a name the person changed since, and an alias added since', () => {
    const edit = applied()
    edit.levels[1].name = 'TRANSFER'
    edit.levels[2].aliases = ['PODIUM']
    const back = removeLevelShift({ ...edit, issues }, 's1')
    if ('refusal' in back) throw new Error(back.refusal)
    expect(named(back.levels)).toEqual(['LEVEL 12', 'TRANSFER', 'LEVEL 14', 'LEVEL 15'])
    expect(back.levels[2].aliases).toEqual(['PODIUM'])
  })

  it('saves the proposals it renames, and removing it drops them again', () => {
    const edit = applyLevelShift({ levels: [level('LEVEL 12', 0, 'id-12')], issues }, skipped13, {
      id: 's1',
      proposals: [
        { id: 'level-13', name: 'LEVEL 13' },
        { id: 'level-11', name: 'LEVEL 11' },
      ],
    })
    if ('refusal' in edit) throw new Error(edit.refusal)
    expect(named(edit.levels)).toEqual(['LEVEL 12', 'LEVEL 14'])
    expect(edit.levels[1]).toMatchObject({ id: 'level-13', status: 'proposed' })
    const back = removeLevelShift({ ...edit, issues }, 's1')
    if ('refusal' in back) throw new Error(back.refusal)
    expect(named(back.levels)).toEqual(['LEVEL 12'])
  })

  it('leaves the names alone on an issue that does not name the project', () => {
    const asked = applyLevelShift(project(), skipped13, { id: 's1', rename: false })
    if ('refusal' in asked) throw new Error(asked.refusal)
    expect(named(asked.levels)).toEqual(named(tower()))
    expect(asked.levelShifts[0].renames).toBeUndefined()
    // An older issue than the one that named the project does not rename it either.
    const newer = applied()
    const older = applyLevelShift(
      {
        levels: newer.levels,
        levelShifts: newer.levelShifts,
        issues: [...issues, { id: '50CD', date: '2026-01-01' }],
      },
      { issueId: '50CD', fromKey: '13', step: 1 },
      { id: 's2' },
    )
    if ('refusal' in older) throw new Error(older.refusal)
    expect(named(older.levels)).toEqual(named(newer.levels))
  })

  it('refuses a rule whose names would name two levels', () => {
    const edit = applyLevelShift(
      { levels: tower(), issues },
      { issueId: '100CD', fromKey: '14', step: 1, throughKey: '14' },
      { id: 's1' },
    )
    expect(edit).toEqual({
      refusal: expect.stringContaining('two levels LEVEL 14'),
    })
  })

  it('takes rules off in the order they renamed the same levels', () => {
    const first = applied()
    const second = applyLevelShift(
      { levels: first.levels, levelShifts: first.levelShifts, issues },
      { issueId: '100CD', fromKey: '16', step: 1 },
      { id: 's2' },
    )
    if ('refusal' in second) throw new Error(second.refusal)
    expect(named(second.levels)).toEqual(['LEVEL 12', 'LEVEL 14', 'LEVEL 16', 'LEVEL 17'])
    expect(removeLevelShift({ ...second, issues }, 's1')).toEqual({
      refusal: expect.stringContaining('remove it first'),
    })
    const undone = removeLevelShift({ ...second, issues }, 's2')
    if ('refusal' in undone) throw new Error(undone.refusal)
    expect(named(undone.levels)).toEqual(named(first.levels))
    // The first rule still reads through the second's own name for the same floor.
    expect(levelOfIssueName(second.levels, second.levelShifts, '100CD', 'LEVEL 17')?.id).toBe(
      'id-15',
    )
  })

  it('leaves sheets and their numbers out of it (RL18)', () => {
    const edit = applied()
    expect(Object.keys(edit).sort()).toEqual(['levelShifts', 'levels', 'renamed'])
    const sheets = [{ id: 's', number: 'S2.14', revisions: [] }]
    const project: ProjectDocument = {
      ...createProjectDocument({ documentId: 'p', name: 'P', members: [] }),
      sheets: sheets as never,
      levels: tower(),
    }
    const saved = reviseProjectDocument(project, (draft) => {
      draft.levels = edit.levels
      draft.levelShifts = edit.levelShifts
    })
    expect(saved.sheets).toEqual(sheets)
  })
})

describe('saved rules', () => {
  const project = (changes: Partial<ProjectDocument> = {}): ProjectDocument => ({
    ...createProjectDocument({ documentId: 'p', name: 'P', members: [] }),
    ...changes,
  })

  it('takes a rule, a link and a renamed level', () => {
    expect(
      levelShiftsErrors([
        {
          ...skipped13,
          down: true,
          throughKey: '12',
          renames: [
            { levelId: 'a', name: 'LEVEL 13', aliases: ['L13'], to: 'LEVEL 14', proposal: true },
          ],
        },
        { id: 's2', issueId: 'i', fromKey: 'PODIUM', toName: 'LEVEL 2' },
      ]),
    ).toEqual([])
    // The project has no such issue: the rule is inert, the project readable.
    expect(projectDocumentErrors(project({ levelShifts: [skipped13] }))).toEqual([])
  })

  it('refuses what is not a rule', () => {
    const bad = [
      [],
      'x',
      [{ ...skipped13, extra: 1 }],
      [{ ...skipped13, id: '' }],
      [{ ...skipped13, issueId: undefined }],
      [{ ...skipped13, fromKey: ' ' }],
      [{ ...skipped13, step: 2 }],
      [{ id: 's', issueId: 'i', fromKey: '1' }],
      [{ ...skipped13, toName: 'L1' }],
      [{ id: 's', issueId: 'i', fromKey: '1', toName: 'L1', down: true }],
      [{ ...skipped13, down: false }],
      [skipped13, skipped13],
      [{ ...skipped13, renames: [] }],
      [{ ...skipped13, renames: [{ levelId: 'a', name: 'x' }] }],
    ]
    for (const value of bad)
      expect(levelShiftsErrors(value).length, JSON.stringify(value)).toBeGreaterThan(0)
    expect(projectDocumentErrors(project({ levelShifts: [] })).length).toBeGreaterThan(0)
  })

  it('checks split pairs', () => {
    const pair = { issueId: 'a', name: 'L1', otherIssueId: 'b', otherName: 'L2' }
    expect(levelsNotSameErrors(undefined)).toEqual([])
    expect(levelsNotSameErrors([pair])).toEqual([])
    expect(levelsNotSameErrors([])).toHaveLength(1)
    expect(levelsNotSameErrors([{ ...pair, name: '' }])).toHaveLength(1)
    expect(projectDocumentErrors(project({ levelsNotSame: [pair] }))).toEqual([])
  })

  it('leaves emptied lists out when revised', () => {
    const revised = reviseProjectDocument(
      project({ levelShifts: [skipped13], levelsNotSame: [] as never }),
      (draft) => {
        draft.levelShifts = []
      },
    )
    expect(revised.levelShifts).toBeUndefined()
    expect(revised.levelsNotSame).toBeUndefined()
  })

  it('reads a project holding level shifts as it is', () => {
    const current = project()
    const kept = { ...current, levelShifts: [skipped13] }
    expect(readProjectDocument(kept)).toEqual({ status: 'read', document: kept })
  })
})
