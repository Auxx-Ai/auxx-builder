/**
 * Fixtures of the project store's tests: the sheet store's two-page takeoff (`storeFixture`) as a
 * project of three register sheets with their records in a memory storage, and the same content as
 * **one** PDF document (`single`), in the project-wide order (SH12), for the parity of every query
 * primitive with the file query.
 *
 * - A-101 (architectural): `page-1`, its zone and two Slab areas (one on a hidden layer, accepted).
 * - S-201 (structural): `page-2-old` then `page-2` (Bulletin 1), the locked zone, the East area and
 *   the count on `page-2`.
 * - M-301 (mechanical): `page-3`, no records stored.
 */
import type { PdfReader } from '../../integrations/pdf'
import type { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectSheet, ProjectSheetCollection } from '../../persistence/project-register'
import type { DrawingView } from '../drawing/views'
import { PASS_VERSIONS, sheetContext, viewsBasis } from '../drawing-index/passes'
import { sheetFileDocument } from '../intake/sheet-file'
import { projectSetupFromProject } from './project-setup'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { PDF_SCHEMA_VERSION, type PdfDocument } from '../model/document'
import { stripSheetRecords } from './project-content'
import { sheetSummaryData } from './project-index'
import { type MemorySheetStorage, memorySheetStorage } from './project-memory-storage'
import { cachedSheetPageInfo, projectRegister } from './project-pages'
import { setupOfView } from './project-setup'
import { createProjectSheetStore, type ProjectSheetStore } from './project-store'
import type {
  ProjectSetupSource,
  ProjectSheetSetup,
  ProjectSheetStoreInput,
  SheetPageInfo,
} from './project-types'
import { sheetView } from './project-view'
import { storeFixture, textReader } from './test-fixtures'

/** A sheet file id (SHA-256 hex) for `n`. */
export const sha = (n: number): string => n.toString(16).padStart(64, '0')

export const PROJECT_ID = 'project-1'
export const SHEETS = Object.freeze({ a: 'sheet-a101', s: 'sheet-s201', m: 'sheet-m301' })

/** The project document: three sheets, the initial set (Issue 1) and one bulletin. */
export function fixtureProject(): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Fig Street', documentId: PROJECT_ID }),
    issues: [
      { id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: ['vol-1'] },
      { id: 'bulletin-1', name: 'Bulletin 1', date: '2026-10-01', documentIds: ['vol-2'] },
    ],
    sheets: [
      {
        id: SHEETS.a,
        number: 'A-101',
        title: 'Floor plan',
        discipline: 'architectural',
        revisions: [{ documentId: 'vol-1', pageId: 'page-1', sha256: sha(1), issueId: 'issue-1' }],
      },
      {
        id: SHEETS.s,
        number: 'S-201',
        discipline: 'structural',
        revisions: [
          { documentId: 'vol-1', pageId: 'page-2-old', sha256: sha(20), issueId: 'issue-1' },
          {
            documentId: 'vol-2',
            pageId: 'page-2',
            sha256: sha(2),
            revision: '1',
            issueId: 'bulletin-1',
          },
        ],
      },
      {
        id: SHEETS.m,
        number: 'M-301',
        discipline: 'mechanical',
        revisions: [{ documentId: 'vol-1', pageId: 'page-3', sha256: sha(3), issueId: 'issue-1' }],
      },
    ],
  }
}

/** A setup source in memory, with what was written. */
export function memorySetupSource(setup: ProjectSheetSetup, setupRevision = 0) {
  const writes: { setup: ProjectSheetSetup; setupRevision: number }[] = []
  let answer: 'saved' | 'conflict' = 'saved'
  const source: ProjectSetupSource & {
    writes: typeof writes
    answer(next: 'saved' | 'conflict'): void
  } = {
    read: () => ({ setup, setupRevision }),
    async write(next, revision) {
      if (answer === 'saved') writes.push({ setup: next, setupRevision: revision })
      return answer
    },
    writes,
    answer(next) {
      answer = next
    },
  }
  return source
}

/** What a project fixture gives. */
export interface ProjectFixture {
  project: ProjectDocument
  /** The same content as one PDF document, markups in SH12 order. */
  single: PdfDocument
  slab: string
  folder: string
  setup: ProjectSheetSetup
  storage: MemorySheetStorage
  readers: Map<string, PdfReader>
  pageInfo: Map<string, SheetPageInfo>
  /** A store over the fixture's storage (another tab: a second call). */
  open(options?: Partial<ProjectSheetStoreInput>): ProjectSheetStore & {
    setupSource: ReturnType<typeof memorySetupSource>
  }
}

