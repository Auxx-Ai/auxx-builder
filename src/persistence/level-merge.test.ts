/**
 * Merging levels: B8 (older structural set) merged into P8 (architectural set and the later issue)
 * with its names, elevations, status and the classifications naming it, and Unmerge restoring each;
 * suggestions by number, by height, not across overlapping disciplines and not once dismissed; the
 * survivor offered by the newest drawings.
 */
import { describe, expect, it } from 'vitest'
import {
  dismissLevelMerge,
  levelMergeSuggestions,
  mergeProjectLevels,
  newestLevelId,
  savedLevelMergeSuggestions,
  savedNewestLevelId,
  type SuggestionLevel,
  survivingLevelId,
  unmergeProjectLevel,
} from './level-merge'
import { compactProjectLevels, levelOfName, type ProjectLevel } from './project-levels'
import type { ProjectSheet } from './project-register'
import type { SetFinding } from './set-findings'

const NOW = new Date('2026-10-21T12:00:00.000Z')

const levels = (): ProjectLevel[] => [
  {
    id: 'level-b8',
    name: 'LEVEL B8',
    aliases: ['B8'],
    order: 0,
    elevations: [{ discipline: 'structural', elevationMm: -24_100, source: 'table' }],
    status: 'confirmed',
  },
  {
    id: 'level-p8',
    name: 'LEVEL P8',
    order: 1,
    elevations: [{ discipline: 'architectural', elevationMm: -24_000, source: 'section' }],
    status: 'proposed',
  },
  { id: 'level-1', name: 'LEVEL 1', order: 2, status: 'confirmed' },
]

const levelFinding = (id: string, value: string, viewId: string): SetFinding =>
  ({
    id,
    kind: 'classification',
    field: 'level',
    value,
    entry: { documentId: 'pdf-s', pageId: 'p1', entryId: `view:${viewId}` },
    source: 'user',
    confirmed: true,
    createdAt: '2026-10-01T00:00:00.000Z',
  }) as unknown as SetFinding

const findings = () => [
  levelFinding('f-1', 'level-b8', 's1'),
  levelFinding('f-2', 'level-p8', 'a1'),
  levelFinding('f-3', 'B8', 's2'),
]

