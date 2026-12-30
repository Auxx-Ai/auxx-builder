/**
 * The drawing index through the sheet store (docs/tasks/project-sheets-store-gaps, "Missing store
 * surface" 1): `indexKeyOf`, `indexDocumentOf` and `indexOf` of both stores.
 *
 * - **File store:** the PDF itself, keyed by its own file (`pageIndexKeyOf`), read as before
 *   (`DocumentIndexReader.read`).
 * - **Project store:** a page is a sheet file's (`sf-<sha256>`, `sheetFileOfPage`): its entries are
 *   keyed by the SHA-256 and the page's `sourceIndex` in the file, and read through a document made
 *   without opening the file (`projectSheetDocument`, the size the store knows), one per file, the
 *   rows named by the register (`namedProjectIndex`), as the Drawing index's project source reads
 *   them. The view (`PROJECT_VIEW_SOURCE`) is never read. A register revision that is a member PDF's
 *   page has no index here (SG7: Sheets only).
 *
 * `pageDocumentOf` maps a page of the view to its real document.
 */
import { sheetFileDocumentId, sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { drawingIndexStore, pageIndexKeyOf } from '../drawing-index/cache'
import { rememberSetCalloutKeys } from '../drawing-index/callout-resolver'
import {
  type DocumentIndex,
  DocumentIndexReader,
  emptyDocumentIndex,
} from '../drawing-index/index-view'
import {
  namedProjectIndex,
  type ProjectIndexSheet,
  projectIndexDocuments,
  projectIndexSheets,
  projectSheetDocument,
} from '../drawing-index/project-source'
import {
  registerCalloutKeysBesides,
  registerNamesSheetFiles,
} from '../drawing-index/register-callouts'
import type { PdfDocument } from '../model/document'
import type { ProjectRegister, RegisterPage } from './project-pages'
import type { SheetPageInfoSource } from './project-types'
import { hasOwnFile } from './project-view-source'
import type { PageIndexKey, PageRef, ResolvedPage, SheetStore, StoreIndexOptions } from './types'

/** The reader `options` give, else a new one over their index store (null: none configured). */
function readerOf(options: StoreIndexOptions = {}): DocumentIndexReader | null {
  if (options.reader) return options.reader
  const store = options.store === undefined ? drawingIndexStore() : options.store
  return store ? new DocumentIndexReader(store) : null
}

/** The stored index of `document` as `readDocumentIndex` reads it, by `reader` (null: empty). */
const readIndex = (
  document: PdfDocument,
  reader: DocumentIndexReader | null,
  signal?: AbortSignal,
): Promise<DocumentIndex> =>
  reader ? reader.read(document, signal) : Promise.resolve(emptyDocumentIndex(document))

/**
 * The real document of the view's page `pageId`: its index key's (the PDF itself, a sheet file
 * `sf-<sha256>`), else the document its ref names; null for a page the store does not have. What
 * the index's views, fits, links and levels name a page of a tab by, never the tab's own id.
 */
export function pageDocumentOf(
  store: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null | undefined,
  pageId: string | null | undefined,
): string | null {
  const ref = store && pageId ? store.refOf(pageId) : null
  if (!store || !ref) return null
  return store.indexKeyOf(ref)?.documentId ?? ref.documentId
}

/**
 * The reference saved data names page `pageId` of the view `documentId` by: the store's `refOf` (a
 * project's sheet: its sheet file `sf-…` and its `sheetId`), else that page of `documentId`. Clips,
 * links and other saved data take it, never a project tab's own id.
 */
export function savedPageRef(
  store: Pick<SheetStore, 'refOf'> | null | undefined,
  documentId: string,
  pageId: string,
): PageRef {
  return store?.refOf(pageId) ?? { documentId, pageId }
}

// ── The file store ─────────────────────────────────────────────────────────────────────────────

/** The file store's index members over its document (`document()`, the page a ref names). */
export function fileStoreIndexing(
  document: () => PdfDocument,
  pageOf: (ref: PageRef) => { id: string } | null,
): Pick<SheetStore, 'indexKeyOf' | 'indexDocumentOf' | 'indexOf'> {
  return {
    indexKeyOf(ref) {
      const page = pageOf(ref)
      return page ? pageIndexKeyOf(document(), page.id) : null
    },
    indexDocumentOf(ref) {
      const current = document()
      return pageOf(ref) && hasOwnFile(current) ? current : null
    },
    async indexOf(refs, options) {
      const current = document()
      if (!hasOwnFile(current)) return []
      if (refs && !refs.some((ref) => pageOf(ref))) return []
      return [await readIndex(current, readerOf(options), options?.signal)]
    },
  }
}

// ── The project store ──────────────────────────────────────────────────────────────────────────

/** What the project store's index members read. */
export interface ProjectStoreIndexingInput {
  register(): ProjectRegister
  pageInfo: SheetPageInfoSource
  resolve(ref: PageRef): ResolvedPage | null
  /** The documents made, when several readers of one `DocumentIndexReader` share them. */
  made?: Map<string, PdfDocument>
}

/** A register page as the project source reads it; null: not a sheet file's page. */
function indexSheetOf(page: RegisterPage): (ProjectIndexSheet & { sha256: string }) | null {
  const file = sheetFileOfPage(page.revision.documentId, page.ref.pageId)
  if (!file) return null
  return {
    sheetId: page.sheet.id,
    number: page.sheet.number.trim(),
    title: page.sheet.title?.trim() || null,
    rank: page.rank,
    documentId: sheetFileDocumentId(file.sha256),
    pageId: page.ref.pageId,
    sha256: file.sha256,
    sourceIndex: file.sourceIndex,
  }
}

/** The project store's index members over its register (see the file comment). */
export function projectStoreIndexing(
  input: ProjectStoreIndexingInput,
): Pick<SheetStore, 'indexKeyOf' | 'indexDocumentOf' | 'indexOf'> {
  // Documents made once per file, name and size: the reader keeps its reads by document object.
  const made = input.made ?? new Map<string, PdfDocument>()
  const documentOf = (sheet: ProjectIndexSheet & { sha256: string }, pages: number) => {
    const size = input.pageInfo.pageInfo(sheet.sha256, sheet.sourceIndex)
    const key = [
      sheet.sha256,
      sheet.number,
      sheet.title ?? '',
      pages,
      size ? `${size.widthMm}x${size.heightMm}@${size.rotation}` : '',
    ].join('|')
    let document = made.get(key)
    if (!document) {
      document = projectSheetDocument({ ...sheet, sourceIndex: pages - 1 }, size)
      made.set(key, document)
    }
    return document
  }
  const sheetOfRef = (ref: PageRef) => {
    const resolved = input.resolve(ref)
    const page = resolved ? input.register().page(resolved.pageId) : undefined
    return page ? indexSheetOf(page) : null
  }
  return {
    indexKeyOf(ref): PageIndexKey | null {
      const sheet = sheetOfRef(ref)
      return sheet
        ? { documentId: sheet.documentId, fileKey: sheet.sha256, sourceIndex: sheet.sourceIndex }
        : null
    },
    indexDocumentOf(ref) {
      const sheet = sheetOfRef(ref)
      return sheet ? documentOf(sheet, sheet.sourceIndex + 1) : null
    },
    async indexOf(refs, options) {
      const register = input.register()
      const seen = new Set<string>()
      const sheets: (ProjectIndexSheet & { sha256: string })[] = []
      const listed = refs
        ? refs.map(sheetOfRef)
        : projectIndexSheets(register.project).map((sheet) =>
            sheet.sha256 ? { ...sheet, sha256: sheet.sha256 } : null,
          )
      for (const sheet of listed)
        if (sheet && !seen.has(sheet.pageId)) {
          seen.add(sheet.pageId)
          sheets.push(sheet)
        }
      const reader = readerOf(options)
      // The register's keys the callouts resolve against, as `setCalloutKeys` gives them.
      const keyed = registerNamesSheetFiles(register.sheets)
      const out: DocumentIndex[] = []
      for (const each of projectIndexDocuments(sheets)) {
        const first = each.sheets[0] as ProjectIndexSheet & { sha256: string }
        const pages = Math.max(...each.sheets.map((sheet) => sheet.sourceIndex)) + 1
        const document = documentOf(first, pages)
        if (keyed)
          rememberSetCalloutKeys(
            each.documentId,
            registerCalloutKeysBesides(register.sheets, each.documentId),
          )
        const read = await readIndex(document, reader, options?.signal)
        out.push(namedProjectIndex(read, each))
      }
      return out
    },
  }
}
