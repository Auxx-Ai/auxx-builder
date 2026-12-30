/**
 * The project scope of the live quantity source: the open project tab's store is preferred;
 * otherwise a read-only store over the stored summaries answers, kept per project and made again
 * when the project's revision or its stored summaries move on; an id that is not a project with
 * sheets, and a disposed source, answer null; nothing is ever written.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ProjectDocument } from '../../persistence/project-document'
import { PDF_SCHEMA_VERSION } from '../model/document'
import { fileSheetQuery } from '../store/file-query'
import { JOURNAL_SHEET_ID, journalData } from '../store/project-journal'
import { projectWithSetup } from '../store/project-setup'
import { PROJECT_ID, projectFixture, SHEETS } from '../store/project-test-fixtures'
import type { PdfDocumentReader } from './document-reader-core'
import {
  createProjectTakeoffSource,
  type ProjectTakeoffLibrary,
  readOnlySheetStorage,
} from './project-takeoff-source'
import { createPdfTakeoffQuantitySource } from './takeoff-quantity-source'

const noReader = {
  target: async () => ({ refusal: 'Not a PDF.' }),
} as unknown as PdfDocumentReader

async function setup() {
  const fixture = await projectFixture()
  // The project document carries its setup (conditions), as a saved project does.
  let project: ProjectDocument = projectWithSetup(fixture.project, fixture.setup)
  const listeners = new Set<() => void>()
  const pdf = { id: 'pdf-1', revisionId: 'pdf-rev' }
  const library = {
    readProject: vi.fn(async (id: string) => {
      if (id === PROJECT_ID) return project
      throw new Error(`There is no project "${id}".`)
    }),
    documentRevisions: vi.fn(async () => ({
      [PROJECT_ID]: project.revisionId,
      [pdf.id]: pdf.revisionId,
    })),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } satisfies ProjectTakeoffLibrary
  let open: ReturnType<typeof fixture.open> | null = null
  const source = createProjectTakeoffSource({
    library,
    storage: fixture.storage,
    openStore: (id) => (id === PROJECT_ID ? open : null),
  })
  return {
    ...fixture,
    library,
    source,
    listeners,
    pdf,
    openTab() {
      open = fixture.open()
      return open
    },
    closeTab() {
      open = null
    },
    /** A new revision of the project (another writer saved it). */
    revise() {
      project = { ...project, revisionId: `${project.revisionId}-next` }
      for (const listener of listeners) listener()
    },
    notify() {
      for (const listener of listeners) listener()
    },
  }
}

