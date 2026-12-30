import { describe, expect, it } from 'vitest'
import type { LibraryEntry } from '../../persistence/library-entry'
import { PersistenceError } from '../../persistence/library-store'
import {
  createProjectDocument,
  readProjectDocument,
  reviseProjectDocument,
  type ProjectDocument,
} from '../../persistence/project-document'
import { addSetMembers, renameSet, setMemberFor } from './model'
import { type PdfSetHost, PdfSetSession } from './session'
import { SetEditor } from './set-editor'

/** The library's set rules in memory: validated, a stale base revision is a conflict. */
class Library {
  sets = new Map<string, ProjectDocument>()
  readProject = async (id: string) => {
    const set = this.sets.get(id)
    if (!set) throw new PersistenceError('missing', 'Set is not available.')
    return structuredClone(set)
  }
  saveProject = async (document: unknown, base: string | null) => {
    const read = readProjectDocument(document)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
    if ((this.sets.get(read.document.documentId)?.revisionId ?? null) !== base)
      throw new PersistenceError('conflict', 'Another tab changed this set.')
    this.sets.set(read.document.documentId, read.document)
    return structuredClone(read.document)
  }
  createProject = async () => {
    throw new Error('not used')
  }
  listLibrary = async (): Promise<LibraryEntry[]> => []
  readPdf = async () => {
    throw new PersistenceError('missing', 'no')
  }
  subscribe = () => () => {}
}

const note = (id: string, text: string) => ({
  id,
  kind: 'note' as const,
  source: 'agent' as const,
  confidence: 1,
  text,
  scope: {},
})
const withNote = (id: string, text: string) => (set: ProjectDocument) =>
  reviseProjectDocument(set, (draft) => {
    draft.findings = [...(draft.findings ?? []), note(id, text)]
  })

async function setup() {
  const library = new Library()
  const set = createProjectDocument({ name: 'Project', documentId: 'set-1' })
  await library.saveProject(set, null)
  return { library, editor: new SetEditor(library, () => null) }
}

