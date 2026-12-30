/**
 * Bring into project as one step (`WB-Z-open`): it moves two things (the PDF's ids, the project's
 * setup and takeoff rows), in histories of their own, so an undo of either step must take the other
 * with it. The estimates' links do not follow: an estimate reads a project only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { SetEditor } from '../../persistence/set-editor'
import { registerEstimateLinkSource, type EstimateLinkSource } from '../../shell/estimate-link'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'
import { storeFixture } from '../store/test-fixtures'
import type { PdfSetSession } from './session'
import { ProjectTakeoffSync } from './takeoff-sync'

const AT = '2026-10-31T12:00:00.000Z'

let stop: (() => void) | null = null
afterEach(() => {
  stop?.()
  stop = null
})

/** A PDF of the fixture in a project holding a Slab of its own, and the whole Bring wired up. */
function bringing() {
  const { document, slab } = storeFixture()
  const type = document.records.measurementTypes.find((entry) => entry.id === slab)!
  const markupRow = `markup:${document.documentId}:${document.records.markups[0].id}`
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'B', documentId: 'proj-b' }),
    members: [{ documentId: document.documentId, fileName: 'Takeoff.pdf' }],
    takeoff: {
      conditions: {
        folders: [],
        conditions: [{ ...structuredClone(type), id: 'project-slab' } as never],
      },
    },
    takeoffRows: {
      revision: 1,
      handRows: [
        {
          id: 'h1',
          scope: { id: document.documentId, kind: 'document' },
          conditionId: slab,
          order: 1,
          createdAt: AT,
        },
      ],
      corrections: [{ rowId: markupRow, measure: 'Area', value: 5, at: AT }],
    },
  }
  let stored = project
  const library = {
    readProject: async () => structuredClone(stored),
    saveProject: async (next: unknown) => {
      stored = next as ProjectDocument
      return structuredClone(stored)
    },
  }
  const editor = new SetEditor(library, () => null)
  // The PDF's history, as far as a Bring reads it.
  const pdf = {
    document: document as PdfDocument,
    history: {} as { undoLabel?: string; redoLabel?: string },
  }
  const before = structuredClone(document)
  const session = {
    openIds: [] as string[],
    get: () => pdf,
    run: (
      _id: string,
      mutate: (candidate: PdfDocument, base: PdfDocument) => void,
      options: { label: string },
    ) => {
      const candidate = structuredClone(pdf.document)
      mutate(candidate, pdf.document)
      pdf.document = candidate
      pdf.history = { undoLabel: options.label }
      return { status: 'applied' }
    },
    undo: () => {
      pdf.document = before
      pdf.history = { redoLabel: pdf.history.undoLabel }
      return true
    },
    redo: () => {
      pdf.history = { undoLabel: pdf.history.redoLabel }
      return true
    },
  }
  const projects = {
    getState: () => ({ set: stored, conflict: null }),
    edit: async () => null,
  }
  const moves: ReadonlyMap<string, string>[] = []
  stop = registerEstimateLinkSource(
    async () =>
      ({
        rehomeLinks: async (_id: string, idMap: ReadonlyMap<string, string>) => {
          moves.push(idMap)
          return { rehomed: [], left: [] }
        },
      }) as unknown as EstimateLinkSource,
  )
  const sync = new ProjectTakeoffSync(
    () => session as unknown as PdfSession,
    projects as unknown as PdfSetSession,
    (message) => {
      throw new Error(message)
    },
    async (label, change, step) => {
      const done = await editor.edit('proj-b', label, change, step ?? {})
      return done.ok ? null : done.reason
    },
    async (label, redo) => {
      if (editor.nextStep('proj-b', redo) === label) await editor.undo('proj-b', redo)
      return null
    },
  )
  const bring = () =>
    sync.bringIntoProject(document.documentId, new Map([[`condition:${slab}`, 'replace']]))
  return { document, slab, pdf, session, editor, sync, moves, bring, stored: () => stored }
}

describe('Bring into project', () => {
  it('moves the PDF and the project’s rows in one go, and no estimate (WE18)', async () => {
    const at = bringing()
    expect(await at.bring()).toBeNull()
    expect(at.moves).toHaveLength(0)
    expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe('project-slab')
    expect(at.pdf.history.undoLabel).toBe('Bring into project')
  })

  it('undone in the project, takes the PDF’s step back', async () => {
    const at = bringing()
    await at.bring()
    await at.editor.undo('proj-b')
    expect(at.pdf.history).toEqual({ redoLabel: 'Bring into project' })
    expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe(at.slab)
    expect(at.moves).toHaveLength(0)
  })

  it('undone in the PDF (Edit › Undo), takes the project’s step back', async () => {
    const at = bringing()
    await at.bring()
    at.session.undo()
    at.sync.sync()
    await vi.waitFor(() => expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe(at.slab))
    expect(at.moves).toHaveLength(0)
    // Once: the project's undo does not take the PDF a second step back.
    expect(at.pdf.history).toEqual({ redoLabel: 'Bring into project' })
  })

  it('redone either way, moves all of it forward again', async () => {
    const at = bringing()
    await at.bring()
    await at.editor.undo('proj-b')
    await at.editor.undo('proj-b', true)
    expect(at.pdf.history).toEqual({ undoLabel: 'Bring into project' })
    expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe('project-slab')
    at.session.undo()
    at.sync.sync()
    await vi.waitFor(() => expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe(at.slab))
    at.session.redo()
    at.sync.sync()
    await vi.waitFor(() =>
      expect(at.stored().takeoffRows?.handRows?.[0].conditionId).toBe('project-slab'),
    )
    expect(at.moves).toHaveLength(0)
  })
})
