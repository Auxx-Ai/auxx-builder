/**
 * The project level list: levels proposed from view titles and levels readings, one level for its
 * aliases, the order by name and elevation, elevations per discipline, the framing plans' check
 * (LG4), the saved list kept over a re-index, Confirm all in one change, and views placed by hand.
 */
import { describe, expect, it } from 'vitest'
import { applyLevelShift, removeLevelShift } from '../../persistence/level-shifts'
import {
  levelKey,
  levelOfName,
  levelRank,
  levelUpTo,
  type ProjectLevel,
  projectLevelsErrors,
  projectRejectedLevelsErrors,
  type RejectedLevel,
} from '../../persistence/project-levels'
import { createProjectDocument } from '../../persistence/project-document'
import {
  addFindings,
  type SetFinding,
  type SetSheetToSheetLink,
} from '../../persistence/set-findings'
import { levelReviewChange } from './level-review'
import type { DocumentIndex, IndexedLevelReading, IndexedSheet, IndexedView } from './index-view'
import {
  confirmLevelList,
  confirmLevelRows,
  type LevelListChange,
  levelRowKey,
  levelRowsToConfirm,
  levelsForReview,
  listNewestLevelId,
  listSuggestionLevels,
  mergeLevelRows,
  placeView,
  placeViewAtLevels,
  rejectLevelRows,
  restoreLevelRows,
  readingLevelName,
  readLevelList,
} from './level-list'
import { levelsGrid } from './panel-grid'
import { planTypeOf, setDisciplineOf, viewKindOf, viewLevelOf } from './passes'
import { readViewTags } from './view-tags'
import { levelMergeSuggestions, unmergeProjectLevel } from '../../persistence/level-merge'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { pageFileOf } from './page-file'
import { textRun } from '../drawing/test-fixtures'
import {
  calloutTargets,
  readCalloutCandidates,
  referenceResolves,
  seriesPrefix,
  unresolvedReferences,
} from './callout-resolver'
import { referenceChecks } from './reference-checks'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

function view(id: string, title: string): IndexedView {
  const kind = viewKindOf(title)
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind,
    planType: planTypeOf(title, kind),
    level: viewLevelOf(title),
    scale: '1/8" = 1\'-0"',
    boxMm: box(100, 100, 500, 400),
    confidence: 'high',
  }
}

function sheet(number: string, views: IndexedView[]): IndexedSheet {
  return {
    entryId: `sheet:${number}`,
    pageId: `p-${number}`,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: views[0]?.title ?? number,
    discipline: setDisciplineOf(number),
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views,
  }
}

const reading = (name: string, elevationMm: number, at = 50): IndexedLevelReading => ({
  name,
  elevationMm,
  source: 'tag',
  boxMm: box(at, at, at + 10, at + 5),
  confidence: 'high',
})

function index(
  sheets: IndexedSheet[],
  levels: { sheet: string; readings: IndexedLevelReading[] }[] = [],
): DocumentIndex {
  return {
    documentId: 'pdf-1',
    name: 'Set.pdf',
    pageCount: sheets.length,
    indexedPages: sheets.length,
    state: 'current',
    sheets,
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
    levels: levels.map((each) => ({
      pageId: `p-${each.sheet}`,
      levels: each.readings,
      conflicts: [],
    })),
  }
}

/** A small set: three architectural plans, a section, a foundation and two framing plans. */
const set = () =>
  index(
    [
      sheet('A-101', [view('a1', 'LEVEL 1 FLOOR PLAN')]),
      sheet('A-102', [view('a2', 'SECOND FLOOR PLAN')]),
      sheet('A-103', [view('a3', 'ROOF PLAN')]),
      sheet('A-301', [view('a4', 'BUILDING SECTION')]),
      sheet('S-100', [view('s0', 'FOUNDATION PLAN')]),
      sheet('S-102', [view('s2', 'LEVEL 2 FRAMING PLAN')]),
      sheet('S-103', [view('s3', 'LEVEL 2 FRAMING PLAN - AREA B')]),
      sheet('S-301', [view('s4', 'SECTION')]),
    ],
    [
      {
        sheet: 'A-301',
        readings: [
          reading('B1', -3000),
          reading('LEVEL 1', 0),
          reading('L2', 4000),
          reading('ROOF', 8000),
        ],
      },
      { sheet: 'S-301', readings: [reading('LEVEL 2', 3950), reading('ROOF', 7950)] },
      // S-103's slab tags read the roof's elevation (inside its view box).
      { sheet: 'S-103', readings: [reading('T.O. SLAB', 7950, 200)] },
    ],
  )

describe('level names (LG-2)', () => {
  it('folds the forms of a level onto one key', () => {
    for (const name of ['L2', 'LVL 2', 'LEVEL 2', 'Level 02', 'SECOND FLOOR', '2ND FLR', 'FLOOR 2'])
      expect(levelKey(name), name).toBe('2')
    expect(levelKey('LEVEL B2')).toBe('B2')
    expect(levelKey('BASEMENT 2')).toBe('B2')
    expect(levelKey('LEVEL 2M')).toBe('2M')
    expect(levelKey('T.O. PARAPET')).toBe('TO PARAPET')
    expect(levelKey('  ')).toBeNull()
  })

  it('ranks levels by their names', () => {
    const names = ['ROOF', 'LEVEL 2M', 'B1', 'LEVEL 2', 'FOUNDATION', 'B2', 'LEVEL 1', 'PENTHOUSE']
    expect([...names].sort((a, b) => levelRank(a) - levelRank(b))).toEqual([
      'FOUNDATION',
      'B2',
      'B1',
      'LEVEL 1',
      'LEVEL 2',
      'LEVEL 2M',
      'PENTHOUSE',
      'ROOF',
    ])
  })

  it('finds a level by its id, name or alias', () => {
    const levels = [{ id: 'l2', name: 'LEVEL 2', aliases: ['PODIUM'] }]
    expect(levelOfName(levels, 'l2')?.id).toBe('l2')
    expect(levelOfName(levels, 'SECOND FLOOR')?.id).toBe('l2')
    expect(levelOfName(levels, 'podium')?.id).toBe('l2')
    expect(levelOfName(levels, 'LEVEL 3')).toBeNull()
    expect(readingLevelName('B3 - 8TH STREET')).toBe('LEVEL B3')
    expect(readingLevelName('T.O. SLAB')).toBeNull()
  })
})

