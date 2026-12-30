/**
 * The agent tools on a project's Sheets tab (docs/tasks/project-sheets-store-gaps): a project of
 * two sheet files (twin floors: the same entry ids), its tab on screen. The index of each page is
 * read in its own sheet file through the store, never under the view; ids come from each file's
 * `sourceIndex`; what is saved names the sheet file (`refOf`); pages are named by the register; the
 * edit tools take the tab's sheet files; underlays read the sheet file's bytes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import { inProcessJobRunner } from '../../jobs'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { LibraryEntry } from '../../persistence/library-entry'
import { PersistenceError } from '../../persistence/library-store'
import { type ProjectDocument, readProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFileOfDocument } from '../../persistence/sheet-file-ref'
import { configureDrawingIndex, drawingIndexStore } from '../drawing-index/cache'
import { sheetEntryId, viewEntryId } from '../drawing-index/passes'
import { DrawingIndexService } from '../drawing-index/service'
import type { ViewFit, ViewFitIndex } from '../drawing-index/view-fits'
import { SetEditor } from '../project/set-editor'
import { recipesOfRequest } from '../board/board-recipe-request'
import {
  SHEET_FILES,
  SHEET_FILES_TAB,
  sheetFilesFixture,
  TWIN_PLAN,
} from '../store/project-test-fixtures'
import { PROJECT_VIEW_SOURCE } from '../store/project-view-source'
import { definePdfTool, editTargetRefusal } from './define'
import { agentOk } from '../../agent/core/define'
import { z } from 'zod'
import { PROJECT_STORE } from '../store/project-types'
import { sheetHiddenStore } from '../project/sheet-hidden'
import { createPdfDocumentReaderCore, type PdfReadTarget } from './document-reader-core'
import { drawingSource, forgetSheetIndexes, pageOf, sheetIndex } from './drawing-source'
import { drawingsFor } from './element-tools'
import { createPdfAgentHost } from './host'
import { createPdfIndexTools } from './index-tools'
import { createRegionTools } from './region-tools'
import type { OpenPdfs } from './open-pdfs'
import { createBeamTakeoffTools } from './beam-takeoff-tools'
import { createChecklistTools } from './checklist-tools'
import { createOutlineFramingTools } from './outline-framing-tools'
import { createPdfSetTools, type SetToolDeps } from './set-tools'
import { createSheetSource } from './sheet-source'
import { createPdfSheetTools } from './sheet-tools'
import {
  documentOfIndex,
  targetDocumentIdOf,
  targetIndexes,
  targetPageKey,
  targetSheetsIndex,
  targetSourceIndexOf,
} from './target-index'
import { joinedIndex } from '../drawing-index/view-index'
import { fitNamed, fitsOnPage } from './view-fit-tools'
import { loadHostRoomPage } from './room-tools'
import { type AgentDesignSource, registerAgentDesignSource } from '../../agent/core/designs'
import type { AgentDesignPlanCut } from '../../agent/core/design-plan'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import { framingPlan } from '../drawing/test-fixtures'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { createSheetLinkTools } from './sheet-link-tools'
import { createModelCompareTools } from './model-compare-tools'
import { createCopyTakeoffTools } from './copy-takeoff-tools'
import { createIssueTools } from './issue-tools'
import { createVisualSearchReadTools } from './visual-search-tools'
import type { VisualSearchSources } from '../visual-search/run'
import { clearVisualSearches } from '../visual-search/agent-searches'

const sf = sheetFileDocumentId
const sha3 = 'c'.repeat(61) + '103'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

/** The library: the project alone (its sheet files are no members). */
class Library {
  constructor(public project: ProjectDocument) {}
  readProject = async (id: string) => {
    if (id !== this.project.documentId) throw new PersistenceError('missing', 'No such project.')
    return structuredClone(this.project)
  }
  saveProject = async (document: unknown, base: string | null) => {
    const read = readProjectDocument(document)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors.join(' '))
    if (this.project.revisionId !== base)
      throw new PersistenceError('conflict', 'Another tab changed this project.')
    this.project = read.document
    return structuredClone(read.document)
  }
  listLibrary = async (): Promise<LibraryEntry[]> => [
    {
      id: this.project.documentId,
      kind: 'project',
      name: this.project.name,
      trashed: false,
      modifiedAt: null,
    } as LibraryEntry,
  ]
  projectsContaining = async () => [] as LibraryEntry[]
}