describe('SetEditor: set edits as undo steps (DI-1)', () => {
  it('saves each edit as one step and undoes and redoes it as new revisions', async () => {
    const { library, editor } = await setup()
    const first = await editor.edit('set-1', 'Record finding', withNote('n-1', 'One'))
    expect(first).toMatchObject({ ok: true, changed: true, label: 'Record finding' })
    await editor.edit('set-1', 'Record finding', withNote('n-2', 'Two'))
    expect(library.sets.get('set-1')!.findings!.map((finding) => finding.id)).toEqual([
      'n-1',
      'n-2',
    ])

    // No change saves nothing and is no step.
    expect(await editor.edit('set-1', 'Nothing', (set) => set)).toMatchObject({ changed: false })
    // A refusal saves nothing.
    expect(await editor.edit('set-1', 'Refused', () => 'No.')).toEqual({ ok: false, reason: 'No.' })
    // A dry run saves nothing.
    const before = library.sets.get('set-1')!.revisionId
    expect(
      await editor.edit('set-1', 'Dry', withNote('n-3', 'Three'), { dryRun: true }),
    ).toMatchObject({ ok: true, dryRun: true })
    expect(library.sets.get('set-1')!.revisionId).toBe(before)

    expect(editor.nextStep('set-1')).toBe('Record finding')
    expect(await editor.undo('set-1')).toMatchObject({ ok: true, label: 'Record finding' })
    expect(library.sets.get('set-1')!.findings!.map((finding) => finding.id)).toEqual(['n-1'])
    expect(library.sets.get('set-1')!.revisionId).not.toBe(before)
    await editor.undo('set-1')
    expect(library.sets.get('set-1')!.findings).toBeUndefined()
    expect(await editor.undo('set-1')).toMatchObject({ ok: false })

    await editor.undo('set-1', true)
    await editor.undo('set-1', true)
    expect(library.sets.get('set-1')!.findings!.map((finding) => finding.id)).toEqual([
      'n-1',
      'n-2',
    ])
    expect(await editor.undo('set-1', true)).toMatchObject({ ok: false })
  })

  it('refuses an undo once the set changed elsewhere, and a save over another revision', async () => {
    const { library, editor } = await setup()
    await editor.edit('set-1', 'Record finding', withNote('n-1', 'One'))
    // Another tab renames the set.
    const stored = library.sets.get('set-1')!
    library.sets.set('set-1', renameSet(stored, 'Elsewhere'))
    const undone = await editor.undo('set-1')
    expect(undone).toMatchObject({ ok: false })
    expect(editor.nextStep('set-1')).toBeNull()
    expect(library.sets.get('set-1')!.findings).toHaveLength(1)
  })

  it('edits a set shown in the Set panel through its session', async () => {
    const library = new Library()
    await library.saveProject(createProjectDocument({ name: 'Project', documentId: 'set-1' }), null)
    const session = new PdfSetSession({
      library: library as unknown as PdfSetHost['library'],
      openDocument: () => null,
    })
    await session.open('set-1')
    const editor = new SetEditor(library, () => session)
    const outcome = await editor.edit('set-1', 'Add design', (set) =>
      addSetMembers(set, [setMemberFor({ documentId: 'd-1', name: 'Block 6' }, null, 'design')]),
    )
    expect(outcome).toMatchObject({ ok: true, changed: true })
    // The panel shows it at once, and it is saved.
    expect(session.getState().set!.members).toEqual([
      { documentId: 'd-1', fileName: 'Block 6', kind: 'design' },
    ])
    await session.flush()
    expect(library.sets.get('set-1')!.members).toHaveLength(1)
    expect(session.getState().designs.map((view) => view.member.documentId)).toEqual(['d-1'])
    expect(session.getState().members).toEqual([])
    await editor.undo('set-1')
    await session.flush()
    expect(session.getState().set!.members).toEqual([])
    expect(library.sets.get('set-1')!.members).toEqual([])
    session.dispose()
  })

  it('leaves a Set panel in conflict as it is: its edits and the conflict stay shown (DI-7)', async () => {
    const library = new Library()
    await library.saveProject(createProjectDocument({ name: 'Project', documentId: 'set-1' }), null)
    const session = new PdfSetSession({
      library: library as unknown as PdfSetHost['library'],
      openDocument: () => null,
    })
    await session.open('set-1')
    // Another tab saves; the panel's next edit is a conflict and stays unsaved.
    library.sets.set('set-1', renameSet(library.sets.get('set-1')!, 'Elsewhere'))
    await session.edit((set) => renameSet(set, 'Mine'))
    expect(session.getState().conflict).toBeTruthy()
    // An agent edit saves past the panel to the library, and does not reload the panel.
    const editor = new SetEditor(library, () => session)
    const outcome = await editor.edit('set-1', 'Record finding', withNote('n-1', 'One'))
    expect(outcome).toMatchObject({ ok: true, changed: true })
    expect(library.sets.get('set-1')!.findings).toHaveLength(1)
    await Promise.resolve()
    expect(session.getState().conflict).toBeTruthy()
    expect(session.getState().set!.name).toBe('Mine')
    session.dispose()
  })

  it('applies an edit that reads first to the set it read (DI-7)', async () => {
    const { library, editor } = await setup()
    const outcome = await editor.edit('set-1', 'Record finding', async (set) => {
      await Promise.resolve()
      return withNote('n-1', `On ${set.revisionId}`)(set)
    })
    expect(outcome).toMatchObject({ ok: true, changed: true })
    expect(library.sets.get('set-1')!.findings).toHaveLength(1)
    expect(await editor.edit('set-1', 'Refused', async () => 'No.')).toEqual({
      ok: false,
      reason: 'No.',
    })
  })
})
