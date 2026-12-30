/**
 * Where the drawing readers of IM-6 (`./sheet-tools.ts`: `list_sheets`, `list_views`, `to_real`,
 * `resolve_reference`, `read_table`; `./drawing-tools.ts`: `read_grids`, `read_levels`,
 * `read_dimensions`, `get_page_geometry`, `compare_grids`) read a PDF from: the background reader's
 * target (`./document-reader.ts`), so any library PDF is read by `documentId`, from any route. One
 * source per call gives the pages, their text runs, their linework (kept for the call) and the
 * user's calibrations; the sheet index (every page's title block) is kept for a few documents, so a
 * page can be named by its sheet number, and a view by its id, number or title.
 *
 * The sheet index, the views and the tables of a page read through the drawing index's derived
 * store when one is configured (`../drawing-index/cache.ts`): a current entry is read instead of
 * the page, and a reading computed here is stored. The outputs are the same either way.
 */
import type { PdfBox, PdfPoint, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfPageText } from '../../integrations/pdf/text'
import { type DrawingLine, straightLines } from '../drawing/frame'
import {
  listSheets,
  type SheetIndex,
  type SheetPageText,
  type SheetRead,
} from '../drawing/title-block'
import { type DrawingTable, findTables } from '../drawing/table'
import { type DrawingView, findViews } from '../drawing/views'
import { indexKey, indexKeyAt, readIndexEntry, writeIndexEntry } from '../drawing-index/cache'
import { storedSheetIndexOf } from '../drawing-index/callout-reading'
import {
  type SheetEntry,
  sheetContext,
  sheetEntryOf,
  sheetIndexOf,
  type TablesEntry,
  tableEntryId,
  tablesBasis,
  type ViewsEntry,
  viewsBasis,
} from '../drawing-index/passes'
import { scaleAt } from '../measure/scale'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { findRegisterSheet } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'
import type { SheetRegister } from '../project/sheet-file-source'
import { hasOwnFile } from '../store/project-view-source'
import type { SheetStore } from '../store/types'
import type { PdfReadTarget } from './document-reader-core'
import {
  noPageNumberRefusal,
  noPageRefusal,
  PAGE_INPUT_DESCRIPTION,
  pageByIdOrNumber,
  pageBySheetNumber,
  pageInput,
} from './page-resolver'
import { targetPageKey, targetRefOf, targetSourceIndexOf } from './target-index'

/**
 * The `pageId` input of every drawing reader: the shared page input (`./page-resolver.ts`, C1),
 * which with a project's id as `documentId` also names a sheet of its register.
 */
export const drawingPageInput = pageInput.describe(
  `${PAGE_INPUT_DESCRIPTION} With documentId a project with a drawing register: a sheet of the register (its number or id).`,
)

/** A page as the readers see it. */
export interface DrawingPageInfo {
  id: string
  /** Its number in the page order, from 1. */
  number: number
  label: string
  widthMm: number
  heightMm: number
  /** Display rotation, degrees clockwise. */
  rotation: number
}

export interface DrawingSource {
  documentId: string
  document: PdfDocument
  /** Changes whenever the pages do (order, insertions, replacements): a cache key. */
  version: string
  pages: readonly DrawingPageInfo[]
  /** The page on screen (the PDF on screen only), else null. */
  activePageId: string | null
  /** The page's text, page mm. */
  pageText(pageId: string): Promise<PdfPageText>
  /** The page's text runs, page mm. */
  text(pageId: string): Promise<readonly PdfTextRun[]>
  /**
   * The page's linework, page mm, with each painted path's style when `paths`: the page content
   * without annotations.
   */
  linework(pageId: string, paths?: boolean): Promise<PageLinework>
  /** The page's straight lines, page mm (hatch too with `withHatch`). */
  lines(pageId: string, withHatch?: boolean): Promise<DrawingLine[]>
  /** The page scale or scale region the user set at a point, or null. */
  calibrationAt(pageId: string, point: PdfPoint): PdfCalibration | null
  /**
   * A sheet file's register, or a project's Sheets tab's (`PdfReadTarget.register`): its sheets
   * name pages.
   */
  register?: SheetRegister
  /**
   * The target's sheet store (`PdfReadTarget.store`): each page's index is read in its real
   * document (a project's sheet file), never under the view.
   */
  store?: SheetStore
}

const versionOf = (document: PdfDocument) =>
  `${document.documentId}:${document.pages.map((page) => `${page.id}@${page.sourceIndex}`).join(',')}`

