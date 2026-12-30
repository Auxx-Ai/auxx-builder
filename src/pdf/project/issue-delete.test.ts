/**
 * Delete of an issue: the register after it (sheets only in the issue removed, alignments naming a
 * removed revision dropped, narratives of other issues), where each removed revision's records go
 * (through the inverse alignment, unchanged without one, forward when it was first), both markup
 * choices, the counts, and the delete as one undo step restoring register and records.
 */
import { describe, expect, it } from 'vitest'
import { type ProjectDocument, projectDocumentErrors } from '../../persistence/project-document'
import type {
  ProjectIssue,
  ProjectSheet,
  ProjectSheetRevision,
  RevisionAlignment,
} from '../../persistence/project-register'
import type { PdfMarkup } from '../model/markup'
import { revisionFlagsOf } from '../store/project-alignment'
import { projectDocumentRegisterSource } from '../store/project-register-source'
import { PROJECT_ID, projectFixture, SHEETS } from '../store/project-test-fixtures'
import type { ProjectSheetContent } from '../store/project-types'
import {
  commitIssueDelete,
  deleteIssue,
  deleteIssueRecords,
  issueDeleteCounts,
  planIssueDelete,
  unalignedIssueRecords,
} from './issue-delete'
import { ISSUE_EDIT_REFUSALS } from './issue-edit'

const issues: ProjectIssue[] = [
  { id: 'i1', name: 'Issue 1', date: '2026-01-10', documentIds: ['cd'] },
  { id: 'b1', name: 'Bulletin 1', date: '2026-02-01', documentIds: ['b1'] },
  {
    id: 'b2',
    name: 'Bulletin 2',
    date: '2026-03-01',
    documentIds: ['b2'],
    narrative: { lines: [{ text: 'Revised A-101 and added E-101', sheetIds: ['a', 'e'] }] },
  },
]

/** Moves by (10, 20) mm from the revision before. */
const shift = (fromRevision: string, confidence: RevisionAlignment['confidence'] = 'auto-good') =>
  ({
    fromRevision,
    transform: { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 20 } },
    method: 'grid',
    residualMm: 0.1,
    confidence,
  }) satisfies RevisionAlignment

const revision = (
  pageId: string,
  issueId: string,
  alignment?: RevisionAlignment,
): ProjectSheetRevision => ({
  documentId: 'doc',
  pageId,
  issueId,
  ...(alignment ? { alignment } : {}),
})

const register = () => ({
  issues,
  sheets: [
    // Issue 1, Bulletin 1 (aligned), Bulletin 2 (aligned from Bulletin 1).
    {
      id: 'a',
      number: 'A-101',
      title: 'Floor plan',
      revisions: [
        revision('a1', 'i1'),
        revision('a2', 'b1', shift('a1')),
        revision('a3', 'b2', shift('a2')),
      ],
    },
    // Issue 1, Bulletin 1 whose alignment failed.
    {
      id: 's',
      number: 'S-201',
      revisions: [revision('s1', 'i1'), revision('s2', 'b1', shift('s1', 'failed'))],
    },
    // Only in Bulletin 1.
    { id: 'e', number: 'E-101', title: 'Power', revisions: [revision('e2', 'b1')] },
    // First in Bulletin 1, then Bulletin 2 aligned from it.
    {
      id: 'p',
      number: 'P-101',
      revisions: [revision('p2', 'b1'), revision('p3', 'b2', shift('p2'))],
    },
  ] satisfies ProjectSheet[],
})

const markup = (id: string, pageId: string, x = 0, y = 0): PdfMarkup =>
  ({
    id,
    kind: 'line',
    pageId,
    layerId: 'layer-1',
    author: 'Ann',
    createdAt: '2026-01-01T00:00:00.000Z',
    modifiedAt: '2026-01-01T00:00:00.000Z',
    geometry: { start: { x, y }, end: { x: x + 5, y } },
  }) as unknown as PdfMarkup

const content = (markups: PdfMarkup[]): ProjectSheetContent => ({
  setupRevision: 0,
  markups,
  groups: [],
  calibrations: [],
})

