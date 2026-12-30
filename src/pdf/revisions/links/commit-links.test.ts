/**
 * Apply of the Revision links dialog: fixes and level edits are one undo step of the project store,
 * whichever are pending; a refusal changes nothing. And the plan's example run through the pure
 * parts: New sheet, Accept suggestion, the rows after it, Check 3 sheets….
 */
import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../../persistence/project-document'
import type { ProjectLevel } from '../../../persistence/project-levels'
import { projectDocumentRegisterSource } from '../../store/project-register-source'
import { projectFixture, SHEETS } from '../../store/project-test-fixtures'
import { commitRevisionLinks, movedLevelFields } from './commit-links'
import { revisionLinkProblemsOfIssue } from './dialog-model'
import { applyRevisionLinkFixes } from './link-fixes'
import { type LevelEdit } from './revision-links-levels-tab'
import { type RevisionLinkIndex, revisionLinkRows } from './rows'

const level = (name: string, order: number): ProjectLevel => ({
  id: `id-${order}`,
  name,
  order,
  status: 'confirmed',
})
const LEVELS = [level('LEVEL 12', 0), level('LEVEL 13', 1), level('LEVEL 14', 2)]
const PAIR = { issueId: 'i1', name: 'L14', otherIssueId: 'i2', otherName: 'L14' }
const NOT_SAME: LevelEdit = { kind: 'not-same', pair: PAIR }

describe('commitRevisionLinks on the project store', () => {
  async function opened() {
    const fixture = await projectFixture()
    let doc: ProjectDocument = { ...fixture.project, levels: LEVELS }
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
    let refuseSave = false
    const deps = () => ({
      store,
      project: doc,
      editLevels: async (change: (project: ProjectDocument) => ProjectDocument) => {
        if (refuseSave) return 'Refused.'
        doc = change(doc)
        return null
      },
    })
    const settle = async () => {
      for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done))
      await store.flush()
    }
    return { store, doc: () => doc, deps, settle, refuse: () => (refuseSave = true) }
  }
  const RENAME = { kind: 'rename', sheetId: SHEETS.s, number: 'S-999' } as const

  it('fixes and level edits: one Undo takes both back, one Redo brings both', async () => {
    const { store, doc, deps, settle } = await opened()
    const start = doc()
    expect((await commitRevisionLinks(deps(), [RENAME], [NOT_SAME])).status).toBe('committed')
    await settle()
    expect(doc().levelsNotSame).toEqual([PAIR])
    expect(doc().sheets!.find((sheet) => sheet.id === SHEETS.s)!.number).toBe('S-999')

    expect(store.undo()).toBe(true)
    await settle()
    expect(doc().levelsNotSame).toBeUndefined()
    expect(doc().sheets).toEqual(start.sheets)
    // Nothing more of it left on the history.
    expect(store.canUndo).toBe(false)

    expect(store.redo()).toBe(true)
    await settle()
    expect(doc().levelsNotSame).toEqual([PAIR])
    expect(doc().sheets!.find((sheet) => sheet.id === SHEETS.s)!.number).toBe('S-999')
  })

  it('level edits alone are one step of the same history', async () => {
    const { store, doc, deps, settle } = await opened()
    const start = doc()
    expect((await commitRevisionLinks(deps(), [], [NOT_SAME])).status).toBe('committed')
    await settle()
    expect(doc().levelsNotSame).toEqual([PAIR])
    expect(doc().sheets).toEqual(start.sheets)
    expect(store.undo()).toBe(true)
    await settle()
    expect(doc().levelsNotSame).toBeUndefined()
  })

  it('a level refusal changes nothing; a refused save takes the step back', async () => {
    const { store, doc, deps, refuse, settle } = await opened()
    const base = store.registerState()
    const bad: LevelEdit = { kind: 'remove-rule', id: 'none' }
    const refused = await commitRevisionLinks(deps(), [RENAME], [bad])
    expect(refused.status).toBe('refused')
    expect(store.registerState()).toBe(base)

    refuse()
    expect(await commitRevisionLinks(deps(), [RENAME], [NOT_SAME])).toEqual({
      status: 'refused',
      message: 'Refused.',
    })
    await settle()
    expect(doc().sheets!.find((sheet) => sheet.id === SHEETS.s)!.number).not.toBe('S-999')
    expect(doc().levelsNotSame).toBeUndefined()
  })

  it('no fixes and no level edits: no change', async () => {
    const { deps } = await opened()
    expect(await commitRevisionLinks(deps(), [], [])).toEqual({ status: 'no-change' })
  })
})