/** The fixture: storage seeded with A-101's and S-201's records and summaries. */
export async function projectFixture(): Promise<ProjectFixture> {
  const { document, slab, folder } = storeFixture()
  const project = fixtureProject()
  // The single document: a third page, and the markups in the register's order.
  const single = structuredClone(document)
  single.documentId = PROJECT_ID
  single.source.pageCount = 3
  single.pages.push({
    ...structuredClone(single.pages[1]),
    id: 'page-3',
    sourceIndex: 2,
    label: 'M-301',
  })
  single.pages[0].label = 'A-101'
  single.pages[1].label = 'S-201'
  single.pages[0].issue = { name: 'Issue 1', date: '2026-09-01' }
  single.pages[1].issue = { name: 'Bulletin 1', date: '2026-10-01' }
  single.pages[2].issue = { name: 'Issue 1', date: '2026-09-01' }
  const rank = (pageId: string) => ['page-1', 'page-2', 'page-3'].indexOf(pageId)
  single.records.markups = single.records.markups
    .map((markup, index) => ({ markup, index }))
    .sort((a, b) => rank(a.markup.pageId) - rank(b.markup.pageId) || a.index - b.index)
    .map(({ markup }) => markup)

  const setup = setupOfView(structuredClone(single))
  const pageInfo = new Map<string, SheetPageInfo>()
  const sizes = (page: PdfDocument['pages'][number]) => ({
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    rotation: page.rotation,
  })
  pageInfo.set(sha(1), sizes(single.pages[0]))
  pageInfo.set(sha(2), sizes(single.pages[1]))
  pageInfo.set(sha(20), sizes(single.pages[1]))
  pageInfo.set(sha(3), sizes(single.pages[2]))
  const readers = new Map<string, PdfReader>([
    [sha(1), textReader(['door on A-101'])],
    [sha(2), textReader(['door and DOOR on S-201'])],
    [sha(3), textReader(['no match here'])],
    [sha(20), textReader(['door on the old S-201'])],
  ])

  const storage = memorySheetStorage()
  const register = projectRegister(project)
  const base = {
    projectId: PROJECT_ID,
    name: project.name,
    revisionId: 'seed',
    parentRevisionId: null,
    setup,
    register,
    pageInfo: { pageInfo: (id: string) => pageInfo.get(id) ?? null },
  }
  const writes = [
    { sheetId: SHEETS.a, pages: ['page-1'] },
    { sheetId: SHEETS.s, pages: ['page-2', 'page-2-old'] },
  ].map(({ sheetId, pages }) => {
    const on = (record: { pageId: string }) => pages.includes(record.pageId)
    const content = stripSheetRecords(
      {
        markups: single.records.markups.filter(on),
        groups: single.records.groups.filter(on),
        calibrations: single.records.calibrations.filter(on),
      },
      0,
    )
    return {
      sheetId,
      baseRevision: null,
      records: { pdfSchemaVersion: PDF_SCHEMA_VERSION, ...structuredClone(content) },
      summary: { setupRevision: 0, data: sheetSummaryData(sheetView(base, sheetId, content)) },
    }
  })
  await storage.saveRecords(PROJECT_ID, { writes })

  const open: ProjectFixture['open'] = (options = {}) => {
    const setupSource = memorySetupSource(structuredClone(setup))
    const store = createProjectSheetStore({
      projectId: PROJECT_ID,
      project: () => project,
      setup: setupSource,
      storage,
      content: { readerOf: (id) => readers.get(id) ?? null },
      pageInfo: { pageInfo: (id) => pageInfo.get(id) ?? null },
      ...options,
    })
    return Object.assign(store, { setupSource })
  }
  return { project, single, slab, folder, setup, storage, readers, pageInfo, open }
}

/** M-301 as a three-page spec section "092900" in a sheet file (`specSectionFixture`). */
export const SPEC = Object.freeze({
  sha: sha(3),
  pageIds: [0, 1, 2].map((i) => sheetFilePageId(sha(3), i)),
  texts: ['Section 092900 Gypsum board', 'Install the gasket at every joint', 'End of section'],
})

/**
 * The fixture with M-301 a three-page spec section (`SPEC`), and `open` over a store whose sheet
 * files open on `load` (`opened`), page sizes known, page counts from the open readers
 * (`cachedSheetPageInfo`): until the section's file is open, its page count is not known.
 */
