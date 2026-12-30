/**
 * The Revision links fixes: each pure edit of the register, the batch (one result, atomic,
 * reverting to the project before it), and the runner on a real project store: records moving with
 * their page, one undo step, and the register step that queues the neighbour work.
 */
import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  type ProjectDocument,
  projectDocumentErrors,
} from '../../../persistence/project-document'
import type { ProjectSheetRevision, RevisionAlignment } from '../../../persistence/project-register'
import { projectRegisterErrors } from '../../../persistence/project-register'
import type { PdfMarkup } from '../../model/markup'
import { applySimilarity, type PdfSimilarityTransform } from '../../model/page-alignment'
import { planIssue } from '../../project/register'
import { revisionFlagsOf } from '../../store/project-alignment'
import { projectDocumentRegisterSource } from '../../store/project-register-source'
import type { RegisterStepChange } from '../../store/project-store'
import { PROJECT_ID, projectFixture, SHEETS } from '../../store/project-test-fixtures'
import type { RevisionPageGeometry } from '../align'
import { revisionChain } from '../chain'
import { registerStepChanges } from '../job'
import {
  alignByFrame,
  alignByGrids,
  applyRevisionLinkFixes,
  commitRevisionLinkFixes,
  linkRevisionToSheet,
  REVISION_LINK_REFUSALS,
  type RevisionLinkFix,
  renameSheet,
  setRevisionMarkups,
  splitRevisionToNewSheet,
} from './link-fixes'

const ref = (pageId: string) => ({ documentId: 'doc', pageId })
const revision = (
  pageId: string,
  issueId: string,
  alignment?: RevisionAlignment,
): ProjectSheetRevision => ({
  ...ref(pageId),
  issueId,
  ...(alignment ? { alignment } : {}),
})
const OFFSET: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 12, y: -7 } }
const aligned = (
  fromRevision: string,
  confidence: RevisionAlignment['confidence'] = 'auto-good',
): RevisionAlignment => ({
  fromRevision,
  transform: OFFSET,
  method: 'grid',
  residualMm: 0.2,
  confidence,
})

/**
 * 50CD, 80CD, 100CD. S2.B8A: all three, 100CD showing another part of the building. S2.B8C only in
 * 100CD (the sheet that is really the old S2.B8A). A-1 has 50CD and 100CD.
 */
const project = (): ProjectDocument => ({
  ...createProjectDocument({ name: 'P', documentId: 'p1' }),
  issues: [
    { id: 'cd50', name: '50CD', date: '2026-01-01', documentIds: [] },
    { id: 'cd80', name: '80CD', date: '2026-02-01', documentIds: [] },
    {
      id: 'cd100',
      name: '100CD',
      date: '2026-03-01',
      documentIds: [],
      compare: [
        { sheetId: 'a8', older: ref('a8-80'), newer: ref('a8-100'), regions: [] },
        { sheetId: 'a1', older: ref('a1-50'), newer: ref('a1-100'), regions: [] },
      ],
      resolutions: [
        { rowId: 'drawing:a8', action: 'reviewed', by: 'Ann', at: '2026-03-02T10:00:00Z' },
      ],
      narrative: { lines: [{ text: 'Revised S2.B8C', sheetIds: ['c8'] }] },
    },
  ],
  sheets: [
    {
      id: 'a8',
      number: 'S2.B8A',
      title: 'North',
      discipline: 'structural',
      revisions: [
        revision('a8-50', 'cd50'),
        revision('a8-80', 'cd80', aligned('a8-50')),
        revision('a8-100', 'cd100', aligned('a8-80', 'failed')),
      ],
    },
    {
      id: 'c8',
      number: 'S2.B8C',
      title: 'Sector A',
      discipline: 'structural',
      revisions: [revision('c8-100', 'cd100')],
    },
    {
      id: 'a1',
      number: 'A-1',
      revisions: [revision('a1-50', 'cd50'), revision('a1-100', 'cd100', aligned('a1-50'))],
    },
  ],
})

const sheetOf = (doc: ProjectDocument, id: string) => doc.sheets!.find((sheet) => sheet.id === id)!
const pagesOf = (doc: ProjectDocument, id: string) =>
  sheetOf(doc, id).revisions.map((each) => each.pageId)
const ok = (result: ProjectDocument | string): ProjectDocument => {
  if (typeof result === 'string') throw new Error(result)
  expect(projectRegisterErrors(result.sheets, result.issues)).toEqual([])
  return result
}

