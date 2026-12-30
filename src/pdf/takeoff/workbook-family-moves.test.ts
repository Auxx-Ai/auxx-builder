/** Bulk move as the workbook runs it: one undo step per history, none new. */
import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  type ProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { SetEditor } from '../../persistence/set-editor'
import { defaultMeasurementType } from '../model/measurement-type'
import { projectTakeoffOf } from '../project/takeoff-setup'
import {
  createWorkbookFamilyMoves,
  createWorkbookMoves,
  projectWithFamilyMove,
} from './workbook-family-moves'

const scope = { id: 'pdf-1', kind: 'document' as const }
/** What the families give (WE8: no pricing): a move takes it as any family field. */
const gives = { hiddenQuantities: [3] }

const condition = (id: string, extra: object = {}) => ({
  ...defaultMeasurementType('measure-area'),
  id,
  name: id,
  ...extra,
})

const start = (): ProjectDocument =>
  reviseProjectDocument(createProjectDocument({ name: 'Job', documentId: 'p' }), (draft) => {
    draft.takeoff = {
      conditions: {
        folders: [{ id: 'fam', name: 'Decks', parentId: null, order: 0, family: gives }],
        conditions: [condition('a'), condition('b')],
      },
    } as never
  })

function setup() {
  let stored = start()
  const library = {
    readProject: async () => structuredClone(stored),
    saveProject: async (next: ProjectDocument) => {
      stored = next
      return next
    },
    projectsContaining: async () => [],
  }
  const editor = new SetEditor(library as never, () => null)
  const ran: { documentId: string; label: string }[] = []
  const move = createWorkbookFamilyMoves({
    editor,
    files: {
      runSetup: async (documentId, _mutate, label) => {
        ran.push({ documentId, label })
        return {
          undo: { kind: 'file', documentId, label, lifetime: 'until-reload' },
        }
      },
    },
  })
  const type = (id: string) =>
    projectTakeoffOf(stored).conditions?.conditions.find((entry) => entry.id === id)
  return { editor, move, ran, type, stored: () => stored }
}

const request = (ids: string[], label = 'Move out of Unsorted') => ({
  projectId: 'p',
  familyId: 'fam',
  label,
  conditions: ids.map((conditionId) => ({ scope, conditionId })),
})

describe('a project’s conditions', () => {
  it('move in one step of the project’s history, taking the family’s values, and one undo takes them back', async () => {
    const { editor, move, type, stored } = setup()
    const before = structuredClone(projectTakeoffOf(stored()).conditions)
    const done = await move(request(['a', 'b']))
    expect(done.refused).toEqual([])
    expect(done.moved.map((entry) => entry.conditionId)).toEqual(['a', 'b'])
    expect(done.undo).toEqual([
      { kind: 'project', projectId: 'p', label: 'Move out of Unsorted', lifetime: 'until-reload' },
    ])
    expect(type('a')).toMatchObject({ folderId: 'fam', ...gives })
    expect(editor.nextStep('p')).toBe('Move out of Unsorted')
    expect((await editor.undo('p')).ok).toBe(true)
    expect(projectTakeoffOf(stored()).conditions).toEqual(before)
    expect((await editor.undo('p', true)).ok).toBe(true)
    expect(type('b')).toMatchObject({ folderId: 'fam', ...gives })
  })

  it('a project condition shown in two PDFs moves once', async () => {
    const { move, ran } = setup()
    const done = await move({
      ...request(['a']),
      conditions: [
        { scope, conditionId: 'a' },
        { scope: { id: 'pdf-2', kind: 'document' }, conditionId: 'a' },
      ],
    })
    expect(done.moved).toHaveLength(1)
    expect(done.undo).toHaveLength(1)
    expect(ran).toEqual([])
  })

  it('stays as it was on a refusal, with no step', async () => {
    const { editor, move, stored } = setup()
    const was = stored().revisionId
    const done = await move({ ...request(['a']), familyId: 'gone' })
    expect(done.moved).toEqual([])
    expect(done.undo).toEqual([])
    expect(done.refused[0]?.message).toMatch(/no longer exists/)
    expect(stored().revisionId).toBe(was)
    expect(editor.nextStep('p')).toBeNull()
  })
})

describe('a PDF’s own condition', () => {
  it('moves in that file’s history, one step per file, the project’s beside it', async () => {
    const { move, ran } = setup()
    const done = await move({
      ...request(['a']),
      conditions: [
        { scope, conditionId: 'a' },
        { scope, conditionId: 'own-1' },
        { scope, conditionId: 'own-2' },
        { scope: { id: 'pdf-2', kind: 'document' }, conditionId: 'own-3' },
      ],
    })
    expect(ran.map((entry) => entry.documentId)).toEqual(['pdf-1', 'pdf-2'])
    expect(done.undo.map((step) => step.kind)).toEqual(['project', 'file', 'file'])
  })

  it('on the project’s sheets, outside the setup, is refused', async () => {
    const { move } = setup()
    const done = await move({
      ...request([]),
      conditions: [{ scope: { id: 'p', kind: 'project' }, conditionId: 'default' }],
    })
    expect(done.refused).toEqual([
      { conditionId: 'default', message: 'This condition is not in the project’s setup.' },
    ])
  })
})