async function sheetsTab(options: Parameters<typeof sheetFilesFixture>[1] = {}) {
  const index = memoryDrawingIndexStore()
  cleanups.push(configureDrawingIndex(index))
  const fixture = await sheetFilesFixture(index, options)
  const { store, project, pageOf: pageIdOf } = fixture
  const register = { projectId: project.documentId, sheets: project.sheets! }
  const bytesOf = (sha: string) => new TextEncoder().encode(`file ${sha.slice(-3)}`)
  const pdfs: OpenPdfs = {
    document: (id) => (id === SHEET_FILES_TAB ? store.viewOf() : null),
    reader: () => Promise.reject(new Error('This PDF is not open.')),
    author: () => 'Ann',
    store: (id) => (id === SHEET_FILES_TAB ? store : null),
  }
  const library = new Library(project)
  const reader = createPdfDocumentReaderCore({
    library: {
      entries: async () => library.listLibrary(),
      readPdf: async () => null,
      bytes: async () => null,
    },
    openPdfs: () => pdfs,
    render: (async () => ({ png: new Blob(), widthPx: 1, heightPx: 1 })) as never,
    // A sheet file read on its own: one page of the size the store knows.
    openReader: async () =>
      ({
        pages: async () => [{ widthMm: 914, heightMm: 610, rotation: 0, label: '1' }],
        setFormValues() {},
        releasePage() {},
        close() {},
      }) as never,
    sheetFiles: {
      bytes: async (sha) => bytesOf(sha),
      registerOfFile: async () => register,
      registerOfDocument: async (id) =>
        id === SHEET_FILES_TAB || sheetFileOfDocument(id) ? register : null,
    },
  })
  cleanups.push(() => reader.dispose())
  const host = createPdfAgentHost({
    document: () => store.viewOf(),
    history: () => null,
    busy: () => null,
    activeTool: () => null,
    run: (mutate, options) => store.run(mutate, options),
    store: () => store,
    undo: () => store.undo(),
    redo: () => store.redo(),
    selection: () => [],
    select: () => {},
    activePageId: () => pageIdOf(SHEET_FILES.s101),
    author: () => 'Ann',
    pageText: async (pageId) => {
      const content = await host.contentOf(pageId)
      return content.reader.pageText(content.sourceIndex)
    },
    renderPage: async () => {
      throw new Error('no render')
    },
  })
  cleanups.push(registerAgentHost(host))
  const deps: SetToolDeps = {
    library,
    reader,
    editor: new SetEditor(library, () => null),
    store: () => index,
  }
  const service = new DrawingIndexService({
    resolve: (id) => reader.target(null, id),
    runner: inProcessJobRunner(),
  })
  cleanups.push(() => service.dispose())
  cleanups.push(
    registerAgentTools('sheets-tab-test', [
      ...createPdfIndexTools(reader, service),
      ...createPdfSheetTools(reader),
      ...createPdfSetTools(deps),
      ...createBeamTakeoffTools(deps),
      ...createOutlineFramingTools(deps),
      ...createChecklistTools({ ...deps, guides: async () => [] }),
      ...createRegionTools(deps, service),
    ]),
  )
  // With sizes still to read, no target is made (it would read them).
  const target = options.sizesRead ? null : await reader.target(host, undefined)
  if (target && 'refusal' in target) throw new Error(target.refusal)
  return { ...fixture, index, library, reader, host, deps, target: target!, bytesOf, service }
}

const call = async <T = Record<string, unknown>>(name: string, input: unknown): Promise<T> => {
  const result = await runAgentTool(name, input)
  if (!result.ok) throw new Error(`${name} refused: ${result.reason}`)
  return result.value as T
}
const refusal = async (name: string, input: unknown): Promise<string> => {
  const result = await runAgentTool(name, input)
  if (result.ok) throw new Error(`${name} was not refused`)
  return result.reason
}

