import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  type ProjectDocument,
  reviseProjectDocument,
} from './project-document'
import { renameSet } from './set-edits'
import { lendSetEditSession, type SetEditSession, SetEditor } from './set-editor'

/** A library holding sets in memory; a stale base revision is a conflict. */
function memoryLibrary(...sets: ProjectDocument[]) {
  const stored = new Map(sets.map((set) => [set.documentId, set]))
  return {
    stored,
    readProject: async (id: string) => structuredClone(stored.get(id)!),
    saveProject: async (document: unknown, base: string | null) => {
      const set = document as ProjectDocument
      if ((stored.get(set.documentId)?.revisionId ?? null) !== base) throw new Error('conflict')
      stored.set(set.documentId, set)
      return structuredClone(set)
    },
  }
}

describe('SetEditor with a lent session (SD2)', () => {
  it('edits the shown set through the lent session and any other through the library', async () => {
    const shown = createProjectDocument({ name: 'Shown' })
    const other = createProjectDocument({ name: 'Other' })
    const library = memoryLibrary(shown, other)
    let state = { set: shown as ProjectDocument | null, conflict: null as string | null }
    const session: SetEditSession = {
      getState: () => state,
      edit: async (change) => {
        state = { ...state, set: change(state.set!) }
        return null
      },
      reload: async () => true,
    }
    const unlend = lendSetEditSession(session)
    try {
      const editor = new SetEditor(library)
      await editor.edit(shown.documentId, 'Rename set', (set) => renameSet(set, 'Shown 2'))
      expect(state.set?.name).toBe('Shown 2')
      expect(library.stored.get(shown.documentId)?.name).toBe('Shown')
      await editor.edit(other.documentId, 'Rename set', (set) => renameSet(set, 'Other 2'))
      expect(library.stored.get(other.documentId)?.name).toBe('Other 2')
      await editor.undo(other.documentId)
      expect(library.stored.get(other.documentId)?.name).toBe('Other')
      expect(editor.nextStep(other.documentId, true)).toBe('Rename set')
    } finally {
      unlend()
    }
  })
})

describe('SetEditor: edge rules (region symbols, SYM-4)', () => {
  it('undoes and redoes a change of the edge rules', async () => {
    const set = createProjectDocument({ name: 'Project' })
    const library = memoryLibrary(set)
    const editor = new SetEditor(library, () => null)
    const ignore = {
      id: 'ignore-1',
      signature: 'style:0.21:#000000:none:solid',
      label: 'Lines',
      createdAt: '2026-10-21T12:00:00.000Z',
    }
    await editor.edit(set.documentId, 'Ignore similar in the Project', (current) =>
      reviseProjectDocument(current, (draft) => {
        draft.regionEdges = { ignores: [ignore] }
      }),
    )
    expect(library.stored.get(set.documentId)?.regionEdges?.ignores).toHaveLength(1)
    await editor.undo(set.documentId)
    expect(library.stored.get(set.documentId)?.regionEdges).toBeUndefined()
    await editor.undo(set.documentId, true)
    expect(library.stored.get(set.documentId)?.regionEdges?.ignores).toEqual([ignore])
  })
})

describe('SetEditor: the level list (LG-2)', () => {
  it('undoes and redoes a change of the levels', async () => {
    const set = createProjectDocument({ name: 'Project' })
    const library = memoryLibrary(set)
    const editor = new SetEditor(library, () => null)
    const level = { id: 'level-2', name: 'LEVEL 2', order: 0, status: 'confirmed' as const }
    await editor.edit(set.documentId, 'Confirm levels', (current) =>
      reviseProjectDocument(current, (draft) => {
        draft.levels = [level]
      }),
    )
    expect(library.stored.get(set.documentId)?.levels).toEqual([level])
    await editor.undo(set.documentId)
    expect(library.stored.get(set.documentId)?.levels).toBeUndefined()
    await editor.undo(set.documentId, true)
    expect(library.stored.get(set.documentId)?.levels).toEqual([level])
  })
})

describe('SetEditor: project info (PRM-8)', () => {
  it('undoes and redoes a change of the project info', async () => {
    const set = createProjectDocument({ name: 'Project' })
    const library = memoryLibrary(set)
    const editor = new SetEditor(library, () => null)
    await editor.edit(set.documentId, 'Set project info', (current) =>
      reviseProjectDocument(current, (draft) => {
        draft.info = { client: 'Acme', measures: [{ name: 'SFED', value: 10, unit: 'sf' }] }
      }),
    )
    expect(library.stored.get(set.documentId)?.info?.client).toBe('Acme')
    await editor.undo(set.documentId)
    expect(library.stored.get(set.documentId)?.info).toBeUndefined()
    await editor.undo(set.documentId, true)
    expect(library.stored.get(set.documentId)?.info?.measures).toHaveLength(1)
  })
})

describe('SetEditor: quiet bookkeeping (project folders, PF9)', () => {
  it('saves a quiet edit without an undo step and keeps the step before it undoable', async () => {
    const set = createProjectDocument({ name: 'Project' })
    const library = memoryLibrary(set)
    const editor = new SetEditor(library, () => null)
    await editor.edit(set.documentId, 'Set project info', (current) =>
      reviseProjectDocument(current, (draft) => {
        draft.info = { client: 'Acme' }
      }),
    )
    const quiet = await editor.edit(
      set.documentId,
      'Note files no longer in folder',
      (current) =>
        reviseProjectDocument(current, (draft) => {
          draft.name = 'Project (noted)'
        }),
      { quiet: true },
    )
    expect(quiet.ok).toBe(true)
    expect(editor.nextStep(set.documentId)).toBe('Set project info')
    const undone = await editor.undo(set.documentId)
    expect(undone.ok).toBe(true)
    expect(library.stored.get(set.documentId)?.info).toBeUndefined()
  })
})
