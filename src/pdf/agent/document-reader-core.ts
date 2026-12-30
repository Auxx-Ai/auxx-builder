/**
 * The background reader of the PDF read tools (improvement plan IM-5, IL-8 steps 1 and 2): which
 * PDF a read tool reads, and how, without switching documents. A tool names a library PDF by
 * `documentId` (or, on the PDF route, reads the PDF on screen when it names none); `target` gives
 * the PDF to read:
 *
 * - **screen:** the PDF on screen, through its host (`PdfAgentHost.pageText`, `renderPage`), so
 *   unsaved markups render;
 * - **session:** a PDF the PDF app's session has open in another tab (`./open-pdfs.ts`), its live
 *   document through its sheet store's page content (a project tab's pages each from their own
 *   sheet file), else the session's reader;
 * - **library:** any other PDF of the library, read from its stored document and the bytes of its
 *   drawn file (`openPdf` and `createPdfReader`), from any route (the design route has no PDF
 *   session). The open document, its history and the screen are untouched; nothing is written.
 *
 * Library readers are kept a few minutes (`keepMs`) and at most `maxKept` at a time (the test set is
 * 60 MB, 100+ pages); each keeps the text of the pages read, and releases pdf.js's page caches
 * after each page read (text, a picture, linework, a tile). A cloud document is found by its cloud id through the working copy
 * this app keeps of it. A cloud room's call (`agentCallScope`) reaches only the working copies of
 * the cloud documents in its scope: a local PDF, the PDF on screen included, is refused then.
 *
 * Extension point (the drawing readers of IM-6): a read tool is `documentKind: 'any'` with the
 * `documentId` field (`targetInput`), calls `reader.target(host, input.documentId)` and reads the
 * target's `document` (pages, labels, scales), `pageText` (runs with their baseline and up
 * direction) and `contentOf(pageId)` (the reader of the file the page is drawn from and its index
 * there: `linework`, `renderTile`, `layers`), which works the same for every source. `SG-14`: no
 * target lends a whole-file reader but one that is a single file (`fileReader`, absent on a
 * project's sheets, whose store has no `outline` or `optionalContent`).
 */
import { AGENT_OUT_OF_SCOPE, inAgentCallScope } from '../../agent/core/registry'
import type { AgentHostBase } from '../../agent/core/types'
import { fullAppText } from '../../config/app-edition'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfPageText } from '../../integrations/pdf/text'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import { withProjectSetup } from '../project/takeoff-setup'
import type { ProjectDocument } from '../../persistence/project-document'
import type { PdfReaderHandle } from '../session/pdf-session'
import type { PageRef } from '../../persistence/page-ref'
import { currentPageRef, findRegisterSheet } from '../../persistence/page-ref-resolve'
import { sheetFileOfDocument } from '../../persistence/sheet-file-ref'
import type { PdfSheetFileSource, SheetRegister } from '../project/sheet-file-source'
import type { PageContent, PageFile, SheetQuery, SheetStore } from '../store/types'
import {
  namesScreenProject,
  type PdfAgentHost,
  type PdfAgentPagePicture,
  type PdfAgentPageRequest,
} from './host'
import { type OpenPdfs, openPdfs, projectTabIdOf } from './open-pdfs'
import type { renderPagePicture } from './page-render'
import { hasOwnFile } from '../store/project-view-source'
import { sheetFileRefsIn, storeFileView } from '../store/store-holding'
import { drawnPageContent, storePageContent } from './page-content'
import { pageIn } from './page-of'

/** Where a target is read from. */
export type PdfReadSource = 'screen' | 'session' | 'library'