describe('merge and unmerge (LM1, LM2)', () => {
  it('merges B8 into P8: names, elevations, status and the views naming it, then unmerges', () => {
    const project = {
      levels: levels(),
      findings: findings(),
      dismissedLevelMerges: [['level-1', 'level-b8']],
    }
    const change = mergeProjectLevels(project, {
      into: 'level-p8',
      levels: ['level-b8'],
      now: NOW,
    })
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change).toMatchObject({ into: 'LEVEL P8', levelNames: ['LEVEL B8'], moved: 1 })
    expect(change.conflicts).toEqual([])
    expect(change.levels).toHaveLength(2)
    const p8 = change.levels.find((level) => level.id === 'level-p8')!
    expect(p8).toMatchObject({
      name: 'LEVEL P8',
      aliases: ['LEVEL B8', 'B8'],
      status: 'confirmed',
      elevations: [
        { discipline: 'architectural', elevationMm: -24_000, source: 'section' },
        { discipline: 'structural', elevationMm: -24_100, source: 'table' },
      ],
    })
    expect(p8.mergedFrom).toEqual([
      {
        id: 'level-b8',
        name: 'LEVEL B8',
        aliases: ['B8'],
        elevations: [{ discipline: 'structural', elevationMm: -24_100, source: 'table' }],
        status: 'confirmed',
        at: NOW.toISOString(),
        below: true,
        added: { aliases: ['LEVEL B8', 'B8'], elevations: ['structural'], confirmed: true },
        moved: { findings: [{ id: 'f-1', value: 'level-b8' }] },
      },
    ])
    // The view naming B8's id names P8's; the one naming "B8" by name reads P8 by its alias.
    expect(change.findings.map((each) => (each as { value: string }).value)).toEqual([
      'level-p8',
      'level-p8',
      'B8',
    ])
    expect(levelOfName(change.levels, 'B8')?.id).toBe('level-p8')
    // A reference kept elsewhere (a board's clip) still reads the survivor.
    expect(levelOfName(change.levels, 'level-b8')?.id).toBe('level-p8')
    expect(survivingLevelId(change.levels, 'level-b8')).toBe('level-p8')
    expect(change.dismissedLevelMerges).toEqual([])

    const back = unmergeProjectLevel(
      { levels: change.levels, findings: change.findings },
      { level: 'P8', from: 'B8' },
    )
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back).toMatchObject({ into: 'LEVEL P8', levelNames: ['LEVEL B8'], moved: 1 })
    expect(back.levels).toEqual(compactProjectLevels(levels()))
    expect(back.findings).toEqual(findings())
    expect(survivingLevelId(back.levels, 'level-b8')).toBe('level-b8')
  })

  it('keeps the survivor’s elevation of a discipline both have, and notes it', () => {
    const list = levels()
    list[1].elevations = [{ discipline: 'structural', elevationMm: -23_500, source: 'user' }]
    const change = mergeProjectLevels(
      { levels: list },
      { into: 'level-p8', levels: ['level-b8'], now: NOW },
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.levels.find((l) => l.id === 'level-p8')?.elevations).toEqual([
      { discipline: 'structural', elevationMm: -23_500, source: 'user' },
    ])
    expect(change.conflicts).toHaveLength(1)
    expect(change.conflicts[0]).toMatch(/LEVEL B8’s structural elevation .* LEVEL P8’s kept/)
  })

  it('saves a proposed survivor at its place and remembers a merged proposal without a status', () => {
    const saved = [levels()[2]]
    const list = [
      { id: 'level-b8', name: 'LEVEL B8', order: 0, saved: false },
      { id: 'level-p8', name: 'LEVEL P8', aliases: ['P8'], order: 1, saved: false },
      { ...saved[0], saved: true },
    ]
    const change = mergeProjectLevels(
      { levels: saved },
      { into: 'level-p8', levels: ['level-b8'], list, now: NOW },
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.levels.map((level) => [level.id, level.order, level.status])).toEqual([
      ['level-p8', 0, 'proposed'],
      ['level-1', 1, 'confirmed'],
    ])
    expect(change.levels[0].mergedFrom).toEqual([
      {
        id: 'level-b8',
        name: 'LEVEL B8',
        at: NOW.toISOString(),
        below: true,
        added: { aliases: ['LEVEL B8'] },
      },
    ])
    const back = unmergeProjectLevel(
      { levels: change.levels },
      { level: 'level-p8', from: 'level-b8' },
    )
    if ('refusal' in back) throw new Error(back.refusal)
    // B8 is a proposal again: it is only no longer an alias.
    expect(back.levels.map((level) => [level.id, level.aliases])).toEqual([
      ['level-p8', ['P8']],
      ['level-1', undefined],
    ])
  })

  it('refuses a merge of one level, an unknown level and an unmerge of no merge', () => {
    const project = { levels: levels() }
    expect(mergeProjectLevels(project, { into: 'level-p8', levels: ['level-p8'] })).toMatchObject({
      refusal: expect.any(String),
    })
    expect(mergeProjectLevels(project, { into: 'level-x', levels: ['level-b8'] })).toMatchObject({
      refusal: expect.any(String),
    })
    expect(unmergeProjectLevel(project, { level: 'P8', from: 'B8' })).toMatchObject({
      refusal: 'LEVEL P8 merged no level.',
    })
  })
})

const suggestion = (
  id: string,
  name: string,
  disciplines: Record<string, number>,
  elevations: SuggestionLevel['elevations'] = [],
): SuggestionLevel => ({ id, name, disciplines, elevations })