describe('the proposed level list (LG-2)', () => {
  it('proposes the levels in order with their aliases and elevations per discipline', () => {
    const list = readLevelList([set()])
    expect(list.levels.map((level) => level.name)).toEqual([
      'LEVEL B1',
      'LEVEL 1',
      'LEVEL 2',
      'ROOF',
    ])
    const two = list.levels[2]
    expect(two).toMatchObject({ id: 'level-2', status: 'proposed', order: 2, aliases: ['L2'] })
    expect(two.elevations).toEqual([
      { discipline: 'architectural', elevationMm: 4000, source: 'section' },
      { discipline: 'structural', elevationMm: 3950, source: 'section' },
    ])
    expect(two.views.map((each) => each.sheetNumber)).toEqual(['A-102', 'S-102', 'S-103'])
    // The foundation plan is the lowest level (LG4); sections are not placed.
    expect(list.levels[0].views.map((each) => each.sheetNumber)).toEqual(['S-100'])
    expect(list.unplaced).toEqual([])
  })

  it('doubts a framing plan whose slab tags read another level, and lists its level first', () => {
    const list = readLevelList([set()])
    expect(list.view('pdf-1', 'view:s3')?.doubt).toMatch(/^slab tags read 26′-1″, ROOF’s elevation/)
    expect(list.view('pdf-1', 'view:s2')?.doubt).toBeNull()
    expect(levelsForReview(list).map((level) => level.name)).toEqual([
      'LEVEL 2',
      'ROOF',
      'LEVEL 1',
      'LEVEL B1',
    ])
    expect(list.levels[2].checks[0]).toMatch(/slab tags point elsewhere on S-103/)
  })

  it('keeps each reading as evidence and checks a section’s tag against a table’s row', () => {
    const table: IndexedLevelReading = {
      ...reading('LEVEL 3', 7468),
      source: 'table',
      text: `LEVEL 3 24' - 6"`,
    }
    const list = readLevelList([
      index(
        [
          sheet('A-001', [view('n', 'GENERAL NOTES')]),
          sheet('A-301', [view('x', 'BUILDING SECTION')]),
        ],
        [
          { sheet: 'A-001', readings: [table] },
          { sheet: 'A-301', readings: [{ ...reading('LEVEL 3', 7620), text: `LEVEL 3 25' - 0"` }] },
        ],
      ),
    ])
    const three = list.levels.find((level) => level.name === 'LEVEL 3')!
    // The table's row is the elevation; the section's tag disagreeing is a check, not dropped.
    expect(three.elevations).toEqual([
      { discipline: 'architectural', elevationMm: 7468, source: 'table' },
    ])
    expect(three.checks).toEqual([`architectural elevations read differ: 24′-6″, 25′-0″`])
    expect(three.evidence).toEqual([
      expect.objectContaining({
        documentId: 'pdf-1',
        pageId: 'p-A-001',
        sheetNumber: 'A-001',
        reader: 'level-table',
        text: `LEVEL 3 24' - 6"`,
        confidence: 'high',
        elevationMm: 7468,
      }),
      expect.objectContaining({ pageId: 'p-A-301', reader: 'level-tag', elevationMm: 7620 }),
    ])
  })

  it('doubts a framing plan whose slab tags read neither its level nor another', () => {
    const list = readLevelList([
      index(
        [
          sheet('S-102', [view('s2', 'LEVEL 2 FRAMING PLAN')]),
          sheet('S-301', [view('s4', 'SECTION')]),
        ],
        [
          {
            sheet: 'S-301',
            readings: [reading('LEVEL 1', 0), reading('LEVEL 2', 3950), reading('ROOF', 7950)],
          },
          { sheet: 'S-102', readings: [reading('T.O. SLAB', 3000, 200)] },
        ],
      ),
    ])
    expect(list.view('pdf-1', 'view:s2')?.doubt).toBe(
      'slab tags read 9′-10 1/8″, not LEVEL 2’s 12′-11 1/2″',
    )
  })

  it('proposes a bare P mark only when a plan view carries that level (RY11)', () => {
    const piles = [reading('P6', 9754), reading('P7', 10973, 80)]
    const without = readLevelList([
      index([sheet('S-001', [view('n', 'PILE SCHEDULE')])], [{ sheet: 'S-001', readings: piles }]),
    ])
    expect(without.levels).toEqual([])
    const withPlan = readLevelList([
      index(
        [
          sheet('S-001', [view('n', 'PILE SCHEDULE')]),
          sheet('S-106', [view('p6', 'LEVEL P6 FRAMING PLAN')]),
        ],
        [{ sheet: 'S-001', readings: piles }],
      ),
    ])
    expect(withPlan.levels.map((level) => [level.name, level.elevations[0]?.elevationMm])).toEqual([
      ['LEVEL P6', 9754],
    ])
  })

  it('gives views the level id with the level list', () => {
    const list = readLevelList([set()])
    const tags = readViewTags([set()], { levels: list.levels })
    expect(tags.view('pdf-1', 'view:a2')?.levelId).toBe('level-2')
    expect(tags.view('pdf-1', 'view:s0')?.levelId).toBe('level-b1')
    expect(readViewTags([set()]).view('pdf-1', 'view:a2')?.levelId).toBeNull()
  })
})

