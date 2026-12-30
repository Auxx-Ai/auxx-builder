import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument, type ProjectMember } from './project-document'
import {
  addToSetInLibrary,
  createProjectInLibrary,
  moveToProjectEdits,
  moveToProjectInLibrary,
  newProjectFromDocuments,
  removeFromSetInLibrary,
  type SetLibrary,
} from './set-members'

/** A library of sets in memory, with the base-revision check of `LibraryStore.saveProject`. */
function memoryLibrary(
  sets: ProjectDocument[],
  pdfs: Record<string, { pages: { label: string }[] }>,
) {
  const stored = new Map(sets.map((set) => [set.documentId, set]))
  const saves: ProjectDocument[] = []
  const library: SetLibrary = {
    readProject: async (id) => {
      const set = stored.get(id)
      if (!set) throw new Error('The set is not in the library.')
      return set
    },
    saveProject: async (document, base) => {
      const set = document as ProjectDocument
      if (stored.get(set.documentId)?.revisionId !== base)
        throw new Error('The set changed in another tab.')
      stored.set(set.documentId, set)
      saves.push(set)
      return set
    },
    createProject: async (name, members: readonly ProjectMember[] = []) => {
      const set = createProjectDocument({ name, members })
      stored.set(set.documentId, set)
      return set
    },
    readPdf: async (id) => {
      const pdf = pdfs[id]
      if (!pdf) throw new Error('missing')
      return { source: { fileName: `${id}.pdf` }, pages: pdf.pages }
    },
  }
  return { library, stored, saves }
}

describe('set edits through the library', () => {
  it('adds a design at the end with its kind, once', async () => {
    const set = createProjectDocument({
      name: 'TOWER1',
      members: [{ documentId: 's', fileName: 's.pdf' }],
    })
    const { library, stored, saves } = memoryLibrary([set], {})
    const design = { id: 'd', name: 'TOWER1 model', kind: 'design' as const }
    expect(await addToSetInLibrary(library, set.documentId, [design])).toBeNull()
    expect(stored.get(set.documentId)?.members).toEqual([
      { documentId: 's', fileName: 's.pdf' },
      { documentId: 'd', fileName: 'TOWER1 model', kind: 'design' },
    ])
    expect(await addToSetInLibrary(library, set.documentId, [design])).toBeNull()
    expect(saves).toHaveLength(1)
  })

  it("guesses a PDF's discipline from its sheet numbers", async () => {
    const set = createProjectDocument({ name: 'TOWER1' })
    const { library, stored } = memoryLibrary([set], { p: { pages: [{ label: 'S2.09' }] } })
    await addToSetInLibrary(library, set.documentId, [{ id: 'p', name: 'Structural', kind: 'pdf' }])
    expect(stored.get(set.documentId)?.members[0]).toMatchObject({
      documentId: 'p',
      fileName: 'p.pdf',
      discipline: 'structural',
    })
  })

  it('refuses a missing set and a conflicting save, never overwriting', async () => {
    const set = createProjectDocument({ name: 'TOWER1' })
    const { library, stored } = memoryLibrary([set], {})
    expect(await addToSetInLibrary(library, 'gone', [{ id: 'd', name: 'D', kind: 'design' }])).toBe(
      'The set is not in the library.',
    )
    const conflicting: SetLibrary = {
      ...library,
      readProject: async () => ({ ...set, revisionId: 'stale' }),
    }
    expect(
      await addToSetInLibrary(conflicting, set.documentId, [
        { id: 'd', name: 'D', kind: 'design' },
      ]),
    ).toBe('The set changed in another tab.')
    expect(stored.get(set.documentId)).toBe(set)
  })

  it('removes a member and creates a set holding the document', async () => {
    const set = createProjectDocument({
      name: 'TOWER1',
      members: [{ documentId: 'd', fileName: 'D', kind: 'design' }],
    })
    const { library, stored } = memoryLibrary([set], {})
    expect(await removeFromSetInLibrary(library, set.documentId, ['d'])).toBeNull()
    expect(stored.get(set.documentId)?.members).toEqual([])
    const created = await createProjectInLibrary(library, '  New  ', [
      { id: 'd', name: 'D', kind: 'design' },
    ])
    expect(typeof created).not.toBe('string')
    expect((created as ProjectDocument).name).toBe('New')
    expect((created as ProjectDocument).members).toEqual([
      { documentId: 'd', fileName: 'D', kind: 'design' },
    ])
  })
})

describe('Move to project (PJ-3)', () => {
  const a = () =>
    createProjectDocument({
      name: 'A',
      members: [
        { documentId: 'p', fileName: 'p.pdf' },
        { documentId: 'd', fileName: 'D', kind: 'design' },
      ],
    })
  const b = () =>
    createProjectDocument({
      name: 'B',
      members: [{ documentId: 'p', fileName: 'p.pdf', role: 'reference' }],
    })

  it('takes the home away, promotes a reference in the target, old homes first', () => {
    const [from, to] = [a(), b()]
    const edits = moveToProjectEdits([from, to], to.documentId, [
      { documentId: 'p', fileName: 'p.pdf' },
      { documentId: 'd', fileName: 'D', kind: 'design' },
    ])
    expect(edits.map((edit) => edit.name)).toEqual(['A', 'B'])
    expect(edits[0]?.members).toEqual([])
    expect(edits[1]?.members).toEqual([
      { documentId: 'p', fileName: 'p.pdf' },
      { documentId: 'd', fileName: 'D', kind: 'design' },
    ])
  })

  it('keeps the old home as a reference when asked', () => {
    const [from, to] = [a(), createProjectDocument({ name: 'C' })]
    const edits = moveToProjectEdits(
      [from, to],
      to.documentId,
      [{ documentId: 'd', fileName: 'D', kind: 'design' }],
      true,
    )
    expect(edits[0]?.members[1]).toEqual({
      documentId: 'd',
      fileName: 'D',
      kind: 'design',
      role: 'reference',
    })
    expect(edits[1]?.members).toEqual([{ documentId: 'd', fileName: 'D', kind: 'design' }])
  })

  it('changes nothing when the target is already the home', () => {
    const from = a()
    expect(
      moveToProjectEdits([from], from.documentId, [{ documentId: 'p', fileName: 'p.pdf' }]),
    ).toEqual([])
  })

  it('saves through the library and makes a new project the home', async () => {
    const [from, to] = [a(), b()]
    const { library, stored } = memoryLibrary([from, to], {})
    const moving = {
      ...library,
      listProjects: async () => [...stored.keys()].map((id) => ({ id })),
    }
    expect(
      await moveToProjectInLibrary(moving, to.documentId, [{ id: 'p', name: 'p', kind: 'pdf' }]),
    ).toBeNull()
    expect(stored.get(from.documentId)?.members.map((m) => m.documentId)).toEqual(['d'])
    expect(stored.get(to.documentId)?.members).toEqual([{ documentId: 'p', fileName: 'p.pdf' }])
    const created = await newProjectFromDocuments(moving, ' New ', [
      { id: 'd', name: 'D', kind: 'design' },
    ])
    expect(typeof created).not.toBe('string')
    if (typeof created === 'string') return
    expect(created.name).toBe('New')
    expect(created.members).toEqual([{ documentId: 'd', fileName: 'D', kind: 'design' }])
    expect(stored.get(from.documentId)?.members).toEqual([])
  })
})