describe('linkRevisionToSheet', () => {
  it('moves a revision into another chain at its issue’s place and clears its old alignment', () => {
    const next = ok(linkRevisionToSheet(project(), ref('a8-100'), 'a1'))
    expect(pagesOf(next, 'a8')).toEqual(['a8-50', 'a8-80'])
    expect(pagesOf(next, 'a1')).toEqual(['a1-50', 'a1-100', 'a8-100'])
    expect(sheetOf(next, 'a1').revisions[2].alignment).toBeUndefined()
  })

  it('goes before the revisions of later issues; a sheet’s alignments that name it are dropped', () => {
    const start = project()
    start.sheets![2].revisions = [
      revision('a1-50', 'cd50'),
      revision('a1-100', 'cd100', aligned('a1-50')),
    ]
    const next = ok(linkRevisionToSheet(start, ref('a8-80'), 'a1'))
    expect(pagesOf(next, 'a1')).toEqual(['a1-50', 'a8-80', 'a1-100'])
    // A-1's Bulletin keeps its record from a1-50: it reads pending until the neighbour work.
    expect(revisionChain(sheetOf(next, 'a1'), 'a1-50')).toMatchObject({
      kind: 'stays',
      reason: 'pending',
    })
    // S2.B8A's 100CD named the revision that left: no such earlier revision now.
    expect(sheetOf(next, 'a8').revisions[1].alignment).toBeUndefined()
  })

  it('removes a source sheet left with no revisions; its number and narrative go to the target', () => {
    const next = ok(linkRevisionToSheet(project(), ref('c8-100'), 'a8'))
    expect(next.sheets!.some((sheet) => sheet.id === 'c8')).toBe(false)
    expect(pagesOf(next, 'a8').at(-1)).toBe('c8-100')
    expect(sheetOf(next, 'a8').aliases).toEqual(['S2.B8C'])
    expect(next.issues![2].narrative!.lines[0].sheetIds).toEqual(['a8'])
  })

  it('drops the moved revision’s Compare results and the left sheet’s What changed rows', () => {
    const next = ok(linkRevisionToSheet(project(), ref('a8-100'), 'c8'))
    const { compare, resolutions } = next.issues![2]
    expect(compare!.map((each) => each.sheetId)).toEqual(['a1'])
    expect(resolutions).toBeUndefined()
  })

  it('refuses a gone revision, a gone target, its own sheet and another kind', () => {
    const start = project()
    expect(linkRevisionToSheet(start, ref('nope'), 'a1')).toBe(REVISION_LINK_REFUSALS.noRevision)
    expect(linkRevisionToSheet(start, ref('a8-100'), 'nope')).toBe(REVISION_LINK_REFUSALS.noSheet)
    expect(linkRevisionToSheet(start, ref('a8-100'), 'a8')).toBe(REVISION_LINK_REFUSALS.sameSheet)
    start.sheets![2].kind = 'spec'
    expect(linkRevisionToSheet(start, ref('a8-100'), 'a1')).toBe(REVISION_LINK_REFUSALS.otherKind)
  })
})

describe('sheet collections when a link removes a sheet (SC2)', () => {
  const held = (sheetIds: string[]) => ({ id: 'c', name: 'Basement', sheetIds })
  const linked = (doc: ProjectDocument) => ok(linkRevisionToSheet(doc, ref('c8-100'), 'a8'))

  it('passes the memberships to the survivor, once', () => {
    const one = linked({ ...project(), sheetCollections: [held(['c8', 'a1'])] })
    expect(one.sheets!.map((sheet) => sheet.id)).not.toContain('c8')
    expect(one.sheetCollections).toEqual([held(['a8', 'a1'])])
    const both = linked({ ...project(), sheetCollections: [held(['c8', 'a8'])] })
    expect(both.sheetCollections).toEqual([held(['a8'])])
    expect(projectDocumentErrors(both)).toEqual([])
  })

  it('leaves a collection without the sheet, and one of a sheet that stays', () => {
    const other = linked({ ...project(), sheetCollections: [held(['a1'])] })
    expect(other.sheetCollections).toEqual([held(['a1'])])
    const stays = ok(
      linkRevisionToSheet({ ...project(), sheetCollections: [held(['a8'])] }, ref('a8-100'), 'c8'),
    )
    expect(stays.sheetCollections).toEqual([held(['a8'])])
  })
})