/** A PDF a read tool reads (`PdfDocumentReader.target`). */
export interface PdfReadTarget {
  readonly documentId: string
  readonly source: PdfReadSource
  /** The document: live when open, else as stored. */
  readonly document: PdfDocument
  /** The page on screen (`screen` only), else null. */
  readonly activePageId: string | null
  /** The text runs of page `pageId`, in page millimetres. */
  pageText(pageId: string): Promise<PdfPageText>
  /** The page, or a region of it, as a PNG, with the document's markups by default. */
  renderPage(pageId: string, request: PdfAgentPageRequest): Promise<PdfAgentPagePicture>
  /**
   * The content of page `pageId`: the reader of the file it is drawn from, its index there and the
   * file's key (Seam 2); rejects for an unknown page or when the file is not available. Per-page
   * reads (`pageText`, `linework`, the tiles) go through it.
   */
  contentOf(pageId: string): Promise<PageContent>
  /**
   * The pdf.js reader of the drawn file, for whole-file reads (the outline, a board clip's tiles),
   * only where the target is one file (a library PDF, a sheet file, a PDF open on its own, whose
   * store has `outline` and `optionalContent`); absent on a project's sheets. A page's reads, its
   * file's layers included, go through `contentOf`.
   */
  fileReader?(): Promise<PdfReader>
  /**
   * The sheet target hook (`PS-1` step 4): the target's sheet store, read by `targetQuery` and
   * `targetContentAt` (`./target-query.ts`). Absent: the file's own (`fileSheetQuery(document)`,
   * `contentOf`). `PS-7` lends a project target its project store's here.
   */
  readonly sheets?: PdfReadSheets
  /**
   * A sheet file target's register: the project whose register names the file, so a page can be
   * named by its register sheet (`pageOf`). Absent: not a sheet file, or no register.
   */
  readonly register?: SheetRegister
  /**
   * The target's sheet store: a page's index in its real document (`indexKeyOf`, `indexOf`), its
   * real reference (`refOf`), the view of some pages and their files (`pageFileOf`). The screen's
   * and the session's; absent: a library PDF read on its own, whose pages are its own file's
   * (`./target-index.ts` reads it so).
   */
  readonly store?: SheetStore
  /**
   * The file a page is drawn from, as bytes, for a target without a store (a sheet file read from
   * the project's storage); absent: the store's `pageFileOf`, else the document's file.
   */
  pageFile?(pageId: string): PageFile | null
}

/** A target's sheet store, as the read tools and the quantity source read it. */
export interface PdfReadSheets {
  /** The store's whole-set queries while they answer for the target's `document`, else null. */
  query(): SheetQuery | null
  /** The content of a page by reference; rejects for a page the store does not have or no reader. */
  contentAt(ref: PageRef): Promise<PageContent>
  /**
   * Seam 1 for some pages (`SheetStore.viewOf`): a valid document holding the pages `refs` name
   * with their sheets' loaded records and scales (a project's), so a record `query().records`
   * loaded is summarized against its own page. Absent: the target's `document` holds every page.
   */
  viewOf?(refs: readonly PageRef[]): PdfDocument
}

/**
 * The sheet hook of a target over `store` (a single PDF's: its page contents fall back to the
 * target's own `contentOf` while the store's reader opens).
 */
export function storeReadSheets(
  store: Pick<SheetStore, 'query' | 'contentOf' | 'openContent' | 'resolve' | 'viewOf'>,
  document: PdfDocument,
  contentOf: (pageId: string) => Promise<PageContent>,
): PdfReadSheets {
  return {
    query: () => (store.viewOf() === document ? store.query : null),
    // The store's own pages (loading a sheet makes a new view, so no test of the view itself).
    viewOf: (refs) => store.viewOf(refs),
    // Any reference the store resolves (a project's `sf-` documents too), its file opened.
    contentAt: (ref) =>
      storePageContent(store, ref, {
        documentId: document.documentId,
        contentOf,
      }),
  }
}

/** One library document as the reader looks it up. */
export interface PdfLibraryEntryInfo {
  id: string
  kind: string
  trashed: boolean
  /** The cloud document this entry is the working copy of. */
  cloud?: { documentId: string }
}

/** The library and the asset store, as the background reader reads them (read only). */
export interface PdfLibrarySource {
  entries(): Promise<readonly PdfLibraryEntryInfo[]>
  /** The stored PDF document, as the library keeps it (not yet upgraded). */
  readPdf(id: string): Promise<unknown>
  /**
   * Each document's revision from the library's headers, so a parsed PDF is known current with no
   * read of its body (`WB-Z-perf`: the body of a large PDF is the slow part). Absent: read the body.
   */
  revisions?(): Promise<Record<string, string>>
  /** A file's bytes by asset id, or null when the store does not have it. */
  bytes(assetId: string): Promise<Uint8Array | null>
  /** The project a PDF's home is, for its setup (PLV23: never an old copy). Absent: none. */
  homeProject?(id: string): Promise<ProjectDocument | null>
}

export interface PdfDocumentReaderOptions {
  library: PdfLibrarySource
  /** Opens a reader on `bytes` (may take the buffer). Default: `openPdf`, loaded on first use. */
  openReader?: (bytes: Uint8Array) => Promise<PdfReaderHandle>
  /**
   * Opens a reader on stored file `assetId` without its bytes in memory (a headless Worker's range
   * reads), or null when it cannot; then `openReader` gets the bytes. Used when the drawn file is a
   * stored file as is (no form to leave out).
   */
  openStored?: (assetId: string) => Promise<PdfReaderHandle | null>
  /**
   * Draws a page picture: `renderPagePicture` (needs a DOM canvas), the default of
   * `createPdfDocumentReader` (`./document-reader.ts`); a headless reader lends its own.
   */
  render: typeof renderPagePicture
  /** The headers' and footers' author name for library PDFs. Default: the open PDFs', else "". */
  author?: () => string
  /** The PDF app's open PDFs. Default: `openPdfs()`. */
  openPdfs?: () => OpenPdfs | null
  /** How long an unused library reader stays open (default three minutes). */
  keepMs?: number
  /** How many library readers stay open at once (default two). */
  maxKept?: number
  /**
   * Project-owned sheet files: a `documentId` of the form `sf-<sha256>` names a sheet file
   * (`src/persistence/sheet-file-ref.ts`), read from here as a library PDF is read from the asset
   * store. Absent: such ids are refused as missing.
   */
  sheetFiles?: Pick<PdfSheetFileSource, 'bytes'> &
    Partial<Pick<PdfSheetFileSource, 'registerOfFile' | 'registerOfDocument' | 'recordsOfFile'>>
}