it('a project with no conditions refuses', () => {
  expect(projectWithFamilyMove(createProjectDocument({ name: 'J' }), ['a'], 'f')).toBe(
    'The project has no conditions.',
  )
})

describe('moves between families (`WB-T8`)', () => {
  /** The project with family `other` beside `fam`, `a` in `fam`, and what each history ran. */
  function across() {
    const context = setup()
    const { editor } = context
    const ran: { kind: string; id: string }[] = []
    const asked: unknown[] = []
    const moves = createWorkbookMoves({
      editor,
      files: {
        runSetup: async (id, _mutate, label) => {
          ran.push({ kind: 'file', id })
          return { undo: { kind: 'file', documentId: id, label, lifetime: 'until-reload' } }
        },
        runSheets: async (id, _mutate, label) => {
          ran.push({ kind: 'sheets', id })
          return { undo: { kind: 'project', projectId: id, label, lifetime: 'until-reload' } }
        },
      },
      effects: async (request) => {
        asked.push(request)
        return []
      },
      moveHandRows: async (_id, moved) => {
        ran.push({ kind: 'hand', id: Object.keys(moved).join() })
        return { ok: true, undo: null }
      },
    })
    return { ...context, moves, ran, asked }
  }

  const twoFamilies = async (editor: SetEditor) => {
    await editor.edit('p', 'Set up', (current) =>
      reviseProjectDocument(current, (draft) => {
        const conditions = (draft.takeoff as never as { conditions: { folders: object[] } })
          .conditions
        conditions.folders.push({
          id: 'other',
          name: 'Walls',
          parentId: null,
          order: 1,
          family: { hiddenQuantities: [2] },
        })
      }),
    )
    const first = projectWithFamilyMove(await editor.read('p'), ['a'], 'fam')
    if (typeof first === 'string') throw new Error(first)
    await editor.edit('p', 'Move', () => first.next)
  }

  it('a project’s condition takes the new family in one step of the project’s history', async () => {
    const { editor, moves, type, ran } = across()
    await twoFamilies(editor)
    const done = await moves.moveAcross({
      projectId: 'p',
      familyId: 'other',
      label: 'Move to family',
      conditions: [{ scope, conditionId: 'a' }],
    })
    expect(done.refused).toEqual([])
    expect(type('a')?.folderId).toBe('other')
    expect(type('a')?.hiddenQuantities).toEqual([2])
    expect(done.undo).toHaveLength(1)
    expect(done.undo[0]).toMatchObject({ kind: 'project', projectId: 'p' })
    expect(ran).toEqual([])
    await editor.undo('p', false)
    expect(type('a')?.folderId).toBe('fam')
  })

  it('asks the bids before it runs, and writes nothing to ask', async () => {
    const { editor, moves, type, stored, asked } = across()
    await twoFamilies(editor)
    const before = JSON.stringify(stored())
    const read = await moves.moveEffects({
      projectId: 'p',
      familyId: 'other',
      label: 'Move to family',
      conditions: [{ scope, conditionId: 'a' }],
    })
    expect(read).toEqual({ effects: [] })
    expect(asked).toHaveLength(1)
    expect(JSON.stringify(stored())).toBe(before)
    expect(type('a')?.folderId).toBe('fam')
  })

  it('rows go to their own history: a file’s, the project’s sheets, and the hand rows’', async () => {
    const { moves, ran } = across()
    const rows = [
      {
        conditionId: 'a',
        row: {
          id: 'markup:pdf-1:m1' as const,
          source: { kind: 'measured' as const, scope, markupId: 'm1', pageId: 'p1', zones: [] },
        },
      },
      {
        conditionId: 'a',
        row: {
          id: 'markup:p:m2' as const,
          source: {
            kind: 'measured' as const,
            scope: { id: 'p', kind: 'project' as const },
            markupId: 'm2',
            pageId: 'p1',
            zones: [],
          },
        },
      },
      {
        conditionId: 'a',
        row: {
          id: 'hand:h1' as const,
          source: { kind: 'hand' as const, handRowId: 'h1', scope },
        },
      },
    ]
    const done = await moves.moveAcross({
      projectId: 'p',
      familyId: 'fam',
      label: 'Move to family',
      conditions: [],
      rows,
      conditionId: 'b',
    })
    expect(ran).toEqual([
      { kind: 'file', id: 'pdf-1' },
      { kind: 'sheets', id: 'p' },
      { kind: 'hand', id: 'h1' },
    ])
    expect(done.sheetSteps).toHaveLength(1)
    expect(done.rows).toBe(3)
  })
})
