/**
 * Move and Edit of an issue: `moveIssue` to the start, past one issue and past several; IO7's
 * count; alignments that name no earlier revision dropped; the refused name; both as one undo step
 * of the project store.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectDocument } from '../../persistence/project-document'
import type {
  ProjectSheet,
  ProjectSheetRevision,
  RevisionAlignment,
} from '../../persistence/project-register'
import { projectDocumentRegisterSource } from '../store/project-register-source'
import { projectFixture, SHEETS } from '../store/project-test-fixtures'
import {
  commitIssueEdit,
  commitIssueMove,
  currentChangedSheets,
  editIssue,
  ISSUE_EDIT_REFUSALS,
  moveIssue,
} from './issue-edit'

/** Issue 1, Bulletins 1, 2 and 4. */
const issues = [
  { id: 'i1', name: 'Issue 1', date: '2026-01-10', documentIds: ['cd'] },
  { id: 'b1', name: 'Bulletin 1', date: '2026-02-01', documentIds: ['b1'] },
  { id: 'b2', name: 'Bulletin 2', date: '2026-03-01', documentIds: ['b2'] },
  { id: 'b4', name: 'Bulletin 4', date: '2026-04-01', documentIds: ['b4'] },
]

const aligned = (fromRevision: string): RevisionAlignment => ({
  fromRevision,
  transform: { scale: 1, rotationDeg: 0, translateMm: { x: 1, y: 2 } },
  method: 'grid',
  residualMm: 0.1,
  confidence: 'auto-good',
})

const revision = (pageId: string, issueId: string, from?: string): ProjectSheetRevision => ({
  documentId: 'doc',
  pageId,
  issueId,
  ...(from ? { alignment: aligned(from) } : {}),
})

const register = () => ({
  issues,
  sheets: [
    // A-101 in every issue.
    {
      id: 'a',
      number: 'A-101',
      revisions: [
        revision('a1', 'i1'),
        revision('a2', 'b1', 'a1'),
        revision('a3', 'b2', 'a2'),
        revision('a4', 'b4', 'a3'),
      ],
    },
    // S-201 in Issue 1 and Bulletin 4.
    {
      id: 's',
      number: 'S-201',
      revisions: [revision('s1', 'i1'), revision('s4', 'b4', 's1')],
    },
    // M-301 only in Issue 1.
    { id: 'm', number: 'M-301', revisions: [revision('m1', 'i1')] },
  ] satisfies ProjectSheet[],
})

const pagesOf = (sheets: readonly ProjectSheet[], id: string) =>
  sheets.find((sheet) => sheet.id === id)!.revisions.map((each) => each.pageId)

describe('Move of an issue (IO-6)', () => {
  it('moves an issue to the start: its revisions first, a first revision loses its alignment', () => {
    const before = register()
    const moved = moveIssue(before, 'b4', { kind: 'start' })
    if (typeof moved === 'string') throw new Error(moved)
    expect(moved.issues.map((issue) => issue.id)).toEqual(['b4', 'i1', 'b1', 'b2'])
    expect(pagesOf(moved.sheets, 'a')).toEqual(['a4', 'a1', 'a2', 'a3'])
    expect(pagesOf(moved.sheets, 's')).toEqual(['s4', 's1'])
    const a = moved.sheets.find((sheet) => sheet.id === 'a')!.revisions
    // a4 is first: no alignment. a1 kept none; a2 and a3 keep theirs (from an earlier revision).
    expect(a[0]!.alignment).toBeUndefined()
    expect(a[2]!.alignment?.fromRevision).toBe('a1')
    // S-201 and A-101 get another current revision; M-301 is untouched (the same object).
    expect(currentChangedSheets(before, moved)).toEqual(['a', 's'])
    expect(moved.sheets[2]).toBe(before.sheets[2])
  })

  it('moves an issue past one issue', () => {
    const before = register()
    const moved = moveIssue(before, 'b1', { kind: 'after', issueId: 'b2' })
    if (typeof moved === 'string') throw new Error(moved)
    expect(moved.issues.map((issue) => issue.id)).toEqual(['i1', 'b2', 'b1', 'b4'])
    expect(pagesOf(moved.sheets, 'a')).toEqual(['a1', 'a3', 'a2', 'a4'])
    const a = moved.sheets.find((sheet) => sheet.id === 'a')!.revisions
    // a3's alignment from a2 now names a later revision: dropped. a2's from a1 stays (pending).
    expect(a[1]!.alignment).toBeUndefined()
    expect(a[2]!.alignment?.fromRevision).toBe('a1')
    expect(a[3]!.alignment?.fromRevision).toBe('a3')
    // No current revision changes: no warning.
    expect(currentChangedSheets(before, moved)).toEqual([])
    // A sheet without a revision of the issue is the same object.
    expect(moved.sheets[1]).toBe(before.sheets[1])
  })

  it('moves an issue past several, to the end: it becomes current where it is', () => {
    const before = register()
    const moved = moveIssue(before, 'i1', { kind: 'after', issueId: 'b4' })
    if (typeof moved === 'string') throw new Error(moved)
    expect(moved.issues.map((issue) => issue.id)).toEqual(['b1', 'b2', 'b4', 'i1'])
    expect(pagesOf(moved.sheets, 'a')).toEqual(['a2', 'a3', 'a4', 'a1'])
    expect(pagesOf(moved.sheets, 's')).toEqual(['s4', 's1'])
    expect(currentChangedSheets(before, moved)).toEqual(['a', 's'])
    // M-301 has only Issue 1: unchanged.
    expect(moved.sheets.find((sheet) => sheet.id === 'm')).toBe(
      before.sheets.find((sheet) => sheet.id === 'm'),
    )
  })

  it('leaves the register as it is at the issue’s own place, and refuses unknown issues', () => {
    const before = register()
    const same = moveIssue(before, 'b2', { kind: 'after', issueId: 'b1' })
    if (typeof same === 'string') throw new Error(same)
    expect(same.sheets).toBe(before.sheets)
    expect(same.issues).toBe(before.issues)
    expect(moveIssue(before, 'gone', { kind: 'start' })).toBe(ISSUE_EDIT_REFUSALS.noIssue)
    expect(moveIssue(before, 'b1', { kind: 'after', issueId: 'gone' })).toBe(
      ISSUE_EDIT_REFUSALS.noPlace,
    )
  })
})