describe('movedLevelFields', () => {
  const before = { levels: LEVELS }
  const renamed = LEVELS.map((each) => (each.id === 'id-1' ? { ...each, name: 'LEVEL 13A' } : each))
  const after = { levels: renamed, levelsNotSame: [PAIR] }
  it('takes back what the step changed and leaves a later change of another level', () => {
    const later = renamed.map((each) => (each.id === 'id-2' ? { ...each, name: 'ROOF' } : each))
    const moved = movedLevelFields({ levels: later, levelsNotSame: [PAIR] }, after, before)
    expect(moved.levels!.map((each) => each.name)).toEqual(['LEVEL 12', 'LEVEL 13', 'ROOF'])
    expect(moved.levelsNotSame).toBeUndefined()
  })
  it('is the project itself when nothing moves', () => {
    const project = { levels: LEVELS }
    expect(movedLevelFields(project, before, before)).toBe(project)
  })
})

describe('the plan’s example: S2.B8A is another area, S2.B8C the real revision', () => {
  const revision = (sheet: string, issueId: string, failedFrom?: string) => ({
    documentId: `doc-${issueId}`,
    pageId: `${issueId}/${sheet}`,
    issueId,
    ...(failedFrom
      ? {
          alignment: {
            fromRevision: failedFrom,
            transform: { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
            method: 'grid' as const,
            residualMm: 9,
            confidence: 'failed' as const,
          },
        }
      : {}),
  })
  const project = (): ProjectDocument => ({
    ...createProjectDocument({ name: 'Tower' }),
    issues: [
      { id: '80CD', name: '80CD', date: '2026-01-01', documentIds: ['doc-80CD'] },
      { id: '100CD', name: '100CD', date: '2026-02-01', documentIds: ['doc-100CD'] },
    ],
    sheets: [
      {
        id: 'b8a',
        number: 'S2.B8A',
        revisions: [revision('S2.B8A', '80CD'), revision('S2.B8A', '100CD', '80CD/S2.B8A')],
      },
      { id: 'b8c', number: 'S2.B8C', revisions: [revision('S2.B8C', '100CD')] },
    ],
  })
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
  const facts = (title: string, numbers: string[]) => ({
    title,
    level: 'LEVEL B8',
    planGrids: [[numbers, ['A', 'B', 'C', 'D']]] as [string[], string[]][],
    viewTitles: [title],
  })
  const FACTS: Record<string, ReturnType<typeof facts>> = {
    '80CD/S2.B8A': facts('Level B8 plan – Sector A', range(1, 7)),
    '100CD/S2.B8A': facts('Level B8 plan – North', range(7, 14)),
    '100CD/S2.B8C': facts('Level B8 plan – Sector A', range(1, 7)),
  }
  const index: RevisionLinkIndex = { factsOf: (pageId) => FACTS[pageId] ?? null }

  it('New sheet, then Accept suggestion, leaves each drawing on its sheet', () => {
    const start = project()
    const rows = revisionLinkRows(start, '100CD', '80CD', index, { all: true })
    const suggested = rows.find((row) => row.status === 'suggested')!
    expect(suggested.newer!.number).toBe('S2.B8C')
    expect(suggested.older!.sheetId).toBe('b8a')

    const applied = applyRevisionLinkFixes(start, [
      {
        kind: 'new-sheet',
        revision: { documentId: 'doc-100CD', pageId: '100CD/S2.B8A' },
        newSheetId: 'north',
      },
      // What the dialog's Accept writes for the row.
      {
        kind: 'link',
        revision: { documentId: suggested.newer!.documentId, pageId: suggested.newer!.pageId },
        toSheetId: suggested.older!.sheetId,
      },
    ])
    if (!applied.ok) throw new Error(applied.reason)
    const pages = Object.fromEntries(
      applied.project.sheets!.map((sheet) => [
        sheet.id,
        sheet.revisions.map((each) => each.pageId),
      ]),
    )
    expect(pages).toEqual({
      b8a: ['80CD/S2.B8A', '100CD/S2.B8C'],
      north: ['100CD/S2.B8A'],
    })
    // S2.B8C's sheet is gone, its number kept as the old sheet's alias (RL9).
    expect(applied.project.sheets!.find((sheet) => sheet.id === 'b8a')!.aliases).toContain('S2.B8C')
  })

  it('counts the problems the intake panel offers (RL7), with no pair none', async () => {
    const start = project()
    const sheets = { indexDocumentOf: () => null }
    expect(await revisionLinkProblemsOfIssue(start, '100CD', sheets, null)).toBeGreaterThan(0)
    const lone = { ...start, issues: start.issues!.slice(0, 1) }
    expect(await revisionLinkProblemsOfIssue(lone, '80CD', sheets, null)).toBe(0)
  })
})