describe('a Sheets tab’s pages in their real documents (SG-6b)', () => {
  it('keys each page by its sheet file through the target’s store', async () => {
    const { target, store, pageOf: pageIdOf } = await sheetsTab()
    const s102 = pageIdOf(SHEET_FILES.s102)
    expect(target.store).toBe(store)
    expect(target.document.source.assetId).toBe(PROJECT_VIEW_SOURCE.assetId)
    expect(targetPageKey(target, s102)).toEqual({
      documentId: sf(SHEET_FILES.s102),
      fileKey: SHEET_FILES.s102,
      sourceIndex: 0,
    })
    expect(targetDocumentIdOf(target, s102)).toBe(sf(SHEET_FILES.s102))
    // The view renumbers its pages; the ids come from the file's place.
    expect(target.document.pages[1]?.sourceIndex).toBe(1)
    expect(targetSourceIndexOf(target, s102)).toBe(0)
    const indexes = await targetIndexes(target, drawingIndexStore())
    expect(indexes.map((each) => each.documentId)).toEqual([
      sf(SHEET_FILES.s101),
      sf(SHEET_FILES.s102),
    ])
    const own = documentOfIndex(target, indexes[1]!)
    expect(own.documentId).toBe(sf(SHEET_FILES.s102))
    expect(own.pages.map((page) => page.id)).toEqual([s102])
    const merged = joinedIndex(target.documentId, target.document.name, indexes)
    expect(merged.sheets?.map((sheet) => sheet.pageId)).toEqual([pageIdOf(SHEET_FILES.s101), s102])
    expect(targetSheetsIndex(target, indexes).sheets?.map((sheet) => sheet.pageNumber)).toEqual([
      1, 2,
    ])
  })

  it('names pages by the register and reads the sheet index from each file’s entries', async () => {
    const { target, index, pageOf: pageIdOf } = await sheetsTab()
    expect(target.register?.projectId).toBe('project-sf')
    const source = drawingSource(target)
    expect(await pageOf(source, 'S-102')).toMatchObject({
      id: pageIdOf(SHEET_FILES.s102),
      number: 2,
    })
    const read = await sheetIndex(source)
    expect(read.sheets.map((sheet) => [sheet.number, sheet.sheetNumber?.text])).toEqual([
      [1, 'S-101'],
      [2, 'S-102'],
    ])
    const listed = await call<{ views: { id: string }[] }>('list_views', { page: 'S-102' })
    expect(listed.views.map((view) => view.id)).toEqual([TWIN_PLAN.id])
    // Nothing written: not under the view, and no reading of the tab's over a file's entries.
    expect(await index.entries(PROJECT_VIEW_SOURCE.assetId)).toEqual([])
    expect(await index.entries(SHEET_FILES.s102)).toHaveLength(2)
  })

  it('list_sheets { withViews } gives each sheet its file’s ids and real document', async () => {
    await sheetsTab()
    const out = await call<{
      sheets: { id: string; documentId: string; sheet: string; views: { entryId: string }[] }[]
    }>('list_sheets', { withViews: true })
    expect(out.sheets.map((sheet) => [sheet.sheet, sheet.documentId, sheet.id])).toEqual([
      ['S-101', sf(SHEET_FILES.s101), sheetEntryId(0)],
      ['S-102', sf(SHEET_FILES.s102), sheetEntryId(0)],
    ])
    expect(out.sheets[1]!.views[0]!.entryId).toBe(viewEntryId(0, TWIN_PLAN))
  })

  it('get_index_status counts each page’s entries in its file; analyze_document runs its file (RY16)', async () => {
    const { service } = await sheetsTab()
    const status = await call<{ passes: { pass: string; current: number }[] }>(
      'get_index_status',
      {},
    )
    expect(status.passes.find((pass) => pass.pass === 'sheet')?.current).toBe(2)
    expect(status.passes.find((pass) => pass.pass === 'views')?.current).toBe(2)
    const started = await call<{ jobIds: string[]; jobs: { documentId: string }[] }>(
      'analyze_document',
      { pages: ['S-102'] },
    )
    expect(started.jobs.map((job) => job.documentId)).toEqual([sf(SHEET_FILES.s102)])
    expect(started.jobIds).toEqual([service.status(sf(SHEET_FILES.s102))!.jobId])
    await service.idle(sf(SHEET_FILES.s102))
  })

  it('analyze_document on the tab starts one job per sheet file, on-request passes too (RY16)', async () => {
    const { service } = await sheetsTab()
    const started = await call<{
      jobIds: string[]
      jobs: { documentId: string; jobId: string; state: string; pages: number }[]
      passes: string[]
    }>('analyze_document', { passes: ['sheet', 'regions'] })
    expect(started.jobs.map((job) => [job.documentId, job.pages])).toEqual([
      [sf(SHEET_FILES.s101), 1],
      [sf(SHEET_FILES.s102), 1],
    ])
    expect(started.jobIds).toEqual(started.jobs.map((job) => job.jobId))
    expect(started.passes).toEqual(['sheet', 'regions'])
    expect(service.job(started.jobIds[1]!)?.passes).toEqual(['sheet', 'regions'])
    await service.idle(sf(SHEET_FILES.s101))
    await service.idle(sf(SHEET_FILES.s102))
    // RY17: the jobs answer by id with no PDF named, even one that does not resolve.
    const byId = await call<{ jobs: { jobId: string; state: string }[]; allDone: boolean }>(
      'get_index_status',
      { documentId: 'no-such-pdf', jobIds: started.jobIds },
    )
    expect(byId.jobs.map((job) => job.state)).toEqual(['done', 'done'])
    expect(byId.allDone).toBe(true)
  })

  it('get_index_status on the tab sums its sheet files’ jobs; detect_regions names one per file (C4)', async () => {
    const { service } = await sheetsTab()
    // No sheet file has a job yet.
    expect((await call<{ job: unknown }>('get_index_status', {})).job).toBeNull()

    // C4: detect_regions starts nothing; it names the pass per sheet file.
    const detected = await call<{
      needsIndex: {
        jobs: { documentId: string; jobId: string | null; pageIds: string[]; passes: string[] }[]
      }
    }>('detect_regions', { pages: ['S-101', 'S-102'] })
    expect(detected.needsIndex.jobs.map((job) => [job.documentId, job.jobId])).toEqual([
      [sf(SHEET_FILES.s101), null],
      [sf(SHEET_FILES.s102), null],
    ])
    expect((await call<{ job: unknown }>('get_index_status', {})).job).toBeNull()

    // analyze_document starts each; get_index_status { jobIds } follows them.
    const jobIds: string[] = []
    for (const job of detected.needsIndex.jobs) {
      const started = await call<{ jobId: string }>('analyze_document', {
        documentId: job.documentId,
        pageIds: job.pageIds,
        passes: job.passes,
      })
      jobIds.push(started.jobId)
    }
    const again = await call<{ needsIndex: { jobs: { jobId: string | null }[] } }>(
      'detect_regions',
      { pages: ['S-101', 'S-102'] },
    )
    expect(again.needsIndex.jobs.map((job) => job.jobId)).toEqual(jobIds)
    const running = await call<{ job: { state: string; total: number; files: unknown[] } }>(
      'get_index_status',
      {},
    )
    expect(running.job).toMatchObject({ state: 'running', total: 2 })
    expect(running.job.files).toHaveLength(2)
    await service.idle(sf(SHEET_FILES.s101))
    await service.idle(sf(SHEET_FILES.s102))
    const done = await call<{ job: { state: string; done: number; total: number } }>(
      'get_index_status',
      {},
    )
    expect(done.job).toMatchObject({ state: 'done', done: 2, total: 2 })
    const byId = await call<{ jobs: { jobId: string; state: string }[]; allDone: boolean }>(
      'get_index_status',
      { jobIds: [...jobIds, 'index-999'] },
    )
    expect(byId.jobs.map((job) => [job.jobId, job.state])).toEqual([
      [jobIds[0], 'done'],
      [jobIds[1], 'done'],
      ['index-999', 'unknown'],
    ])
    expect(byId.allDone).toBe(false)
  })

  it('reads the tab’s pages at their files’ sizes, never the stand-in', async () => {
    const { store, reader, host } = await sheetsTab({ sizesRead: true })
    // The view shows the stand-in until a file's page is read.
    expect(store.viewOf().pages[0]!.heightMm).toBe(PROJECT_STORE.unknownPageSize.heightMm)
    const target = await reader.target(host, undefined)
    if ('refusal' in target) throw new Error(target.refusal)
    expect(target.document.pages.map((page) => [page.widthMm, page.heightMm])).toEqual([
      [914, 610],
      [914, 610],
    ])
  })

  it('a tool of the open tab runs on its pages at their files’ sizes', async () => {
    const { store } = await sheetsTab({ sizesRead: true })
    cleanups.push(
      registerAgentTools('sizes-test', [
        definePdfTool({
          name: 'page_heights',
          title: 'Page heights',
          description: 'Test.',
          effect: 'read',
          input: z.strictObject({}),
          run: (host) => agentOk(host.document().pages.map((page) => page.heightMm)),
        }),
      ]),
    )
    expect(store.viewOf().pages[1]!.heightMm).toBe(PROJECT_STORE.unknownPageSize.heightMm)
    expect(await call('page_heights', {})).toEqual([610, 610])
  })

  it('reads the project’s drawings through the tab’s store', async () => {
    const { deps, host, pageOf: pageIdOf } = await sheetsTab()
    const drawings = await drawingsFor(deps, host, {})
    if ('refusal' in drawings) throw new Error(drawings.refusal)
    expect(drawings.indexes.map((each) => each.documentId)).toEqual([
      sf(SHEET_FILES.s101),
      sf(SHEET_FILES.s102),
    ])
    expect(drawings.view?.documentId).toBe(SHEET_FILES_TAB)
    expect(drawings.documents[1]?.documentId).toBe(sf(SHEET_FILES.s102))
    expect(drawings.documents[1]?.pages.map((page) => page.id)).toEqual([
      pageIdOf(SHEET_FILES.s102),
    ])
  })

  it('fits on the tab: its page numbers, one page’s fits only (R9)', async () => {
    const { target, pageOf: pageIdOf } = await sheetsTab()
    const indexes = await targetIndexes(target, drawingIndexStore())
    const fit = (sha: string) =>
      ({
        documentId: sf(sha),
        pageId: pageIdOf(sha),
        viewId: viewEntryId(0, TWIN_PLAN),
        readerViewId: TWIN_PLAN.id,
        title: TWIN_PLAN.title,
        target: {},
      }) as unknown as ViewFit
    const fits = {
      grid: null,
      fits: [fit(SHEET_FILES.s101), fit(SHEET_FILES.s102)],
      fit: () => undefined,
    } as ViewFitIndex
    const drawings = {
      set: null,
      documents: [],
      indexes,
      findings: [],
      notIndexed: [],
      view: target as PdfReadTarget,
    }
    const page = fitsOnPage(drawings, fits, null, SHEET_FILES_TAB, 2)
    if (typeof page === 'string') throw new Error(page)
    expect(page).toMatchObject({ documentId: sf(SHEET_FILES.s102), fits: [fits.fits[1]] })
    expect(fitNamed(fits.fits, 'v1', page)).toBe(fits.fits[1])
    // Unscoped, the twin on S-101 answers first: why a view is named per page.
    expect(fitNamed(fits.fits, 'v1')).toBe(fits.fits[0])
  })

  it('record_findings names the page’s sheet file, not the tab', async () => {
    const { library } = await sheetsTab()
    await call('record_findings', {
      findings: [{ kind: 'note', text: 'Check the beams.', scope: { page: 'S-102' } }],
    })
    expect(library.project.findings?.[0]).toMatchObject({
      kind: 'note',
      scope: { documentId: sf(SHEET_FILES.s102) },
    })
  })

  it('edit tools take a sheet file of the tab', async () => {
    const { host } = await sheetsTab()
    expect(editTargetRefusal(host, { documentId: sf(SHEET_FILES.s102) })).toBeNull()
    expect(editTargetRefusal(host, { documentId: SHEET_FILES_TAB })).toBeNull()
    expect(editTargetRefusal(host, { documentId: 'other-pdf' })).toMatch(SHEET_FILES_TAB)
  })

  it('an underlay’s page names its sheet file and reads its bytes', async () => {
    const { reader, host, bytesOf, pageOf: pageIdOf } = await sheetsTab()
    const sheets = createSheetSource(reader, async () => null)
    const page = await sheets.page(host, SHEET_FILES_TAB, 'S-102')
    if ('refusal' in page) throw new Error(page.refusal)
    expect(page).toMatchObject({
      documentId: sf(SHEET_FILES.s102),
      pageId: pageIdOf(SHEET_FILES.s102),
      filePage: 1,
      number: 1,
      fileName: 'S-102.pdf',
    })
    expect(await sheets.fileBytes(host, page.documentId, page.pageId)).toEqual(
      bytesOf(SHEET_FILES.s102),
    )
  })

  it('a drawing source naming a sheet file is described by the sheet (SG-7)', async () => {
    const { reader, host, pageOf: pageIdOf } = await sheetsTab()
    const sheets = createSheetSource(reader, async () => null)
    const info = await sheets.describeSource!(host, {
      documentId: sf(SHEET_FILES.s102),
      pageId: pageIdOf(SHEET_FILES.s102),
    })
    if ('refusal' in info) throw new Error(info.refusal)
    expect(info).toMatchObject({
      documentId: sf(SHEET_FILES.s102),
      pageId: pageIdOf(SHEET_FILES.s102),
      revised: false,
    })
  })

  it('create_board’s recipes name the tab’s pages by their sheet files (SG-7)', async () => {
    const { target, pageOf: pageIdOf } = await sheetsTab()
    const pageId = pageIdOf(SHEET_FILES.s102)
    const read = await recipesOfRequest(
      {
        type: 'region',
        documentId: SHEET_FILES_TAB,
        pageId,
        region: { kind: 'box', box: { x: 0, y: 0, width: 5, height: 5 } },
      },
      {
        readDocument: async () => target.document,
        store: null,
        elements: async () => 'none',
        documentOf: (id) => targetDocumentIdOf(target, id),
      },
    )
    if (typeof read === 'string') throw new Error(read)
    expect(read.recipes[0].subject).toMatchObject({ documentId: sf(SHEET_FILES.s102), pageId })
    expect(JSON.stringify(read.recipes)).not.toContain(SHEET_FILES_TAB)
  })

  it('beam and framing reads find each sheet’s own index (no "no drawing index")', async () => {
    await sheetsTab()
    // The index is found; the twin plans have no beam schedule, so no tags are.
    expect(await refusal('takeoff_beams', { pages: ['S-102'] })).toMatch(/No beam tags/)
    expect(await refusal('read_framing', { page: 'S-102' })).toMatch(/No beam tags/)
  })

  it('the takeoff checklist reads the tab’s project', async () => {
    await sheetsTab()
    const out = await call<{ setId?: string }>('get_takeoff_checklist', {})
    expect(out.setId).toBe('project-sf')
  })

  it('rooms read a page with its sheet file’s edge rules, never the tab’s (SG-6a)', async () => {
    const { host, readers, pageOf: pageIdOf } = await sheetsTab()
    const s102 = pageIdOf(SHEET_FILES.s102)
    Object.assign(readers.get(SHEET_FILES.s102)!, {
      linework: async () => ({ coords: new Float32Array(0) }),
      layers: async () => [],
    })
    const ignore = (documentId: string, segments: number[]) => ({
      id: `ignore-${segments[0]}`,
      documentId,
      pageId: s102,
      segments,
      createdAt: '2026-10-23T00:00:00.000Z',
    })
    const page = await loadHostRoomPage(host, s102, {
      ignores: [ignore(sf(SHEET_FILES.s102), [3]), ignore(SHEET_FILES_TAB, [7])],
    })
    if (typeof page === 'string') throw new Error(page)
    expect(page.edges?.ignore?.segments).toEqual([3])
  })

  it('a sheet not indexed yet is named by the register: no sheet’s text read (SG-6b)', async () => {
    const { target, index, readers, pageOf: pageIdOf } = await sheetsTab()
    forgetSheetIndexes()
    await index.clear(SHEET_FILES.s102)
    const reads = [...readers.values()].map((reader) => vi.spyOn(reader, 'pageText'))
    const source = drawingSource(target)
    expect(await pageOf(source, '2')).toMatchObject({ id: pageIdOf(SHEET_FILES.s102) })
    expect(await pageOf(source, '102')).toMatchObject({ id: pageIdOf(SHEET_FILES.s102) })
    expect(await pageOf(source, 'S-109')).toMatch(/There is no page or sheet "S-109"/)
    const listed = await call<{
      sheets: { sheet: string | null; confidence: string; reasons: string[]; notIndexed?: true }[]
    }>('list_sheets', {})
    expect(listed.sheets.map((sheet) => [sheet.sheet, sheet.notIndexed ?? false])).toEqual([
      ['S-101', false],
      ['S-102', true],
    ])
    // C3: not read yet is low, with the reason.
    expect(listed.sheets[1]).toMatchObject({ confidence: 'low', reasons: ['not-read'] })
    for (const read of reads) expect(read).not.toHaveBeenCalled()
  })

  it('marks the sheets the user hid for their own view (hidden-sheets.md, HS5)', async () => {
    const { target } = await sheetsTab()
    const register = target.register!
    const s102 = register.sheets.find((sheet) => sheet.number === 'S-102')!
    sheetHiddenStore().setHidden(register.projectId, [s102.id], true)
    cleanups.push(() => sheetHiddenStore().setHidden(register.projectId, [s102.id], false))
    const listed = await call<{
      sheets: { sheet: string | null; hiddenByUser?: true }[]
      sheetsHiddenByUser?: string[]
    }>('list_sheets', {})
    expect(listed.sheets.map((sheet) => [sheet.sheet, sheet.hiddenByUser ?? false])).toEqual([
      ['S-101', false],
      ['S-102', true],
    ])
    expect(listed.sheetsHiddenByUser).toEqual(['S-102'])
  })

  describe('the project’s sheet collections (pdf-sheet-collections.md, SC22)', () => {
    type Listed = {
      sheets: { sheet: string | null; hiddenByUser?: true }[]
      total: number
      collections?: { id: string; name: string; count: number }[]
    }
    /** The tab with "Level 2" (S-102 and a sheet the register lost) and an empty "Roof". */
    async function withCollections() {
      const { target } = await sheetsTab({
        sheetCollections: [
          { id: 'c-level', name: 'Level 2', sheetIds: ['sheet-s102', 'gone'] },
          { id: 'c-roof', name: 'Roof', sheetIds: [] },
        ],
      })
      return { projectId: target.register!.projectId, s102: 'sheet-s102' }
    }

    it('a project without any lists none and answers that it has none', async () => {
      await sheetsTab()
      expect(await call<Listed>('list_sheets', {})).not.toHaveProperty('collections')
      expect(await refusal('list_sheets', { collection: 'Nope' })).toMatch(/has no collections/)
    })

    it('lists them with live counts', async () => {
      await withCollections()
      const listed = await call<Listed>('list_sheets', {})
      expect(listed.collections).toEqual([
        { id: 'c-level', name: 'Level 2', count: 1 },
        { id: 'c-roof', name: 'Roof', count: 0 },
      ])
      expect(listed.sheets).toHaveLength(2)
    })

    it('keeps a collection’s sheets by id or by name in any case, before the paging', async () => {
      await withCollections()
      for (const collection of ['c-level', 'level 2', ' LEVEL 2 ']) {
        const listed = await call<Listed>('list_sheets', { collection, limit: 1 })
        expect(listed.sheets.map((sheet) => sheet.sheet)).toEqual(['S-102'])
        expect(listed).toMatchObject({ total: 1, truncated: false })
      }
      const roof = await call<Listed>('list_sheets', { collection: 'Roof' })
      expect(roof).toMatchObject({ sheets: [], total: 0 })
      // AND with a discipline's filter, as the tab's.
      const none = await call<Listed>('list_sheets', { collection: 'Level 2', discipline: 'A' })
      expect(none.total).toBe(0)
    })

    it('keeps a hidden member, marked: a view, not an edit (HS5)', async () => {
      const { projectId, s102 } = await withCollections()
      sheetHiddenStore().setHidden(projectId, [s102], true)
      cleanups.push(() => sheetHiddenStore().setHidden(projectId, [s102], false))
      const listed = await call<Listed>('list_sheets', { collection: 'Level 2' })
      expect(listed.sheets).toMatchObject([{ sheet: 'S-102', hiddenByUser: true }])
    })

    it('answers an unknown collection with the ones there are', async () => {
      await withCollections()
      expect(await refusal('list_sheets', { collection: 'Nope' })).toBe(
        'The project has no collection “Nope” (its collections: Level 2, Roof).',
      )
    })
  })
})