describe('Edit of an issue (IO-6)', () => {
  it('changes the name, date and phase, trimmed', () => {
    const edited = editIssue(register(), 'b2', {
      name: '  Bulletin 2A ',
      date: '2026-03-02',
      phase: 'Addendum',
    })
    if (typeof edited === 'string') throw new Error(edited)
    expect(edited.issues[2]).toEqual({
      id: 'b2',
      name: 'Bulletin 2A',
      date: '2026-03-02',
      phase: 'Addendum',
      documentIds: ['b2'],
    })
    const cleared = editIssue(edited, 'b2', {
      name: 'Bulletin 2A',
      date: '2026-03-02',
      phase: null,
    })
    if (typeof cleared === 'string') throw new Error(cleared)
    expect(cleared.issues[2]).not.toHaveProperty('phase')
  })

  it('refuses a name another issue has, trimmed and case-insensitive; its own name is fine', () => {
    expect(editIssue(register(), 'b2', { name: ' bulletin 1 ', date: '2026-03-01' })).toBe(
      ISSUE_EDIT_REFUSALS.nameTaken('Bulletin 1'),
    )
    const same = editIssue(register(), 'b2', { name: 'BULLETIN 2', date: '2026-03-01' })
    expect(typeof same).toBe('object')
    expect(editIssue(register(), 'b2', { name: ' ', date: '2026-03-01' })).toBe(
      ISSUE_EDIT_REFUSALS.noName,
    )
    expect(editIssue(register(), 'b2', { name: 'B2', date: 'March' })).toBe(
      ISSUE_EDIT_REFUSALS.badDate,
    )
  })
})

describe('Move and Edit as undo steps of the project store (IO-6, IO12)', () => {
  async function opened() {
    const fixture = await projectFixture()
    let project = fixture.project
    const store = fixture.open({
      project: () => project,
      register: projectDocumentRegisterSource({
        project: () => project,
        async save(next: ProjectDocument) {
          project = next
          return 'saved'
        },
      }),
    })
    await store.ready
    await store.load([SHEETS.s])
    return { store, project: () => project }
  }

  it('Move: one step; Undo restores the register and the records as they were', async () => {
    const { store, project } = await opened()
    const base = store.registerState()
    const records = store.viewOf().records.markups.map((markup) => markup.id)
    const result = await commitIssueMove(store, 'bulletin-1', { kind: 'start' })
    expect(result.status).toBe('committed')
    expect(store.registerState().issues.map((issue) => issue.id)).toEqual(['bulletin-1', 'issue-1'])
    expect(pagesOf(store.registerState().sheets, SHEETS.s)).toEqual(['page-2', 'page-2-old'])
    await store.flush()
    expect(project().issues?.map((issue) => issue.id)).toEqual(['bulletin-1', 'issue-1'])

    expect(store.undo()).toBe(true)
    expect(store.registerState()).toBe(base)
    expect(store.viewOf().records.markups.map((markup) => markup.id)).toEqual(records)
    await store.flush()
    expect(project().issues?.map((issue) => issue.id)).toEqual(['issue-1', 'bulletin-1'])
  })

  it('Edit: one step, undone; a taken name is refused without a step', async () => {
    const { store } = await opened()
    const base = store.registerState()
    expect(
      await commitIssueEdit(store, 'bulletin-1', { name: 'issue 1', date: '2026-10-01' }),
    ).toEqual({ status: 'refused', message: ISSUE_EDIT_REFUSALS.nameTaken('Issue 1') })
    expect(store.canUndo).toBe(false)
    const result = await commitIssueEdit(store, 'bulletin-1', {
      name: 'Bulletin 1A',
      date: '2026-10-02',
    })
    expect(result.status).toBe('committed')
    expect(store.registerState().issues[1]?.name).toBe('Bulletin 1A')
    expect(store.undo()).toBe(true)
    expect(store.registerState()).toBe(base)
  })
})