describe('Delete of an issue: the register (IO-7)', () => {
  it('removes the issue’s revisions and the sheets only in it; titles kept', () => {
    const plan = planIssueDelete(register(), 'b1')
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.register.issues.map((issue) => issue.id)).toEqual(['i1', 'b2'])
    expect(plan.register.sheets.map((sheet) => sheet.id)).toEqual(['a', 's', 'p'])
    expect(plan.removedSheets.map((sheet) => sheet.id)).toEqual(['e'])
    const a = plan.register.sheets[0]!
    expect(a.title).toBe('Floor plan')
    expect(a.revisions.map((each) => each.pageId)).toEqual(['a1', 'a3'])
    // a3's alignment names a removed revision: dropped (IO-4 aligns it onto a1).
    expect(a.revisions[1]!.alignment).toBeUndefined()
    // P-101's Bulletin 2 is now first: no alignment.
    expect(plan.register.sheets[2]!.revisions[0]!.alignment).toBeUndefined()
    // S-201's current was Bulletin 1's: it gets another current revision; A-101 and P-101 keep theirs.
    expect(plan.currentChanged).toEqual(['s'])
    // Bulletin 2's narrative no longer names the removed E-101.
    expect(plan.register.issues[1]!.narrative?.lines).toEqual([
      { text: 'Revised A-101 and added E-101', sheetIds: ['a'] },
    ])
    expect(plan.sheetIds).toEqual(['e', 'a', 's', 'p'])
  })

  it('records go back through the inverse alignment, unchanged when it failed, forward when first', () => {
    const plan = planIssueDelete(register(), 'b1')
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.moves.get('a')).toEqual([
      {
        from: 'a2',
        to: 'a1',
        transform: { scale: 1, rotationDeg: 0, translateMm: { x: -10, y: -20 } },
      },
    ])
    expect(plan.moves.get('s')).toEqual([{ from: 's2', to: 's1', transform: null }])
    expect(plan.moves.get('p')).toEqual([
      {
        from: 'p2',
        to: 'p3',
        transform: { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 20 } },
      },
    ])
  })

  it('composes the inverse alignments across two revisions of one issue', () => {
    const plan = planIssueDelete(
      {
        issues,
        sheets: [
          {
            id: 'a',
            number: 'A-101',
            revisions: [
              revision('a1', 'i1'),
              revision('a2', 'b1', shift('a1')),
              revision('a2b', 'b1', shift('a2')),
            ],
          },
          { id: 's', number: 'S-201', revisions: [revision('s1', 'b2')] },
        ],
      },
      'b1',
    )
    if (typeof plan === 'string') throw new Error(plan)
    const moves = plan.moves.get('a')!
    expect(moves.find((move) => move.from === 'a2b')?.transform?.translateMm).toEqual({
      x: -20,
      y: -40,
    })
    expect(moves.find((move) => move.from === 'a2')?.to).toBe('a1')
  })

  it('refuses an unknown issue; the last issue goes with its sheets', () => {
    expect(planIssueDelete(register(), 'gone')).toBe(ISSUE_EDIT_REFUSALS.noIssue)
    const first = register().sheets[0]!
    const only = {
      issues: [issues[0]!],
      sheets: [{ ...first, revisions: first.revisions.filter((r) => r.issueId === 'i1') }],
    }
    const plan = planIssueDelete(only, 'i1')
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.register).toEqual({ sheets: [], issues: [] })
    expect(plan.removedSheets.map((sheet) => sheet.id)).toEqual([only.sheets[0]!.id])
  })
})

