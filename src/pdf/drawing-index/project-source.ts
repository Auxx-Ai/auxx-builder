/**
 * The Drawing index on a project's sheets tab (`SR-B`): the documents the panel reads beside
 * `pdfMembers`. On a project tab (`sheets.<pid>`, `projectOfSheetsTab`) they are the register's
 * drawing sheets at their current revisions, in register order:
 *
 * - a sheet file revision (`sf-<sha256>`) is read from its stored entries by its key (intake stores
 *   `sheet`, `callouts` and `tags`; the background queue views, grids, levels and tables) through a
 *   document made without opening the file (`projectSheetDocument`: one page, the size the project
 *   view knows or a stand-in; `documentSheetContext` takes the file's own context);
 * - a sheet whose current revision is no sheet file (a member PDF's page) is left out: member PDFs
 *   are no project target.
 *
 * Rows name sheets: the register's number and title replace the reading's (`namedProjectIndex`); a
 * sheet whose sheet entry is not stored yet still has its row (no views), so every sheet shows.
 * Spec sections are left out (they are no drawing sheets, as for the callouts).
 *
 * Which sheets (`scopedSheets`): the whole project by default; **In view** the sheets the tab's
 * scroll filter shows (`ProjectSheetStore.scroll`); **On page** the sheet of the page in view. Every
 * sheet is read, whatever the register's size (LR17).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import {
  currentRevision,
  type ProjectSheet,
  registerIndex,
} from '../../persistence/project-register'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import {
  disciplineOf,
  type IndexPass,
  PASS_VERSIONS,
  planTypeOf,
  setDisciplineOf,
  sheetEntryId,
  viewKindOf,
  viewLevelOf,
} from './passes'
import {
  sheetFileDocumentId,
  sheetFileOfDocument,
  sheetFileOfPage,
  sheetFilePageId,
} from '../../persistence/sheet-file-ref'
import { newPdfId, type PdfDocument } from '../model/document'
import { sheetFileDocument } from '../intake/sheet-file'
import type { PageRef, SheetStore } from '../store/types'
import type { DocumentIndex, DocumentIndexReader, IndexedSheet, IndexedView } from './index-view'

/** Adjustable policy of the project source. */
export const PROJECT_INDEX = Object.freeze({
  /** A sheet file's page size while the project view knows none (ARCH D, 36 × 24 in), mm. */
  standInPage: { widthMm: 914.4, heightMm: 609.6, rotation: 0 },
})

/** Which of the project's sheets the panel reads (SR18's filter). */
export type ProjectIndexScope = 'project' | 'in-view' | 'on-page'
export const PROJECT_INDEX_SCOPES: readonly ProjectIndexScope[] = ['project', 'in-view', 'on-page']
export const PROJECT_INDEX_SCOPE_NAMES: Readonly<Record<ProjectIndexScope, string>> = {
  project: 'Project',
  'in-view': 'In view',
  'on-page': 'On page',
}

/** One register sheet at its current revision, as the panel reads it. */
export interface ProjectIndexSheet {
  sheetId: string
  /** The register's number and title. */
  number: string
  title: string | null
  /** Its place in the register. */
  rank: number
  /** The current revision's page: a sheet file's (`sf-…`). */
  documentId: string
  pageId: string
  /** The sheet file's SHA-256. */
  sha256: string
  /** The page of the file (0 for a drawing sheet's file). */
  sourceIndex: number
}

/** The register's drawing sheets at their current revisions, in register order. */
export function projectIndexSheets(project: Pick<ProjectDocument, 'sheets'>): ProjectIndexSheet[] {
  const out: ProjectIndexSheet[] = []
  const seen = new Set<string>()
  for (const [rank, sheet] of (project.sheets ?? []).entries()) {
    if (sheet.kind === 'spec' || !sheet.revisions.length || seen.has(sheet.id)) continue
    seen.add(sheet.id)
    const revision = currentRevision(sheet)
    const file = sheetFileOfPage(revision.documentId, revision.pageId)
    if (!file) continue
    out.push({
      sheetId: sheet.id,
      number: sheet.number.trim(),
      title: sheet.title?.trim() || null,
      rank,
      documentId: revision.documentId,
      pageId: revision.pageId,
      sha256: file.sha256,
      sourceIndex: file.sourceIndex,
    })
  }
  return out
}