describe('splitRevisionToNewSheet', () => {
  it('makes a new sheet of the same number and title; the old keeps the others (RL3, RL8)', () => {
    const next = ok(splitRevisionToNewSheet(project(), ref('a8-100'), 'new'))
    expect(next.sheets!.map((sheet) => sheet.id)).toEqual(['a8', 'new', 'c8', 'a1'])
    expect(sheetOf(next, 'new')).toMatchObject({
      number: 'S2.B8A',
      title: 'North',
      discipline: 'structural',
    })
    expect(pagesOf(next, 'new')).toEqual(['a8-100'])
    expect(sheetOf(next, 'new').revisions[0].alignment).toBeUndefined()
    expect(pagesOf(next, 'a8')).toEqual(['a8-50', 'a8-80'])
  })

  it('refuses a sheet’s only revision and a taken id', () => {
    expect(splitRevisionToNewSheet(project(), ref('c8-100'))).toBe(
      REVISION_LINK_REFUSALS.onlyRevision,
    )
    expect(splitRevisionToNewSheet(project(), ref('a8-100'), 'c8')).toBe(
      REVISION_LINK_REFUSALS.idTaken,
    )
  })
})

describe('renameSheet', () => {
  it('renames number and title, marks the sheet edited, keeps the old number as an alias', () => {
    const next = ok(renameSheet(project(), 'a8', { number: 'S2.B8N', title: 'Level B8 North' }))
    expect(sheetOf(next, 'a8')).toMatchObject({
      number: 'S2.B8N',
      title: 'Level B8 North',
      edited: true,
      aliases: ['S2.B8A'],
    })
  })

  it('no alias for a title or a change of case; back to an old number leaves it out', () => {
    const start = project()
    expect(ok(renameSheet(start, 'a8', { title: 'T' })).sheets![0].aliases).toBeUndefined()
    expect(ok(renameSheet(start, 'a8', { number: 's2.b8a' })).sheets![0].aliases).toBeUndefined()
    const there = ok(renameSheet(start, 'a8', { number: 'X' }))
    expect(ok(renameSheet(there, 'a8', { number: 'S2.B8A' })).sheets![0].aliases).toEqual(['X'])
  })

  it('refuses a blank number and a number another sheet has', () => {
    expect(renameSheet(project(), 'a8', { number: ' ' })).toBe(REVISION_LINK_REFUSALS.noNumber)
    expect(renameSheet(project(), 'a8', { number: 'a-1' })).toBe(
      REVISION_LINK_REFUSALS.numberTaken('a-1'),
    )
    expect(renameSheet(project(), 'nope', { title: 'T' })).toBe(REVISION_LINK_REFUSALS.noSheet)
  })

  it('the next issue’s old number still finds the sheet; a current number wins (RL9)', () => {
    const next = ok(renameSheet(project(), 'a8', { number: 'S2.B8N' }))
    const rowsFor = (doc: ProjectDocument, label: string) =>
      planIssue(doc, [{ fileId: 'f', fileName: 'f.pdf', pages: [{ label }] }])[0]!.action
    expect(rowsFor(next, 'S2.B8A')).toEqual({ kind: 'revise', sheetId: 'a8' })
    expect(rowsFor(next, 's2.b8n')).toEqual({ kind: 'revise', sheetId: 'a8' })
    const reused = ok(renameSheet(next, 'c8', { number: 'S2.B8A' }))
    expect(rowsFor(reused, 'S2.B8A')).toEqual({ kind: 'revise', sheetId: 'c8' })
  })

  it('validates aliases as saved data', () => {
    const start = project()
    start.sheets![0].aliases = []
    expect(projectRegisterErrors(start.sheets, start.issues).join()).toContain('old numbers')
    start.sheets![0].aliases = ['X']
    expect(projectDocumentErrors(start)).toEqual([])
  })
})

