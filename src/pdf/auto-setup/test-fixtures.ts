/**
 * Test fixtures of Auto-setup (not shipped: imported by tests only): a drawing index made by hand
 * for a document (`testIndex`), and a step that sets page labels from sheet numbers
 * (`testLabelStep`), small enough to exercise the model, Apply and the agent tools.
 */
import type { PdfBox } from '../../integrations/pdf'
import { refuse } from '../commands/markups'
import type { DrawingView } from '../drawing/views'
import {
  type DocumentIndex,
  emptyDocumentIndex,
  type IndexedSheet,
  type IndexedView,
} from '../drawing-index/index-view'
import { autoSetupMark, hasAutoSetupMark } from '../model/auto-setup-mark'
import type { PdfDocument } from '../model/document'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { PASS_VERSIONS, sheetContext, viewsBasis } from '../drawing-index/passes'
import { sheetFileDocument } from '../intake/sheet-file'
import { memorySheetStorage } from '../store/project-memory-storage'
import { projectSetupFromProject } from '../store/project-setup'
import { createProjectSheetStore } from '../store/project-store'
import { memorySetupSource } from '../store/project-test-fixtures'
import { type AutoSetupRowDraft, defineAutoSetupStep } from './step'

/** A sheet of `testIndex`: the page and what the index read on it; the rest defaulted. */
export interface TestSheet {
  pageId: string
  sheetNumber?: string | null
  title?: string | null
  scale?: string | null
  views?: (Partial<IndexedView> & { boxMm: PdfBox })[] | null
}

/**
 * The stored index of `document` as `readDocumentIndex` would give it: every page current, with
 * `sheets` (pages not named get an empty sheet). `state` defaults to current.
 */
export function testIndex(
  document: PdfDocument,
  sheets: readonly TestSheet[] = [],
  overrides: Partial<DocumentIndex> = {},
): DocumentIndex {
  const byPage = new Map(sheets.map((sheet) => [sheet.pageId, sheet]))
  return {
    ...emptyDocumentIndex(document),
    indexedPages: document.pages.length,
    state: 'current',
    sheets: document.pages.map((page, i): IndexedSheet => {
      const sheet = byPage.get(page.id)
      return {
        entryId: `sheet:${page.sourceIndex}`,
        pageId: page.id,
        pageNumber: i + 1,
        sourceIndex: page.sourceIndex,
        sheetNumber: sheet?.sheetNumber ?? null,
        title: sheet?.title ?? null,
        discipline: null,
        scale: sheet?.scale ?? null,
        confidence: 'high',
        titleBlockMm: null,
        views:
          sheet?.views === null
            ? null
            : (sheet?.views ?? []).map((view, v) => ({
                entryId: `view:${page.sourceIndex}:v${v + 1}`,
                id: `v${v + 1}`,
                number: null,
                title: null,
                kind: 'plan',
                level: null,
                scale: null,
                confidence: 'high',
                ...view,
              })),
      }
    }),
    ...overrides,
  }
}

/**
 * A page label step for tests (kind `labels`): the sheet number as the page's label. A page whose
 * label is its number from 1 gets an add row, one labelled by Auto-setup before an update, one
 * labelled otherwise a replace; a page without a sheet number is skipped. `refuseOn`: a label its
 * mutation refuses, to test that one refusal refuses Apply whole.
 */
export const testLabelStep = (options: { refuseOn?: string } = {}) =>
  defineAutoSetupStep<undefined, { label: string }>({
    kind: 'labels',
    name: 'Page labels',
    summary: (count) => (count === 1 ? '1 label' : `${count} labels`),
    rows: ({ document, index }) =>
      (index.sheets ?? []).flatMap((sheet): AutoSetupRowDraft<{ label: string }>[] => {
        const page = document.pages.find((item) => item.id === sheet.pageId)
        if (!page) return []
        const number = sheet.sheetNumber
        if (!number)
          return [
            {
              key: page.id,
              kind: 'skipped' as const,
              pageId: page.id,
              current: page.label,
              suggestion: null,
              note: 'No sheet number',
              payload: { label: '' },
            },
          ]
        if (page.label === number) return []
        const kind = hasAutoSetupMark(page, 'labels')
          ? ('update' as const)
          : page.label === String(sheet.pageNumber)
            ? ('add' as const)
            : ('replace' as const)
        return [
          {
            key: page.id,
            kind,
            pageId: page.id,
            current: page.label,
            suggestion: number,
            payload: { label: number },
          },
        ]
      }),
    mutation: (rows) => (candidate) => {
      for (const row of rows) {
        if (row.payload.label === options.refuseOn) refuse(`No label ${row.payload.label}.`)
        const page = candidate.pages.find((item) => item.id === row.pageId)
        if (!page) refuse('The page is gone.')
        page.label = row.payload.label
        page.autoSetup = autoSetupMark('labels', row.key)
      }
    },
  })