/** The sheet ids a scope keeps, or null: every sheet. */
export function scopedSheets(
  sheets: readonly ProjectIndexSheet[],
  scope: ProjectIndexScope,
  context: {
    /** The sheets the tab's scroll shows (its filter), or null while not known. */
    inView: ReadonlySet<string> | null
    /** The sheet of the page in view, or null. */
    onPage: string | null
  },
): ProjectIndexSheet[] {
  if (scope === 'in-view' && context.inView) {
    const { inView } = context
    return sheets.filter((sheet) => inView.has(sheet.sheetId))
  }
  if (scope === 'on-page')
    return context.onPage ? sheets.filter((sheet) => sheet.sheetId === context.onPage) : []
  return [...sheets]
}

/** The documents to read for `sheets`: one per sheet file, a member PDF once at its first sheet. */
export interface ProjectIndexDocument {
  documentId: string
  /** The sheets it holds, in register order. */
  sheets: ProjectIndexSheet[]
}

export function projectIndexDocuments(
  sheets: readonly ProjectIndexSheet[],
): ProjectIndexDocument[] {
  const out: ProjectIndexDocument[] = []
  const byDocument = new Map<string, ProjectIndexDocument>()
  for (const sheet of sheets) {
    const held = byDocument.get(sheet.documentId)
    if (held) {
      held.sheets.push(sheet)
      continue
    }
    const document = { documentId: sheet.documentId, sheets: [sheet] }
    byDocument.set(sheet.documentId, document)
    out.push(document)
  }
  return out
}

/** Stable key for the exact project page references a store read must include. */
export function projectIndexPagesKey(documents: readonly ProjectIndexDocument[] | null): string {
  return (
    documents
      ?.map((document) => document.sheets.map((sheet) => sheet.pageId).join(','))
      .join('|') ?? ''
  )
}

/**
 * The indexes of `list` the scope's `documents` show, in order; `list` itself (the same array) with
 * no scope or when it shows them all.
 */
export function scopedIndexes(
  list: DocumentIndex[],
  documents: readonly ProjectIndexDocument[] | null,
): DocumentIndex[] {
  if (!documents) return list
  const shown = new Set(documents.map((each) => each.documentId))
  return list.every((index) => shown.has(index.documentId))
    ? list
    : list.filter((index) => shown.has(index.documentId))
}

/** A page size and rotation, mm. */
export interface ProjectPageSize {
  widthMm: number
  heightMm: number
  rotation: number
}

/**
 * The document a sheet file is read through (`sheetFileDocument`: `sf-<sha256>`, page ids
 * `sf-<sha256>-p<n>`), with pages up to `sourceIndex` (a drawing's file has one), named by the
 * register; `size` the page's when the project view knows it, else the stand-in.
 */