describe('createProjectTakeoffSource', () => {
  it('answers a project from a read-only store over the stored summaries, writing nothing', async () => {
    const { source, storage, slab, single } = await setup()
    const saves = storage.calls.saves
    const takeoff = await source.projectTakeoff(PROJECT_ID)
    expect(takeoff).not.toBeNull()
    const quantities = createPdfTakeoffQuantitySource(noReader, undefined, {
      projectTakeoff: (id) => source.projectTakeoff(id),
    })
    const answer = await quantities.condition(null, { documentId: PROJECT_ID, conditionId: slab })
    if ('refusal' in answer) throw new Error(answer.refusal)
    const file = fileSheetQuery(single).totals(slab)!
    expect(answer.objectCount).toBe(file.objectCount)
    expect(answer.markupIds).toEqual([...new Set(file.markupIds)])
    expect(answer.revisionId).toMatch(/^setup:/)
    expect(storage.calls.saves).toBe(saves)
  })

  it('gives a part its measures with no sheet loaded, as a loaded sheet reads', async () => {
    // WB-Z-rows: the view holds the loaded sheets only, so a part there had no scale and no measures,
    // and a bid's map read nothing and kept what it held: no correction ever reached it.
    const context = await setup()
    const quantities = createPdfTakeoffQuantitySource(noReader, undefined, {
      projectTakeoff: (id) => context.source.projectTakeoff(id),
    })
    const conditions = await quantities.conditions(null, { documentId: PROJECT_ID })
    if ('refusal' in conditions) throw new Error(conditions.refusal)
    const markupIds = conditions.conditions.flatMap((condition) => condition.markupIds)
    expect(markupIds.length).toBeGreaterThan(0)
    const closed = await quantities.markupParts(null, { documentId: PROJECT_ID, markupIds })
    if ('refusal' in closed) throw new Error(closed.refusal)
    const area = closed.parts.find((part) => part.conditionId === context.slab)
    expect(area?.measures?.find((measure) => measure.name === 'Area')?.value).toBeGreaterThan(0)

    const tab = context.openTab()
    await tab.ready
    await tab.load([SHEETS.a, SHEETS.s, SHEETS.m])
    const open = await quantities.markupParts(null, { documentId: PROJECT_ID, markupIds })
    if ('refusal' in open) throw new Error(open.refusal)
    const read = (parts: typeof open.parts) =>
      parts.map(({ markupId, measures, quantities, zones, categories }) => ({
        markupId,
        measures,
        quantities,
        zones,
        categories,
      }))
    expect(read(closed.parts)).toEqual(read(open.parts))
  })

  it('prefers the open project tab’s store', async () => {
    const context = await setup()
    const tab = context.openTab()
    const takeoff = await context.source.projectTakeoff(PROJECT_ID)
    expect(takeoff?.query).toBe(tab.query)
    expect(context.library.documentRevisions).not.toHaveBeenCalled()
    expect(context.library.readProject).not.toHaveBeenCalled()
  })

  it('keeps the store per project and makes it again when the revision moves on', async () => {
    const context = await setup()
    const first = await context.source.projectTakeoff(PROJECT_ID)
    expect((await context.source.projectTakeoff(PROJECT_ID))?.query).toBe(first?.query)
    expect(context.library.documentRevisions).toHaveBeenCalledTimes(1)
    // A library change with the same revision: checked again, the store kept.
    context.notify()
    expect((await context.source.projectTakeoff(PROJECT_ID))?.query).toBe(first?.query)
    expect(context.library.documentRevisions).toHaveBeenCalledTimes(2)
    expect(context.library.readProject).toHaveBeenCalledTimes(1)
    context.revise()
    const next = await context.source.projectTakeoff(PROJECT_ID)
    expect(next?.query).not.toBe(first?.query)
    expect(context.library.readProject).toHaveBeenCalledTimes(2)
  })

  it('makes the store again when the stored sheet records move on (no library change)', async () => {
    const context = await setup()
    const quantities = createPdfTakeoffQuantitySource(noReader, undefined, {
      projectTakeoff: (id) => context.source.projectTakeoff(id),
    })
    const totals = async () => {
      const answer = await quantities.condition(null, {
        documentId: PROJECT_ID,
        conditionId: context.slab,
      })
      if ('refusal' in answer) throw new Error(answer.refusal)
      return answer.objectCount
    }
    expect(await totals()).toBeGreaterThan(0)
    // Another writer deletes every sheet's records: the project document is not touched.
    const stored = await context.storage.summaries(PROJECT_ID)
    await context.storage.saveRecords(PROJECT_ID, {
      writes: [],
      deletes: stored.map((summary) => ({
        sheetId: summary.sheetId,
        baseRevision: summary.recordsRevision,
      })),
    })
    expect(await totals()).toBe(0)
    expect(context.library.readProject).toHaveBeenCalledTimes(2)
    // Unchanged summaries keep the store.
    const kept = await context.source.projectTakeoff(PROJECT_ID)
    expect((await context.source.projectTakeoff(PROJECT_ID))?.query).toBe(kept?.query)
    expect(context.library.readProject).toHaveBeenCalledTimes(2)
  })

  it('drops the kept store while the tab answers (its flushes change the summaries)', async () => {
    const context = await setup()
    const kept = await context.source.projectTakeoff(PROJECT_ID)
    context.openTab()
    await context.source.projectTakeoff(PROJECT_ID)
    context.closeTab()
    const after = await context.source.projectTakeoff(PROJECT_ID)
    expect(after?.query).not.toBe(kept?.query)
    expect(context.library.readProject).toHaveBeenCalledTimes(2)
  })

  it('answers null for a PDF’s id, an unknown id and a project without sheets', async () => {
    const context = await setup()
    expect(await context.source.projectTakeoff(context.pdf.id)).toBeNull()
    expect(await context.source.projectTakeoff('nothing')).toBeNull()
    context.library.readProject.mockResolvedValueOnce({
      ...context.project,
      sheets: [],
      revisionId: 'empty',
    })
    context.library.documentRevisions.mockResolvedValueOnce({ [PROJECT_ID]: 'empty' })
    expect(await context.source.projectTakeoff(PROJECT_ID)).toBeNull()
  })

  it('answers null after dispose', async () => {
    const on = await setup()
    on.source.dispose()
    expect(on.listeners.size).toBe(0)
    expect(await on.source.projectTakeoff(PROJECT_ID)).toBeNull()
  })
})

describe('readOnlySheetStorage', () => {
  it('refuses writes and leaves the cascade journal out', async () => {
    const { storage } = await projectFixture()
    await storage.saveRecords(PROJECT_ID, {
      writes: [
        {
          sheetId: JOURNAL_SHEET_ID,
          baseRevision: null,
          records: {
            pdfSchemaVersion: PDF_SCHEMA_VERSION,
            setupRevision: 0,
            markups: [],
            groups: [],
            calibrations: [],
          },
          summary: { setupRevision: 0, data: journalData([]) },
        },
      ],
    })
    const readOnly = readOnlySheetStorage(storage)
    expect((await storage.sheetIds(PROJECT_ID)).includes(JOURNAL_SHEET_ID)).toBe(true)
    expect((await readOnly.sheetIds(PROJECT_ID)).includes(JOURNAL_SHEET_ID)).toBe(false)
    expect(
      (await readOnly.summaries(PROJECT_ID)).some((entry) => entry.sheetId === JOURNAL_SHEET_ID),
    ).toBe(false)
    await expect(readOnly.saveRecords(PROJECT_ID, { writes: [] })).rejects.toThrow(/not saved/)
    await expect(readOnly.deleteProject(PROJECT_ID)).rejects.toThrow(/not saved/)
  })
})