/** The same grid and title block, `transform` applied to the second. */
const geometry = (
  transform: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
): RevisionPageGeometry => {
  const at = (x: number, y: number) => applySimilarity(transform, { x, y })
  return {
    widthMm: 900,
    heightMm: 600,
    rotation: 0,
    gridViews: [
      {
        crossings: [
          { grids: ['1', 'A'], point: at(100, 100) },
          { grids: ['7', 'A'], point: at(500, 100) },
          { grids: ['7', 'C'], point: at(500, 300) },
        ],
      },
    ],
    frameMm: {
      minX: at(10, 10).x,
      minY: at(10, 10).y,
      maxX: at(890, 590).x,
      maxY: at(890, 590).y,
    },
  }
}
const alignInput = {
  revision: ref('a8-100'),
  olderPageId: 'a8-80',
  older: geometry(),
  newer: geometry(OFFSET),
  by: 'Ann',
}
const alignmentOf = (doc: ProjectDocument) => sheetOf(doc, 'a8').revisions[2].alignment!

describe('alignByFrame and alignByGrids', () => {
  it('takes the title-block fit as confirmed, without a Compare check', () => {
    const next = ok(alignByFrame(project(), alignInput))
    expect(alignmentOf(next)).toMatchObject({
      fromRevision: 'a8-80',
      method: 'title-block',
      confidence: 'confirmed',
      confirmedBy: 'Ann',
    })
    expect(alignmentOf(next).transform.translateMm.x).toBeCloseTo(12)
    expect(revisionChain(sheetOf(next, 'a8'), 'a8-80').kind).toBe('mapped')
  })

  it('refuses a frame that cannot be fitted', () => {
    const bare: RevisionPageGeometry = { widthMm: 900, heightMm: 600, rotation: 0 }
    expect(alignByFrame(project(), { ...alignInput, older: bare, newer: bare })).toBe(
      REVISION_LINK_REFUSALS.noFrame,
    )
  })

  it('fits two named crossings as a similarity, whatever order their names are in', () => {
    const next = ok(
      alignByGrids(project(), {
        ...alignInput,
        crossings: [
          ['A', '1'],
          ['7', 'C'],
        ],
      }),
    )
    expect(alignmentOf(next)).toMatchObject({ method: 'grid', confidence: 'confirmed' })
    expect(alignmentOf(next).points).toHaveLength(2)
    expect(alignmentOf(next).transform.translateMm.y).toBeCloseTo(-7)
  })

  it('refuses a crossing one side lacks, one crossing twice, a first revision, another older', () => {
    const crossings = [
      ['1', 'A'],
      ['7', 'A'],
    ] as const
    expect(
      alignByGrids(project(), {
        ...alignInput,
        crossings: [
          ['1', 'A'],
          ['9', 'Z'],
        ],
      }),
    ).toBe(REVISION_LINK_REFUSALS.noCrossing(['9', 'Z']))
    expect(
      typeof alignByGrids(project(), {
        ...alignInput,
        crossings: [
          ['1', 'A'],
          ['A', '1'],
        ],
      }),
    ).toBe('string')
    expect(alignByGrids(project(), { ...alignInput, revision: ref('a8-50'), crossings })).toBe(
      REVISION_LINK_REFUSALS.first,
    )
    expect(alignByGrids(project(), { ...alignInput, olderPageId: 'a8-50', crossings })).toBe(
      REVISION_LINK_REFUSALS.otherOlder,
    )
  })
})

describe('setRevisionMarkups', () => {
  const start = () => ok(alignByFrame(project(), alignInput))

  it('stay: a failed record keeping the fit, so the chain stops and the markups are flagged', () => {
    const next = ok(setRevisionMarkups(start(), ref('a8-100'), 'stay'))
    const record = alignmentOf(next)
    expect(record.confidence).toBe('failed')
    expect(record.confirmedBy).toBeUndefined()
    expect(record.transform).toEqual(alignmentOf(start()).transform)
    expect(revisionChain(sheetOf(next, 'a8'), 'a8-80')).toEqual({
      kind: 'stays',
      reason: 'failed',
      at: 'a8-100',
    })
  })

  it('stay with no alignment yet: the identity, from the revision before', () => {
    const linked = ok(linkRevisionToSheet(project(), ref('c8-100'), 'a1'))
    const next = ok(setRevisionMarkups(linked, ref('c8-100'), 'stay'))
    expect(sheetOf(next, 'a1').revisions[2].alignment).toMatchObject({
      fromRevision: 'a1-100',
      method: 'identity',
      confidence: 'failed',
    })
  })

  it('follow changes nothing on a usable alignment, and refuses a failed one', () => {
    const aligned = start()
    expect(setRevisionMarkups(aligned, ref('a8-100'), 'follow')).toBe(aligned)
    expect(setRevisionMarkups(project(), ref('a8-100'), 'follow')).toBe(
      REVISION_LINK_REFUSALS.failedAlignment,
    )
  })

  it('a first revision has no earlier markups: nothing to do', () => {
    const doc = project()
    expect(setRevisionMarkups(doc, ref('a8-50'), 'stay')).toBe(doc)
  })
})