describe('the saved level list and Confirm all (LG-2)', () => {
  it('confirms every level, view level and same-level link in one change', () => {
    const indexes = [set()]
    const list = readLevelList(indexes)
    const link: SetSheetToSheetLink = {
      id: 'link-1',
      kind: 'sheet',
      pdf: { documentId: 'pdf-1', pageId: 'p-S-103', viewId: 'view:s3' },
      to: { documentId: 'pdf-1', pageId: 'p-S-102', viewId: 'view:s2' },
      assetId: 'a',
      toAssetId: 'a',
      transform: [1, 0, 0, 1, 0, 0],
    }
    let n = 0
    const change = confirmLevelList({ sheetLinks: [link] }, list, () => `f-${++n}`)
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.confirmed).toEqual({ levels: 4, views: 6, links: 1 })
    expect(change.levels.map((level) => [level.id, level.order, level.status])).toEqual([
      ['level-b1', 0, 'confirmed'],
      ['level-1', 1, 'confirmed'],
      ['level-2', 2, 'confirmed'],
      ['level-roof', 3, 'confirmed'],
    ])
    expect(change.sheetLinks[0].confirmed).toBe(true)
    const viewFinding = change.findings.find(
      (finding) => finding.kind === 'classification' && finding.entry.entryId === 'view:s0',
    )
    expect(viewFinding).toMatchObject({ field: 'level', value: 'level-b1', confirmed: true })

    // Read again with the saved list: everything is confirmed and Confirm all has nothing to do.
    const again = readLevelList(indexes, { findings: change.findings, levels: change.levels })
    expect(again.levels.every((level) => level.status === 'confirmed')).toBe(true)
    expect(again.levels.flatMap((level) => level.views).every((each) => each.confirmed)).toBe(true)
    const twice = confirmLevelList(
      { findings: change.findings, sheetLinks: change.sheetLinks, levels: change.levels },
      again,
    )
    expect(twice).toMatchObject({ confirmed: { levels: 0, views: 0, links: 0 } })
  })

  it('confirms the selected levels with their views, and views alone by name', () => {
    const indexes = [set()]
    const list = readLevelList(indexes)
    const level1 = list.levels.find((level) => level.id === 'level-1')!
    const roofView = list.levels.find((level) => level.id === 'level-roof')!.views[0]
    const keys = new Set([levelRowKey('level-1'), roofView.key])
    expect(levelRowsToConfirm(list, keys)).toBe(2)
    let n = 0
    const change = confirmLevelRows({}, list, keys, () => `f-${++n}`)
    if ('refusal' in change) throw new Error(change.refusal)
    // LEVEL 1 alone is saved; the roof view is confirmed at ROOF by its name, ROOF still proposed.
    expect(change.levels.map((level) => [level.id, level.order, level.status])).toEqual([
      ['level-1', 0, 'confirmed'],
    ])
    expect(change.confirmed).toEqual({ levels: 1, views: level1.views.length + 1, links: 0 })
    const again = readLevelList(indexes, { findings: change.findings, levels: change.levels })
    expect(again.levels.find((level) => level.id === 'level-1')?.status).toBe('confirmed')
    expect(again.levels.find((level) => level.id === 'level-roof')?.status).toBe('proposed')
    expect(again.view(roofView.documentId, roofView.view.entryId)).toMatchObject({
      levelId: 'level-roof',
      confirmed: true,
    })
    expect(
      again.levels.find((level) => level.id === 'level-2')?.views.some((v) => v.confirmed),
    ).toBe(false)
    expect(levelRowsToConfirm(again, keys)).toBe(0)
  })

  it('rejects a level: no longer proposed, its views at no level, and restores it', () => {
    const indexes = [set()]
    const list = readLevelList(indexes)
    const roof = list.levels.find((level) => level.id === 'level-roof')!
    const roofViews = roof.views.map((each) => each.key)
    // ROOF saved first, with a view placed there by hand, so Reject drops both.
    let n = 0
    const confirmed = confirmLevelRows(
      {},
      list,
      new Set([levelRowKey('level-roof')]),
      () => `f-${++n}`,
    )
    if ('refusal' in confirmed) throw new Error(confirmed.refusal)
    const saved = readLevelList(indexes, { findings: confirmed.findings, levels: confirmed.levels })
    const change = rejectLevelRows(
      { findings: confirmed.findings, levels: confirmed.levels },
      saved,
      new Set([levelRowKey('level-roof')]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.levels).toEqual([])
    expect(change.rejectedLevels).toEqual([{ id: 'level-roof', name: 'ROOF' }])
    expect(change.findings).toEqual([])

    const rejected = readLevelList(indexes, {
      findings: change.findings,
      levels: change.levels,
      rejectedLevels: change.rejectedLevels,
    })
    expect(rejected.levels.map((level) => level.name)).not.toContain('ROOF')
    expect(rejected.rejected).toMatchObject([{ id: 'level-roof', status: 'rejected' }])
    // Its views stay with it, at no level, and are not unplaced (no "plan at no level" check).
    expect(rejected.rejected[0].views.map((each) => each.key)).toEqual(roofViews)
    expect(rejected.rejected[0].views.every((each) => each.levelId === null)).toBe(true)
    expect(rejected.unplaced.map((each) => each.key)).not.toContain(roofViews[0])
    const grid = levelsGrid(rejected, { several: false, expanded: new Set(), selectedKey: null })
    expect(grid.byId.has(levelRowKey('level-roof'))).toBe(false)
    const shown = levelsGrid(rejected, {
      several: false,
      expanded: new Set(),
      selectedKey: null,
      filter: 'rejected',
    })
    expect(shown.rows.map((row) => row.id)).toEqual([levelRowKey('level-roof')])

    const back = restoreLevelRows(
      { rejectedLevels: change.rejectedLevels as RejectedLevel[] },
      new Set([levelRowKey('level-roof')]),
    )
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.rejectedLevels).toEqual([])
    const again = readLevelList(indexes, { rejectedLevels: back.rejectedLevels })
    expect(again.levels.find((level) => level.id === 'level-roof')?.status).toBe('proposed')
    expect(rejectLevelRows({}, again, new Set())).toMatchObject({ refusal: expect.any(String) })
  })

  it('keeps a renamed level, its alias and its order over a re-index', () => {
    const saved: ProjectLevel[] = [
      { id: 'level-1', name: 'LEVEL 1', order: 0, status: 'confirmed' },
      {
        id: 'level-2',
        name: 'PODIUM',
        aliases: ['LEVEL 2'],
        order: 1,
        elevations: [{ discipline: 'structural', elevationMm: 3900, source: 'user' }],
        status: 'confirmed',
      },
    ]
    const list = readLevelList([set()], { levels: saved })
    const podium = list.levels.find((level) => level.id === 'level-2')!
    expect(podium).toMatchObject({ name: 'PODIUM', aliases: ['LEVEL 2'], status: 'confirmed' })
    expect(podium.views.map((each) => each.sheetNumber)).toEqual(['A-102', 'S-102', 'S-103'])
    expect(podium.elevations).toContainEqual({
      discipline: 'structural',
      elevationMm: 3900,
      source: 'user',
    })
    expect(list.levels.map((level) => level.name)).toEqual([
      'LEVEL B1',
      'LEVEL 1',
      'PODIUM',
      'ROOF',
    ])
    expect(list.levels.find((level) => level.name === 'ROOF')?.status).toBe('proposed')
  })

  it('places a view at another level by hand, kept against the entry', () => {
    const list = readLevelList([set()])
    const s3 = list.view('pdf-1', 'view:s3')!
    const roof = list.levels.find((level) => level.name === 'ROOF')!
    const placed = placeView([], s3, roof, () => 'f-1')
    if ('refusal' in placed) throw new Error(placed.refusal)
    expect(placed.findings).toMatchObject([{ field: 'level', value: 'ROOF', source: 'user' }])
    const moved = readLevelList([set()], { findings: placed.findings as SetFinding[] })
    expect(moved.view('pdf-1', 'view:s3')).toMatchObject({ levelId: 'level-roof', confirmed: true })
    expect(moved.view('pdf-1', 'view:s3')?.doubt).toBeNull()
    const back = placeView(placed.findings, s3, null)
    expect(back).toEqual({ findings: [] })
  })
})