// ── The project tools on the tab's twin sheets ───────────────────────────────────────

/** Both sheet files draw the framing plan (gridlines 1-3 × A-B) with a receptacle at 120, 60 mm. */
function drawTwins(readers: Map<string, unknown>) {
  const plan = framingPlan({
    extra: (page) => {
      for (const [ax, ay, bx, by] of [
        [117, 57, 123, 57],
        [123, 57, 123, 63],
        [123, 63, 117, 63],
        [117, 63, 117, 57],
        [117, 57, 123, 63],
      ] as const)
        page.segment(ax, ay, bx, by)
    },
  })
  for (const reader of readers.values())
    Object.assign(reader as object, {
      pageText: async () => ({ pageIndex: 0, runs: plan.runs }),
      linework: async () => plan.linework,
      layers: async () => [],
    })
  return plan
}

/** The design: gridlines 1, 2, 3 at x 0, 4800, 10560 and A, B at y 4800, 0 (the plan × 96). */
const DESIGN: AgentDesignSource = {
  async design(_host, documentId) {
    return {
      documentId: documentId ?? 'design-1',
      name: 'Model',
      levels: [{ id: 'level-1', name: 'Level 1', elevationMm: 0 }],
      underlays: [],
      sourced: [],
    }
  },
  async levelGrids(_host, request) {
    const xs: Record<string, number> = { '1': 0, '2': 4800, '3': 10560 }
    const ys: Record<string, number> = { A: 4800, B: 0 }
    return {
      documentId: request.documentId ?? 'design-1',
      name: 'Model',
      levelId: 'level-1',
      levelName: 'Level 1',
      crossings: Object.keys(xs).flatMap((x) =>
        Object.keys(ys).map((y) => ({ at: [x, y] as const, point: { x: xs[x]!, y: ys[y]! } })),
      ),
    }
  },
  async planCut(_host, request): Promise<AgentDesignPlanCut> {
    return {
      documentId: request.documentId ?? 'design-1',
      name: 'Model',
      levelId: 'level-1',
      levelName: 'Level 1',
      cutElevationMm: 1200,
      columns: [],
      walls: [],
      slabs: [],
      openings: [],
    }
  },
}