export interface PdfDocumentReader {
  /**
   * The PDF to read: `documentId` (a library id, or a cloud document's id) or, without it, the PDF
   * on screen when `host` is a PDF's; else the refusal to return.
   */
  target(
    host: AgentHostBase | null,
    documentId: string | undefined,
  ): Promise<PdfReadTarget | { refusal: string }>
  /**
   * The register `documentId` belongs to (a sheet file's project, a member PDF's, a project's own),
   * or null. Absent where the reader has no sheet files.
   */
  registerOf?(documentId: string): Promise<SheetRegister | null>
  /**
   * A sheet named in project scope: when `documentId` is a project's id, `page` must name a sheet
   * of its register (its id or number; `findRegisterSheet`) and the answer is the sheet's current
   * revision; when `documentId` is a sheet file and `page` names a register sheet (not a page id of
   * the file), that sheet's revision in the file, else its current revision. Null: read
   * `documentId` and `page` as they are (a member PDF, no register); a refusal when the project has
   * no such sheet.
   */
  sheetPage?(
    host: AgentHostBase | null,
    documentId: string | undefined,
    page: string | number | undefined,
  ): Promise<PageRef | { refusal: string } | null>
  /**
   * The register of project `documentId` when it names a project with a drawing register (not a
   * member PDF of one): what `list_pages` lists for a project's id without a page. Null otherwise.
   */
  projectRegister?(
    documentId: string | undefined,
    host?: AgentHostBase | null,
  ): Promise<SheetRegister | null>
  /** How many library readers are open now. */
  openReaders(): number
  /** Closes every library reader. */
  dispose(): void
}

export const PDF_READ_DEFAULT_KEEP_MS = 3 * 60_000
export const PDF_READ_DEFAULT_MAX_KEPT = 2

/** Without `documentId` and with no PDF on screen. */
export const PDF_NAME_THE_DOCUMENT =
  'Name the PDF with documentId (list_documents lists the PDFs of the library).'

const notInLibrary = (id: string) =>
  `There is no PDF "${id}" in the library. List them with list_documents.${fullAppText(' A cloud PDF is read once it has been opened in Auxx Builder on this computer.')}`

export const PDF_FILE_NOT_AVAILABLE = 'The PDF file of that document is not available.'

/** A sheet file no project's storage holds (or no sheet storage here). */
export const PDF_SHEET_FILE_MISSING = 'The sheet file of that revision is not on this device.'

/** A `page` naming no sheet of the project's register (`sheetPage`). */
export const noRegisterSheet = (page: string | number) =>
  `There is no sheet "${page}" in the project's register.`

const defaultOpener = async (bytes: Uint8Array): Promise<PdfReaderHandle> => {
  const { openPdf } = await import('../../integrations/pdf')
  return openPdf(bytes)
}

/** A library reader kept open: its drawn file's reader and the text of the pages read. */
interface KeptReader {
  reader: Promise<PdfReaderHandle>
  texts: Map<number, Promise<PdfPageText>>
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * A library reader whose page reads release pdf.js's page caches after each (`linework`, the
 * tiles): a kept reader of a 100-page set would otherwise hold every page read.
 */
function releasingReader(reader: PdfReaderHandle): PdfReaderHandle {
  const releasing = async <R>(pageIndex: number, read: Promise<R>): Promise<R> => {
    try {
      return await read
    } finally {
      reader.releasePage(pageIndex)
    }
  }
  return {
    ...reader,
    linework: (pageIndex, signal, options) =>
      releasing(pageIndex, reader.linework(pageIndex, signal, options)),
    renderTile: (request) => releasing(request.pageIndex, reader.renderTile(request)),
    renderTileBitmap: (request) => releasing(request.pageIndex, reader.renderTileBitmap(request)),
  }
}

/**
 * A reader on `document`'s drawn file read where it is stored (`openStored`), when the drawn file is
 * a stored file as is: the drawing copy, else the source without a drawing copy; never with a form,
 * whose widgets the drawn file leaves out. Null: read the bytes.
 */