describe('Delete of an issue: the records (IO-7)', () => {
  const plan = () => {
    const made = planIssueDelete(register(), 'b1')
    if (typeof made === 'string') throw new Error(made)
    return made
  }

  it('Move: a markup through the inverse alignment onto the revision before', () => {
    const next = deleteIssueRecords(
      plan(),
      'a',
      content([markup('m1', 'a1', 1, 1), markup('m2', 'a2', 30, 40)]),
      'move',
    )!
    expect(next.markups[0]).toEqual(markup('m1', 'a1', 1, 1))
    const moved = next.markups[1] as PdfMarkup & { geometry: { start: { x: number; y: number } } }
    expect(moved.pageId).toBe('a1')
    expect(moved.geometry.start.x).toBeCloseTo(20)
    expect(moved.geometry.start.y).toBeCloseTo(20)
  })

  it('Move without an alignment: unchanged onto the revision before', () => {
    const next = deleteIssueRecords(plan(), 's', content([markup('m', 's2', 30, 40)]), 'move')!
    expect(next.markups).toEqual([{ ...markup('m', 's2', 30, 40), pageId: 's1' }])
  })

  it('Delete: the markups on the issue’s revisions go, the others stay', () => {
    const next = deleteIssueRecords(
      plan(),
      'a',
      content([markup('m1', 'a1'), markup('m2', 'a2'), markup('m3', 'a3')]),
      'delete',
    )!
    expect(next.markups.map((each) => each.id)).toEqual(['m1', 'm3'])
  })

  it('a sheet only in the issue loses every record; untouched sheets give null', () => {
    expect(deleteIssueRecords(plan(), 'e', content([markup('m', 'e2')]), 'move')).toEqual(
      content([]),
    )
    expect(deleteIssueRecords(plan(), 'a', content([markup('m', 'a3')]), 'move')).toBeNull()
    expect(deleteIssueRecords(plan(), 'x', content([markup('m', 'x1')]), 'move')).toBeNull()
  })

  it('the records Move puts onto the revision before unchanged (IO18), none for Delete', () => {
    const made = plan()
    const [sheetId, moves] = [...made.moves].find(([, list]) =>
      list.some((move) => move.transform === null),
    )!
    const move = moves.find((each) => each.transform === null)!
    const given = content([markup('u', move.from), markup('k', move.to)])
    expect([...unalignedIssueRecords(made, sheetId, given, 'move')]).toEqual([['u', move.to]])
    expect(unalignedIssueRecords(made, sheetId, given, 'delete').size).toBe(0)
    expect(unalignedIssueRecords(made, 'a', content([markup('m2', 'a2')]), 'move').size).toBe(0)
  })

  it('counts current revisions, removed sheets, their markups and the issue’s markups', () => {
    const pages: Record<string, number> = { a2: 2, s2: 1, p2: 0, e2: 12 }
    const counts = issueDeleteCounts(plan(), (ids) =>
      ids.reduce((sum, id) => sum + (pages[id] ?? 0), 0),
    )
    expect(counts).toEqual({
      currentChanged: 1,
      removedSheets: 1,
      removedSheetMarkups: 12,
      markups: 3,
      unaligned: 1,
    })
  })
})