// ── A project's sheets ─────────────────────────────────────────────────────────────

/** One sheet file of `scaledSheetsProject`: its number, the title block's scale, its views'. */
export interface ScaledSheetFile {
  hash: string
  number: string
  /** The title block's scale text ("1/4\" = 1'-0\""), or null ("As indicated"). */
  scale: string | null
  confidence?: 'high' | 'medium' | 'low'
  /** Each view's scale text; a view per entry, side by side. */
  views?: (string | null)[]
  /** Every view's reading confidence; default high. */
  viewConfidence?: 'high' | 'medium' | 'low'
}

const SHEET_SIZE = { widthMm: 914, heightMm: 610, rotation: 0 as const }
const mmBox = (minX: number, minY: number, maxX: number, maxY: number) => ({
  minX,
  minY,
  maxX,
  maxY,
})

/** A sheet file's document, its title block reading and its views, as the passes read them. */
export function scaledSheetFileReads(file: ScaledSheetFile) {
  const document = sheetFileDocument({
    sha256: file.hash,
    fileName: `${file.number}.pdf`,
    byteLength: 1,
    pages: [{ ...SHEET_SIZE, label: file.number }],
  })
  const sheet = {
    sheetNumber: { text: file.number, boxMm: mmBox(860, 95, 890, 110) },
    title: null,
    scale: file.scale ? { text: file.scale, boxMm: mmBox(860, 60, 890, 70) } : null,
    confidence: file.confidence ?? 'high',
    titleBlockMm: mmBox(780, 15, 900, 300),
  } as unknown as Parameters<typeof viewsBasis>[0]
  const views = (file.views ?? []).map((scale, i) => ({
    id: `v${i + 1}`,
    number: String(i + 1),
    title: `PLAN ${i + 1}`,
    titleBoxMm: null,
    scale: scale ? { text: scale } : null,
    boxMm: mmBox(50 + i * 300, 50, 320 + i * 300, 500),
    rotation: 0,
    source: 'title',
    confidence: file.viewConfidence ?? 'high',
  })) as unknown as DrawingView[]
  return { document, sheet, views }
}

/** A sheet file's sheet and views entries, as intake and the background queue leave them. */
export async function writeScaledSheetFile(
  index: DrawingIndexStore,
  file: ScaledSheetFile,
  passes: readonly ('sheet' | 'views')[] = ['sheet', 'views'],
): Promise<void> {
  const { document, sheet, views } = scaledSheetFileReads(file)
  if (passes.includes('sheet'))
    await index.put(
      { assetId: file.hash, sourceIndex: 0, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
      { context: sheetContext(file.hash, document.pages), sheet, layout: null },
    )
  if (passes.includes('views'))
    await index.put(
      { assetId: file.hash, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: viewsBasis(sheet), views },
    )
}

/** The register sheet of a sheet file (its first page). */
export const scaledRegisterSheet = (file: ScaledSheetFile): ProjectSheet => ({
  id: `sheet-${file.number}`,
  number: file.number,
  revisions: [
    {
      documentId: sheetFileDocumentId(file.hash),
      pageId: sheetFilePageId(file.hash, 0),
      sha256: file.hash,
      issueId: 'issue-1',
    },
  ],
})

/**
 * A project of `files` (each a register sheet) and its sheet store over memory storage, as a
 * project's sheets tab has it; no sheet loaded yet.
 */
export function scaledSheetsProject(files: readonly ScaledSheetFile[], projectId = 'proj') {
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Fig Street', documentId: projectId }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] }],
    sheets: files.map(scaledRegisterSheet),
  }
  const storage = memorySheetStorage()
  const store = createProjectSheetStore({
    projectId,
    documentId: projectSheetsDocumentId(projectId),
    project: () => project,
    setup: memorySetupSource(projectSetupFromProject(project)),
    storage,
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => SHEET_SIZE },
    reindex: false,
  })
  return { project, store, storage }
}