export async function storedReader(
  openStored: ((assetId: string) => Promise<PdfReaderHandle | null>) | undefined,
  document: Pick<PdfDocument, 'source' | 'records'>,
): Promise<PdfReaderHandle | null> {
  if (!openStored || document.records.form) return null
  const { source } = document
  if (source.drawingAssetId) {
    const drawn = await openStored(source.drawingAssetId).catch(() => null)
    if (drawn) return drawn
    // No drawing copy stored: one is written from the source's bytes.
    return null
  }
  return openStored(source.assetId).catch(() => null)
}

/**
 * Whether a target over `store` is one file whose whole-file reads answer for it: no store (a
 * library PDF), or one with the file's outline and layers (the file store).
 */
const wholeFile = (store: Pick<SheetStore, 'capabilities'> | null | undefined): boolean =>
  !store || (store.capabilities.outline && store.capabilities.optionalContent)

/** How many parsed library PDFs a reader keeps (a Set's PDFs read every few seconds). */
const PARSED_KEPT = 32

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/**
 * The reader over `options`, which names its page renderer (`createPdfDocumentReader` gives the
 * DOM's): this module loads no renderer, so the headless runner reads PDFs without one (H10).
 */
export function createPdfDocumentReaderCore(options: PdfDocumentReaderOptions): PdfDocumentReader {
  const { library } = options
  const openReader = options.openReader ?? defaultOpener
  const render = options.render
  const open = options.openPdfs ?? openPdfs
  const keepMs = options.keepMs ?? PDF_READ_DEFAULT_KEEP_MS
  const maxKept = options.maxKept ?? PDF_READ_DEFAULT_MAX_KEPT
  const author = () => options.author?.() ?? open()?.author() ?? ''
  /** By the drawn file's asset id, least recently used first. */
  const kept = new Map<string, KeptReader>()
  /** Library PDFs read, by library id, with the revision they were parsed at. */
  const parsed = new Map<string, { revisionId: string; document: PdfDocument }>()

  const close = (assetId: string) => {
    const entry = kept.get(assetId)
    if (!entry) return
    kept.delete(assetId)
    if (entry.timer) clearTimeout(entry.timer)
    void entry.reader.then((handle) => handle.close()).catch(() => {})
  }

  /**
   * The kept reader of `document`'s drawn file, opened when needed, marked most recently used; a
   * sheet file's (`open`) from its bytes.
   */
  const keep = (
    document: Pick<PdfDocument, 'source' | 'records'>,
    open?: () => Promise<PdfReaderHandle>,
  ): KeptReader => {
    const assetId = document.source.drawingAssetId ?? document.source.assetId
    let entry = kept.get(assetId)
    if (entry) kept.delete(assetId)
    else {
      const reader = (async () => {
        if (open) return open()
        // The drawn file: the drawing copy when the import left one (imported annotations are
        // markups, drawn once), else the source; nothing is written back.
        const stored = await storedReader(options.openStored, document)
        if (stored) return stored
        const { drawingCopyBytes } = await import('../import/drawing-copy')
        const bytes = await drawingCopyBytes({
          document: document as PdfDocument,
          bytesOf: (id) => library.bytes(id),
        })
        if (!bytes) throw new Error(PDF_FILE_NOT_AVAILABLE)
        return openReader(bytes)
      })()
      entry = { reader, texts: new Map(), timer: null }
      // A failed open is tried again next time.
      reader.catch(() => {
        if (kept.get(assetId) === entry) kept.delete(assetId)
      })
    }
    kept.set(assetId, entry)
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => close(assetId), keepMs)
    for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - maxKept))) close(old)
    return entry
  }

  const screenTarget = (host: PdfAgentHost, document: PdfDocument): PdfReadTarget => ({
    ...(host.store && { store: host.store() }),
    documentId: document.documentId,
    source: 'screen',
    document,
    activePageId: host.activePageId(),
    pageText: (pageId) => host.pageText(pageId),
    renderPage: (pageId, request) => host.renderPage(pageId, request),
    contentOf: (pageId) => host.contentOf(pageId),
    // The host's store (the app's sheet store for the tab): its queries and page contents.
    sheets: {
      query: () => (host.document() === document ? host.query() : null),
      ...(host.viewOf && {
        viewOf: (refs: readonly PageRef[]) =>
          host.document().documentId === document.documentId ? host.viewOf!(refs) : document,
      }),
      // The host's store resolves its own references (a project's `sf-` documents).
      contentAt: (ref) =>
        host.contentAt
          ? host.contentAt(ref)
          : ref.documentId === document.documentId
            ? host.contentOf(ref.pageId)
            : Promise.reject(new Error(`Page "${ref.pageId}" is not in this PDF.`)),
    },
  })

  // The screen's and the session's reader is the open document's own: it frees each page it reads
  // (text, linework, a picture) unless it is among the pages it last drew (`createPdfReader`), so
  // the index and the read tools leave no page parsed and the tiles on screen stay.
  // SG-2: with a store (a project tab's above all, whose pages are each in their own sheet file and
  // which has no single reader), every page is read through the store's content.
  const sessionTarget = (
    pdfs: OpenPdfs,
    document: PdfDocument,
    holding?: SheetStore,
  ): PdfReadTarget => {
    const reader = () => pdfs.reader(document.documentId)
    const drawn = (pageId: string) => drawnPageContent(document, pageId, reader)
    // `holding`: the store of the open view this document's pages are part of.
    const store = holding ?? pdfs.store?.(document.documentId)
    const sheets = store ? storeReadSheets(store, document, drawn) : null
    const contentOf = sheets
      ? (pageId: string) => sheets.contentAt({ documentId: document.documentId, pageId })
      : drawn
    return {
      ...(sheets && { sheets }),
      ...(store && { store }),
      documentId: document.documentId,
      source: 'session',
      document,
      activePageId: null,
      async pageText(pageId) {
        const content = await contentOf(pageId)
        return content.reader.pageText(content.sourceIndex)
      },
      async renderPage(pageId, request) {
        const content = await contentOf(pageId)
        return render({
          document,
          pageId,
          content,
          request,
          author: pdfs.author(),
          // Image markups drawn with their files.
          assetBytes: (id) => library.bytes(id),
        })
      },
      contentOf,
      // The session's reader only for a PDF on its own (a project tab has none); a sheet file a tab
      // holds is one file, its reader its first page's.
      ...(holding
        ? { fileReader: async () => (await contentOf(document.pages[0]?.id ?? '')).reader }
        : wholeFile(store) && { fileReader: reader }),
    }
  }

  const libraryTarget = (
    document: PdfDocument,
    open?: () => Promise<PdfReaderHandle>,
  ): PdfReadTarget => {
    // The kept reader of the drawn file with the document's form values drawn on its pages; the
    // reader is shared by the documents of one drawn file, so they are set for each read.
    const keptReader = async () => {
      const reader = await keep(document, open).reader
      reader.setFormValues(document.records.formValues)
      return reader
    }
    // Page `pageId`'s content on the kept reader; `releasing`: its page reads release the caches.
    const contentOf = (pageId: string, releasing: boolean) =>
      drawnPageContent(document, pageId, async () => {
        const reader = await keptReader()
        return releasing ? releasingReader(reader) : reader
      })
    return {
      documentId: document.documentId,
      source: 'library',
      document,
      activePageId: null,
      pageText(pageId) {
        const page = pageIn(document, pageId)
        const entry = keep(document, open)
        let text = entry.texts.get(page.sourceIndex)
        if (!text) {
          text = contentOf(pageId, false).then(async ({ reader, sourceIndex }) => {
            try {
              return await reader.pageText(sourceIndex)
            } finally {
              reader.releasePage(sourceIndex)
            }
          })
          entry.texts.set(page.sourceIndex, text)
          text.catch(() => entry.texts.delete(page.sourceIndex))
        }
        return text
      },
      async renderPage(pageId, request) {
        const content = await contentOf(pageId, false)
        try {
          return await render({
            document,
            pageId,
            content,
            request,
            author: author(),
            assetBytes: (id) => library.bytes(id),
          })
        } finally {
          content.reader.releasePage(content.sourceIndex)
        }
      },
      contentOf: (pageId) => contentOf(pageId, true),
      async fileReader() {
        return releasingReader(await keptReader())
      },
    }
  }

  /** Sheet file documents read, by SHA-256 (their pages read once from the file). */
  const sheetDocuments = new Map<
    string,
    Promise<{ document: PdfDocument; register: SheetRegister | null }>
  >()
  const sheetFileTarget = async (sha256: string): Promise<PdfReadTarget | { refusal: string }> => {
    const files = options.sheetFiles
    if (!files) return { refusal: PDF_SHEET_FILE_MISSING }
    const open = async () => {
      const bytes = await files.bytes(sha256)
      if (!bytes) throw new Error(PDF_SHEET_FILE_MISSING)
      return openReader(bytes)
    }
    const stub = { source: { assetId: sha256 }, records: {} } as Pick<
      PdfDocument,
      'source' | 'records'
    >
    let pending = sheetDocuments.get(sha256)
    if (!pending) {
      pending = (async () => {
        const reader = await keep(stub, open).reader
        const [pages, register] = await Promise.all([
          reader.pages(),
          files.registerOfFile?.(sha256).catch(() => null) ?? null,
        ])
        const sheet = register?.sheets.find((item) =>
          item.revisions.some((revision) => revision.sha256 === sha256),
        )
        const { sheetFileDocument } = await import('../intake/sheet-file')
        const document = sheetFileDocument({
          sha256,
          fileName: `${sheet?.number ?? sha256.slice(0, 12)}.pdf`,
          byteLength: 0,
          // A drawing sheet's one page is labelled with its register number.
          pages: pages.map((page) => ({
            widthMm: page.widthMm,
            heightMm: page.heightMm,
            rotation: page.rotation,
            label: sheet && pages.length === 1 ? sheet.number : page.label,
          })),
          ...(sheet
            ? {
                name: sheet.title ? `${sheet.number} ${sheet.title}` : sheet.number,
              }
            : {}),
        })
        return { document, register: sheet ? register : null }
      })()
      sheetDocuments.set(sha256, pending)
      pending.catch(() => sheetDocuments.delete(sha256))
      for (const old of [...sheetDocuments.keys()].slice(
        0,
        Math.max(0, sheetDocuments.size - PARSED_KEPT),
      ))
        sheetDocuments.delete(old)
    }
    try {
      const { document: read, register } = await pending
      // The project's records on the file's pages (markups, scales), read each time.
      const records = await files.recordsOfFile?.(sha256).catch(() => null)
      const document = records ? { ...read, ...records } : read
      const target: PdfReadTarget = {
        ...libraryTarget(document, open),
        // The file is in the project's sheet storage, not the asset store (underlays).
        pageFile: (pageId) => {
          const page = document.pages.find((item) => item.id === pageId)
          return page
            ? {
                assetId: sha256,
                sourceIndex: page.sourceIndex,
                bytes: () => files.bytes(sha256),
              }
            : null
        },
      }
      return register ? { ...target, register } : target
    } catch (error) {
      return { refusal: errorText(error, PDF_SHEET_FILE_MISSING) }
    }
  }

  /**
   * The library entry `id` names: its own id, else the working copy of cloud document `id` (one
   * not in Trash first: a trashed copy and a live one of the same cloud document can both exist).
   */
  const entryOf = async (id: string): Promise<PdfLibraryEntryInfo | null> => {
    const entries = await library.entries()
    const copies = entries.filter((entry) => entry.cloud?.documentId === id)
    return (
      entries.find((entry) => entry.id === id) ??
      copies.find((entry) => !entry.trashed) ??
      copies[0] ??
      null
    )
  }

  const files = options.sheetFiles
  const registerOf = files?.registerOfDocument
    ? (documentId: string) => files.registerOfDocument!(documentId).catch(() => null)
    : undefined

  /**
   * A screen or session target whose store has register sheets (a project's Sheets tab) with its
   * project's register, so `pageOf('A-101')` names the register's sheet rather than a title block
   * read; a single PDF's (the file store) as it is. The store's `register` answers first; the sheet
   * files' source only when it gives none.
   */
  const withRegister = async (target: PdfReadTarget): Promise<PdfReadTarget> => {
    if (!target.store?.capabilities.sheets || target.register) return target
    // The store's own project first (no read of the project after every save).
    const own = target.store.register?.()
    if (own?.sheets.length) return { ...target, register: own }
    if (!registerOf) return target
    const register = await registerOf(target.documentId)
    return register?.sheets.length ? { ...target, register } : target
  }

  /**
   * A project tab's `target` with its pages at their sheet files' sizes: its store reads the sizes
   * it does not know yet (the view shows a stand-in until then), and the target is made `again`
   * over the view they redrew, so reads, pictures and new markups share the frame the page's file
   * has. Any other target as it is.
   */
  const sized = async (
    target: PdfReadTarget,
    again: () => PdfReadTarget | null,
  ): Promise<PdfReadTarget> => {
    if (!target.store?.readPageSizes || hasOwnFile(target.document)) return target
    await target.store.readPageSizes().catch(() => {})
    const next = again()
    return next && next.documentId === target.documentId ? next : target
  }

  /** The PDF host on screen and its document, when `host` is a PDF's. */
  const screenOf = (host: AgentHostBase | null) => {
    const screen = host?.kind === 'pdf' ? (host as PdfAgentHost) : null
    let onScreen: PdfDocument | null = null
    try {
      onScreen = screen?.document() ?? null
    } catch {
      onScreen = null
    }
    return { screen, onScreen }
  }

  /** The screen's target made again (`sized`), or null: no PDF on screen now. */
  const screenAgain = (host: AgentHostBase | null) => (): PdfReadTarget | null => {
    const now = screenOf(host)
    return now.screen && now.onScreen ? screenTarget(now.screen, now.onScreen) : null
  }

  /**
   * The open Sheets tab of project `projectId` as a target: the screen's when it is on screen, else
   * the session's while it is open behind (never opening one), else null.
   */
  const projectTabTarget = (
    screen: PdfAgentHost | null,
    onScreen: PdfDocument | null,
    projectId: string,
  ): PdfReadTarget | null => {
    if (screen && onScreen && namesScreenProject(screen, projectId))
      return screenTarget(screen, onScreen)
    const pdfs = open()
    // Several Sheets tabs: the project's last active one.
    const tabId = projectTabIdOf(projectId, pdfs)
    if (!pdfs || pdfs.projectOf?.(tabId) !== projectId) return null
    const live = pdfs.document(tabId)
    return live ? sessionTarget(pdfs, live) : null
  }

  /**
   * Whether the running call's scope reaches project `projectId` (its library id or its cloud
   * copy's id): a call scoped to a project reaches its Sheets tab and its sheet files.
   */
  const projectInScope = async (
    projectId: string | null | undefined,
    host: AgentHostBase | null,
  ): Promise<boolean> => {
    if (!projectId) return false
    if (inAgentCallScope(undefined, projectId, host)) return true
    const entry = await entryOf(projectId).catch(() => null)
    return !!entry && inAgentCallScope(entry.cloud?.documentId, entry.id, host)
  }

  /** Whether the running call reaches the PDF on screen: by its own id or its project's. */
  const screenInScope = async (
    screen: PdfAgentHost,
    onScreen: PdfDocument,
    host: AgentHostBase | null,
  ): Promise<boolean> =>
    inAgentCallScope(screen.cloudDocumentId(), onScreen.documentId, host) ||
    inAgentCallScope(screen.projectCloudId?.() ?? null, null, host) ||
    (await projectInScope(screen.store?.().projectId(), host))

  /** Whether the running call reaches sheet file `sha256`: through the project holding it. */
  const sheetFileInScope = async (
    documentId: string,
    sha256: string,
    host: AgentHostBase | null,
  ): Promise<boolean> => {
    if (inAgentCallScope(undefined, documentId, host)) return true
    const holding = open()?.storeHolding?.(documentId) ?? null
    if (await projectInScope(holding?.projectId(), host)) return true
    const register = (await files?.registerOfFile?.(sha256).catch(() => null)) ?? null
    return projectInScope(register?.projectId, host)
  }

  /** Whether project `projectId`'s Sheets tab is open (on screen or behind). */
  const sheetsTabOpen = (host: AgentHostBase | null, projectId: string): boolean => {
    const { screen, onScreen } = screenOf(host)
    return projectTabTarget(screen, onScreen, projectId) !== null
  }

  return {
    ...(registerOf && {
      registerOf,
      async projectRegister(documentId, host = null) {
        if (documentId === undefined || sheetFileOfDocument(documentId)) return null
        const entry = await entryOf(documentId).catch(() => null)
        if (!entry || entry.kind !== 'project' || entry.trashed) return null
        // A project whose Sheets tab is open is read as the tab, as its tab id is.
        if (sheetsTabOpen(host, entry.id)) return null
        const register = await registerOf(entry.id)
        return register?.sheets.length ? register : null
      },
      async sheetPage(host, documentId, page) {
        if (documentId === undefined) return null
        if (sheetFileOfDocument(documentId)) {
          // A page of the file by id or number reads as it is; a register sheet by id or number.
          if (typeof page !== 'string' || page.startsWith(`${documentId}-`)) return null
          const sheet = findRegisterSheet((await registerOf(documentId))?.sheets, page.trim())
          if (!sheet) return null
          const own = sheet.revisions.find((revision) => revision.documentId === documentId)
          return own ? { sheetId: sheet.id, documentId, pageId: own.pageId } : currentPageRef(sheet)
        }
        let entry: PdfLibraryEntryInfo | null
        try {
          entry = await entryOf(documentId)
        } catch {
          return null
        }
        if (!entry || entry.kind !== 'project' || entry.trashed) return null
        // With its Sheets tab open, the tab reads the page (register numbers too).
        if (sheetsTabOpen(host, entry.id)) return null
        const register = await registerOf(entry.id)
        if (!register?.sheets.length)
          return {
            refusal: `"${documentId}" is a project without a drawing register: name one of its PDFs with documentId (list_documents).`,
          }
        if (page === undefined)
          return {
            refusal: `"${documentId}" is a project: name a sheet of its register with pageId (its sheet number, such as ${register.sheets[0].number}, or its id).`,
          }
        const sheet = findRegisterSheet(register.sheets, String(page).trim())
        return sheet ? currentPageRef(sheet) : { refusal: noRegisterSheet(page) }
      },
    }),
    async target(host, documentId) {
      const { screen, onScreen } = screenOf(host)
      // A project's Sheets tab on screen is named by its project too.
      if (
        documentId === undefined ||
        documentId === onScreen?.documentId ||
        (!!screen && !!onScreen && namesScreenProject(screen, documentId))
      ) {
        if (screen && onScreen)
          return (await screenInScope(screen, onScreen, host))
            ? withRegister(await sized(screenTarget(screen, onScreen), screenAgain(host)))
            : { refusal: AGENT_OUT_OF_SCOPE }
        return { refusal: PDF_NAME_THE_DOCUMENT }
      }
      // A revision's sheet file (`sf-<sha256>`): read from the project's sheet storage. A scoped
      // call reaches it through the project holding it.
      const sha256 = sheetFileOfDocument(documentId)
      if (sha256) {
        if (!(await sheetFileInScope(documentId, sha256, host)))
          return { refusal: AGENT_OUT_OF_SCOPE }
        const pdfs = open()
        const live = pdfs?.document(documentId) ?? null
        if (pdfs && live) return withRegister(sessionTarget(pdfs, live))
        // An open project tab holding the file reads it from its live view (one document while the
        // view stands, its unsaved markups too); an earlier revision, which the view does not show,
        // is read from the project's storage.
        const holding = pdfs?.storeHolding?.(documentId) ?? null
        // Its pages at the file's size: the view shows a stand-in until its store reads it, and a
        // board clip cut on the stand-in draws another part of the page.
        await holding?.readPageSizes?.(sheetFileRefsIn(holding, documentId)).catch(() => {})
        const view = holding ? storeFileView(holding, documentId) : null
        if (pdfs && holding && view) return withRegister(sessionTarget(pdfs, view, holding))
        return sheetFileTarget(sha256)
      }
      let entry: PdfLibraryEntryInfo | null
      try {
        entry = await entryOf(documentId)
      } catch (error) {
        return { refusal: errorText(error, 'The library could not be read.') }
      }
      const id = entry?.id ?? documentId
      // A project whose Sheets tab is open reads as that tab (on screen or behind).
      if (entry?.kind === 'project' && !entry.trashed) {
        const sheets = projectTabTarget(screen, onScreen, entry.id)
        if (sheets) {
          if (!inAgentCallScope(entry.cloud?.documentId, entry.id, host))
            return { refusal: AGENT_OUT_OF_SCOPE }
          const projectId = entry.id
          return withRegister(
            await sized(sheets, () => {
              const now = screenOf(host)
              return projectTabTarget(now.screen, now.onScreen, projectId)
            }),
          )
        }
      }
      if (entry && entry.kind !== 'pdf')
        return { refusal: `"${documentId}" is a ${entry.kind}, not a PDF.` }
      if (entry?.trashed) return { refusal: `The PDF "${documentId}" is in Trash.` }
      // A cloud room's call reaches only its own cloud documents (`AgentCallScope`).
      if (!inAgentCallScope(entry?.cloud?.documentId, entry?.id, host))
        return { refusal: AGENT_OUT_OF_SCOPE }
      if (screen && onScreen && id === onScreen.documentId)
        return withRegister(await sized(screenTarget(screen, onScreen), screenAgain(host)))
      const pdfs = open()
      const live = pdfs?.document(id) ?? null
      if (pdfs && live)
        return withRegister(
          await sized(sessionTarget(pdfs, live), () => {
            const now = pdfs.document(id)
            return now ? sessionTarget(pdfs, now) : null
          }),
        )
      if (!entry) return { refusal: notInLibrary(documentId) }
      try {
        // PLV23: a closed PDF's copy of its project's setup is refreshed first, read by read.
        const home = await library.homeProject?.(id)
        const current = (document: PdfDocument) =>
          libraryTarget(home ? withProjectSetup(document, home) : document)
        const held = parsed.get(id)
        if (held && (await library.revisions?.().catch(() => null))?.[id] === held.revisionId)
          return current(held.document)
        const stored = await library.readPdf(id)
        // A PDF not saved since the last read is not parsed again, so its takeoff (memoized per
        // document object) is not computed again either.
        const revisionId = (stored as { revisionId?: unknown } | null)?.revisionId
        const known = parsed.get(id)
        if (known && typeof revisionId === 'string' && known.revisionId === revisionId)
          return current(known.document)
        const read = readPdfDocument(stored)
        if (read.status === 'refused') return { refusal: read.errors[0] }
        parsed.delete(id)
        parsed.set(id, {
          revisionId: read.document.revisionId,
          document: read.document,
        })
        for (const old of [...parsed.keys()].slice(0, Math.max(0, parsed.size - PARSED_KEPT)))
          parsed.delete(old)
        return current(read.document)
      } catch (error) {
        return { refusal: errorText(error, 'The PDF is not available.') }
      }
    },
    openReaders: () => kept.size,
    dispose() {
      parsed.clear()
      sheetDocuments.clear()
      for (const assetId of [...kept.keys()]) close(assetId)
    },
  }
}