describe('applyRevisionLinkFixes', () => {
  /** The owner's example: new sheet, the suggestion accepted, aligned by grids, the title renamed. */
  const example: RevisionLinkFix[] = [
    {
      kind: 'align-grids',
      revision: ref('c8-100'),
      olderPageId: 'a8-80',
      older: geometry(),
      newer: geometry(OFFSET),
      by: 'Ann',
      crossings: [
        ['1', 'A'],
        ['7', 'C'],
      ],
    },
    { kind: 'rename', sheetId: 'new', title: 'Level B8 North' },
    { kind: 'link', revision: ref('c8-100'), toSheetId: 'a8' },
    { kind: 'new-sheet', revision: ref('a8-100'), newSheetId: 'new' },
  ]

  it('applies links first, whatever the order, and leaves the project it was given', () => {
    const start = project()
    const held = structuredClone(start)
    const result = applyRevisionLinkFixes(start, example)
    if (!result.ok) throw new Error(result.reason)
    expect(start).toEqual(held)
    expect(pagesOf(result.project, 'a8')).toEqual(['a8-50', 'a8-80', 'c8-100'])
    expect(pagesOf(result.project, 'new')).toEqual(['a8-100'])
    expect(sheetOf(result.project, 'new').title).toBe('Level B8 North')
    expect(sheetOf(result.project, 'a8').revisions[2].alignment).toMatchObject({
      fromRevision: 'a8-80',
      confidence: 'confirmed',
    })
    expect(result.project.sheets!.some((sheet) => sheet.id === 'c8')).toBe(false)
    expect(result.recordMoves).toEqual(
      [
        { pageId: 'a8-100', fromSheetId: 'a8', toSheetId: 'new' },
        { pageId: 'c8-100', fromSheetId: 'c8', toSheetId: 'a8' },
      ].sort((a, b) => (a.pageId < b.pageId ? 1 : -1)),
    )
  })

  it('lists the neighbour changes of the sheets that stay', () => {
    const result = applyRevisionLinkFixes(project(), [
      { kind: 'link', revision: ref('a8-80'), toSheetId: 'a1' },
    ])
    if (!result.ok) throw new Error(result.reason)
    const a8 = result.neighbours.find((change) => change.sheetId === 'a8')!
    expect(a8.revisions.map((each) => each.revision.pageId)).toEqual(['a8-100'])
    expect(a8.revisions[0].newBefore?.pageId).toBe('a8-50')
    expect(result.neighbours.find((change) => change.sheetId === 'a1')?.revisions[0]).toMatchObject(
      { added: true, newBefore: { pageId: 'a1-50' } },
    )
  })

  it('refuses the whole batch on a bad fix, naming it', () => {
    const start = project()
    const held = structuredClone(start)
    const result = applyRevisionLinkFixes(start, [
      { kind: 'new-sheet', revision: ref('a8-100') },
      { kind: 'link', revision: ref('nope'), toSheetId: 'a1' },
    ])
    expect(result).toEqual({ ok: false, reason: REVISION_LINK_REFUSALS.noRevision, fix: 1 })
    expect(start).toEqual(held)
  })

  it('a taken number is refused unless the other sheet is renamed in the batch', () => {
    const rename = { kind: 'rename', sheetId: 'a8', number: 'A-1' } as const
    expect(applyRevisionLinkFixes(project(), [rename])).toEqual({
      ok: false,
      reason: REVISION_LINK_REFUSALS.numberTaken('A-1'),
    })
    const swap = applyRevisionLinkFixes(project(), [
      rename,
      { kind: 'rename', sheetId: 'a1', number: 'S2.B8A' },
    ])
    if (!swap.ok) throw new Error(swap.reason)
    expect(sheetOf(swap.project, 'a8')).toMatchObject({ number: 'A-1', aliases: ['S2.B8A'] })
    expect(sheetOf(swap.project, 'a1')).toMatchObject({ number: 'S2.B8A', aliases: ['A-1'] })
  })

  it('New sheet may leave two sheets of one number (RL8), but no rename may', () => {
    const split = applyRevisionLinkFixes(project(), [
      { kind: 'new-sheet', revision: ref('a8-100'), newSheetId: 'new' },
    ])
    expect(split.ok).toBe(true)
    expect(
      applyRevisionLinkFixes(project(), [
        { kind: 'new-sheet', revision: ref('a8-100'), newSheetId: 'new' },
        { kind: 'rename', sheetId: 'c8', number: 'S2.B8A' },
      ]),
    ).toMatchObject({ ok: false, reason: REVISION_LINK_REFUSALS.numberTaken('S2.B8A') })
  })

  it('refuses a register that would not validate', () => {
    const result = applyRevisionLinkFixes(project(), [
      { kind: 'rename', sheetId: 'a8', title: 'x'.repeat(501) },
    ])
    expect(result).toMatchObject({ ok: false, reason: REVISION_LINK_REFUSALS.longText })
  })

  it('no fixes: the same project and nothing to move', () => {
    const start = project()
    const result = applyRevisionLinkFixes(start, [])
    expect(result).toMatchObject({ ok: true, project: start, neighbours: [], sheetIds: [] })
  })

  it('moves records with their page, both ways in one batch', () => {
    const result = applyRevisionLinkFixes(project(), [
      { kind: 'link', revision: ref('a8-100'), toSheetId: 'a1' },
      { kind: 'link', revision: ref('a1-100'), toSheetId: 'a8' },
    ])
    if (!result.ok) throw new Error(result.reason)
    expect(result.sheetIds.sort()).toEqual(['a1', 'a8'])
    const content = (ids: string[], pageId: string) => ({
      setupRevision: 1,
      markups: ids.map((id) => ({ id, pageId })) as unknown as PdfMarkup[],
      groups: [],
      calibrations: [],
    })
    const contents: Record<string, ReturnType<typeof content>> = {
      a8: content(['on-a8'], 'a8-100'),
      a1: content(['on-a1'], 'a1-100'),
    }
    const after = (id: string) => result.records(id, contents[id]!, (other) => contents[other])!
    expect(after('a8').markups.map((m) => m.id)).toEqual(['on-a1'])
    expect(after('a1').markups.map((m) => m.id)).toEqual(['on-a8'])
    expect(result.records('c8', contents.a8!, () => undefined)).toBeNull()
  })
})