describe('Delete as one undo step of the project store (IO-7, IO12)', () => {
  async function opened(load: readonly string[]) {
    const fixture = await projectFixture()
    let project: ProjectDocument = {
      ...fixture.project,
      // A-101 is only in Bulletin 1 here, so the delete removes it.
      sheets: fixture.project.sheets!.map((sheet) =>
        sheet.id === SHEETS.a
          ? { ...sheet, revisions: sheet.revisions.map((r) => ({ ...r, issueId: 'bulletin-1' })) }
          : sheet,
      ),
    }
    const store = fixture.open({
      project: () => project,
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next) {
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load(load)
    const stored = async (sheetId: string) =>
      (await fixture.storage.getRecords(PROJECT_ID, [sheetId])).get(sheetId)?.markups as
        | PdfMarkup[]
        | undefined
    return { store, project: () => project, stored, storage: fixture.storage }
  }

  for (const markups of ['move', 'delete'] as const)
    it(`${markups === 'move' ? 'Move' : 'Delete'} markups: committed, saved, and Undo restores register and records`, async () => {
      const { store, project, stored } = await opened([SHEETS.a, SHEETS.s])
      const base = store.registerState()
      const before = {
        a: (await stored(SHEETS.a))!.map((each) => each.id),
        s: (await stored(SHEETS.s))!.map((each) => `${each.id}@${each.pageId}`),
      }
      expect(before.a.length).toBeGreaterThan(0)
      expect(before.s.length).toBeGreaterThan(0)

      const result = await commitIssueDelete(store, 'bulletin-1', markups)
      expect(result.status).toBe('committed')
      expect(store.registerState().sheets.map((sheet) => sheet.id)).toEqual([SHEETS.s, SHEETS.m])
      expect(store.registerState().issues.map((issue) => issue.id)).toEqual(['issue-1'])
      await store.flush()
      expect(project().sheets?.map((sheet) => sheet.id)).toEqual([SHEETS.s, SHEETS.m])
      expect(await stored(SHEETS.a)).toEqual([])
      const s = (await stored(SHEETS.s))!
      if (markups === 'move') {
        expect(s.length).toBe(before.s.length)
        expect(new Set(s.map((each) => each.pageId))).toEqual(new Set(['page-2-old']))
      } else expect(s.filter((each) => each.pageId === 'page-2')).toEqual([])

      expect(store.undo()).toBe(true)
      expect(store.registerState()).toBe(base)
      await store.flush()
      expect(project().issues?.map((issue) => issue.id)).toEqual(['issue-1', 'bulletin-1'])
      expect((await stored(SHEETS.a))!.map((each) => each.id)).toEqual(before.a)
      expect((await stored(SHEETS.s))!.map((each) => `${each.id}@${each.pageId}`)).toEqual(before.s)
    })

  it('markups moved unchanged (no alignment) are flagged for the session; Undo clears the flag', async () => {
    const { store, storage } = await opened([SHEETS.a, SHEETS.s])
    const unalignedFlags = () =>
      [...revisionFlagsOf(store.viewOf())].filter(([, flags]) =>
        flags.some((flag) => flag.kind === 'stays' && flag.reason === 'unaligned'),
      )
    expect(unalignedFlags()).toEqual([])
    const records = (await storage.getRecords(PROJECT_ID, [SHEETS.s])).get(SHEETS.s)!
    const onNew = (
      [...records.markups, ...records.groups, ...records.calibrations] as {
        id: string
        pageId: string
      }[]
    )
      .filter((each) => each.pageId === 'page-2')
      .map((each) => each.id)
    expect(onNew.length).toBeGreaterThan(0)
    expect((await commitIssueDelete(store, 'bulletin-1', 'move')).status).toBe('committed')
    expect(
      unalignedFlags()
        .map(([id]) => id)
        .sort(),
    ).toEqual(onNew.sort())
    expect(store.undo()).toBe(true)
    expect(unalignedFlags()).toEqual([])
    expect(store.redo()).toBe(true)
    expect(unalignedFlags().length).toBe(onNew.length)
  })

  it('Delete markups flags nothing', async () => {
    const { store } = await opened([SHEETS.a, SHEETS.s])
    expect((await commitIssueDelete(store, 'bulletin-1', 'delete')).status).toBe('committed')
    expect(
      [...revisionFlagsOf(store.viewOf()).values()].flat().filter((flag) => flag.kind === 'stays'),
    ).toEqual([])
  })

  it('the last issue: the project is saved without sheets or issues (valid), and Undo brings them back', async () => {
    const { store, project, stored } = await opened([SHEETS.a, SHEETS.s])
    const before = project()
    expect((await commitIssueDelete(store, 'bulletin-1', 'delete')).status).toBe('committed')
    expect((await commitIssueDelete(store, 'issue-1', 'delete')).status).toBe('committed')
    expect(store.registerState()).toEqual({ sheets: [], issues: [] })
    const flushed = await store.flush()
    expect(flushed.register).toBe('saved')
    expect(project().sheets).toBeUndefined()
    expect(project().issues).toBeUndefined()
    expect(projectDocumentErrors(project())).toEqual([])
    expect(await stored(SHEETS.s)).toEqual([])
    expect(store.undo()).toBe(true)
    expect(store.undo()).toBe(true)
    await store.flush()
    expect(project().issues).toEqual(before.issues)
    expect(project().sheets).toEqual(before.sheets)
    expect((await stored(SHEETS.s))!.length).toBeGreaterThan(0)
  })

  it('works on sheets that are not loaded (records patched in the background)', async () => {
    const { store, stored } = await opened([])
    const result = await commitIssueDelete(store, 'bulletin-1', 'delete')
    expect(result.status).toBe('committed')
    await Promise.all(store.jobs().map((job) => job.finished))
    await store.flush()
    expect(await stored(SHEETS.a)).toEqual([])
    expect(store.undo()).toBe(true)
    await Promise.all(store.jobs().map((job) => job.finished))
    await store.flush()
    expect((await stored(SHEETS.a))!.length).toBeGreaterThan(0)
  })

  it('the deleteIssue records callback is pure (may run twice)', () => {
    const done = deleteIssue(register(), 'b1', 'move')
    if (typeof done === 'string') throw new Error(done)
    const given = content([markup('m2', 'a2', 30, 40)])
    expect(done.records('a', given)).toEqual(done.records('a', given))
    expect(given.markups[0]!.pageId).toBe('a2')
  })
})