describe('the Levels tab (LG-2)', () => {
  it('lists the levels in doubt first, opens into views and places a view by its Level', () => {
    const list = readLevelList([set()])
    const closed = levelsGrid(list, { several: false, expanded: new Set(), selectedKey: null })
    expect(closed.rows.map((row) => row.id)).toEqual([
      'level:level-2',
      'level:level-roof',
      'level:level-1',
      'level:level-b1',
    ])
    expect(closed.rows[0].values).toMatchObject({
      aliases: 'L2',
      elevations: 'A 13′-1 1/2″ · S 12′-11 1/2″',
      views: 'A 1 · S 2',
      status: 'Proposed',
    })
    const open = levelsGrid(list, {
      several: false,
      expanded: new Set(['level:level-2']),
      selectedKey: null,
    })
    const s3 = open.rows.find((row) => row.id === 'pdf-1|view:s3')!
    expect(s3.values).toMatchObject({ views: 'S S-103', check: expect.stringMatching(/ROOF/) })
    expect(open.editable(s3, 'level')).toBe(true)
    expect(open.editable(open.rows[0], 'level')).toBe(false)
    const write = open.write!(open.byId.get(s3.id)!, 'level', 'level-roof')!
    expect(write.label).toBe('Place view at ROOF')
    expect(write.change([])).toMatchObject({ findings: [{ field: 'level', value: 'ROOF' }] })
  })
})

describe('Merge into… (LM1, LM4)', () => {
  /** B8 named by the older structural sheets, P8 by the architectural ones. */
  const basements = () =>
    index([
      sheet('S-108', [view('s8', 'LEVEL B8 FRAMING PLAN')]),
      sheet('A-108', [view('a8', 'LEVEL P8 FLOOR PLAN')]),
      sheet('A-107', [view('a7', 'LEVEL P7 FLOOR PLAN')]),
    ])

  it('suggests B8 and P8, merges the proposals into P8 and unmerges B8', () => {
    const indexes = [basements()]
    const list = readLevelList(indexes)
    expect(list.levels.map((level) => level.id)).toEqual(['level-b8', 'level-p8', 'level-p7'])
    const suggested = levelMergeSuggestions(listSuggestionLevels(list))
    expect(suggested.map((each) => each.levels.map((level) => level.id))).toEqual([
      ['level-b8', 'level-p8'],
    ])
    // One PDF and no dates: a tie, the first chosen is offered (dates decide, `level-merge.test.ts`).
    const project = { members: [{ documentId: 'pdf-1' }] }
    expect(listNewestLevelId(project, list, ['level-b8', 'level-p8'])).toBe('level-b8')
    const change = mergeLevelRows({}, list, { into: 'level-p8', levels: ['level-b8'] })
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.levels).toMatchObject([
      { id: 'level-p8', name: 'LEVEL P8', aliases: ['LEVEL B8'], status: 'proposed' },
    ])
    expect(change.merge).toMatchObject({ into: 'LEVEL P8', levelNames: ['LEVEL B8'] })
    const merged = readLevelList(indexes, { levels: change.levels })
    const p8 = merged.levels.find((level) => level.id === 'level-p8')!
    expect(p8.views.map((each) => each.discipline).sort()).toEqual(['architectural', 'structural'])
    expect(merged.levels.map((level) => level.id)).toEqual(['level-p8', 'level-p7'])
    expect(p8.mergedFrom?.map((each) => each.id)).toEqual(['level-b8'])

    const back = unmergeProjectLevel({ levels: change.levels }, { level: 'P8', from: 'B8' })
    if ('refusal' in back) throw new Error(back.refusal)
    const again = readLevelList(indexes, { levels: back.levels })
    expect(again.levels.map((level) => level.id)).toEqual(['level-b8', 'level-p8', 'level-p7'])
  })

  it('moves the views confirmed at a saved B8 to P8, and Confirm all keeps the merge', () => {
    const indexes = [basements()]
    let n = 0
    const confirmed = confirmLevelList({}, readLevelList(indexes), () => `f-${++n}`)
    if ('refusal' in confirmed) throw new Error(confirmed.refusal)
    const list = readLevelList(indexes, { findings: confirmed.findings, levels: confirmed.levels })
    const change = mergeLevelRows(
      { findings: confirmed.findings, levels: confirmed.levels },
      list,
      { into: 'level-p8', levels: ['level-b8'] },
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.merge?.moved).toBe(1)
    const merged = readLevelList(indexes, { findings: change.findings, levels: change.levels })
    const s8 = merged.view('pdf-1', 'view:s8')!
    expect(s8).toMatchObject({ levelId: 'level-p8', confirmed: true })
    const again = confirmLevelList({ findings: change.findings, levels: change.levels }, merged)
    if ('refusal' in again) throw new Error(again.refusal)
    expect(again.levels.find((level) => level.id === 'level-p8')?.mergedFrom).toHaveLength(1)
  })
})