/** The source over `target` (one per call: its linework is kept for the call). */
export function drawingSource(target: PdfReadTarget): DrawingSource {
  const { document } = target
  const linework = new Map<string, Promise<PageLinework>>()
  const lineworkOf = (pageId: string, paths: boolean) => {
    // A reading with paths serves a call without them too.
    const kept =
      linework.get(`${pageId}:true`) ?? (paths ? undefined : linework.get(`${pageId}:false`))
    if (kept) return kept
    // The page content only: the drawing analysis never reads annotations (Bluebeam markups, SHX
    // text boxes as `/FreeText` appearances, links, widgets). Snapping reads them through its own
    // cache.
    const pending = target.contentOf(pageId).then(({ reader, sourceIndex }) =>
      reader.linework(sourceIndex, undefined, {
        annotations: false,
        ...(paths ? { paths: true } : {}),
      }),
    )
    linework.set(`${pageId}:${paths}`, pending)
    return pending
  }
  return {
    documentId: document.documentId,
    document,
    version: versionOf(document),
    pages: document.pages.map((page, index) => ({
      id: page.id,
      number: index + 1,
      label: page.label,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: page.rotation,
    })),
    activePageId: target.activePageId,
    pageText: (pageId) => target.pageText(pageId),
    text: async (pageId) => (await target.pageText(pageId)).runs,
    linework: (pageId, paths = false) => lineworkOf(pageId, paths),
    lines: async (pageId, withHatch = false) =>
      straightLines(await lineworkOf(pageId, false), withHatch),
    calibrationAt: (pageId, point) => scaleAt(document, pageId, point),
    ...(target.register && { register: target.register }),
    ...(target.store && { store: target.store }),
  }
}

/** Where page `pageId`'s entry of `pass` is kept: its real document's file, or null. */
const entryKeyOf = (source: DrawingSource, pageId: string, pass: Parameters<typeof indexKey>[2]) =>
  indexKeyAt(targetPageKey(source, pageId), pass)

/**
 * Whether what is read here may be stored: only for a document with a file of its own. A view
 * over other files (a project's Sheets tab) reads their entries, written per sheet file in the
 * background, and keeps its own readings for the call (their bases are the view's, not the file's).
 */
const storesReadings = (source: DrawingSource) => hasOwnFile(source.document)

// ── The sheet index, kept for a few documents ────────────────────────────────────────────────

const INDEX_CACHE_SIZE = 4
const indexCache = new Map<string, Promise<SheetIndex>>()

/** The sheet index of the source (every page's text read once, then kept while the pages stay). */
export function sheetIndex(
  source: DrawingSource,
  region?: { boxMm: PdfBox; page: DrawingPageInfo },
): Promise<SheetIndex> {
  const key = `${source.version}|${region ? JSON.stringify([region.boxMm, region.page.id]) : ''}`
  let pending = indexCache.get(key)
  if (!pending) {
    pending = (async () => {
      // A title block given as a region is the caller's own reading: never stored.
      if (!region) {
        const stored = await storedSheetIndex(source)
        if (stored) return stored
      }
      const pages: SheetPageText[] = []
      for (const page of source.pages)
        pages.push({
          pageId: page.id,
          number: page.number,
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          runs: await source.text(page.id),
        })
      const index = listSheets(
        pages,
        region
          ? {
              boxMm: region.boxMm,
              widthMm: region.page.widthMm,
              heightMm: region.page.heightMm,
            }
          : undefined,
      )
      if (!region && storesReadings(source)) await storeSheetIndex(source, index)
      return index
    })()
    pending.catch(() => indexCache.delete(key))
    indexCache.set(key, pending)
    while (indexCache.size > INDEX_CACHE_SIZE) indexCache.delete(indexCache.keys().next().value!)
  }
  return pending
}

/** Forgets the sheet indexes kept in memory (tests; the derived store keeps its entries). */
export function forgetSheetIndexes(): void {
  indexCache.clear()
  pageSheets.clear()
}

const contextOf = (source: DrawingSource) =>
  sheetContext(source.document.source.assetId, source.document.pages)