describe('a link’s merge of a sheet’s collections as one undo step (SC2)', () => {
  it('commits with the register, and Undo gives the membership back', async () => {
    const fixture = await projectFixture()
    let doc: ProjectDocument = {
      ...fixture.project,
      sheetCollections: [{ id: 'c', name: 'Basement', sheetIds: [SHEETS.a] }],
    }
    const store = fixture.open({
      project: () => doc,
      register: projectDocumentRegisterSource({
        project: () => doc,
        async save(next) {
          doc = next
          return 'saved'
        },
      }),
    })
    await store.ready
    const result = await commitRevisionLinkFixes(store, doc, [
      { kind: 'link', revision: { documentId: 'vol-1', pageId: 'page-1' }, toSheetId: SHEETS.m },
    ])
    expect(result.status).toBe('committed')
    expect(store.registerState().sheetCollections![0]!.sheetIds).toEqual([SHEETS.m])
    await store.flush()
    expect(doc.sheetCollections![0]!.sheetIds).toEqual([SHEETS.m])
    expect(projectDocumentErrors(doc)).toEqual([])
    store.undo()
    expect(store.registerState().sheetCollections![0]!.sheetIds).toEqual([SHEETS.a])
    await store.flush()
    expect(doc.sheetCollections![0]!.sheetIds).toEqual([SHEETS.a])
  })
})

