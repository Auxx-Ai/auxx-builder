/**
 * Sign-off, on the real `SetEditor`: one undo step for each act, roles held by the port, and no
 * number touched.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createProjectDocument,
  type ProjectDocument,
  reviseProjectDocument,
} from '../persistence/project-document'
import { SetEditor } from '../persistence/set-editor'
import {
  lastTakeoffIssue,
  plansDateOf,
  withSheetPatches,
} from '../project-records/takeoff-sign-off'
import type { TakeoffElement } from './contract/reader'
import type { TakeoffRow } from './contract/row'
import type { TakeoffRefusal } from './contract/write-port'
import { workbookGrid } from './element-grid'
import type { TakeoffElementSetup } from './row-model'
import { createTakeoffSignOff, type SignOffPart } from './sign-off'
import { takeoffRowDigest } from './sign-off-changes'
import type { WorkbookRead } from './workbook-read'

const PROJECT = 'proj-1'
const row = (id: string, area: number, label = id): TakeoffRow => ({
  id: `markup:d:${id}`,
  projectId: PROJECT,
  source: {
    kind: 'measured',
    scope: { id: 'd', kind: 'document' },
    markupId: id,
    pageId: 'p',
    zones: [],
  },
  label,
  condition: { id: 'c', name: 'Deck', kind: 'area' },
  status: 'priced',
  priced: true,
  categories: {},
  measures: { Area: { value: area, origin: 'measured' } },
  inputs: {},
})
const setup: TakeoffElementSetup = {
  sets: [],
  inputs: [],
  conditions: [
    { scope: { id: 'd', kind: 'document' }, id: 'c', name: 'Deck', kind: 'area', priced: true },
  ],
}
const element: TakeoffElement = {
  id: 'decks',
  label: 'Decks',
  selector: { conditions: [] },
  revision: '1',
  rowCount: 2,
  standing: [],
  totals: [],
}

function harness() {
  let saved: ProjectDocument = reviseProjectDocument(
    createProjectDocument({ name: 'Job', documentId: PROJECT }),
    (draft) => {
      draft.team = [{ id: 'team-ann', name: 'Ann' }]
      draft.takeoffRows = {
        revision: 3,
        corrections: [{ rowId: 'markup:d:a', measure: 'Area', value: 90, at: 'then' }],
      }
    },
  )
  const library = {
    readProject: async () => structuredClone(saved),
    saveProject: async (next: ProjectDocument) => {
      saved = structuredClone(next)
      return saved
    },
  } as never
  const editor = new SetEditor(library, () => null)
  const refusals: Record<SignOffPart, TakeoffRefusal | null> = { author: null, review: null }
  let rows = [row('a', 1e6), row('b', 2e6)]
  const coverage = { complete: true, sheets: 0, covered: 0 } as WorkbookRead['coverage']
  const state = { coverage }
  const readWorkbook = vi.fn(
    async (): Promise<WorkbookRead> => ({
      summary: {} as never,
      coverage: state.coverage,
      sheets: [
        {
          element,
          rows,
          setup,
          grid: workbookGrid({ rows, setup }),
        },
      ],
    }),
  )
  const changed = vi.fn()
  const port = createTakeoffSignOff({
    editor,
    refusal: (_, part) => refusals[part],
    readWorkbook,
    changed,
    now: () => new Date('2026-10-31T12:00:00.000Z'),
    newId: () => 'issue-id',
  })
  const patch = { elementId: 'decks', label: 'Decks' }
  return {
    port,
    editor,
    refusals,
    patch,
    changed,
    state,
    project: () => saved,
    setRows: (next: TakeoffRow[]) => {
      rows = next
    },
  }
}

const ROLE: TakeoffRefusal = { code: 'role', message: 'Your role says no.' }

describe('a sign-off', () => {
  it('is one undo step, and one redo, for several sheets at once', async () => {
    const { port, editor, patch, project, changed } = harness()
    const before = project()
    const outcome = await port.setSheets(PROJECT, [
      { ...patch, takeoffBy: 'Ann', plansDated: '2026-10-01' },
      { elementId: 'walls', label: 'Walls', reviewedBy: 'Ben' },
    ])
    expect(outcome).toMatchObject({
      ok: true,
      undo: { kind: 'project', projectId: PROJECT, label: 'Sign off takeoff' },
    })
    expect(changed).toHaveBeenCalledTimes(1)
    expect(project().takeoffSignOff?.sheets).toEqual([
      {
        elementId: 'decks',
        label: 'Decks',
        takeoffBy: { name: 'Ann', at: '2026-10-31T12:00:00.000Z', teamMemberId: 'team-ann' },
        plansDated: '2026-10-01',
      },
      {
        elementId: 'walls',
        label: 'Walls',
        reviewedBy: { name: 'Ben', at: '2026-10-31T12:00:00.000Z' },
      },
    ])
    expect(editor.nextStep(PROJECT)).toBe('Sign off takeoff')
    expect(await editor.undo(PROJECT)).toMatchObject({ ok: true })
    expect(project().takeoffSignOff).toBeUndefined()
    expect(project().takeoffRows).toEqual(before.takeoffRows)
    expect(editor.nextStep(PROJECT)).toBeNull()
    await editor.undo(PROJECT, true)
    expect(project().takeoffSignOff?.sheets).toHaveLength(2)
  })

  it('makes no step when nothing differs, and keeps the first date of a name signed again', async () => {
    const { port, editor, patch, project } = harness()
    await port.setSheets(PROJECT, [{ ...patch, reviewedBy: 'Ben' }])
    const held = project().revisionId
    expect(await port.setSheets(PROJECT, [{ ...patch, reviewedBy: ' Ben ' }])).toEqual({
      ok: true,
      undo: null,
    })
    expect(project().revisionId).toBe(held)
    await editor.undo(PROJECT)
    expect(editor.nextStep(PROJECT)).toBeNull()
  })

  it('clears what null names, and leaves no record when nothing stays', async () => {
    const { port, patch, project } = harness()
    await port.setSheets(PROJECT, [{ ...patch, takeoffBy: 'Ann', plansDated: '2026-10-01' }])
    await port.setSheets(PROJECT, [{ ...patch, takeoffBy: null }])
    expect(project().takeoffSignOff?.sheets?.[0].takeoffBy).toBeUndefined()
    await port.setSheets(PROJECT, [{ ...patch, plansDated: null }])
    expect(project().takeoffSignOff).toBeUndefined()
  })

  it('changes no number: only the sign-off differs', async () => {
    const { port, patch, project } = harness()
    const before = project()
    await port.setSheets(PROJECT, [{ ...patch, reviewedBy: 'Ben', takeoffBy: 'Ann' }])
    await port.issue(PROJECT, { by: 'Ben' })
    const { takeoffSignOff, revisionId, modifiedAt, ...after } = project()
    const { revisionId: _r, modifiedAt: _m, ...was } = before
    expect(takeoffSignOff).toBeDefined()
    expect(after).toEqual(was)
  })
})

describe('roles (WB11)', () => {
  it('a Reviewer sets Reviewed by and issues, but not Takeoff by or Plans dated', async () => {
    const { port, refusals, patch, project } = harness()
    refusals.author = ROLE
    for (const refused of [
      { ...patch, takeoffBy: 'Ann' },
      { ...patch, plansDated: '2026-10-01' },
      { ...patch, reviewedBy: 'Ben', takeoffBy: 'Ann' },
    ])
      expect(await port.setSheets(PROJECT, [refused])).toEqual({ ok: false, refusal: ROLE })
    expect(project().takeoffSignOff).toBeUndefined()
    expect(await port.setSheets(PROJECT, [{ ...patch, reviewedBy: 'Ben' }])).toMatchObject({
      ok: true,
    })
    expect(await port.issue(PROJECT, { by: 'Ben' })).toMatchObject({ ok: true })
    expect(project().takeoffSignOff?.issues).toHaveLength(1)
  })

  it('a Viewer sets nothing and issues nothing', async () => {
    const { port, refusals, patch, project } = harness()
    refusals.author = ROLE
    refusals.review = ROLE
    const before = project().revisionId
    expect(await port.setSheets(PROJECT, [{ ...patch, reviewedBy: 'Ben' }])).toEqual({
      ok: false,
      refusal: ROLE,
    })
    expect(await port.issue(PROJECT, { by: 'Ben' })).toEqual({ ok: false, refusal: ROLE })
    expect(project().revisionId).toBe(before)
    expect((await port.read(PROJECT)).refusals).toEqual({ author: ROLE, review: ROLE })
  })
})

describe('an issue and what changed since', () => {
  it('is one step, numbered, and compares rows and shown totals', async () => {
    const { port, editor, patch, project, setRows } = harness()
    await port.setSheets(PROJECT, [{ ...patch, takeoffBy: 'Ann' }])
    expect(await port.changes(PROJECT)).toBeNull()
    expect(await port.issue(PROJECT, { by: 'Ben', note: '100% CD' })).toMatchObject({
      ok: true,
      undo: { label: 'Issue takeoff' },
    })
    const issue = lastTakeoffIssue(project().takeoffSignOff)!
    expect(issue).toMatchObject({ number: 1, by: 'Ben', note: '100% CD' })
    expect(issue.sheets[0]).toMatchObject({ elementId: 'decks', takeoffBy: 'Ann', rowCount: 2 })
    expect(await port.changes(PROJECT)).toMatchObject({ sheets: [] })

    setRows([row('a', 1.5e6), row('c', 3e6, 'New one')])
    const changes = await port.changes(PROJECT)
    if (!changes || 'refusal' in changes) throw new Error('No changes.')
    const [sheet] = changes.sheets
    expect(sheet.changed.map((entry) => entry.id)).toEqual(['markup:d:a'])
    expect(sheet.added).toEqual([{ id: 'markup:d:c', label: 'New one' }])
    expect(sheet.removed.map((entry) => entry.label)).toEqual(['b'])
    expect(sheet.totals).toHaveLength(1)
    expect(sheet.totals[0].header).toMatch(/^Area/)

    await editor.undo(PROJECT)
    expect(project().takeoffSignOff?.issues).toBeUndefined()
  })

  it('keeps rows on the latest issue only', async () => {
    const { port, project } = harness()
    await port.issue(PROJECT, { by: 'Ben' })
    await port.issue(PROJECT, { by: 'Ben' })
    const [first, second] = project().takeoffSignOff!.issues!
    expect([first.number, second.number]).toEqual([1, 2])
    expect(first.sheets[0].rows).toBeUndefined()
    expect(second.sheets[0].rows).toHaveLength(2)
  })

  it('refuses a partial read and a blank name', async () => {
    const { port, state, project } = harness()
    expect(await port.issue(PROJECT, { by: '  ' })).toMatchObject({ ok: false })
    state.coverage = { complete: false, sheets: 4, covered: 2, message: 'Two sheets unread.' }
    const outcome = await port.issue(PROJECT, { by: 'Ben' })
    expect(outcome).toMatchObject({ ok: false, refusal: { code: 'unavailable' } })
    expect(project().takeoffSignOff).toBeUndefined()
  })

  it('a digest reads values, not labels or origins', () => {
    const base = row('a', 10)
    expect(takeoffRowDigest({ ...base })).toBe(takeoffRowDigest(row('a', 10, 'Renamed')))
    expect(takeoffRowDigest(base)).not.toBe(takeoffRowDigest(row('a', 11)))
  })
})

describe('the record', () => {
  it('reads a plans date in either way, and refuses what is none', () => {
    expect(plansDateOf('2026-10-30')).toBe('2026-10-30')
    expect(plansDateOf('10/3/2026')).toBe('2026-10-03')
    for (const bad of ['2026-02-30', '13/1/2026', 'soon', '']) expect(plansDateOf(bad)).toBeNull()
  })

  it('returns the same record when a patch changes nothing', () => {
    const stamp = { at: 'now' }
    const signOff = withSheetPatches(
      undefined,
      [{ elementId: 'a', label: 'A', plansDated: '2026-10-30' }],
      stamp,
    )
    expect(
      withSheetPatches(signOff, [{ elementId: 'a', label: 'A', plansDated: '2026-10-30' }], stamp),
    ).toBe(signOff)
    expect(
      withSheetPatches(undefined, [{ elementId: 'a', label: 'A', takeoffBy: null }], stamp),
    ).toBe(undefined)
  })
})