/** The sheet index from the derived store, when every page has a current entry; else null. */
export async function storedSheetIndex(source: DrawingSource): Promise<SheetIndex | null> {
  if (!storesReadings(source) && source.store) return storedViewSheetIndex(source, source.store)
  if (!indexKey(source.document, source.pages[0]?.id ?? '', 'sheet')) return null
  const context = contextOf(source)
  const entries: SheetEntry[] = []
  for (const page of source.pages) {
    const entry = await readIndexEntry<SheetEntry>(indexKey(source.document, page.id, 'sheet'))
    if (!entry || entry.value.context !== context) return null
    entries.push(entry.value)
  }
  return sheetIndexOf(source.pages, entries)
}

/**
 * The sheet index of a view over other files (a project's Sheets tab) from each page's real
 * document (`storedSheetIndexOf`), in the view's page order and numbers; null unless every page's
 * file has its sheet entries.
 */
async function storedViewSheetIndex(
  source: DrawingSource,
  store: SheetStore,
  partial = false,
): Promise<SheetIndex | null> {
  if (!source.pages.length) return null
  const sheets: SheetRead[] = []
  const layouts: SheetIndex['layouts'] = []
  const read = new Map<string, Promise<SheetIndex | null>>()
  for (const page of source.pages) {
    const ref = targetRefOf(source, page.id)
    const key = store.indexKeyOf(ref)
    if (!key) return null
    let pending = read.get(key.documentId)
    if (!pending) {
      pending = storedSheetIndexOf(store, ref)
      read.set(key.documentId, pending)
    }
    const index = await pending
    const sheet = index?.sheets.find((item) => item.pageId === page.id)
    if (!index || !sheet) {
      if (!partial) return null
      sheets.push(unreadSheet(page))
      continue
    }
    sheets.push({ ...sheet, number: page.number })
    for (const layout of index.layouts) if (!layouts.includes(layout)) layouts.push(layout)
  }
  return { layouts, sheets }
}

/** A page whose sheet entry is not stored yet: nothing read (confidence none). */
const unreadSheet = (page: DrawingPageInfo): SheetRead => ({
  pageId: page.id,
  number: page.number,
  sheetNumber: null,
  title: null,
  scale: null,
  confidence: 'none',
  titleBlockMm: null,
})

/**
 * `list_sheets`' index: on a view of register sheets (a project's Sheets tab) whose sheet files are
 * not all indexed yet, the stored rows and the others unread, with the register's sheet of each
 * page (`registered`) to name them, rather than every sheet's text read; else `sheetIndex`.
 */
export async function listedSheetIndex(
  source: DrawingSource,
): Promise<{ index: SheetIndex; registered: Map<string, ProjectSheet> | null }> {
  if (source.store && source.register && !storesReadings(source) && registerNumbers(source)) {
    const index = await storedViewSheetIndex(source, source.store, true)
    if (index) return { index, registered: registerPages(source.register.sheets) }
  }
  return { index: await sheetIndex(source), registered: null }
}

async function storeSheetIndex(source: DrawingSource, index: SheetIndex): Promise<void> {
  const context = contextOf(source)
  for (const sheet of index.sheets)
    await writeIndexEntry(
      indexKey(source.document, sheet.pageId, 'sheet'),
      sheetEntryOf(context, sheet, index.layouts),
    )
}

/**
 * The page `ref` names: an id, a number from 1, or a sheet number from the sheet index; without
 * `ref` the page on screen, else the first. A string of digits ("3") is a page number, unless a
 * sheet number is exactly that ("3", case, spaces, dots and dashes aside) or the PDF has no such
 * page; other strings are sheet numbers (S2.09, or 209 for S2.09). The returned string is the
 * refusal.
 */