export function projectSheetDocument(
  sheet: Pick<ProjectIndexSheet, 'sha256' | 'number' | 'title' | 'sourceIndex'>,
  size: ProjectPageSize | null = null,
): PdfDocument {
  const page = size ?? PROJECT_INDEX.standInPage
  const label = sheet.number || null
  const fileName = `${sheet.number || sheet.sha256.slice(0, 12)}.pdf`
  // A valid document of this page size, made once: reading many a project's sheets is not the place
  // to validate each document's empty lists again.
  const sizeKey = `${page.widthMm}x${page.heightMm}@${page.rotation}`
  let made = standInDocuments.get(sizeKey)
  if (!made) {
    made = sheetFileDocument({
      sha256: sheet.sha256,
      fileName,
      byteLength: 0,
      pages: [{ widthMm: page.widthMm, heightMm: page.heightMm, rotation: page.rotation }],
      name: sheetName(sheet),
    })
    standInDocuments.set(sizeKey, made)
  }
  const { rotation, widthMm, heightMm } = made.pages[0]
  return {
    ...made,
    documentId: sheetFileDocumentId(sheet.sha256),
    name: sheetName(sheet).trim() || fileName.replace(/\.pdf$/i, '').trim() || 'Untitled PDF',
    revisionId: newPdfId(),
    source: { assetId: sheet.sha256, fileName, byteLength: 0, pageCount: sheet.sourceIndex + 1 },
    pages: Array.from({ length: sheet.sourceIndex + 1 }, (_, sourceIndex) => ({
      id: sheetFilePageId(sheet.sha256, sourceIndex),
      sourceIndex,
      label: label?.trim() ? label : String(sourceIndex + 1),
      widthMm,
      heightMm,
      rotation,
      scaleRegions: [],
    })),
  }
}

/** A sheet file's document per page size (`projectSheetDocument`). */
const standInDocuments = new Map<string, PdfDocument>()

/** "A2.01 FLOOR PLAN", the number alone without a title. */
export const sheetName = (sheet: Pick<ProjectIndexSheet, 'number' | 'title'>): string =>
  [sheet.number, sheet.title].filter(Boolean).join(' ') || 'Sheet'

/** Whether a page of `index` is fully indexed (every cheap pass of it current). */
export function pageIndexed(index: DocumentIndex, pageId: string): boolean {
  if (index.state === 'current') return index.pageCount > 0
  const sheet = index.sheets?.find((each) => each.pageId === pageId)
  return (
    !!sheet &&
    sheet.views !== null &&
    sheet.confidence !== 'none' &&
    !!index.gridPages?.includes(pageId) &&
    !!index.tablePages?.includes(pageId)
  )
}

const named = new WeakMap<DocumentIndex, { key: string; index: DocumentIndex }>()

/**
 * The views of a sheet named by the register. A sheet with no view title is one view carrying the
 * sheet's title as read (`findViews`), and a sheet file read alone can misread that title: one page
 * shows no repeated text, so a title block's label wins ("PROJECT" on the 100CD set's plans, which
 * left them no plan, level or fit). That view takes the register's title, read over the whole
 * volume at intake; a view with its own title keeps it.
 */
function viewsNamed(
  views: IndexedView[] | null,
  read: string | null,
  title: string | null,
): IndexedView[] | null {
  if (!views || !title || title === read) return views
  return views.map((view) => {
    if (view.number !== null || view.title !== read) return view
    const kind = viewKindOf(title)
    return { ...view, title, kind, planType: planTypeOf(title, kind), level: viewLevelOf(title) }
  })
}

/**
 * `index` of a project document as the panel shows it: only the register's pages of it
 * (`document.sheets`), each sheet named by the register (number, title, discipline, and a view that
 * only carries the sheet's title), the document named by its sheet; a page without a stored sheet
 * entry is a row of its own (no views). Pages
 * counted are the sheets'. Memoized per index read, so an unchanged read gives the same object.
 */
