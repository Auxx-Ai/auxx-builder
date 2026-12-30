import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry } from '../../persistence/library-entry'
import { PersistenceError } from '../../persistence/library-store'
import {
  createProjectDocument,
  readProjectDocument,
  reviseProjectDocument,
  type ProjectDocument,
  type ProjectMember,
} from '../../persistence/project-document'
import type { SetFinding } from '../../persistence/set-findings'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { renameSet, setMembersFolder, addSetFolder } from './model'
import { currentSet, forgetDocumentSets, recentSets, setCurrentSet } from '../../shell/document-set'
import { type PdfSetHost, type PdfSetReader, PdfSetSession } from './session'

/** A PDF document with pages labeled `labels`. */
function pdf(documentId: string, ...labels: string[]): PdfDocument {
  return createPdfDocument({
    documentId,
    name: documentId.toUpperCase(),
    assetId: 'c'.repeat(64),
    fileName: `${documentId}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((label, sourceIndex) => ({
      sourceIndex,
      label,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0,
    })),
  })
}

/** A library holding sets and PDFs in memory, with the store's revision rule for sets. */
class FakeLibrary {
  sets = new Map<string, { document: ProjectDocument; trashed: boolean }>()
  pdfs = new Map<string, PdfDocument>()
  listeners = new Set<() => void>()
  saves = 0
  listings = 0
  pdfReads = 0

  readProject = async (id: string) => {
    const entry = this.sets.get(id)
    if (!entry || entry.trashed) throw new PersistenceError('missing', 'Set is not available.')
    return structuredClone(entry.document)
  }
  saveProject = async (document: unknown, baseRevisionId: string | null) => {
    const read = readProjectDocument(document)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
    const existing = this.sets.get(read.document.documentId)
    if ((existing?.document.revisionId ?? null) !== baseRevisionId || existing?.trashed)
      throw new PersistenceError('conflict', 'Another tab changed this set.')
    this.sets.set(read.document.documentId, { document: read.document, trashed: false })
    this.saves++
    return structuredClone(read.document)
  }
  createProject = async () => {
    throw new Error('not used')
  }
  listLibrary = async (): Promise<LibraryEntry[]> => (++this.listings, this.rows())
  rows = (): LibraryEntry[] => [
    ...[...this.pdfs.values()].map(
      (document) =>
        ({ id: document.documentId, kind: 'pdf', name: document.name, trashed: false }) as never,
    ),
    ...[...this.sets.entries()].map(
      ([id, entry]) =>
        ({ id, kind: 'project', name: entry.document.name, trashed: entry.trashed }) as never,
    ),
  ]
  readPdf = async (id: string) => {
    this.pdfReads++
    const document = this.pdfs.get(id)
    if (!document) throw new PersistenceError('missing', 'PDF is not available.')
    return structuredClone(document) as never
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  /** The headers' revisions (`LibraryStore.documentRevisions`). */
  documentRevisions = async () =>
    Object.fromEntries([...this.pdfs].map(([id, document]) => [id, document.revisionId]))
  /** Another tab wrote the library. */
  changedElsewhere() {
    for (const listener of this.listeners) listener()
  }
}

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
  }
}

// The tab's current set and the recent sets (document sets plan, D8) live in the browser's storage.
beforeEach(() => {
  const local = memoryStorage()
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('window', { localStorage: local })
  forgetDocumentSets()
})
afterEach(() => {
  forgetDocumentSets()
  vi.unstubAllGlobals()
})

function setup(options: { open?: string[]; files?: PdfSetHost['files'] } = {}) {
  const library = new FakeLibrary()
  for (const document of [pdf('a', 'A-101', 'A-102'), pdf('b', 'S-101'), pdf('c', 'E-1')])
    library.pdfs.set(document.documentId, document)
  const open = new Set(options.open ?? [])
  const session = new PdfSetSession({
    library: library as unknown as PdfSetHost['library'],
    openDocument: (id) => (open.has(id) ? (library.pdfs.get(id) ?? null) : null),
    ...(options.files && { files: options.files }),
  })
  return { library, session, open }
}

const member = (id: string): ProjectMember => ({ documentId: id, fileName: `${id}.pdf` })
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function storedSet(library: FakeLibrary, members: ProjectMember[], name = 'Issued') {
  return library.saveProject(
    { ...createProjectDocument({ name, members, documentId: 'set-1' }), revisionId: 'r-1' },
    null,
  )
}

describe('PdfSetSession', () => {
  it('drops an edit the library refuses, so the next save is not refused for it', async () => {
    const { library, session } = setup()
    await storedSet(library, [member('a')])
    await session.open('set-1')
    const save = library.saveProject
    library.saveProject = async () => {
      throw new PersistenceError('invalid', 'A workspace project holds only its documents.')
    }
    expect(await session.addDesigns([{ documentId: 'b', name: 'Board' }], 'board')).toBe(
      'A workspace project holds only its documents.',
    )
    expect(session.getState().set?.members.map((item) => item.documentId)).toEqual(['a'])

    library.saveProject = save
    expect(await session.addDesigns([{ documentId: 'c', name: 'Board 2' }], 'board')).toBeNull()
    expect(library.sets.get('set-1')?.document.members.map((item) => item.documentId)).toEqual([
      'a',
      'c',
    ])
  })

  it('opens a set, finds its members by id and makes it the tab current set (DS-2)', async () => {
    const { library, session } = setup()
    await storedSet(library, [member('a'), member('gone'), member('b')])
    expect(await session.open('set-1')).toBe(true)
    const { members } = session.getState()
    expect(members.map((view) => [view.member.documentId, view.documentId, view.name])).toEqual([
      ['a', 'a', 'A'],
      ['gone', null, 'gone.pdf'],
      ['b', 'b', 'B'],
    ])
    expect(currentSet()).toBe('set-1')
    expect(recentSets()).toEqual(['set-1'])
    session.close()
    expect(session.getState().set).toBeNull()
    expect(currentSet()).toBeNull()
    expect(recentSets()).toEqual(['set-1'])
  })

  it('refuses a set that is not in the library and forgets it', async () => {
    const { session } = setup()
    setCurrentSet('nope')
    expect(await session.open('nope')).toBe(false)
    expect(session.getState()).toMatchObject({ set: null, error: 'Set is not available.' })
    expect(currentSet()).toBeNull()
    expect(recentSets()).toEqual([])
  })

  it('saves edits in order, each on the revision the one before stored', async () => {
    const { library, session } = setup()
    await storedSet(library, [member('a')])
    await session.open('set-1')
    const first = session.addDocuments([pdf('b', 'S-101'), pdf('c', 'E-1')])
    const second = session.edit((set) => renameSet(set, 'Issued B'))
    expect(await first).toBeNull()
    expect(await second).toBeNull()
    const stored = await library.readProject('set-1')
    expect(stored.name).toBe('Issued B')
    expect(stored.members.map((m) => [m.documentId, m.fileName])).toEqual([
      ['a', 'a.pdf'],
      ['b', 'b.pdf'],
      ['c', 'c.pdf'],
    ])
    expect(stored.revisionId).toBe(session.getState().set?.revisionId)
    // An edit that changes nothing saves nothing.
    const saves = library.saves
    expect(await session.edit((set) => renameSet(set, 'Issued B'))).toBeNull()
    expect(library.saves).toBe(saves)
  })

  it('adds an estimate of the library as an estimate member, listed apart from the PDFs', async () => {
    const { library, session } = setup()
    await storedSet(library, [member('a')])
    await session.open('set-1')
    expect(await session.addDesigns([{ documentId: 'est-1', name: 'Bid' }], 'estimate')).toBeNull()
    const stored = await library.readProject('set-1')
    expect(stored.members.map((m) => [m.documentId, m.kind])).toEqual([
      ['a', undefined],
      ['est-1', 'estimate'],
    ])
    await settle()
    const state = session.getState()
    expect(state.members.map((view) => view.member.documentId)).toEqual(['a'])
    expect(state.estimates.map((view) => view.member.documentId)).toEqual(['est-1'])
    expect(state.designs).toEqual([])
  })

  it('stops at a conflict until Reload saved version', async () => {
    const { library, session } = setup()
    const stored = await storedSet(library, [member('a')])
    await session.open('set-1')
    // Another tab renames the set while this one has it open.
    await library.saveProject(renameSet(stored, 'Elsewhere'), stored.revisionId)
    const refusal = await session.edit((set) => renameSet(set, 'Here'))
    expect(refusal).toMatch(/Another tab changed this set/)
    expect(session.getState().conflict).toBe(refusal)
    expect(await session.edit((set) => renameSet(set, 'Again'))).toBe(refusal)
    expect(await session.reload()).toBe(true)
    expect(session.getState()).toMatchObject({ conflict: null, set: { name: 'Elsewhere' } })
    expect(await session.edit((set) => renameSet(set, 'Here'))).toBeNull()
    expect((await library.readProject('set-1')).name).toBe('Here')
  })

  it('takes another tab’s set when nothing is unsaved, and closes a set trashed elsewhere', async () => {
    const { library, session } = setup()
    const stored = await storedSet(library, [member('a')])
    await session.open('set-1')
    await library.saveProject(renameSet(stored, 'Elsewhere'), stored.revisionId)
    library.changedElsewhere()
    await settle()
    await settle()
    expect(session.getState().set?.name).toBe('Elsewhere')
    library.sets.get('set-1')!.trashed = true
    library.changedElsewhere()
    await settle()
    expect(session.getState()).toMatchObject({
      set: null,
      error: 'This project is no longer in the library.',
    })
  })

  it('reads sheets lazily and steps across members in reading order', async () => {
    const { library, session } = setup({ open: ['b'] })
    const stored = await storedSet(library, [member('a'), member('gone'), member('b'), member('c')])
    // `c` filed in a folder: it comes after the top of the set.
    await library.saveProject(
      setMembersFolder(addSetFolder(stored, 'Electrical', 'f'), ['a'], 'f'),
      stored.revisionId,
    )
    await session.open('set-1')
    expect(session.getState().members.map((view) => view.member.documentId)).toEqual([
      'gone',
      'b',
      'c',
      'a',
    ])
    // `b` is open: its pages are known; the others are read on demand.
    expect(session.memberPages('b')).toEqual([
      { id: library.pdfs.get('b')!.pages[0].id, label: 'S-101' },
    ])
    expect(session.memberPages('c')).toBeNull()
    const b = library.pdfs.get('b')!.pages[0].id
    const c = library.pdfs.get('c')!.pages[0].id
    const [a1, a2] = library.pdfs.get('a')!.pages.map((page) => page.id)
    expect(await session.adjacentSheet({ documentId: 'b', pageId: b }, 1)).toEqual({
      documentId: 'c',
      pageId: c,
    })
    expect(await session.adjacentSheet({ documentId: 'c', pageId: c }, 1)).toEqual({
      documentId: 'a',
      pageId: a1,
    })
    expect(await session.adjacentSheet({ documentId: 'a', pageId: a1 }, 1)).toEqual({
      documentId: 'a',
      pageId: a2,
    })
    expect(await session.adjacentSheet({ documentId: 'a', pageId: a2 }, 1)).toBeNull()
    expect(await session.adjacentSheet({ documentId: 'b', pageId: b }, -1)).toBeNull()
    expect(session.sheets().map((sheet) => sheet.label)).toEqual(['S-101', 'E-1', 'A-101', 'A-102'])
    expect((await session.memberDocument('a'))?.name).toBe('A')
    expect(await session.memberDocument('gone')).toBeNull()
  })

  it('relocates a member in its place and folder (Locate file…)', async () => {
    const { library, session } = setup()
    const stored = await storedSet(library, [member('gone'), member('b')])
    await library.saveProject(
      setMembersFolder(addSetFolder(stored, 'Arch', 'f'), ['gone'], 'f'),
      stored.revisionId,
    )
    await session.open('set-1')
    expect(await session.relocate('gone', pdf('a', 'A-101'))).toBeNull()
    expect((await library.readProject('set-1')).members).toEqual([
      { documentId: 'a', fileName: 'a.pdf', discipline: 'architectural', folderId: 'f' },
      member('b'),
    ])
    expect(session.memberOf('a')?.documentId).toBe('a')
  })

  it('relocates a member’s findings and sheet links, page by page of the file (DI-7)', async () => {
    const { library, session } = setup()
    const stored = await storedSet(library, [member('gone'), member('b')])
    const finding: SetFinding = {
      id: 'c-1',
      kind: 'classification',
      source: 'user',
      confidence: 1,
      entry: { documentId: 'gone', pageId: 'old-2', entryId: 'table:1:abc' },
      field: 'kind',
      value: 'door',
    }
    await library.saveProject(
      reviseProjectDocument(stored, (draft) => {
        draft.findings = [finding]
      }),
      stored.revisionId,
    )
    await session.open('set-1')
    // The old document is gone; the entry id names page 2 of the file (sourceIndex 1).
    expect(await session.relocate('gone', pdf('a', 'A-101', 'A-102'))).toBeNull()
    const a = library.pdfs.get('a')!
    expect((await library.readProject('set-1')).findings).toEqual([
      { ...finding, entry: { documentId: 'a', pageId: a.pages[1].id, entryId: 'table:1:abc' } },
    ])
  })

  it('desktop: records members’ paths relative to the set’s file when it moves', async () => {
    const paths = new Map<string, string>([
      ['a', '/Projects/Tower/Arch/a.auxx'],
      ['b', '/Projects/Tower/Structure/b.auxx'],
    ])
    const listeners = new Set<() => void>()
    const saved: string[] = []
    const files: NonNullable<PdfSetHost['files']> = {
      filePathOf: (id) => paths.get(id) ?? null,
      recentFiles: async () => [],
      save: async (id) => {
        saved.push(id)
      },
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    const { library, session } = setup({ files })
    await storedSet(library, [member('a'), member('b'), member('c')])
    await session.open('set-1')
    // The set's first Save puts it in the project folder.
    paths.set('set-1', '/Projects/Tower/Issued.auxx')
    for (const listener of listeners) listener()
    await settle()
    await session.flush()
    await settle()
    expect((await library.readProject('set-1')).members).toEqual([
      { ...member('a'), relativePath: 'Arch/a.auxx' },
      { ...member('b'), relativePath: 'Structure/b.auxx' },
      member('c'),
    ])
    expect(saved).toEqual(['set-1'])
    // Save As elsewhere: the paths follow.
    paths.set('set-1', '/Projects/Tower/Sets/Issued.auxx')
    for (const listener of listeners) listener()
    await settle()
    await session.flush()
    await settle()
    expect((await library.readProject('set-1')).members[0].relativePath).toBe('../Arch/a.auxx')
  })

  it('takes members’ thumbnail readers from the PDF session, shared with their tabs (ASW-4)', async () => {
    const library = new FakeLibrary()
    for (const id of ['a', 'b', 'c', 'd']) library.pdfs.set(id, pdf(id, `${id}-1`))
    const held = new Map<string, number>()
    const readers = new Map<string, PdfSetReader>()
    const session = new PdfSetSession({
      library: library as unknown as PdfSetHost['library'],
      openDocument: () => null,
      sharedReader: (document) => {
        const id = document.documentId
        held.set(id, (held.get(id) ?? 0) + 1)
        const reader = readers.get(id) ?? ({ close: () => {} } as unknown as PdfSetReader)
        readers.set(id, reader)
        return {
          reader: Promise.resolve(reader),
          release: () => held.set(id, held.get(id)! - 1),
        }
      },
      openReader: async () => {
        throw new Error('the set opens no reader of its own')
      },
    })
    const a = await session.memberReader('a')
    expect(a).toBe(readers.get('a'))
    // Asked again: the same, held once.
    expect(await session.memberReader('a')).toBe(a)
    expect(held.get('a')).toBe(1)
    for (const id of ['b', 'c', 'd']) await session.memberReader(id)
    // Past the members kept: the oldest is let go (the PDF session keeps it a while).
    expect(held.get('a')).toBe(0)
    expect([held.get('b'), held.get('c'), held.get('d')]).toEqual([1, 1, 1])
    session.dispose()
    expect([...held.values()]).toEqual([0, 0, 0, 0])
  })

  it('opens its own thumbnail reader without a PDF session, closed when let go', async () => {
    const library = new FakeLibrary()
    library.pdfs.set('a', pdf('a', 'A-1'))
    let closed = 0
    const session = new PdfSetSession({
      library: library as unknown as PdfSetHost['library'],
      openDocument: () => null,
      assetBytes: async () => new Uint8Array([1]),
      sharedReader: () => null,
      openReader: async () => ({ close: () => closed++ }) as unknown as PdfSetReader,
    })
    expect(await session.memberReader('a')).not.toBeNull()
    session.dispose()
    expect(closed).toBe(1)
  })

  it('reads a member’s file for the set-wide search (P5-m)', async () => {
    const library = new FakeLibrary()
    library.pdfs.set('a', pdf('a', 'A-101'))
    const bytes = new Uint8Array([1, 2, 3])
    const session = new PdfSetSession({
      library: library as unknown as PdfSetHost['library'],
      openDocument: () => null,
      assetBytes: async (assetId) => (assetId === 'c'.repeat(64) ? bytes : null),
    })
    expect(await session.memberBytes('a')).toBe(bytes)
    expect(await session.memberBytes('gone')).toBeNull()
  })

  it('finds members again when tabs change without listing the library (ASW-2)', async () => {
    const { library, session, open } = setup()
    await storedSet(library, [member('a'), member('b')])
    await session.open('set-1')
    const listings = library.listings
    open.add('a')
    await session.refresh()
    await session.refresh()
    expect(library.listings).toBe(listings)
    // A change of the library lists it once more, and finds a member it did not have.
    library.pdfs.set('d', pdf('d', 'M-1'))
    await session.edit((set) => ({ ...set, members: [...set.members, member('d')] }))
    library.changedElsewhere()
    await settle()
    await session.refresh()
    expect(library.listings).toBeGreaterThan(listings)
    expect(session.getState().members.map((view) => view.documentId)).toEqual(['a', 'b', 'd'])
  })

  it('reads a member’s saved document once per revision (ASW-2)', async () => {
    const { library, session } = setup()
    await storedSet(library, [member('a'), member('b')])
    await session.open('set-1')
    const first = await session.memberDocument('b')
    const reads = library.pdfReads
    expect(await session.memberDocument('b')).toBe(first)
    expect(library.pdfReads).toBe(reads)
    library.pdfs.set('b', { ...pdf('b', 'S-101'), revisionId: 'b-2' })
    const second = await session.memberDocument('b')
    expect(second).not.toBe(first)
    expect(second?.revisionId).toBe('b-2')
    expect(library.pdfReads).toBe(reads + 1)
  })
})