describe('levels renumbered between issues (RL12)', () => {
  /** One volume per issue: its sheets and their readings, and the register of their pages. */
  const volume = (documentId: string, floors: [string, number][]): DocumentIndex => {
    const built = index(
      floors.map(([name]) =>
        sheet(`${documentId}-${name}`, [view(`v-${name}`, `${name} FRAMING PLAN`)]),
      ),
      floors.map(([name, mm]) => ({
        sheet: `${documentId}-${name}`,
        readings: [reading(name, mm)],
      })),
    )
    return { ...built, documentId }
  }
  const older = volume('d80', [
    ['LEVEL 12', 12_000],
    ['LEVEL 13', 13_000],
    ['LEVEL 14', 14_000],
  ])
  const newer = volume('d100', [
    ['LEVEL 12', 12_000],
    ['LEVEL 14', 13_000],
    ['LEVEL 15', 14_000],
  ])
  const register = [older, newer].flatMap((each) =>
    (each.sheets ?? []).map((one) => ({
      id: one.pageId,
      number: one.sheetNumber as string,
      revisions: [
        {
          documentId: each.documentId,
          pageId: one.pageId,
          issueId: each.documentId === 'd80' ? '80CD' : '100CD',
        },
      ],
    })),
  )
  const issues = [
    { id: '80CD', date: '2026-03-01' },
    { id: '100CD', date: '2026-09-01' },
  ]
  const shift = { issueId: '100CD', fromKey: '14', step: 1 as const }
  const heights = (level: { elevations: { elevationMm: number }[] }) =>
    level.elevations.map((each) => each.elevationMm)

  it('without a rule the later names are other floors, disagreeing with themselves', () => {
    const list = readLevelList([older, newer], { register })
    expect(list.levels.map((each) => each.name)).toEqual([
      'LEVEL 12',
      'LEVEL 13',
      'LEVEL 14',
      'LEVEL 15',
    ])
    expect(list.levels[2].checks.length).toBeGreaterThan(0)
  })

  it('maps a proposal list: one level per floor, each with both issues’ views', () => {
    const list = readLevelList([older, newer], {
      register,
      levelShifts: [{ ...shift, id: 's' }],
    })
    expect(list.levels.map((each) => each.name)).toEqual(['LEVEL 12', 'LEVEL 13', 'LEVEL 14'])
    expect(list.levels.map((each) => each.checks)).toEqual([[], [], []])
    expect(list.levels.map(heights)).toEqual([[12_000], [13_000], [14_000]])
    expect(list.levels[1].views.map((each) => each.levelText)).toEqual(['LEVEL 13', 'LEVEL 14'])
    expect(list.view('d100', 'view:v-LEVEL 15')?.levelId).toBe(list.levels[2].id)
    // Confirm all saves what the list shows, valid as saved.
    const change = confirmLevelList({}, list)
    if ('refusal' in change) throw new Error(change.refusal)
    expect(projectLevelsErrors(change.levels)).toEqual([])
  })

  it('reads saved levels renamed by the rule, nothing merged or duplicated (RL16)', () => {
    const start: ProjectLevel[] = ['LEVEL 12', 'LEVEL 13', 'LEVEL 14'].map((name, order) => ({
      id: `id-${order}`,
      name,
      order,
      status: 'confirmed',
    }))
    const edit = applyLevelShift({ levels: start, issues }, shift, { id: 's' })
    if ('refusal' in edit) throw new Error(edit.refusal)
    const list = readLevelList([older, newer], {
      register,
      levels: edit.levels,
      levelShifts: edit.levelShifts,
    })
    expect(list.levels.map((each) => each.name)).toEqual(['LEVEL 12', 'LEVEL 14', 'LEVEL 15'])
    expect(list.levels.map((each) => each.id)).toEqual(['id-0', 'id-1', 'id-2'])
    expect(list.levels.map(heights)).toEqual([[12_000], [13_000], [14_000]])
    expect(list.levels.map((each) => each.checks)).toEqual([[], [], []])
    expect(list.view('d100', 'view:v-LEVEL 14')?.levelId).toBe('id-1')
    expect(list.view('d80', 'view:v-LEVEL 14')?.levelId).toBe('id-2')
    expect(list.unplaced).toEqual([])
    // Removed, the names and the pairing are as they were.
    const back = removeLevelShift({ ...edit, issues }, 's')
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.levels).toEqual(start)
  })

  it('leaves another issue’s pages and pages of no issue alone', () => {
    const list = readLevelList([older], {
      levelShifts: [{ ...shift, id: 's' }],
    })
    expect(list.levels.map((each) => each.name)).toEqual(['LEVEL 12', 'LEVEL 13', 'LEVEL 14'])
    const scoped = readLevelList([older, newer], {
      register,
      levelShifts: [{ ...shift, issueId: 'other', id: 's' }],
    })
    expect(scoped.levels.map((each) => each.name)).toEqual([
      'LEVEL 12',
      'LEVEL 13',
      'LEVEL 14',
      'LEVEL 15',
    ])
  })

  it('gives view tags the mapped name and groups a floor across the issues', () => {
    const tags = readViewTags([older, newer], { register, levelShifts: [{ ...shift, id: 's' }] })
    expect(tags.view('d100', 'view:v-LEVEL 14')?.mappedLevel).toBe('LEVEL 13')
    expect(tags.view('d100', 'view:v-LEVEL 14')?.level.value).toBe('LEVEL 14')
    expect(tags.view('d80', 'view:v-LEVEL 14')?.mappedLevel).toBeUndefined()
  })
})