describe('merge suggestions (LM3)', () => {
  it('suggests B8 and P8 by their number when their disciplines complement each other', () => {
    const found = levelMergeSuggestions([
      suggestion('b8', 'LEVEL B8', { structural: 3 }),
      suggestion('p8', 'LEVEL P8', { architectural: 2, mechanical: 1 }),
      suggestion('b7', 'LEVEL B7', { structural: 3 }),
    ])
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      reason: 'rank',
      text: 'LEVEL P8 and LEVEL B8 look like the same level',
      detail: 'both level −8; structural at LEVEL B8, architectural, mechanical at LEVEL P8',
    })
  })

  it('suggests two levels at one height, and nearly complementary ones', () => {
    const found = levelMergeSuggestions([
      suggestion('g', 'GROUND', { structural: 5, architectural: 1 }, [
        { discipline: 'structural', elevationMm: -150, source: 'table' },
      ]),
      suggestion('l1', 'LEVEL 1', { architectural: 6, mechanical: 2 }, [
        { discipline: 'architectural', elevationMm: 0, source: 'table' },
      ]),
    ])
    expect(found.map((each) => each.reason)).toEqual(['elevation'])
  })

  it('leaves out overlapping disciplines, other heights and dismissed pairs', () => {
    const b8 = suggestion('b8', 'LEVEL B8', { structural: 3, architectural: 2 })
    const p8 = suggestion('p8', 'LEVEL P8', { architectural: 2 })
    expect(levelMergeSuggestions([b8, p8])).toEqual([])
    const apart = levelMergeSuggestions([
      suggestion('b8', 'LEVEL B8', { structural: 1 }, [
        { discipline: 'architectural', elevationMm: -24_000, source: 'table' },
      ]),
      suggestion('p8', 'LEVEL P8', { architectural: 1 }, [
        { discipline: 'architectural', elevationMm: -21_000, source: 'table' },
      ]),
    ])
    expect(apart).toEqual([])
    const pair = [suggestion('b8', 'B8', { structural: 1 }), suggestion('p8', 'P8', { civil: 1 })]
    expect(levelMergeSuggestions(pair)).toHaveLength(1)
    const dismissed = dismissLevelMerge(undefined, 'p8', 'b8')
    expect(dismissed).toEqual([['b8', 'p8']])
    expect(dismissLevelMerge(dismissed, 'b8', 'p8')).toEqual([['b8', 'p8']])
    expect(levelMergeSuggestions(pair, dismissed)).toEqual([])
  })

  it('reads the saved project: register sheets per discipline, else elevations', () => {
    const sheets: ProjectSheet[] = [
      {
        id: 'sh-s',
        number: 'S-108',
        discipline: 'structural',
        revisions: [{ documentId: 'pdf-s', pageId: 'p1', date: '2025-03-01', issueId: 'issue-1' }],
      },
      {
        id: 'sh-a',
        number: 'A-108',
        discipline: 'architectural',
        revisions: [{ documentId: 'pdf-a', pageId: 'p1', date: '2026-09-01', issueId: 'issue-1' }],
      },
    ]
    const sheetFinding = (id: string, value: string, sheetId: string) =>
      ({
        ...levelFinding(id, value, id),
        sheet: { sheetId },
      }) as SetFinding
    const project = {
      levels: levels(),
      sheets,
      findings: [sheetFinding('f-1', 'level-b8', 'sh-s'), sheetFinding('f-2', 'level-p8', 'sh-a')],
    }
    const found = savedLevelMergeSuggestions(project)
    expect(found.map((each) => each.levels.map((level) => level.id))).toEqual([
      ['level-b8', 'level-p8'],
    ])
    expect(
      savedLevelMergeSuggestions({ ...project, dismissedLevelMerges: [['level-b8', 'level-p8']] }),
    ).toEqual([])
    // P8's sheet is the newer: P8 is offered to stay (LM1).
    expect(savedNewestLevelId(project, ['level-b8', 'level-p8'])).toBe('level-p8')
  })
})

describe('the survivor offered (LM1)', () => {
  it('takes the level of the newest page: a revision date, an issue, then the members’ order', () => {
    const project = {
      members: [{ documentId: 'old' }, { documentId: 'new' }, { documentId: 'issue' }],
      issues: [{ id: 'i-1', name: 'Bulletin 3', date: '2026-10-01', documentIds: ['issue'] }],
      sheets: [
        {
          id: 's',
          number: 'S-108',
          revisions: [{ documentId: 'old', pageId: 'p', issueId: 'i-1' }],
        },
      ],
    }
    const level = (id: string, documentId: string, pageId = 'p') => ({
      id,
      pages: [{ documentId, pageId }],
    })
    // Undated: the later member.
    expect(newestLevelId(project, [level('a', 'old', 'x'), level('b', 'new')])).toBe('b')
    // A revision dated by its issue beats undated pages.
    expect(newestLevelId(project, [level('a', 'new'), level('b', 'old')])).toBe('b')
    // An issue's PDF is dated by the issue.
    expect(newestLevelId(project, [level('a', 'new'), level('b', 'issue', 'q')])).toBe('b')
    // A tie keeps the first.
    expect(newestLevelId(project, [level('a', 'new'), level('b', 'new')])).toBe('a')
    expect(newestLevelId(project, [])).toBeNull()
  })
})