describe('the project tools on the tab’s twin sheets (SG-6b)', () => {
  /** The tab with both sheet files drawn, the project holding a design, and `tools` registered. */
  async function twinTab(tools: (deps: SetToolDeps) => unknown[]) {
    const tab = await sheetsTab()
    drawTwins(tab.readers)
    tab.library.project = {
      ...tab.library.project,
      members: [
        ...tab.library.project.members,
        { documentId: 'design-1', fileName: 'Model', kind: 'design' } as never,
      ],
    }
    cleanups.push(registerAgentDesignSource(DESIGN))
    cleanups.push(registerAgentTools('sheets-tab-twins', tools(tab.deps) as never))
    return tab
  }

  it('register_sheet saves each twin’s link on its own sheet file; compare picks the page’s', async () => {
    const { library, pageOf: pageIdOf } = await twinTab((deps) => [
      ...createSheetLinkTools(deps),
      ...createModelCompareTools(deps),
    ])
    for (const page of ['S-101', 'S-102'])
      await call('register_sheet', { page, designId: 'design-1', level: 'Level 1' })
    const links = library.project.sheetLinks ?? []
    expect(links.map((link) => [link.pdf.documentId, link.pdf.pageId, link.assetId])).toEqual([
      [sf(SHEET_FILES.s101), pageIdOf(SHEET_FILES.s101), SHEET_FILES.s101],
      [sf(SHEET_FILES.s102), pageIdOf(SHEET_FILES.s102), SHEET_FILES.s102],
    ])
    expect(JSON.stringify(links)).not.toContain(SHEET_FILES_TAB)
    expect(JSON.stringify(links)).not.toContain(PROJECT_VIEW_SOURCE.assetId)
    // The model compared with S-102 finds S-102's link, not its twin's.
    const compared = await call<{ linkId: string; pdf: { documentId: string; pageId: string } }>(
      'compare_model_to_sheet',
      { page: 'S-102', designId: 'design-1', shapes: false },
    )
    expect(compared.linkId).toBe(links[1]!.id)
    expect(compared.pdf).toMatchObject({
      documentId: sf(SHEET_FILES.s102),
      pageId: pageIdOf(SHEET_FILES.s102),
    })
  })

  it('link_sheets links the twins by their sheet files and files', async () => {
    const { library, pageOf: pageIdOf } = await twinTab((deps) => createSheetLinkTools(deps))
    const out = await call<{ link: { pdf: unknown; to: unknown }; residualPt: number }>(
      'link_sheets',
      { from: { page: 'S-101' }, to: { page: 'S-102' } },
    )
    expect(out.link.pdf).toEqual({
      documentId: sf(SHEET_FILES.s101),
      pageId: pageIdOf(SHEET_FILES.s101),
    })
    expect(out.link.to).toEqual({
      documentId: sf(SHEET_FILES.s102),
      pageId: pageIdOf(SHEET_FILES.s102),
    })
    expect(out.residualPt).toBeLessThan(0.5)
    const saved = library.project.sheetLinks?.[0] as SetSheetToSheetLink
    expect([saved.assetId, saved.toAssetId]).toEqual([SHEET_FILES.s101, SHEET_FILES.s102])
  })

  it('copy_takeoff aligns the twins through the link saved on their sheet files', async () => {
    const {
      library,
      store,
      host,
      pageOf: pageIdOf,
    } = await twinTab((deps) => createCopyTakeoffTools(deps))
    const from = pageIdOf(SHEET_FILES.s101)
    const to = pageIdOf(SHEET_FILES.s102)
    // A link as link_sheets saves it: the pages' sheet files, the twin 5 pt to the right.
    const link: SetSheetToSheetLink = {
      id: 'link-twins',
      kind: 'sheet',
      pdf: { documentId: sf(SHEET_FILES.s101), pageId: from },
      to: { documentId: sf(SHEET_FILES.s102), pageId: to },
      assetId: SHEET_FILES.s101,
      toAssetId: SHEET_FILES.s102,
      transform: [1, 0, 0, 1, 5, 0],
      residualPt: 0,
      confirmed: true,
    }
    library.project = { ...library.project, sheetLinks: [link] }
    await store.load(['sheet-s101', 'sheet-s102'])
    const type = store.viewOf().records.measurementTypes.find((t) => t.kind === 'measure-area')
    expect(type).toBeDefined()
    const added = host.edit('Slab', (draft) => {
      draft.records.markups.push(
        createMeasurementMarkup(
          draft,
          {
            kind: 'measure-area',
            pageId: from,
            typeId: type!.id,
            author: 'Ann',
            geometry: {
              loops: [
                [
                  { x: 160, y: 250 },
                  { x: 440, y: 250 },
                  { x: 440, y: 430 },
                  { x: 160, y: 430 },
                ],
              ],
            },
          },
          () => 'slab',
        ) as PdfMarkup,
      )
    })
    expect((added as { reason?: string }).reason ?? null).toBeNull()
    const out = await call<{ pages: { pageId: string; alignment: string; copied: number }[] }>(
      'copy_takeoff',
      { fromPage: 'S-101', toPages: ['S-102'] },
    )
    expect(out.pages).toEqual([
      expect.objectContaining({ pageId: to, alignment: 'link', copied: 1 }),
    ])
  })

  it('find_symbols with Set scope searches the tab’s project, its store’s, as the tab itself', async () => {
    clearVisualSearches()
    const searched: string[] = []
    const { library, reader, readers, deps } = await sheetsTab()
    drawTwins(readers)
    library.project = {
      ...library.project,
      members: [{ documentId: 'other-pdf', fileName: 'Other.pdf' } as never],
    }
    const sources: VisualSearchSources = {
      target: async (id) => reader.target(null, id) as never,
      index: async () => null,
      matchPage: async (input) => {
        searched.push(`${input.documentId}#${input.pageIndex + 1}`)
        return {
          results: input.templates.map(() => ({
            documentId: input.documentId,
            pageIndex: input.pageIndex,
            hits: [],
            similar: [],
            ms: 1,
          })),
        }
      },
    }
    cleanups.push(
      registerAgentTools(
        'sheets-tab-symbols',
        createVisualSearchReadTools({ ...deps, sources: () => sources }) as never,
      ),
    )
    const pt = (mm: number) => (mm * 72) / 25.4
    const out = await call<{ members: { documentId: string }[] }>('find_symbols', {
      page: 'S-102',
      box: { min: { x: pt(115), y: pt(55) }, max: { x: pt(125), y: pt(65) } },
    })
    // The tab's project, its store's: on the project's own view the member is the tab itself, its
    // sheets the view's pages (SG7: member PDFs are not searched from the tab).
    expect(out.members.map((member) => member.documentId)).toEqual([SHEET_FILES_TAB])
    // Both twin floors are searched (the boxed page first), each its own page of the tab.
    expect(searched.filter((page) => page.startsWith(SHEET_FILES_TAB)).sort()).toEqual([
      `${SHEET_FILES_TAB}#1`,
      `${SHEET_FILES_TAB}#2`,
    ])
  })

  it('get_issue_impact names the issue’s revisions by their sheet files', async () => {
    const { library } = await twinTab((deps) => createIssueTools(deps as never))
    const older = sf(sha3)
    library.project = {
      ...library.project,
      issues: [
        { id: 'i1', name: 'Bulletin 1', date: '2026-10-20', documentIds: [sf(SHEET_FILES.s102)] },
      ],
      sheets: library.project.sheets!.map((sheet) =>
        sheet.id === 'sheet-s102'
          ? {
              ...sheet,
              revisions: [
                { documentId: older, pageId: `${older}-p0`, sha256: sha3 },
                { ...sheet.revisions[0]!, issueId: 'i1' },
              ],
            }
          : sheet,
      ),
    } as never
    const out = await call<{
      rows: { sheetId?: string; older?: { documentId: string }; newer?: { documentId: string } }[]
    }>('get_issue_impact', { issueId: 'i1' })
    const row = out.rows.find((each) => each.sheetId === 'sheet-s102')
    expect(row?.older?.documentId).toBe(older)
    expect(row?.newer?.documentId).toBe(sf(SHEET_FILES.s102))
    expect(JSON.stringify(out)).not.toContain(SHEET_FILES_TAB)
  })
})