describe('a view’s level list by hand (PLV8, `PLV-2`)', () => {
  const documents = [index([sheet('S-120', [view('v1', 'LEVEL 10-13 FRAMING PLAN')])])]
  const saved = (number: number, order: number): ProjectLevel => ({
    id: `level-${number}`,
    name: `LEVEL ${number}`,
    order,
    status: 'confirmed',
  })
  const levels = [saved(10, 0), saved(11, 1), saved(12, 2), saved(13, 3)]
  const typicalOf = (list: ReturnType<typeof readLevelList>) => list.view('pdf-1', 'view:v1')!
  const heldAt = (ids: readonly string[], findings: readonly SetFinding[] = []) => {
    const list = readLevelList(documents, { levels, findings })
    const change = placeViewAtLevels(
      findings,
      typicalOf(list),
      list.levels.filter((level) => ids.includes(level.id)),
      () => 'f1',
    )
    if ('refusal' in change) throw new Error(change.refusal)
    return change.findings
  }

  it('corrects a typical plan’s range for this view, leaving the title’s reading until then', () => {
    expect(typicalOf(readLevelList(documents, { levels })).levelIds).toEqual([
      'level-10',
      'level-11',
      'level-12',
      'level-13',
    ])
    const findings = heldAt(['level-13', 'level-10', 'level-11'])
    expect(findings[0]).toMatchObject({
      field: 'level',
      value: 'level-10',
      levels: ['level-10', 'level-11', 'level-13'],
    })
    const list = readLevelList(documents, { levels, findings })
    const typical = typicalOf(list)
    expect(typical).toMatchObject({
      levelId: 'level-10',
      levelIds: ['level-10', 'level-11', 'level-13'],
      confirmed: true,
    })
    expect(list.levels.find((level) => level.id === 'level-12')?.views).toEqual([])
    expect(list.levels.find((level) => level.id === 'level-13')?.views).toHaveLength(1)
  })

  it('holds one level of a range, which a plain classification at its lowest would not', () => {
    const findings = heldAt(['level-10'])
    expect(typicalOf(readLevelList(documents, { levels, findings })).levelIds).toEqual(['level-10'])
    const plain = placeView(
      findings,
      typicalOf(readLevelList(documents, { levels, findings })),
      levels[2] as never,
    )
    if ('refusal' in plain) throw new Error(plain.refusal)
    expect((plain.findings[0] as { levels?: string[] }).levels).toBeUndefined()
  })

  it('stops proposing a level taken off the view, and keeps the proposals it holds', () => {
    const list = readLevelList(documents)
    expect(list.levels.map((level) => level.name)).toEqual([
      'LEVEL 10',
      'LEVEL 11',
      'LEVEL 12',
      'LEVEL 13',
    ])
    const change = placeViewAtLevels(
      [],
      typicalOf(list),
      list.levels.filter((level) => level.name !== 'LEVEL 10' && level.name !== 'LEVEL 12'),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    const next = readLevelList(documents, { findings: change.findings })
    expect(next.levels.map((level) => level.name)).toEqual(['LEVEL 11', 'LEVEL 13'])
    expect(typicalOf(next).levelIds).toEqual(next.levels.map((level) => level.id))
  })

  it('refuses an empty list', () => {
    const list = readLevelList(documents, { levels })
    expect(placeViewAtLevels([], typicalOf(list), [])).toHaveProperty('refusal')
  })

  it('survives Confirm, and Confirm keeps a level’s role and values', () => {
    const findings = heldAt(['level-10', 'level-12'])
    const valued = levels.map((level) =>
      level.id === 'level-10' ? { ...level, deductAboveMm: 200, upToLevelId: 'level-12' } : level,
    )
    const reference = { ...valued[1], role: 'reference' as const }
    const project = { levels: [valued[0], reference, valued[2], valued[3]], findings }
    const change = confirmLevelList(project, readLevelList(documents, project))
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.findings[0]).toMatchObject({ levels: ['level-10', 'level-12'] })
    expect(change.levels[0]).toMatchObject({ deductAboveMm: 200, upToLevelId: 'level-12' })
    expect(change.levels[1]).toMatchObject({ role: 'reference' })
  })

  it('drops a rejected level from the list, even its lowest, and Restore brings it back', () => {
    const findings = heldAt(['level-10', 'level-11', 'level-13'])
    const list = readLevelList(documents, { levels, findings })
    const rejected = rejectLevelRows({ levels, findings }, list, new Set([levelRowKey('level-10')]))
    if ('refusal' in rejected) throw new Error(rejected.refusal)
    expect(rejected.findings[0]).toMatchObject({ levels: ['level-10', 'level-11', 'level-13'] })
    const without = readLevelList(documents, {
      levels: rejected.levels,
      rejectedLevels: rejected.rejectedLevels,
      findings: rejected.findings,
    })
    expect(typicalOf(without)).toMatchObject({
      levelId: 'level-11',
      levelIds: ['level-11', 'level-13'],
      confirmed: true,
    })
    const back = readLevelList(documents, {
      levels: rejected.levels,
      findings: rejected.findings,
    })
    expect(typicalOf(back).levelIds).toEqual(['level-10', 'level-11', 'level-13'])
  })

  it('reads a merged level as its survivor, once, and Unmerge restores it', () => {
    const findings = heldAt(['level-11', 'level-12'])
    const project = { levels, findings }
    const merged = mergeLevelRows(project, readLevelList(documents, project), {
      into: 'level-11',
      levels: ['level-11', 'level-12'],
    })
    if ('refusal' in merged) throw new Error(merged.refusal)
    const after = { levels: merged.levels, findings: merged.findings }
    expect(typicalOf(readLevelList(documents, after)).levelIds).toEqual(['level-11'])
    const unmerged = unmergeProjectLevel(after, { level: 'level-11', from: 'level-12' })
    if ('refusal' in unmerged) throw new Error(unmerged.refusal)
    expect(
      typicalOf(readLevelList(documents, { levels: unmerged.levels, findings: unmerged.findings }))
        .levelIds,
    ).toEqual(['level-11', 'level-12'])
  })

  it('validates the saved list', () => {
    const ref = { documentId: 'pdf-1', pageId: 'p', entryId: 'e' }
    const finding = (extra: Record<string, unknown>) =>
      ({
        kind: 'classification',
        entry: ref,
        field: 'level',
        value: 'level-1',
        confidence: 1,
        source: 'user',
        confirmed: true,
        ...extra,
      }) as never
    expect(addFindings([], [finding({ levels: ['a', 'b'] })]).errors).toEqual([])
    for (const levels of [[], ['a', 'a'], 'a', [1]])
      expect(addFindings([], [finding({ levels })]).errors).not.toEqual([])
    expect(addFindings([], [finding({ field: 'aspect', levels: ['a'] })]).errors).not.toEqual([])
  })
})

describe('the view-levels action (`PLV-2`)', () => {
  it('works on the project it is given', () => {
    const documents = [index([sheet('S-120', [view('v1', 'LEVEL 10-12 FRAMING PLAN')])])]
    const project = {
      ...createProjectDocument({ name: 'Project' }),
      levels: ['10', '11', '12'].map((number, order) => ({
        id: `level-${number}`,
        name: `LEVEL ${number}`,
        order,
        status: 'confirmed' as const,
      })),
    }
    const change = levelReviewChange(
      { kind: 'view-levels', viewKey: 'pdf-1|view:v1', levelIds: ['level-12', 'level-10'] },
      documents,
      [],
    )
    const next = change(project)
    if ('refusal' in next) throw new Error(next.refusal)
    expect(next.findings?.[0]).toMatchObject({ levels: ['level-10', 'level-12'] })
    expect(
      levelReviewChange(
        { kind: 'view-levels', viewKey: 'pdf-1|view:v1', levelIds: ['gone'] },
        documents,
        [],
      )(project),
    ).toHaveProperty('refusal')
  })
})