export function namedProjectIndex(
  index: DocumentIndex,
  document: ProjectIndexDocument,
): DocumentIndex {
  const key = document.sheets
    .map((sheet) => `${sheet.sheetId}|${sheet.pageId}|${sheet.number}|${sheet.title ?? ''}`)
    .join(',')
  const kept = named.get(index)
  if (kept?.key === key) return kept.index
  const pages = new Set(document.sheets.map((sheet) => sheet.pageId))
  const read = new Map((index.sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
  const sheets: IndexedSheet[] = document.sheets.map((sheet, i) => {
    const found = read.get(sheet.pageId)
    const number = sheet.number || found?.sheetNumber || null
    return found
      ? {
          ...found,
          sheetNumber: number,
          title: sheet.title ?? found.title,
          discipline: setDisciplineOf(number ?? undefined) ?? found.discipline,
          designator: disciplineOf(number ?? undefined),
          views: viewsNamed(found.views, found.title, sheet.title),
        }
      : {
          entryId: sheetEntryId(sheet.sourceIndex),
          pageId: sheet.pageId,
          pageNumber: i + 1,
          sourceIndex: sheet.sourceIndex,
          sheetNumber: number,
          title: sheet.title,
          discipline: setDisciplineOf(number ?? undefined),
          designator: disciplineOf(number ?? undefined),
          scale: null,
          confidence: 'none',
          titleBlockMm: null,
          views: null,
        }
  })
  const onPages = <T extends { pageId: string }>(items: readonly T[] | undefined) =>
    (items ?? []).filter((item) => pages.has(item.pageId))
  const onPageIds = (ids: readonly string[] | undefined) =>
    (ids ?? []).filter((id) => pages.has(id))
  const whole = sheetFileOfDocument(index.documentId) !== null
  const out: DocumentIndex = whole
    ? { ...index, sheets }
    : {
        ...index,
        sheets,
        tables: onPages(index.tables),
        tags: onPages(index.tags),
        callouts: onPages(index.callouts),
        shapePages: onPageIds(index.shapePages),
        shapes: onPages(index.shapes),
        spots: onPages(index.spots),
        gridPages: onPageIds(index.gridPages),
        tablePages: onPageIds(index.tablePages),
        regionPages: onPageIds(index.regionPages),
        spotPages: onPageIds(index.spotPages),
        references: onPages(index.references),
        regions: onPages(index.regions),
        openings: onPages(index.openings),
        matchLines: onPages(index.matchLines),
        steps: onPages(index.steps),
        counts: onPages(index.counts),
        levels: onPages(index.levels),
      }
  if (!whole) {
    out.pageCount = document.sheets.length
    out.indexedPages = document.sheets.filter((sheet) => pageIndexed(index, sheet.pageId)).length
    out.state =
      out.indexedPages === out.pageCount
        ? 'current'
        : out.indexedPages || sheets.some((sheet) => sheet.confidence !== 'none')
          ? 'partial'
          : 'none'
  }
  if (document.sheets.length === 1) out.name = sheetName(document.sheets[0]!)
  named.set(index, { key, index: out })
  return out
}

/**
 * How many of `documents`' sheets are not fully indexed yet (the checks say so, SR18), with those
 * of `expected` (the scope's documents) not read at all: a list not read is not a list indexed.
 */
export function sheetsNotIndexed(
  documents: readonly DocumentIndex[],
  expected: readonly ProjectIndexDocument[] | null = null,
): number {
  let count = 0
  for (const index of documents) count += Math.max(0, index.pageCount - index.indexedPages)
  const read = new Set(documents.map((index) => index.documentId))
  for (const each of expected ?? []) if (!read.has(each.documentId)) count += each.sheets.length
  return count
}

/** The register sheet of a page (any revision), or null. */
export function sheetOfPage(
  sheets: readonly ProjectSheet[] | undefined,
  pageId: string | null,
): ProjectSheet | null {
  if (!pageId || !sheets) return null
  for (const sheet of sheets)
    if (sheet.revisions.some((revision) => revision.pageId === pageId)) return sheet
  return null
}

/**
 * Where a row's place is shown on the project tab `tabId` (SR18: Go to goes through the tab): a
 * page of a register sheet is its current revision's page there (the tab reveals it when its filter
 * hides it); the point only on the current revision. Any other place as it is.
 */
export function projectIndexPlace<P extends { documentId: string; pageId: string; atMm: unknown }>(
  place: P,
  tabId: string,
  sheets: readonly ProjectSheet[] | undefined,
): P {
  const page = registerIndex(sheets).ofPage(place.documentId, place.pageId)
  if (!page) return place
  return {
    ...place,
    documentId: tabId,
    pageId: currentRevision(page.sheet).pageId,
    atMm: page.current ? place.atMm : null,
  }
}

/**
 * The header's index state on a project's sheets tab (SR18): the queue's progress while it runs,
 * else how many of the shown sheets are indexed ("1/35 sheets done").
 */
export function projectIndexText(
  project: { shown: number; notIndexed: number },
  job: { state: string; done: number; total: number } | null,
  loading: boolean,
): string {
  const { shown, notIndexed } = project
  const noun = (count: number) => `sheet${count === 1 ? '' : 's'}`
  if (job?.state === 'running') return `Indexing ${job.done} of ${job.total} ${noun(job.total)}…`
  if (loading) return 'Reading the index…'
  if (!shown) return 'No sheets shown'
  return `${shown - notIndexed}/${shown} ${noun(shown)} done`
}

/**
 * Whether page `sourceIndex` of sheet file `sha256` has every pass of `passes` current and complete
 * in `store` (the queue's passes: then Analyze leaves the file out, SR18).
 */
export async function sheetFileIndexed(
  store: Pick<DrawingIndexStore, 'entries'>,
  sha256: string,
  sourceIndex: number,
  passes: readonly IndexPass[],
): Promise<boolean> {
  try {
    const metas = await store.entries(sha256)
    return passes.every((pass) =>
      metas.some(
        (meta) =>
          meta.sourceIndex === sourceIndex &&
          meta.pass === pass &&
          meta.passVersion === PASS_VERSIONS[pass] &&
          meta.complete === true,
      ),
    )
  } catch {
    return false
  }
}

/** The page of a register revision held in document `documentId` (any revision), or null. */
export function revisionPageOf(
  sheets: readonly ProjectSheet[] | undefined,
  documentId: string,
): string | null {
  for (const sheet of sheets ?? [])
    for (const revision of sheet.revisions)
      if (revision.documentId === documentId) return revision.pageId
  return null
}

/** What `readProjectDocuments` read: the indexes in order, by document, and their files. */
export interface ProjectDocumentsRead {
  list: DocumentIndex[]
  byDocument: Map<string, DocumentIndex>
  files: Set<string>
}

/**
 * The project tab's documents through its store: one index per sheet file of `documents`, in their
 * order, read by `reader.readStore` (`store.indexOf`: keyed by the file, named by the register); a
 * document held in `last` whose file is not among `changed` (the files written since; null: any) as
 * read then.
 */
export async function readProjectDocuments(
  store: Pick<SheetStore, 'indexOf'>,
  documents: readonly ProjectIndexDocument[],
  options: {
    reader: DocumentIndexReader | null
    last?: ReadonlyMap<string, DocumentIndex> | null
    changed?: ReadonlySet<string> | null
    signal?: AbortSignal
  },
): Promise<ProjectDocumentsRead> {
  const { reader, last, changed, signal } = options
  const files = new Set<string>()
  const refs: PageRef[] = []
  for (const each of documents) {
    const file = each.sheets[0]?.sha256
    if (!file) continue
    files.add(file)
    const held = last?.get(each.documentId)
    if (held && changed && !changed.has(file)) continue
    for (const sheet of each.sheets)
      refs.push({ documentId: sheet.documentId, pageId: sheet.pageId })
  }
  const read = !refs.length
    ? []
    : reader
      ? await reader.readStore(store, refs, signal)
      : await store.indexOf(refs, { store: null })
  const fresh = new Map(read.map((index) => [index.documentId, index]))
  const list: DocumentIndex[] = []
  const byDocument = new Map<string, DocumentIndex>()
  for (const each of documents) {
    const index = fresh.get(each.documentId) ?? last?.get(each.documentId)
    if (!index || !each.sheets[0]?.sha256) continue
    list.push(index)
    byDocument.set(each.documentId, index)
  }
  return { list, byDocument, files }
}