describe('commitRevisionLinkFixes on the project store', () => {
  async function opened() {
    const fixture = await projectFixture()
    let doc: ProjectDocument = fixture.project
    const store = fixture.open({
      project: () => doc,
      register: projectDocumentRegisterSource({
        project: () => doc,
        async save(next) {
          doc = next
          return 'saved'
        },
      }),
    })
    await store.ready
    const changes: RegisterStepChange[] = []
    store.onRegisterStep((change) => changes.push(change))
    const stored = async (sheetId: string) =>
      (await fixture.storage.getRecords(PROJECT_ID, [sheetId]))
        .get(sheetId)
        ?.markups.map((each) => (each as PdfMarkup).pageId)
    return { store, doc: () => doc, stored, changes }
  }

  it('Link: the page’s records go along, unloaded sheets included; one Undo restores all', async () => {
    const { store, doc, stored, changes } = await opened()
    const start = doc()
    const before = (await stored(SHEETS.s))!
    const onPage = before.filter((pageId) => pageId === 'page-2').length
    expect(onPage).toBeGreaterThan(0)
    const result = await commitRevisionLinkFixes(store, start, [
      { kind: 'link', revision: { documentId: 'vol-2', pageId: 'page-2' }, toSheetId: SHEETS.m },
    ])
    expect(result.status).toBe('committed')
    await store.flush()
    expect(
      doc()
        .sheets!.find((sheet) => sheet.id === SHEETS.m)!
        .revisions.at(-1)!.pageId,
    ).toBe('page-2')
    expect(projectDocumentErrors(doc())).toEqual([])
    expect((await stored(SHEETS.m))!.filter((pageId) => pageId === 'page-2')).toHaveLength(onPage)
    expect((await stored(SHEETS.s))!.includes('page-2')).toBe(false)
    // What the app queues as neighbour work (`use-project-tabs.ts`).
    const queued = registerStepChanges(changes[0]!)
    expect(queued.map((change) => change.sheetId).sort()).toEqual([SHEETS.s, SHEETS.m].sort())

    expect(store.canUndo).toBe(true)
    expect(store.undo()).toBe(true)
    await store.flush()
    expect(doc().sheets).toEqual(start.sheets)
    expect((await stored(SHEETS.s))!).toEqual(before)
    expect((await stored(SHEETS.m)) ?? []).toEqual([])
    expect(changes.at(-1)!.kind).toBe('undo')
    expect(
      [...revisionFlagsOf(store.viewOf()).values()]
        .flat()
        .filter((flag) => flag.kind === 'stays' && flag.reason === 'left-over'),
    ).toEqual([])
  })

  it('New sheet: the page’s records go onto the new sheet; Undo takes it away', async () => {
    const { store, doc, stored } = await opened()
    const start = doc()
    const before = (await stored(SHEETS.s))!
    const result = await commitRevisionLinkFixes(store, start, [
      {
        kind: 'new-sheet',
        revision: { documentId: 'vol-2', pageId: 'page-2' },
        newSheetId: 'sheet-new',
      },
    ])
    expect(result.status).toBe('committed')
    await store.flush()
    expect(doc().sheets!.map((sheet) => sheet.id)).toContain('sheet-new')
    expect((await stored('sheet-new'))!.every((pageId) => pageId === 'page-2')).toBe(true)
    expect((await stored('sheet-new'))!.length).toBeGreaterThan(0)
    expect((await stored(SHEETS.s))!.includes('page-2')).toBe(false)
    expect(store.undo()).toBe(true)
    await store.flush()
    expect(doc().sheets).toEqual(start.sheets)
    expect((await stored(SHEETS.s))!).toEqual(before)
  })

  it('A refused batch commits nothing; no fix is no change', async () => {
    const { store, doc, changes } = await opened()
    const base = store.registerState()
    expect(
      await commitRevisionLinkFixes(store, doc(), [
        { kind: 'rename', sheetId: SHEETS.m, number: 'Z-1' },
        { kind: 'link', revision: { documentId: 'x', pageId: 'x' }, toSheetId: SHEETS.m },
      ]),
    ).toEqual({ status: 'refused', message: REVISION_LINK_REFUSALS.noRevision })
    expect(store.registerState()).toBe(base)
    expect(changes).toEqual([])
    expect(await commitRevisionLinkFixes(store, doc(), [])).toEqual({ status: 'no-change' })
  })

  it('A rename alone moves no records and is one undo step', async () => {
    const { store, doc } = await opened()
    const start = doc()
    expect(
      (
        await commitRevisionLinkFixes(store, start, [
          { kind: 'rename', sheetId: SHEETS.s, number: 'S-999' },
        ])
      ).status,
    ).toBe('committed')
    await store.flush()
    expect(doc().sheets!.find((sheet) => sheet.id === SHEETS.s)).toMatchObject({
      number: 'S-999',
      aliases: ['S-201'],
    })
    expect(store.undo()).toBe(true)
    await store.flush()
    expect(doc().sheets).toEqual(start.sheets)
  })
})