export async function specSectionFixture() {
  const fixture = await projectFixture()
  const project: ProjectDocument = {
    ...fixture.project,
    sheets: fixture.project.sheets!.map((sheet) =>
      sheet.id === SHEETS.m
        ? {
            ...sheet,
            kind: 'spec' as const,
            number: '092900',
            revisions: [
              {
                documentId: sheetFileDocumentId(SPEC.sha),
                pageId: SPEC.pageIds[0]!,
                sha256: SPEC.sha,
                issueId: 'issue-1',
              },
            ],
          }
        : sheet,
    ),
  }
  fixture.readers.set(SPEC.sha, textReader(SPEC.texts))
  const opened = new Set<string>()
  const open = (options: Partial<ProjectSheetStoreInput> = {}) => {
    const content = {
      readerOf: (id: string) => (opened.has(id) ? (fixture.readers.get(id) ?? null) : null),
      load: async (id: string) => {
        opened.add(id)
        return fixture.readers.get(id) ?? null
      },
    }
    return fixture.open({
      project: () => project,
      content,
      pageInfo: cachedSheetPageInfo(content, fixture.pageInfo),
      ...options,
    })
  }
  return { ...fixture, project, opened, open }
}

// ── SG-6b: a project of sheet files, indexed ─────────────────────────────────────────────────

type MemoryDrawingIndexStore = ReturnType<typeof memoryDrawingIndexStore>

/** The two sheet files of `sheetFilesFixture`. */
export const SHEET_FILES = Object.freeze({ s101: sha(101), s102: sha(102) })

/** The Sheets tab id of `sheetFilesFixture`'s project. */
export const SHEET_FILES_TAB = 'sheets.project-sf'

/** The framing plan both sheets of `sheetFilesFixture` show (twin floors: the same entry ids). */
export const TWIN_PLAN: DrawingView = {
  id: 'v1',
  number: '1',
  title: 'LEVEL 2 FRAMING PLAN',
  titleBoxMm: null,
  scale: null,
  boxMm: { minX: 100, minY: 100, maxX: 600, maxY: 500 },
  rotation: 0,
  source: 'title',
  confidence: 'high',
} as unknown as DrawingView

/**
 * A project of two drawing sheets, each in its own sheet file (`SHEET_FILES`), with the sheet and
 * views entries the intake queue leaves in `index` (the same framing plan on both, `TWIN_PLAN`),
 * and its Sheets tab's store (`SHEET_FILES_TAB`) whose files read `texts`.
 */
export async function sheetFilesFixture(
  index: MemoryDrawingIndexStore,
  options: { sizesRead?: boolean; sheetCollections?: ProjectSheetCollection[] } = {},
) {
  const size = { widthMm: 914, heightMm: 610, rotation: 0 as const }
  const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
    minX,
    minY,
    maxX,
    maxY,
  })
  const files = [
    { sha: SHEET_FILES.s101, number: 'S-101', id: 'sheet-s101' },
    { sha: SHEET_FILES.s102, number: 'S-102', id: 'sheet-s102' },
  ]
  for (const file of files) {
    const document = sheetFileDocument({
      sha256: file.sha,
      fileName: `${file.number}.pdf`,
      byteLength: 1,
      pages: [{ ...size, label: file.number }],
    })
    const sheet = {
      sheetNumber: { text: file.number, boxMm: box(860, 95, 890, 110) },
      title: null,
      scale: null,
      confidence: 'high',
      titleBlockMm: box(780, 15, 900, 300),
    } as Parameters<typeof viewsBasis>[0]
    await index.put(
      { assetId: file.sha, sourceIndex: 0, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
      { context: sheetContext(file.sha, document.pages), sheet, layout: null },
    )
    await index.put(
      { assetId: file.sha, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: viewsBasis(sheet), views: [TWIN_PLAN] },
    )
  }
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Sheet files', documentId: 'project-sf' }),
    ...(options.sheetCollections ? { sheetCollections: options.sheetCollections } : {}),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] }],
    sheets: files.map(
      (file): ProjectSheet => ({
        id: file.id,
        number: file.number,
        discipline: 'structural',
        revisions: [
          {
            documentId: sheetFileDocumentId(file.sha),
            pageId: sheetFilePageId(file.sha, 0),
            sha256: file.sha,
            issueId: 'issue-1',
          },
        ],
      }),
    ),
  }
  const readers = new Map<string, PdfReader>(
    files.map((file) => [
      file.sha,
      {
        ...textReader([`framing on ${file.number}`]),
        pages: async () => [{ ...size, label: file.number }],
      } as unknown as PdfReader,
    ]),
  )
  const content = { readerOf: (id: string) => readers.get(id) ?? null }
  const store = createProjectSheetStore({
    projectId: project.documentId,
    documentId: SHEET_FILES_TAB,
    project: () => project,
    setup: memorySetupSource(projectSetupFromProject(project)),
    storage: memorySheetStorage(),
    content,
    // `sizesRead`: the sizes are read from the files (a stand-in until then), else known.
    pageInfo: options.sizesRead ? cachedSheetPageInfo(content) : { pageInfo: () => size },
    reindex: false,
  })
  await store.ready
  const pageOf = (sha: string) => sheetFilePageId(sha, 0)
  return { project, store, readers, pageOf, files }
}