export async function pageOf(
  source: DrawingSource,
  ref: string | number | undefined,
): Promise<DrawingPageInfo | string> {
  if (ref === undefined)
    return (
      source.pages.find((page) => page.id === source.activePageId) ??
      source.pages[0] ??
      'The PDF has no pages.'
    )
  // The shared rule (`./page-resolver.ts`): a number, an id; an id prefix after the sheet numbers.
  const direct = pageByIdOrNumber(source.pages, ref, { prefix: false })
  if (direct) return 'page' in direct ? direct.page : direct.refusal
  if (typeof ref === 'number') return noPageNumberRefusal(ref, source.pages.length)
  // A sheet file's page by its register sheet: the sheet's revision in this file.
  const registered = source.register && findRegisterSheet(source.register.sheets, ref.trim())
  if (registered) {
    // A project's Sheets tab shows each sheet at its current revision, of other files.
    const revision =
      registered.revisions.find((item) => item.documentId === source.documentId) ??
      [...registered.revisions]
        .reverse()
        .find((item) => source.pages.some((page) => page.id === item.pageId))
    const page = revision && source.pages.find((item) => item.id === revision.pageId)
    if (page) return page
    return `Sheet ${registered.number} has no revision in this file; read it with the project's id as documentId and pageId "${registered.number}".`
  }
  // A view of register sheets (a project's Sheets tab): named by the register's numbers, never by
  // reading every sheet's title block.
  const named = registerNumbers(source)
  if (named) {
    const found = pageBySheetNumber(source.pages, ref, [...named])
    if (found) return 'page' in found ? found.page : found.refusal
    return byPrefixOrNone(source, ref)
  }
  const sheets = (await sheetIndex(source)).sheets
  const numbered: [string, DrawingPageInfo][] = []
  for (const sheet of sheets) {
    const page = source.pages[sheet.number - 1]
    if (sheet.sheetNumber && page) numbered.push([sheet.sheetNumber.text, page])
  }
  const found = pageBySheetNumber(source.pages, ref, numbered)
  if (found) return 'page' in found ? found.page : found.refusal
  return byPrefixOrNone(source, ref)
}

/** The last step of the rule: a unique id prefix, else the refusal. */
function byPrefixOrNone(source: DrawingSource, ref: string): DrawingPageInfo | string {
  const found = pageByIdOrNumber(source.pages, ref)
  if (found) return 'page' in found ? found.page : found.refusal
  return noPageRefusal(ref)
}

/**
 * The register's sheet number of each page of `source`, by number; null unless the register names
 * every page (a project's Sheets tab, or a sheet file whose pages are all registered).
 */
function registerNumbers(source: DrawingSource): Map<string, DrawingPageInfo> | null {
  const register = source.register
  if (!register || !source.pages.length) return null
  const byPage = registerPages(register.sheets)
  const out = new Map<string, DrawingPageInfo>()
  for (const page of source.pages) {
    const sheet = byPage.get(page.id)
    if (!sheet?.number.trim()) return null
    out.set(sheet.number.trim(), page)
  }
  return out
}

const registerPagesKept = new WeakMap<readonly ProjectSheet[], Map<string, ProjectSheet>>()

/** The register's sheet of each page id of any revision (kept per register read). */
export function registerPages(sheets: readonly ProjectSheet[]): Map<string, ProjectSheet> {
  let out = registerPagesKept.get(sheets)
  if (!out) {
    out = new Map()
    for (const sheet of sheets)
      for (const revision of sheet.revisions)
        if (!out.has(revision.pageId)) out.set(revision.pageId, sheet)
    registerPagesKept.set(sheets, out)
  }
  return out
}

const pageSheets = new Map<string, Promise<SheetRead>>()

/**
 * The sheet row of `page`: on a view over other files (a project's Sheets tab), its own file's
 * stored sheet entry (`storedSheetIndexOf`), else that one page's text read (kept while the
 * source's version stands), so a read of one page never reads every page; on a document with a file
 * of its own, its row of `sheetIndex` (stored, or read once for every page).
 */
export async function sheetOf(source: DrawingSource, page: DrawingPageInfo): Promise<SheetRead> {
  const store = source.store
  if (!store || storesReadings(source)) return (await sheetIndex(source)).sheets[page.number - 1]
  const key = `${source.version}|${page.id}`
  let pending = pageSheets.get(key)
  if (!pending) {
    pending = (async () => {
      const index = await storedSheetIndexOf(store, targetRefOf(source, page.id)).catch(() => null)
      const stored = index?.sheets.find((item) => item.pageId === page.id)
      if (stored) return { ...stored, number: page.number }
      const read = listSheets([
        {
          pageId: page.id,
          number: page.number,
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          runs: await source.text(page.id),
        },
      ]).sheets[0]
      return read ? { ...read, number: page.number } : unreadSheet(page)
    })()
    pending.catch(() => pageSheets.delete(key))
    pageSheets.set(key, pending)
    while (pageSheets.size > PAGE_SHEETS_KEPT) pageSheets.delete(pageSheets.keys().next().value!)
  }
  return pending
}

/** How many pages' sheet rows `sheetOf` keeps. */
const PAGE_SHEETS_KEPT = 64