describe('suggestions respect Check revision links (LR11)', () => {
  const at = (
    id: string,
    name: string,
    discipline: string,
    elevationMm: number,
  ): SuggestionLevel => ({
    id,
    name,
    elevations: [
      { discipline: discipline as 'structural', elevationMm, source: 'section' as const },
    ],
    disciplines: { [discipline]: 1 },
  })
  const b8 = at('b8', 'LEVEL B8', 'structural', -24_000)
  const p8 = at('p8', 'LEVEL P8', 'architectural', -24_000)
  const notSame = {
    issueId: 'old',
    name: 'B8',
    otherIssueId: 'new',
    otherName: 'P8',
  }

  it('leaves out a pair marked Not the same level, also a proposal not saved, either way round', () => {
    expect(levelMergeSuggestions([b8, p8])).toHaveLength(1)
    expect(levelMergeSuggestions([b8, p8], [], { levelsNotSame: [notSame] })).toEqual([])
    expect(
      levelMergeSuggestions([p8, b8], [], {
        levelsNotSame: [{ ...notSame, name: 'P8', otherName: 'B8' }],
      }),
    ).toEqual([])
  })

  it('finds a pair marked Not the same by an alias, keeps other pairs', () => {
    const aliased = { ...b8, name: 'BASEMENT 8', aliases: ['B8'] }
    expect(levelMergeSuggestions([aliased, p8], [], { levelsNotSame: [notSame] })).toEqual([])
    expect(
      levelMergeSuggestions([b8, p8], [], {
        levelsNotSame: [{ ...notSame, otherName: 'P9' }],
      }),
    ).toHaveLength(1)
  })

  it('reads a Not the same pair through its issue’s rule', () => {
    const levelShifts = [
      { id: 's', issueId: 'new', fromKey: 'P9', step: -1 as const, down: true as const },
    ]
    // 'new' calls this floor P9 and the project P8: a lower number by rank than the project's, so
    // step −1 (step 1 would read P9 as P10). The mark therefore names the project’s P8.
    const marked = { ...notSame, otherName: 'P9' }
    expect(levelMergeSuggestions([b8, p8], [], { levelShifts, levelsNotSame: [marked] })).toEqual(
      [],
    )
  })

  it('leaves out two numbers a rule’s range lines up, at one height or not', () => {
    const l13 = at('l13', 'LEVEL 13', 'structural', 13_000)
    const l14 = at('l14', 'LEVEL 14', 'architectural', 13_000)
    expect(levelMergeSuggestions([l13, l14])).toHaveLength(1)
    const levelShifts = [{ id: 's', issueId: 'new', fromKey: '14', step: 1 as const }]
    expect(levelMergeSuggestions([l13, l14], [], { levelShifts })).toEqual([])
    const elsewhere = [{ id: 's', issueId: 'new', fromKey: '30', step: 1 as const }]
    expect(levelMergeSuggestions([l13, l14], [], { levelShifts: elsewhere })).toHaveLength(1)
  })

  it('leaves out a level and the name a rule took from it', () => {
    const later = at('later', 'CLUB', 'architectural', 13_000)
    const renamed = at('renamed', 'TERRACE', 'structural', 13_000)
    const levelShifts = [
      {
        id: 's',
        issueId: 'new',
        fromKey: 'X',
        toName: 'TERRACE',
        renames: [{ levelId: 'renamed', name: 'CLUB', to: 'TERRACE' }],
      },
    ]
    expect(levelMergeSuggestions([renamed, later])).toHaveLength(1)
    expect(levelMergeSuggestions([renamed, later], [], { levelShifts })).toEqual([])
  })

  it('takes a number a rule reaches as no reason, but still one height', () => {
    const apartUnknown = (level: SuggestionLevel): SuggestionLevel => ({ ...level, elevations: [] })
    const levelShifts = [
      { id: 's', issueId: 'new', fromKey: 'P8', step: 1 as const, down: true as const },
    ]
    expect(
      levelMergeSuggestions([apartUnknown(b8), apartUnknown(p8)], [], { levelShifts }),
    ).toEqual([])
    expect(levelMergeSuggestions([b8, p8], [], { levelShifts })[0]?.reason).toBe('elevation')
  })

  it('reads the saved project’s decisions, for Auto-setup and the page', () => {
    const project = {
      levels: [
        {
          id: 'b8',
          name: 'LEVEL B8',
          order: 0,
          elevations: b8.elevations as ProjectLevel['elevations'],
          status: 'proposed' as const,
        },
        {
          id: 'p8',
          name: 'LEVEL P8',
          order: 1,
          elevations: p8.elevations as ProjectLevel['elevations'],
          status: 'proposed' as const,
        },
      ],
    }
    expect(savedLevelMergeSuggestions(project)).toHaveLength(1)
    expect(savedLevelMergeSuggestions({ ...project, levelsNotSame: [notSame] })).toEqual([])
  })
})