describe('a rejected level leaves a typical range (PLV8, finding G)', () => {
  const documents = [index([sheet('S-120', [view('v1', 'LEVELS 10-15 FRAMING PLAN')])])]
  const numbers = [10, 11, 12, 13, 14, 15]
  const saved: ProjectLevel[] = numbers.map((number, order) => ({
    id: `level-${number}`,
    name: `LEVEL ${number}`,
    order,
    status: 'confirmed',
  }))
  const typicalOf = (list: ReturnType<typeof readLevelList>) => list.view('pdf-1', 'view:v1')!
  const ids = (...list: number[]) => list.map((number) => `level-${number}`)
  const rejecting = (number: number) => {
    const list = readLevelList(documents, { levels: saved })
    const change = rejectLevelRows(
      { levels: saved },
      list,
      new Set([levelRowKey(`level-${number}`)]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    return change
  }
  const after = (change: LevelListChange) => {
    if ('refusal' in change) throw new Error(change.refusal)
    return readLevelList(documents, {
      levels: change.levels,
      rejectedLevels: change.rejectedLevels,
      findings: change.findings,
    })
  }

  it('rejecting a middle, top or bottom level keeps the remaining range', () => {
    const cases: readonly [number, number, string[], { from: string; to: string }][] = [
      [13, 10, ids(10, 11, 12, 14, 15), { from: 'LEVEL 10', to: 'LEVEL 15' }],
      [15, 10, ids(10, 11, 12, 13, 14), { from: 'LEVEL 10', to: 'LEVEL 14' }],
      [10, 11, ids(11, 12, 13, 14, 15), { from: 'LEVEL 11', to: 'LEVEL 15' }],
    ]
    for (const [number, lowest, levelIds, range] of cases) {
      expect(typicalOf(after(rejecting(number))), `LEVEL ${number}`).toMatchObject({
        levelId: `level-${lowest}`,
        levelIds,
        range,
      })
    }
  })

  it('does the same for proposals', () => {
    const list = readLevelList(documents)
    const change = rejectLevelRows({}, list, new Set([levelRowKey('level-10')]))
    expect(typicalOf(after(change)).levelIds).toEqual(ids(11, 12, 13, 14, 15))
    const top = rejectLevelRows({}, list, new Set([levelRowKey('level-15')]))
    expect(typicalOf(after(top)).levelIds).toEqual(ids(10, 11, 12, 13, 14))
  })

  it('keeps the range through Confirm with its lowest rejected, and Restore brings it back', () => {
    const rejected = rejecting(10)
    const project = {
      levels: rejected.levels,
      rejectedLevels: rejected.rejectedLevels,
      findings: rejected.findings,
    }
    const confirmed = confirmLevelList(project, readLevelList(documents, project))
    if ('refusal' in confirmed) throw new Error(confirmed.refusal)
    const held = { ...project, levels: confirmed.levels, findings: confirmed.findings }
    expect(typicalOf(readLevelList(documents, held))).toMatchObject({
      levelIds: ids(11, 12, 13, 14, 15),
      confirmed: true,
    })
    const restored = readLevelList(documents, { ...held, rejectedLevels: [] })
    expect(typicalOf(restored).levelIds).toEqual(ids(10, 11, 12, 13, 14, 15))
  })

  it('makes no copy of a Reference level in the range', () => {
    const levels = saved.map((level) =>
      level.id === 'level-12' ? { ...level, role: 'reference' as const } : level,
    )
    expect(typicalOf(readLevelList(documents, { levels })).levelIds).toEqual(
      ids(10, 11, 13, 14, 15),
    )
  })

  it('holds ids in a list by hand, so a rename leaves it right', () => {
    const list = readLevelList(documents)
    const change = placeViewAtLevels(
      [],
      typicalOf(list),
      list.levels.filter((level) => level.name !== 'LEVEL 12'),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.findings[0]).toMatchObject({ levels: ids(10, 11, 13, 14, 15) })
    const renamed = saved.map((level) =>
      level.id === 'level-13' ? { ...level, name: 'TRANSFER', aliases: [] } : level,
    )
    expect(
      typicalOf(readLevelList(documents, { levels: renamed, findings: change.findings })).levelIds,
    ).toEqual(ids(10, 11, 13, 14, 15))
  })
})

describe('Reject then Restore keeps a level’s saved values (PLV8)', () => {
  const documents = [index([sheet('S-101', [view('v1', 'LEVEL 1-3 FRAMING PLAN')])])]
  const level = (number: number, extra: Partial<ProjectLevel> = {}): ProjectLevel => ({
    id: `level-${number}`,
    name: `LEVEL ${number}`,
    order: number - 1,
    status: 'confirmed',
    elevations: [{ discipline: 'structural', elevationMm: number * 3000, source: 'user' }],
    ...extra,
  })
  const levels = [
    level(1, { upToLevelId: 'level-2' }),
    level(2, { upToLevelId: 'level-4', heightMm: 3500, deductAboveMm: 200 }),
    level(3),
    level(4),
  ]
  const rejected = () => {
    const change = rejectLevelRows(
      { levels },
      readLevelList(documents, { levels }),
      new Set([levelRowKey('level-2')]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    return change
  }

  it('keeps Type, Up to, height and deduct on the rejected record, which saves', () => {
    const change = rejected()
    expect(change.rejectedLevels?.[0]).toMatchObject({
      id: 'level-2',
      upToLevelId: 'level-4',
      heightMm: 3500,
      deductAboveMm: 200,
      order: 1,
    })
    expect(projectRejectedLevelsErrors(change.rejectedLevels, change.levels)).toEqual([])
    const reference = rejectLevelRows(
      { levels: [level(1, { role: 'reference' }), level(2)] },
      readLevelList(documents, { levels: [level(1, { role: 'reference' }), level(2)] }),
      new Set([levelRowKey('level-1')]),
    )
    if ('refusal' in reference) throw new Error(reference.refusal)
    expect(reference.rejectedLevels?.[0]).toMatchObject({ role: 'reference' })
  })

  it('reads another level’s Up to as the default while rejected, and again after Restore', () => {
    const change = rejected()
    expect(levelUpTo(change.levels, 'level-1')?.id).toBe('level-3')
    expect(change.levels[0].upToLevelId).toBe('level-2')
    const back = restoreLevelRows(
      { levels: change.levels, rejectedLevels: change.rejectedLevels },
      new Set([levelRowKey('level-2')]),
    )
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.rejectedLevels).toEqual([])
    expect(back.levels.map((each) => [each.id, each.order])).toEqual([
      ['level-1', 0],
      ['level-2', 1],
      ['level-3', 2],
      ['level-4', 3],
    ])
    expect(back.levels[1]).toMatchObject({
      upToLevelId: 'level-4',
      heightMm: 3500,
      deductAboveMm: 200,
      status: 'proposed',
    })
    expect(levelUpTo(back.levels, 'level-1')?.id).toBe('level-2')
    expect(projectLevelsErrors(back.levels)).toEqual([])
  })

  it('still proposes a level with no values from the drawings again', () => {
    const plain = levels.map((each) =>
      each.id === 'level-3' ? { ...each, elevations: undefined } : each,
    )
    const change = rejectLevelRows(
      { levels: plain },
      readLevelList(documents, { levels: plain }),
      new Set([levelRowKey('level-3')]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(Object.keys(change.rejectedLevels?.[0] ?? {}).sort()).toEqual(['id', 'name'])
    const back = restoreLevelRows(change, new Set([levelRowKey('level-3')]))
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.levels.some((each) => each.id === 'level-3')).toBe(false)
  })

  it('keeps hand-typed elevations through Reject and Restore, and leaves the drawings’ to the drawings', () => {
    const typed = { discipline: 'structural', elevationMm: 6000, source: 'user' } as const
    const read = { discipline: 'architectural', elevationMm: 6100, source: 'table' } as const
    const both = [level(1), { ...level(2), elevations: [typed, read] }, level(3)]
    const change = rejectLevelRows(
      { levels: both },
      readLevelList(documents, { levels: both }),
      new Set([levelRowKey('level-2')]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.rejectedLevels?.[0]).toMatchObject({ elevations: [typed], order: 1 })
    expect(projectRejectedLevelsErrors(change.rejectedLevels, change.levels)).toEqual([])
    const back = restoreLevelRows(change, new Set([levelRowKey('level-2')]))
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.levels.map((each) => each.id)).toEqual(['level-1', 'level-2', 'level-3'])
    expect(back.levels[1]?.elevations).toEqual([typed])
    expect(projectLevelsErrors(back.levels)).toEqual([])
  })

  it('saves a level again when a hand-typed elevation is all it holds', () => {
    const only = [level(1), level(2)]
    const change = rejectLevelRows(
      { levels: only },
      readLevelList(documents, { levels: only }),
      new Set([levelRowKey('level-2')]),
    )
    if ('refusal' in change) throw new Error(change.refusal)
    const back = restoreLevelRows(change, new Set([levelRowKey('level-2')]))
    if ('refusal' in back) throw new Error(back.refusal)
    expect(back.levels[1]).toMatchObject({
      id: 'level-2',
      elevations: [{ discipline: 'structural', elevationMm: 6000, source: 'user' }],
    })
  })

  it('refuses invalid rejected level shapes', () => {
    const invalid: readonly [string, Record<string, unknown>][] = [
      [
        'elevations read from drawings',
        { elevations: [{ discipline: 'structural', elevationMm: 1, source: 'table' }] },
      ],
      ['an empty list of elevations', { elevations: [] }],
      [
        'a discipline twice',
        {
          elevations: [
            { discipline: 'structural', elevationMm: 1, source: 'user' },
            { discipline: 'structural', elevationMm: 2, source: 'user' },
          ],
        },
      ],
      ['a negative height', { heightMm: -1 }],
      ['a Reference with a deduct', { role: 'reference', deductAboveMm: 1 }],
      ['an Up to of itself', { upToLevelId: 'a' }],
      ['a role of another word', { role: 'floor' }],
      ['a bad order', { order: -1 }],
      ['a field of no name', { floorHeight: 1 }],
    ]
    for (const [label, extra] of invalid) {
      expect(projectRejectedLevelsErrors([{ id: 'a', name: 'A', ...extra }]), label).not.toEqual([])
    }
  })
})

describe('page-file', () => {
  const SHA = 'b'.repeat(64)

  describe('a page’s file through its content (PS-11)', () => {
    it('reads a sheet file’s page from the sheet storage and a PDF’s page from its file', async () => {
      const reads: string[] = []
      const pageFile = pageFileOf({
        // A PDF's page from its store's `pageFileOf`, keyed by its file.
        storeFile: (id, pageId) =>
          id === 'pdf' && pageId === 'p3'
            ? {
                assetId: 'asset-1',
                sourceIndex: 2,
                bytes: async () => {
                  reads.push(id)
                  return new Uint8Array([1])
                },
              }
            : null,
        sheetFiles: {
          bytes: async (sha) => {
            reads.push(sha)
            return new Uint8Array([2, 2])
          },
        },
      })!
      const sheet = await pageFile(sheetFileDocumentId(SHA), sheetFilePageId(SHA, 1))
      expect(sheet).toMatchObject({ sourceIndex: 1, fileKey: SHA })
      expect((await sheet!.bytes())?.byteLength).toBe(2)
      const page = await pageFile('pdf', 'p3')
      expect(page).toMatchObject({ sourceIndex: 2, fileKey: 'asset-1' })
      expect(reads).toEqual([SHA])
      expect((await page!.bytes())?.byteLength).toBe(1)
      expect(await pageFile('pdf', 'nope')).toBeNull()
    })

    it('is null without files, and a sheet page is null without sheet storage', async () => {
      expect(pageFileOf({})).toBeNull()
      const onlyPdfs = pageFileOf({ storeFile: () => null })!
      expect(await onlyPdfs(sheetFileDocumentId(SHA), sheetFilePageId(SHA, 0))).toBeNull()
    })
  })
})

describe('reference-checks', () => {
  const TITLE_BLOCK = { minX: 780, minY: 15, maxX: 900, maxY: 300 }
  const keys = (numbers: string[]) => numbers.map((sheet) => ({ sheet }))

  describe('references naming no sheet (RY20)', () => {
    const runs = [
      textRun('SEE S300 FOR TYPICAL DETAILS', 100, 400, 3),
      textRun('REFER TO S400 SHEET SERIES', 100, 380, 3),
      textRun('REFER TO S500 SHEET SERIES', 100, 370, 3),
      textRun('SEE 3/S201', 100, 360, 3),
      textRun('3/S501', 100, 350, 3),
      textRun('SEE S101 FOR W16X36 CONNECTIONS AT C1', 100, 340, 3),
      // Marks and dimensions with no reference word: nothing.
      textRun('C12', 300, 400, 3),
      textRun('B201', 300, 380, 3),
      // The title block's own number is left out.
      textRun('S999', 860, 100, 3),
    ]
    const candidates = readCalloutCandidates(runs, 0)
    const targets = calloutTargets(keys(['S101', 'S201', 'S401', 'S402']))

    it('keeps the references naming no target, a series by its prefix', () => {
      const found = unresolvedReferences(candidates, targets, TITLE_BLOCK)
      expect(found.map((each) => [each.sheet, each.series])).toEqual([
        ['S300', null],
        ['S500', 'S5'],
        ['S501', null],
      ])
      expect(seriesPrefix('S-400')).toBe('S4')
      expect(referenceResolves(['S401'], 'S400', 'S4')).toBe(true)
      expect(referenceResolves(['A209'], '209', null)).toBe(true)
      expect(referenceResolves(['S401'], 'S400', null)).toBe(false)
    })

    it('reports the references no sheet of the project is, once per page and sheet', () => {
      const references = unresolvedReferences(candidates, targets, TITLE_BLOCK).map((each) => ({
        ...each,
        pageId: 'p1',
      }))
      const index = {
        documentId: 'pdf-1',
        sheets: [{ pageId: 'p1', sheetNumber: 'S101' }],
        references,
      } as unknown as DocumentIndex
      // Another member of the project has S300.
      const other = {
        documentId: 'pdf-2',
        sheets: [{ pageId: 'q1', sheetNumber: 'S300' }],
        references: [],
      } as unknown as DocumentIndex
      const checks = referenceChecks([index, other])
      expect(checks.map((check) => [check.kind, check.pageId, check.id])).toEqual([
        ['unresolved-reference', 'p1', 'unresolved-reference:pdf-1:p1:S5'],
        ['unresolved-reference', 'p1', 'unresolved-reference:pdf-1:p1:S501'],
      ])
      expect(checks[0].text).toMatch(/S5 series: no sheet of the project starts with S5/)
      // The register's sheets count too.
      expect(
        referenceChecks([index], { register: [{ number: 'S501' }, { number: 'S510' }] as never }),
      ).toEqual([expect.objectContaining({ id: 'unresolved-reference:pdf-1:p1:S300' })])
    })
  })
})