/** The page's views, found with the title block of its sheet left out. */
export async function viewsOf(
  source: DrawingSource,
  page: DrawingPageInfo,
): Promise<{ views: DrawingView[]; sheet: SheetRead }> {
  const sheet = await sheetOf(source, page)
  const basis = viewsBasis(sheet)
  const key = entryKeyOf(source, page.id, 'views')
  const stored = await readIndexEntry<ViewsEntry>(key)
  if (stored && stored.value.basis === basis) return { views: stored.value.views, sheet }
  const views = findViews({
    runs: await source.text(page.id),
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    lines: await source.lines(page.id),
    titleBlockMm: sheet.titleBlockMm,
    sheet: { title: sheet.title?.text ?? null, scale: sheet.scale },
  })
  if (storesReadings(source)) await writeIndexEntry(key, { basis, views } satisfies ViewsEntry)
  return { views, sheet }
}

/** The page's views from the derived store when current, else null (nothing is read). */
export async function storedViewsOf(
  source: DrawingSource,
  page: DrawingPageInfo,
  sheet: SheetRead,
): Promise<DrawingView[] | null> {
  const stored = await readIndexEntry<ViewsEntry>(entryKeyOf(source, page.id, 'views'))
  return stored && stored.value.basis === viewsBasis(sheet) ? stored.value.views : null
}

/** The page's ruled tables outside its sheet's title block (`read_table` without a region). */
export async function tablesOf(
  source: DrawingSource,
  page: DrawingPageInfo,
): Promise<{ tables: DrawingTable[]; ids: string[] }> {
  const sheet = await sheetOf(source, page)
  const basis = tablesBasis(sheet)
  const key = entryKeyOf(source, page.id, 'tables')
  const stored = await readIndexEntry<TablesEntry>(key)
  if (stored && stored.value.basis === basis) return stored.value
  const tables = findTables({
    runs: await source.text(page.id),
    lines: await source.lines(page.id, true),
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    excludeMm: sheet.titleBlockMm ? [sheet.titleBlockMm] : [],
  })
  // The page's place in its real file: a project's sheet file's, not the view's.
  const sourceIndex = targetSourceIndexOf(source, page.id) ?? 0
  const ids = tables.map((table) => tableEntryId(sourceIndex, table))
  if (storesReadings(source))
    await writeIndexEntry(key, { basis, tables, ids } satisfies TablesEntry)
  return { tables, ids }
}

/** The page's tables from the derived store when current, else null (nothing is read). */
export async function storedTablesOf(
  source: DrawingSource,
  page: DrawingPageInfo,
  sheet: SheetRead,
): Promise<DrawingTable[] | null> {
  const stored = await readIndexEntry<TablesEntry>(entryKeyOf(source, page.id, 'tables'))
  return stored && stored.value.basis === tablesBasis(sheet) ? stored.value.tables : null
}

/** The view `ref` names: its id (v2), its detail number (16), or a unique part of its title. */
export function viewNamed(views: readonly DrawingView[], ref: string): DrawingView | string {
  const byId = views.find((view) => view.id === ref.toLowerCase())
  if (byId) return byId
  const byNumber = views.filter((view) => view.number?.toUpperCase() === ref.toUpperCase())
  if (byNumber.length === 1) return byNumber[0]
  const wanted = ref.trim().toUpperCase()
  const byTitle = views.filter((view) => view.title?.toUpperCase().includes(wanted))
  if (byTitle.length === 1) return byTitle[0]
  const list = views.map((view) =>
    `${view.id}${view.number ? ` (${view.number})` : ''} ${view.title ?? ''}`.trim(),
  )
  return `${byNumber.length + byTitle.length > 1 ? `"${ref}" names several views` : `There is no view "${ref}"`} on this page: ${list.join('; ')}.`
}

/** One page as the grid, level, dimension and geometry readers take it, page millimetres. */
export interface DrawingPageData {
  document: PdfDocument
  pageId: string
  widthMm: number
  heightMm: number
  text: PdfPageText
  /** Null when not asked for. */
  linework: PageLinework | null
}

/** The page's text and, when asked, its linework with or without painted paths; or a refusal. */
export async function readDrawingPage(
  source: DrawingSource,
  page: DrawingPageInfo,
  linework: 'segments' | 'paths' | false,
): Promise<DrawingPageData | string> {
  try {
    const [text, lines] = await Promise.all([
      source.pageText(page.id),
      linework ? source.linework(page.id, linework === 'paths') : Promise.resolve(null),
    ])
    return {
      document: source.document,
      pageId: page.id,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      text,
      linework: lines,
    }
  } catch (error) {
    return `The drawing could not be read: ${error instanceof Error ? error.message : String(error)}`
  }
}
