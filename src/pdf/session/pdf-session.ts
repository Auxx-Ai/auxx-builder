/**
 * The PDF session (PDF-1 brief, P1-g): the open PDF documents of one tab, their autosave into the
 * library, their source files and the File commands' work (open, import, export, backup, rename,
 * close, trash).
 *
 * - A document is created from a picked or dropped file: bytes → SHA-256 → asset store, pages from
 *   the reader. Opening the same file again opens the stored document that names it (plan: a
 *   session-only PDF "reopens later only if the file is opened again").
 * - Autosave as for designs (`AUTOSAVE_DELAY_MS`, one write at a time, the same save states);
 *   another tab's newer revision pauses saving with a conflict, its work kept in memory, until the
 *   person chooses: Reload (`reload`), Keep mine (`keepMine`, this tab's version saved on top of
 *   the other's, which pauses that tab in turn), Save mine as a copy (`saveMineAsCopy`) or
 *   Download. Never reloaded, never resumed silently.
 * - Two tabs on one PDF: a document another tab has open (`DocumentPresence`) opens with the
 *   `open-elsewhere` notice, which offers read-only (`openReadOnly`; a read-only tab never saves).
 *   `saveNow` saves and says the revision saved, or why not (the agents' edits wait for it).
 * - Large files (plan decision 11): any size opens; above `PDF_LARGE_FILE_BYTES` a notice says the
 *   file may not be kept; when the asset store refuses the bytes (quota) or runs in memory, the
 *   session keeps them for this tab only, the file is `session` and the save status says so.
 * - A stored document whose file the store no longer has opens with the file `missing` and a
 *   clear notice; the document is kept, and opening its file again shows its pages.
 *
 * Nothing here renders: the page view and the app frame read the session and call it.
 */
import type { PdfField } from '../model/field'
import { pdfReviewerRefusal } from '../commands/reviewer'
import type { PdfReader } from '../../integrations/pdf'
import {
  PDF_ANNOTATIONS_UNREADABLE_REASON,
  type PdfRawAnnotationFile,
} from '../../integrations/pdf/annotations'
import {
  PDF_KEPT_READERS,
  PDF_LARGE_FILE_BYTES,
  PDF_PARKED_TILES_MS,
} from '../../config/pdf-policy'
import { type AssetStore, formatBytes, sha256Hex } from '../../persistence/asset-store'
import {
  AUXX_HOLDS_DESIGN,
  AUXX_HOLDS_TEMPLATE,
  AUXX_MIME,
  type AuxxAsset,
  type AuxxPdfReader,
  PDF_TOO_LARGE_FOR_AUXX,
  readPdfAuxx,
  writePdfAuxx,
} from '../../persistence/auxx-format'
import { PersistenceError } from '../../persistence/library-store'
import type { LibraryStore } from '../../platform/platform'
import { AUTOSAVE_DELAY_MS, type SaveStatus } from '../../persistence/save-status'
import {
  type DocumentPresence,
  type OtherTabRevision,
  otherTabChangedMessage,
  otherTabRemovedMessage,
} from '../../persistence/tab-presence'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import { type PdfCommandResult, PdfHistory, runPdfCommand } from '../commands/history'
import { insertPagesMutation, newPageLabels, PAGE_REFUSALS } from '../commands/pages'
import { renamePdfMutation } from '../commands/rename'
import { slipSheetMutation } from '../commands/slip-sheet'
import type { SlipSheetMemberPlan } from '../project/slip-sheet-plan'
import {
  clonePdfDocument,
  newPdfId,
  type PdfDocument,
  type PdfPage,
  type PdfPageIssue,
  type PdfSource,
} from '../model/document'
import { validatePdfDocument } from '../model/validation'
import { createPdfDocument, createPdfPages, type PdfPageSource } from '../model/factory'
import type { PdfCalibration } from '../model/calibration'
import type { PdfGuideLine } from '../model/guide-line'
import type { PdfMarkup } from '../model/markup'
import type { PdfMarkupType } from '../model/markup-type'
import type { PdfMeasurementType } from '../model/measurement-type'
import {
  drawingCopyBytes,
  importedAnnotationRefs,
  pdfDrawingAssetId,
  pdfDrawingKey,
  storeDrawingCopy,
  writeDrawingCopy,
} from '../import/drawing-copy'
import { importPdfAnnotations, matchLinkDocument, type PdfImportSummary } from '../import'
import { linkDocumentCandidates, linkTargetFileNames } from './link-documents'
import { hasAuxxDataMarker } from '../import/auxx-data-format'
import { AUXX_DATA_UNREADABLE_MESSAGE, restoreFromAuxxData } from '../import/auxx-data'
import { appendSourcePages, type PdfPageAddition } from './page-files'
import { PdfReaderPool, readerKey as poolKey } from './reader-pool'
import { sourceImportOf } from './source-imports'
import { PDF_CHAIN, readPdfDocument, serializePdfDocument } from '../model/serialization'
import { applyTemplateToNewPdf } from '../template/apply'
import type { PdfTemplateDocument } from '../template/model'
import { pdfDocumentAssetIds } from '../model/assets'
import { type PdfCreateOptions, startPdfUsage } from './pdf-usage'
export type { PdfCreateOptions } from './pdf-usage'

/**
 * How an `.auxx` of a PDF document names its files: the document read and upgraded, then
 * `pdfDocumentAssetIds`; a document the app refuses names its source only.
 */
export const PDF_AUXX_READER: AuxxPdfReader = {
  assetIds(json) {
    const read = readPdfDocument(json)
    return read.status === 'refused' ? [] : pdfDocumentAssetIds(read.document)
  },
}

/** The media type of an asset's bytes from their first bytes (PDF, PNG, JPEG), else binary. */
export function sniffAssetMime(bytes: Uint8Array): string {
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte)
  if (starts(0x25, 0x50, 0x44, 0x46)) return PDF_MIME
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  return 'application/octet-stream'
}

export const PDF_MIME = 'application/pdf'
export const PDF_EXTENSION = '.pdf'

/** Where the open document's PDF bytes are: kept by the browser, this tab only, or nowhere. */
export type PdfFileAvailability = 'persistent' | 'session' | 'missing'

/**
 * The save status of one open document: the design session's states, and `session` when the
 * document is saved but its file is kept for this tab only (plan decision 11).
 */
export interface PdfSaveStatus {
  state: SaveStatus['state'] | 'session'
  message?: string
}

/** A notice the app shows with an open document (a toast or a bar), until dismissed. */
export interface PdfNotice {
  /**
   * `auxx-data`: what reopening a saved PDF could not restore (at open only). `open-elsewhere`:
   * another tab had the PDF open when this one opened it; the app offers read-only with it rather
   * than a toast.
   */
  kind: 'large-file' | 'session-only' | 'missing-file' | 'auxx-data' | 'open-elsewhere'
  message: string
}

/** An open PDF reader the session hands to the page view; the session closes it. */
export type PdfReaderHandle = PdfReader & { close(): void }
/**
 * What the session tells the opener of a document's reader: the file it draws, for the app's
 * drawing workers (no copy of the file kept for them on the main thread).
 */
export interface PdfReaderOpenContext {
  /** `bytes` are the opener's to hand on (to pdf.js's worker): no copy is needed. */
  owned: boolean
  /** The key of the drawn file (`pdfDrawingKey`, `PageContent.fileKey`). */
  fileKey: string
  /**
   * The drawn file again, for a drawing worker: the asset store's `Blob`, or bytes of the caller's
   * own (transferred); null when it is missing (the reader draws on the main thread).
   */
  file(): Promise<Blob | Uint8Array | null>
}
/**
 * Opens a reader on `bytes`, a copy of them unless `context.owned` (the reader may hand its buffer
 * to a worker). `context` is given for a document's reader.
 */
export type PdfReaderOpener = (
  bytes: Uint8Array,
  context?: PdfReaderOpenContext,
) => Promise<PdfReaderHandle>

/**
 * Reads the raw annotations of a PDF's bytes (the import at open); may take the bytes (a worker
 * transfers them), so the session passes a copy.
 */
export type PdfAnnotationReader = (
  bytes: Uint8Array,
  onProgress?: (done: number, total: number) => void,
) => Promise<PdfRawAnnotationFile>

export interface PdfSessionOptions {
  assets: AssetStore
  delayMs?: number
  onChange?: () => void
  /** Default: `openPdf` of `src/integrations/pdf`, loaded on first use. */
  openReader?: PdfReaderOpener
  /** Default: `readPdfAnnotationsInWorker` of `src/integrations/pdf`, loaded on first use. */
  readAnnotations?: PdfAnnotationReader
  /**
   * Drops a reader's page tiles, keeping its low-resolution page images; default `trimPageTiles` of
   * the page view, loaded on first use.
   */
  trimTiles?: (reader: PdfReaderHandle) => void
  now?: () => Date
  /**
   * The default template for new PDFs: applied whole to a PDF **created** in the library
   * (`openFile` of a file the library does not have), never to an opened document or an imported
   * `.auxx`; read when the PDF is created; null: none.
   */
  templateForNewPdfs?: () => PdfTemplateDocument | null
  /** The template's Tool Chest sets, for the browser's chest (not the PDF's). */
  addTemplateToolSets?: (template: PdfTemplateDocument) => void
  /** Which PDFs other tabs have open (`lockPresence()`); absent: none is ever reported. */
  presence?: DocumentPresence | null
  /**
   * Takes a PDF over from the in-app runner of local documents before it is read
   * (`takeOverDocument`, headless document tools HL-9b): the runner saves, closes and lets go, so
   * this tab reads the agent's edits. Absent: no runner to hand over from.
   */
  takeOver?: (kind: 'pdf', id: string) => Promise<unknown>
}

/**
 * What the import at open did (`PdfSession.importAnnotations`):
 * - `imported`: the file's annotations are markups now, saved with `importedAt` (not an undo step);
 *   `drawingAssetId` is the drawing copy's id (B9), null when the pages are drawn from the source;
 *   `linksOnly` when a document imported before PDF-5 imported its `/Link` annotations alone (L4);
 * - `skipped`: nothing to do now (`done`: imported before; `missing-file`: tried again when the
 *   file is supplied; `running`: already importing; `stale`: the document changed meanwhile);
 * - `failed`: the annotations could not be read; tried again at the next open, except for a file
 *   pdf-lib cannot read at all, which is marked imported with nothing.
 */
export type PdfImportAtOpenResult =
  | {
      status: 'imported'
      summary: PdfImportSummary
      drawingAssetId: string | null
      linksOnly?: true
    }
  | { status: 'skipped'; reason: 'not-open' | 'done' | 'missing-file' | 'running' | 'stale' }
  | { status: 'failed'; message: string }

/** Commands wait while the import at open runs (the pages show, read-only, B1). */
export const PDF_IMPORTING_MESSAGE =
  'The markups of this PDF are still being imported. Try again in a moment.'

/** One open document of the session. */
export interface OpenPdfState {
  readonly document: PdfDocument
  readonly history: PdfHistory
  readonly file: PdfFileAvailability
  readonly status: PdfSaveStatus
  readonly notices: readonly PdfNotice[]
}

export type PdfOpenResult =
  | { status: 'opened'; documentId: string; reused: boolean; notices: readonly PdfNotice[] }
  | { status: 'refused'; message: string }
  /** An `.auxx` of a design: the caller hands it to the design app. */
  | { status: 'design-backup'; message: string }
  /** An `.auxx` of a template: the caller adds it to the library. */
  | { status: 'template'; message: string }

export type PdfBackupResult =
  | { status: 'ok'; bytes: Uint8Array; fileName: string; mime: string; missing: boolean }
  /** Over the `.auxx` limit (brief decision 3): offer Export PDF instead. */
  | { status: 'too-large'; message: string }
  | { status: 'refused'; message: string }

export type PdfExportResult =
  | { status: 'ok'; bytes: Uint8Array; fileName: string; mime: string }
  | { status: 'refused'; message: string }

const UNAVAILABLE_MESSAGE = 'Safe local saving is unavailable. Download your work to keep it.'
/** The pause of another tab's save (the browser specs find the banner by it). */
export const PDF_OTHER_TAB_CHANGED_MESSAGE = otherTabChangedMessage('PDF')
export const PDF_OTHER_TAB_REMOVED_MESSAGE = otherTabRemovedMessage('PDF')
/** The `open-elsewhere` notice. */
export const PDF_OPEN_ELSEWHERE_MESSAGE =
  'This PDF is also open in another tab. If both tabs change it, the one that saves first pauses the other.'
/** Why a PDF opened read-only takes no edit (`openReadOnly`); its history refuses with it. */
export const PDF_READ_ONLY_REASON =
  'This PDF is open read-only in this tab because another tab has it open. Choose Edit in this tab to change it here.'

/** What `saveNow` came to: the revision stored and when, or why nothing was saved. */
export type PdfSaveOutcome =
  | { saved: true; revisionId: string; savedAt: string | null }
  | { saved: false; reason: string; paused: boolean }

/** What Keep mine and Save mine as a copy came to. */
export type PdfKeepMineResult =
  | { status: 'saved'; revisionId: string }
  /** `other`: the other tab's revision now, when it saved again (confirm again with it). */
  | { status: 'refused'; message: string; other?: OtherTabRevision }
export type PdfSaveCopyResult =
  | { status: 'saved'; documentId: string; originalReloaded: boolean }
  | { status: 'refused'; message: string }
export const PDF_SESSION_ONLY_MESSAGE =
  'This browser could not keep the PDF file: it is open for this session only. Open the file again next time to show its pages.'
/**
 * The library could not store the document (collection schema 3 keeps it in IndexedDB, which
 * refused it or is unavailable): it stays open in this tab, and saving is tried again with every
 * change (PDF-2 brief, `P2-c`; as a file the asset store refuses, plan decision 11).
 */
export const PDF_DOCUMENT_SESSION_ONLY_MESSAGE =
  'This browser could not store this PDF document: it is kept for this session only. Export the PDF to keep your markups.'
export const PDF_MISSING_FILE_MESSAGE =
  'This browser no longer has the PDF file of this document. Open the file again to show its pages; the document is kept.'
export const pdfLargeFileMessage = (bytes: number): string =>
  `This PDF is large (${formatBytes(bytes)}). The browser may not keep it after closing; keep the original file.`

interface LocalPdf {
  document: PdfDocument
  history: PdfHistory
  /** The revision stored in the library, or null before the first save. */
  baseRevisionId: string | null
  paused: boolean
  /** The message `pause` was given, while that pause holds (`setViewOnly` lifts only its own). */
  pauseMessage?: string
  /** The other tab's revision that paused this one, as far as known. */
  other?: OtherTabRevision
  /** When this tab last saved the document (`modifiedAt` written), or null. */
  savedAt: string | null
  /** `session`: the library refused the document's body; kept in this tab only. */
  status: PdfSaveStatus
  file: PdfFileAvailability
  /** The bytes kept for this tab when the store does not have them, by asset id. */
  sessionFiles: Map<string, Uint8Array>
  notices: PdfNotice[]
  timer: ReturnType<typeof setTimeout> | null
  /**
   * The readers this document holds in the session's pool, by drawing key, least recently used
   * first. Adding pages gives the document a new source (`addPages`) and undo takes the old one
   * back, so it holds the last `KEPT_READERS`; the pool keeps them a while after.
   */
  readers: Map<string, Promise<PdfReaderHandle>>
}

/** Readers held per document: the current source's and the one before it (undo). */
const KEPT_READERS = 2

/**
 * How long the reader the import at open replaced stays open after the new one is, ms: the views
 * that drew with it take the new one meanwhile (`retireReader`).
 */
const RETIRED_READER_CLOSE_MS = 1000

/** Readers opened without a context (no document's): each its own file for the drawing workers. */
let unkeyedReaders = 0

const defaultOpener: PdfReaderOpener = async (bytes, context) => {
  const [{ openPdf }, { withSharedDrawing }, { releasePageTiles }] = await Promise.all([
    import('../../integrations/pdf'),
    import('../view/region-drawer'),
    import('../view/page-textures'),
  ])
  // Page images drawn by the app's drawing workers, leased when a page view first draws this
  // reader: a document's reader keeps no copy of the file for them (read when a worker opens it),
  // and the readers of one file share what the workers have open. The drawn file's size (read
  // before pdf.js takes owned bytes).
  const byteLength = bytes.byteLength
  const opened = await openPdf(context?.owned ? bytes : bytes.slice())
  const handle: PdfReaderHandle = withSharedDrawing(
    opened,
    context
      ? { fileKey: context.fileKey, file: context.file, byteLength }
      : { fileKey: `unkeyed:${++unkeyedReaders}`, file: async () => bytes.slice(), byteLength },
  )
  // Its page images live as long as the reader: the pool keeps both after the tab closes.
  const close = handle.close
  handle.close = () => {
    releasePageTiles(handle)
    close()
  }
  return handle
}

/** Drops a reader's page tiles (`trimPageTiles` of the page view, loaded with the page view). */
const defaultTileTrim = (reader: PdfReaderHandle) =>
  void import('../view/page-textures').then((textures) => textures.trimPageTiles(reader))

const defaultAnnotationReader: PdfAnnotationReader = async (bytes, onProgress) => {
  const { readPdfAnnotationsInWorker } = await import('../../integrations/pdf/annotations-worker')
  return readPdfAnnotationsInWorker(bytes, onProgress ? { onProgress } : {})
}

/** The other tab's revision as a library entry says it (`removed` without one, or in Trash). */
const otherOf = (
  entry: Awaited<ReturnType<LibraryStore['readLibrary']>>['documents'][string] | undefined,
): OtherTabRevision => {
  if (!entry || entry.kind !== 'pdf' || entry.trashed)
    return { revisionId: null, savedAt: null, removed: true }
  const savedAt = entry.document.modifiedAt
  return {
    revisionId: entry.document.revisionId,
    savedAt: typeof savedAt === 'string' ? savedAt : null,
    removed: false,
  }
}

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback

const pageSources = async (reader: PdfReader): Promise<PdfPageSource[]> =>
  (await reader.pages()).map((page) => ({
    sourceIndex: page.pageIndex,
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    rotation: page.rotation,
    label: page.label,
  }))

/** `name.pdf` for a document whose source file has no usable name. */
export function pdfExportFileName(document: PdfDocument): string {
  const source = document.source.fileName.trim()
  if (/\.pdf$/i.test(source)) return source
  return `${document.name || 'Untitled PDF'}${PDF_EXTENSION}`
}

/** What a picked or dropped file is to the PDF app, by its name and then its first bytes. */
export function pdfFileKind(name: string, bytes: Uint8Array): 'pdf' | 'auxx' | 'unknown' {
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.auxx$/i.test(name)) return 'auxx'
  // `%PDF-` may follow a little junk; a zip starts with `PK\x03\x04`.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (head.includes('%PDF-')) return 'pdf'
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)
    return 'auxx'
  return 'unknown'
}

export class PdfSession {
  private readonly locals = new Map<string, LocalPdf>()
  private writes: Promise<void> = Promise.resolve()
  private disposed = false
  /** Markup files (stamps, images) the asset store refused, kept for this tab by id. */
  private readonly sessionAssets = new Map<string, Uint8Array>()
  private activeId: string | null = null
  /**
   * Documents whose import at open runs (their commands wait), each with the document the import
   * still applies to: the one it started from, or that one renamed since (`rename`).
   */
  private readonly importing = new Map<string, PdfDocument>()
  /** Documents open view only, by id, with the reason (`setViewOnly`). */
  private readonly viewOnlyReasons = new Map<string, string>()
  /** Documents open for a reviewer, by id, with the refusal of other edits (`setReviewer`). */
  private readonly reviewerReasons = new Map<string, string>()
  private readonly openReader: PdfReaderOpener
  /**
   * Every reader of the session's documents, shared and kept a while after use; one nobody has used
   * for `PDF_PARKED_TILES_MS` keeps only its low-resolution page images.
   */
  private readonly readerPool: PdfReaderPool<PdfReaderHandle>
  private readonly now: () => Date
  constructor(
    private readonly repository: LibraryStore,
    private readonly options: PdfSessionOptions,
  ) {
    this.openReader = options.openReader ?? defaultOpener
    this.now = options.now ?? (() => new Date())
    const trimTiles = options.trimTiles ?? defaultTileTrim
    this.readerPool = new PdfReaderPool<PdfReaderHandle>(PDF_KEPT_READERS, {
      parkedAfterMs: PDF_PARKED_TILES_MS,
      onParked: trimTiles,
    })
    this.trimTiles = trimTiles
  }
  private readonly trimTiles: (reader: PdfReaderHandle) => void

  /**
   * Drops the page tiles of the session's readers, keeping their low-resolution page images: every
   * reader's (a PDF app hidden for a while, S3), or only those nobody uses (`parked`). Tiles a page
   * view holds stay; it holds none while hidden.
   */
  trimPageTiles(which: 'all' | 'parked' = 'all'): void {
    for (const reader of this.readerPool.readers(which))
      reader.then(
        (opened) => this.trimTiles(opened),
        () => {},
      )
  }

  private emit(): void {
    if (!this.disposed) this.options.onChange?.()
  }

  /** The open documents, in the order they were opened. */
  get openIds(): string[] {
    return [...this.locals.keys()]
  }
  get(id: string): OpenPdfState | undefined {
    const local = this.locals.get(id)
    if (!local) return undefined
    return {
      document: local.document,
      history: local.history,
      file: local.file,
      status: this.statusOf(local),
      notices: local.notices,
    }
  }
  status(id: string): PdfSaveStatus {
    const local = this.locals.get(id)
    return local ? this.statusOf(local) : { state: 'saved' }
  }
  private statusOf(local: LocalPdf): PdfSaveStatus {
    if (local.status.state === 'saved' && local.file === 'session')
      return { state: 'session', message: PDF_SESSION_ONLY_MESSAGE }
    return local.status
  }
  dismissNotice(id: string, kind: PdfNotice['kind']): void {
    const local = this.locals.get(id)
    if (!local) return
    local.notices = local.notices.filter((notice) => notice.kind !== kind)
    this.emit()
  }
  /**
   * takeoff-fields.md M1: the "What changed on upgrade" note (`fieldsUpgradeNote`, written by the
   * schema 75 step) once read, removed from the document: saved as a new revision with no undo
   * step, so Undo never brings it back and it shows once. A read-only or closed document keeps it.
   */
  dismissFieldsUpgradeNote(id: string): void {
    const document = this.locals.get(id)?.history.document
    if (!document?.fieldsUpgradeNote || this.viewOnly(id)) return
    this.applyExternal(id, (candidate) => {
      delete candidate.fieldsUpgradeNote
    })
  }

  /**
   * The tab the user is in: the last open document (`/` reopens it), and its saves keep it so. A
   * document never saved yet is marked by its first save. Kept per browser where the platform can,
   * so switching tabs does not write the library.
   */
  async activate(id: string | null): Promise<void> {
    this.activeId = id
    const local = id ? this.locals.get(id) : undefined
    if (!id || !local || local.baseRevisionId === null || !this.repository.writable) return
    await this.repository.markLastOpen('pdf', id).catch(() => {})
  }

  /** The source file's bytes: the tab's own copy or the asset store's; null when missing. */
  async fileBytes(id: string): Promise<Uint8Array | null> {
    const local = this.locals.get(id)
    if (!local) return null
    return this.assetBytes(local.document.source.assetId)
  }

  /** A PDF file's bytes by asset id: kept by an open document of this tab, or in the store. */
  async assetBytes(assetId: string): Promise<Uint8Array | null> {
    return this.keptAssetBytes(assetId) ?? this.storedAssetBytes(assetId)
  }

  /** `assetBytes`, the caller's own: a copy of the bytes this tab keeps, else read from the store. */
  private async ownedAssetBytes(assetId: string): Promise<Uint8Array | null> {
    return this.keptAssetBytes(assetId)?.slice() ?? this.storedAssetBytes(assetId)
  }

  /** The bytes this tab keeps for an asset (the store refused them or keeps nothing past the tab). */
  private keptAssetBytes(assetId: string): Uint8Array | undefined {
    for (const local of this.locals.values()) {
      const kept = local.sessionFiles.get(assetId)
      if (kept) return kept
    }
    return this.sessionAssets.get(assetId)
  }

  /**
   * A file for the drawing workers (`PdfReaderOpenContext.file`): a copy of the bytes this tab
   * keeps, else the asset store's `Blob` (no bytes read here).
   */
  private async drawingFile(assetId: string): Promise<Blob | Uint8Array | null> {
    const kept = this.keptAssetBytes(assetId)
    if (kept) return kept.slice()
    return (await this.options.assets.get(assetId).catch(() => null)) ?? null
  }

  private async storedAssetBytes(assetId: string): Promise<Uint8Array | null> {
    const blob = await this.options.assets.get(assetId).catch(() => null)
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null
  }

  /**
   * Stores a markup's file (a stamp's or an image's) in the asset store and returns its id (SHA-256
   * hex); when the store refuses it or keeps nothing past the tab, this tab keeps the bytes
   * (`assetBytes` finds them) and `session` is true.
   */
  async putAsset(bytes: Uint8Array, mime: string): Promise<{ id: string; session: boolean }> {
    const id = await sha256Hex(bytes)
    try {
      await this.options.assets.put(bytes, mime)
      if (this.options.assets.available === 'persistent') return { id, session: false }
    } catch {
      /* quota or no store: this tab keeps them */
    }
    this.sessionAssets.set(id, bytes.slice())
    return { id, session: true }
  }

  /** The files `document` names besides its source, as `.auxx` assets; ids without bytes are left out. */
  private async markupAssets(document: PdfDocument): Promise<AuxxAsset[]> {
    const assets: AuxxAsset[] = []
    for (const id of pdfDocumentAssetIds(document)) {
      if (id === document.source.assetId) continue
      const own = this.sessionAssets.get(id)
      const blob = own ? null : await this.options.assets.get(id).catch(() => null)
      const bytes = own ?? (blob ? new Uint8Array(await blob.arrayBuffer()) : null)
      if (!bytes) continue
      const mime = blob?.type || sniffAssetMime(bytes)
      assets.push({ id, mime, bytes })
    }
    return assets
  }

  /**
   * The reader of the open document, opened once and shared by every pane that shows it; rejects
   * when the file is missing or unreadable. Closed when the document closes. It reads the derived
   * drawing copy when the document has one (`import/drawing-copy`), rebuilt from the source when
   * the store lost it; pages, text and layers are the same in both. A document whose form is owned
   * (form authoring, FA18) is read from that copy without its widgets: Auxx draws the fields
   * (`pdfDrawingKey` keys both readers, so undoing an adoption finds the other).
   */
  reader(id: string): Promise<PdfReaderHandle> {
    const local = this.locals.get(id)
    if (!local) return Promise.reject(new PersistenceError('missing', 'This PDF is not open.'))
    const drawingKey = pdfDrawingKey(local.document)
    let reader = local.readers.get(drawingKey)
    if (!reader) {
      // The pool's reader when it kept one (a tab closed and opened again, the Set panel's
      // thumbnails), else opened now.
      const document = local.document
      const opening = this.readerPool.use(poolKey(id, drawingKey), id, () =>
        this.openDrawnReader(document),
      )
      reader = opening
      // A failed open is tried again next time (the file may be supplied meanwhile).
      opening.catch(() => {
        if (local.readers.get(drawingKey) === opening) local.readers.delete(drawingKey)
      })
    }
    this.keepReader(id, local, drawingKey, reader)
    return reader
  }

  /**
   * A reader of `document`'s pages for a view that shows them without opening the document (the Set
   * panel's thumbnails): the reader its tab uses, from the session's pool, held for `holder` until
   * `release`. Opening the document later reuses it, and the other way round.
   */
  sharedReader(
    document: PdfDocument,
    holder: string,
  ): { reader: Promise<PdfReaderHandle>; release(): void } {
    const key = poolKey(document.documentId, pdfDrawingKey(document))
    const reader = this.readerPool.use(key, holder, () => this.openDrawnReader(document))
    return { reader, release: () => this.readerPool.release(key, holder) }
  }

  /** Opens a reader on the file `document`'s pages are drawn from (`drawingCopyBytes`). */
  private async openDrawnReader(document: PdfDocument): Promise<PdfReaderHandle> {
    // The opener's own bytes (handed to pdf.js without a copy), read again for drawing workers.
    const drawnBytes = () =>
      drawingCopyBytes({
        document,
        bytesOf: (asset) => this.ownedAssetBytes(asset),
        keep: (copy) => this.options.assets.put(copy, PDF_MIME),
      })
    const bytes = await drawnBytes()
    if (!bytes) throw new PersistenceError('missing', PDF_MISSING_FILE_MESSAGE)
    // The workers read the stored file (a `Blob`); an owned form's copy without its widgets, or a
    // drawing copy the store lost, is written again.
    const file = async () =>
      (document.records.form ? null : await this.drawingFile(pdfDrawingAssetId(document.source))) ??
      drawnBytes()
    return this.openReader(bytes, { owned: true, fileKey: pdfDrawingKey(document), file })
  }

  /**
   * Marks `reader` the document's most recently used and lets go of the readers past `KEPT_READERS`
   * (the pool keeps them a while).
   */
  private keepReader(
    id: string,
    local: LocalPdf,
    drawingKey: string,
    reader: Promise<PdfReaderHandle>,
  ): void {
    local.readers.delete(drawingKey)
    local.readers.set(drawingKey, reader)
    this.readerPool.add(poolKey(id, drawingKey), id, reader)
    for (const key of local.readers.keys()) {
      if (local.readers.size <= KEPT_READERS) break
      local.readers.delete(key)
      this.readerPool.release(poolKey(id, key), id)
    }
  }

  /**
   * The import at open gave the document another drawn file (the drawing copy) and cannot be
   * undone, so its reader of the file before (`previousKey`) would only hold memory (its file
   * copies, its page images): the document lets go of it, and the pool closes it shortly after the
   * new reader is open, unless something else holds it (the Set panel's thumbnails).
   */
  private retireReader(id: string, local: LocalPdf, previousKey: string): void {
    if (pdfDrawingKey(local.document) === previousKey) return
    const key = poolKey(id, previousKey)
    local.readers.delete(previousKey)
    this.readerPool.release(key, id)
    if (!this.readerPool.has(key)) return
    // Opened now: the views showing the document ask for it at once.
    this.reader(id).then(
      () =>
        setTimeout(() => {
          if (!this.disposed) this.readerPool.closeUnheld(key)
        }, RETIRED_READER_CLOSE_MS),
      () => {},
    )
  }

  /**
   * Stores `bytes` in the asset store, or keeps them for this tab when the store refuses them or
   * keeps nothing past the tab. Returns where they are.
   */
  private async keepFile(
    bytes: Uint8Array,
  ): Promise<{ file: PdfFileAvailability; sessionBytes: Uint8Array | null }> {
    try {
      await this.options.assets.put(bytes, PDF_MIME)
      if (this.options.assets.available === 'persistent')
        return { file: 'persistent', sessionBytes: null }
    } catch {
      /* quota or no store: this tab keeps them */
    }
    return { file: 'session', sessionBytes: bytes }
  }

  private notices(byteLength: number, file: PdfFileAvailability): PdfNotice[] {
    const notices: PdfNotice[] = []
    if (byteLength > PDF_LARGE_FILE_BYTES)
      notices.push({ kind: 'large-file', message: pdfLargeFileMessage(byteLength) })
    if (file === 'session')
      notices.push({ kind: 'session-only', message: PDF_SESSION_ONLY_MESSAGE })
    if (file === 'missing')
      notices.push({ kind: 'missing-file', message: PDF_MISSING_FILE_MESSAGE })
    return notices
  }

  private async storedIdFor(assetId: string): Promise<string | null> {
    const library = await this.repository.readLibrary().catch(() => null)
    for (const [id, e] of Object.entries(library?.documents ?? {}))
      if (
        e.kind === 'pdf' &&
        !e.trashed &&
        e.document.source.assetId === assetId &&
        PDF_CHAIN.reads(e.document)
      )
        return id
    return null
  }

  /** Whether the library holds a document of id `id`, Trash included. */
  private async storedIdExists(id: string): Promise<boolean> {
    try {
      return id in (await this.repository.readLibrary()).documents
    } catch {
      return false
    }
  }

  /**
   * Opens a picked or dropped PDF file. A file a stored document already names opens that
   * document (with its markups); otherwise a new document is created and saved.
   */
  async openFile(
    fileName: string,
    bytes: Uint8Array,
    create: PdfCreateOptions = {},
  ): Promise<PdfOpenResult> {
    if (this.disposed) return { status: 'refused', message: 'The PDF app was closed.' }
    let assetId: string
    try {
      assetId = await sha256Hex(bytes)
    } catch (error) {
      return { status: 'refused', message: errorMessage(error, 'The file could not be read.') }
    }
    // An id given: that document or a new one under it, never another of the same bytes.
    const given = create.documentId
    if (given && (this.locals.has(given) || (await this.storedIdExists(given))))
      return { status: 'opened', documentId: given, reused: true, notices: [] }
    if (!given)
      for (const [id, local] of this.locals)
        if (local.document.source.assetId === assetId) {
          if (local.file !== 'persistent') await this.supplyFile(id, local, bytes)
          return { status: 'opened', documentId: id, reused: true, notices: local.notices }
        }
    const storedId = given ? null : await this.storedIdFor(assetId)
    if (storedId) {
      const opened = await this.open(storedId)
      if (opened.status === 'opened') {
        const local = this.locals.get(storedId)
        if (local && local.file !== 'persistent') await this.supplyFile(storedId, local, bytes)
        return { ...opened, reused: true, notices: local?.notices ?? [] }
      }
    }
    const usage = startPdfUsage('pdf', bytes.byteLength, create.origin)
    let reader: PdfReaderHandle
    let pages: PdfPageSource[]
    try {
      // The caller's bytes (kept as the document's file when the store refuses them): copied.
      reader = await this.openReader(bytes, {
        owned: false,
        fileKey: assetId,
        file: () => this.drawingFile(assetId),
      })
      pages = await pageSources(reader)
    } catch (error) {
      usage.failed('unreadable')
      return {
        status: 'refused',
        message: errorMessage(error, 'This file could not be read as a PDF.'),
      }
    }
    // A PDF saved with Auxx data: the document comes from the file.
    let auxxNotices: PdfNotice[] = []
    if (hasAuxxDataMarker(bytes)) {
      const restored = await this.openSavedPdf(fileName, bytes, assetId, reader, pages, given)
      if ('result' in restored) return restored.result
      auxxNotices = restored.notices
    }
    let document: PdfDocument
    try {
      document = createPdfDocument({
        ...(given ? { documentId: given } : {}),
        assetId,
        fileName,
        byteLength: bytes.byteLength,
        pageCount: reader.pageCount,
        pages,
      })
    } catch (error) {
      reader.close()
      usage.failed()
      return { status: 'refused', message: errorMessage(error, 'This PDF could not be opened.') }
    }
    // Created in the library: the default template applies (no undo step, saved with it).
    if (create.newPdfTemplate !== false) document = this.withNewPdfTemplate(document)
    const kept = await this.keepFile(bytes)
    const local = this.add(document, null, kept.file, kept.sessionBytes, Promise.resolve(reader))
    await this.writeNow(document.documentId, local)
    usage.done(reader.pageCount)
    return {
      status: 'opened',
      documentId: document.documentId,
      reused: false,
      notices: [...local.notices, ...auxxNotices],
    }
  }

  /**
   * Opens a PDF saved with Auxx data: the file's annotations are read at once (not at the import at
   * open), the document restored from the payload and reconciled with them, the rest imported as
   * PDF-4 imports it; the markup files are stored and the drawing copy written. Earlier page
   * versions are appended to the file to make the document's source. Returns the open's result, or
   * the notices to show when the file opens as any other PDF (no usable data: a newer app's,
   * unreadable, or pages that no longer match).
   */
  private async openSavedPdf(
    fileName: string,
    bytes: Uint8Array,
    assetId: string,
    reader: PdfReaderHandle,
    pages: PdfPageSource[],
    /** The id the restored document takes (`PdfCreateOptions.documentId`), not the file's. */
    documentId?: string,
  ): Promise<{ result: PdfOpenResult } | { notices: PdfNotice[] }> {
    const notice = (message: string): PdfNotice => ({ kind: 'auxx-data', message })
    let outcome: Awaited<ReturnType<typeof restoreFromAuxxData>>
    // Set once the file is known to hold Auxx data: a failure after that is reported, not silent.
    let hasAuxxData = false
    try {
      const read = this.options.readAnnotations ?? defaultAnnotationReader
      const raw = await read(bytes.slice())
      if (!raw.auxxData) return { notices: [] }
      hasAuxxData = true
      let libraryIds = new Set<string>()
      try {
        libraryIds = new Set(Object.keys((await this.repository.readLibrary()).documents))
      } catch {
        /* no library: every id is free */
      }
      const candidates = await linkDocumentCandidates(this.repository)
      outcome = await restoreFromAuxxData({
        raw,
        bytes,
        source: { assetId, fileName, byteLength: bytes.byteLength },
        filePages: pages,
        now: this.now(),
        idTaken: (id) => this.locals.has(id) || libraryIds.has(id),
        resolveDocument: (query) => matchLinkDocument(query, candidates),
      })
    } catch {
      return { notices: hasAuxxData ? [notice(AUXX_DATA_UNREADABLE_MESSAGE)] : [] }
    }
    if (outcome.status === 'none') return { notices: [] }
    if (outcome.status === 'fallback') return { notices: outcome.notices.map(notice) }
    let document = documentId ? { ...outcome.document, documentId } : outcome.document
    let sourceBytes = bytes
    if (outcome.pageVersions) {
      const versions = outcome.pageVersions
      try {
        const appended = await appendSourcePages(
          bytes,
          Array.from({ length: versions.count }, (_, sourceIndex) => ({
            kind: 'copy' as const,
            from: versions.bytes,
            sourceIndex,
          })),
        )
        sourceBytes = appended.bytes
        document = {
          ...document,
          source: {
            ...document.source,
            assetId: await sha256Hex(appended.bytes),
            byteLength: appended.bytes.byteLength,
            pageCount: appended.pageCount,
          },
        }
      } catch {
        return { notices: [notice(AUXX_DATA_UNREADABLE_MESSAGE)] }
      }
    }
    for (const asset of outcome.assets) await this.putAsset(asset.bytes, asset.mime)
    // D4: the file's own annotations are imported markups; the drawing copy leaves them out.
    const drawingAssetId = document.records.markups.some((markup) => markup.imported)
      ? await storeDrawingCopy({
          bytes: sourceBytes,
          markups: document.records.markups,
          keep: (copy) => this.putAsset(copy, PDF_MIME),
        }).catch(() => null)
      : null
    if (drawingAssetId) document = { ...document, source: { ...document.source, drawingAssetId } }
    const kept = await this.keepFile(sourceBytes)
    // The reader of the file draws neither the versions' pages nor the drawing copy.
    const keepReader = sourceBytes === bytes && !drawingAssetId
    if (!keepReader) reader.close()
    const local = this.add(
      document,
      null,
      kept.file,
      kept.sessionBytes,
      keepReader ? Promise.resolve(reader) : null,
    )
    await this.writeNow(document.documentId, local)
    return {
      result: {
        status: 'opened',
        documentId: document.documentId,
        reused: false,
        notices: [...local.notices, ...outcome.notices.map(notice)],
      },
    }
  }

  /** The file of an open document supplied again: kept, and its reader opened anew. */
  private async supplyFile(id: string, local: LocalPdf, bytes: Uint8Array): Promise<void> {
    const kept = await this.keepFile(bytes)
    const assetId = local.document.source.assetId
    local.file = kept.file
    if (kept.sessionBytes) local.sessionFiles.set(assetId, kept.sessionBytes)
    else local.sessionFiles.delete(assetId)
    local.notices = this.notices(bytes.byteLength, kept.file)
    for (const key of new Set([
      assetId,
      pdfDrawingAssetId(local.document.source),
      pdfDrawingKey(local.document),
    ])) {
      this.readerPool.close(poolKey(id, key))
      local.readers.delete(key)
    }
    if (this.locals.get(id) === local) this.emit()
  }

  private add(
    document: PdfDocument,
    baseRevisionId: string | null,
    file: PdfFileAvailability,
    sessionBytes: Uint8Array | null,
    reader: Promise<PdfReaderHandle> | null,
  ): LocalPdf {
    const local: LocalPdf = {
      document,
      history: this.historyOf(document),
      baseRevisionId,
      paused: false,
      savedAt: baseRevisionId === document.revisionId ? (document.modifiedAt ?? null) : null,
      status: this.repository.writable
        ? { state: document.revisionId === baseRevisionId ? 'saved' : 'saving' }
        : { state: 'failed', message: UNAVAILABLE_MESSAGE },
      file,
      sessionFiles: new Map(sessionBytes ? [[document.source.assetId, sessionBytes]] : []),
      notices: this.notices(document.source.byteLength, file),
      timer: null,
      readers: new Map(reader ? [[document.source.assetId, reader]] : []),
    }
    if (reader) {
      this.readerPool.add(
        poolKey(document.documentId, document.source.assetId),
        document.documentId,
        reader,
      )
    }
    local.document = local.history.currentDocument
    this.locals.set(document.documentId, local)
    this.options.presence?.claim('pdf', document.documentId)
    this.emit()
    return local
  }

  /**
   * A PDF just created with the default template for new PDFs applied (not an undo step: the PDF
   * starts from it), its Tool Chest sets handed to the chest. The document as it was when there is
   * no default or the template cannot be applied.
   */
  private withNewPdfTemplate(document: PdfDocument): PdfDocument {
    let template: PdfTemplateDocument | null = null
    try {
      template = this.options.templateForNewPdfs?.() ?? null
    } catch {
      return document
    }
    if (!template) return document
    const applied = applyTemplateToNewPdf(document, template)
    if (!applied) return document
    try {
      if (template.sections.toolSets?.length) this.options.addTemplateToolSets?.(template)
    } catch {
      /* the chest is per browser: the PDF keeps its sections */
    }
    // A new document: its first revision, as created.
    return { ...applied.document, revisionId: document.revisionId, parentRevisionId: null }
  }

  /**
   * The document of a library PDF for Import conditions…, read without opening it: the open copy
   * when this tab has it, else the stored one, upgraded.
   */
  async readLibraryDocument(id: string): Promise<{ document: PdfDocument } | { refusal: string }> {
    const local = this.locals.get(id)
    if (local) return { document: local.document }
    try {
      const read = readPdfDocument(await this.repository.readPdf(id))
      return read.status === 'refused' ? { refusal: read.errors[0] } : { document: read.document }
    } catch (error) {
      return { refusal: errorMessage(error, 'PDF is not available.') }
    }
  }

  /** The document of an `.auxx` backup of a PDF for Import conditions…, not opened. */
  async readAuxxDocument(
    bytes: Uint8Array,
  ): Promise<{ document: PdfDocument } | { refusal: string }> {
    try {
      const content = await readPdfAuxx(bytes, PDF_AUXX_READER)
      if (content.kind === 'design')
        return { refusal: 'This .auxx file holds a design, not a PDF.' }
      const read = readPdfDocument(content.json)
      return read.status === 'refused' ? { refusal: read.errors[0] } : { document: read.document }
    } catch (error) {
      return { refusal: errorMessage(error, 'This .auxx file could not be read.') }
    }
  }

  /**
   * Opens a stored PDF document by its library id (the route `/pdf/$id`, the library).
   * `background`: opened for a set-wide command without a tab, so it does not become the last open
   * document.
   */
  async open(id: string, options: { background?: boolean } = {}): Promise<PdfOpenResult> {
    if (this.locals.has(id)) {
      const local = this.locals.get(id)!
      return { status: 'opened', documentId: id, reused: true, notices: local.notices }
    }
    // Marked open first, then taken over from a runner that has it (an open window wins).
    let claimed = false
    if (this.options.takeOver) {
      claimed = true
      this.options.presence?.claim('pdf', id)
      await this.options.takeOver('pdf', id).catch(() => {})
      if (this.locals.has(id)) {
        const local = this.locals.get(id)!
        return { status: 'opened', documentId: id, reused: true, notices: local.notices }
      }
    }
    const unclaim = () => {
      if (claimed && !this.locals.has(id)) this.options.presence?.release('pdf', id)
    }
    // A received volume whose library import is still owed: waited for, or started.
    await sourceImportOf(id)
    let stored: unknown
    try {
      stored = await this.repository.readPdf(id)
    } catch (error) {
      unclaim()
      return { status: 'refused', message: errorMessage(error, 'PDF is not available.') }
    }
    const read = readPdfDocument(stored)
    if (read.status === 'refused') {
      unclaim()
      return { status: 'refused', message: read.errors[0] }
    }
    // The last open document, kept per browser where the platform can: opening a Set's member does
    // not write the library.
    if (!options.background) await this.repository.markLastOpen('pdf', id).catch(() => {})
    const document = read.document
    const has = await this.options.assets.has(document.source.assetId).catch(() => false)
    // Asked before this tab marks it open (`add`): another tab has it open.
    const elsewhere =
      !options.background && !!(await this.options.presence?.openElsewhere('pdf', id))
    if (this.locals.has(id)) {
      const local = this.locals.get(id)!
      return { status: 'opened', documentId: id, reused: true, notices: local.notices }
    }
    // An upgraded document is written in the current schema with its next change.
    const local = this.add(
      document,
      read.document.revisionId,
      has ? 'persistent' : 'missing',
      null,
      null,
    )
    if (elsewhere)
      local.notices = [
        ...local.notices,
        { kind: 'open-elsewhere', message: PDF_OPEN_ELSEWHERE_MESSAGE },
      ]
    return { status: 'opened', documentId: id, reused: false, notices: local.notices }
  }

  /**
   * Imports a picked or dropped file: a `.pdf` as `openFile`, an `.auxx` of kind PDF as a new
   * document with its file (the backup's markups and file together). An `.auxx` of a design is
   * handed back (`design-backup`) for the design app.
   */
  async importFile(
    fileName: string,
    bytes: Uint8Array,
    create: PdfCreateOptions = {},
  ): Promise<PdfOpenResult> {
    const kind = pdfFileKind(fileName, bytes)
    if (kind === 'pdf') return this.openFile(fileName, bytes, create)
    if (kind === 'unknown')
      return { status: 'refused', message: 'Choose a PDF or an .auxx backup of a PDF document.' }
    const usage = startPdfUsage('auxx', bytes.byteLength)
    let content: Awaited<ReturnType<typeof readPdfAuxx>>
    try {
      content = await readPdfAuxx(bytes, PDF_AUXX_READER)
    } catch (error) {
      const message = errorMessage(error, 'This .auxx file could not be read.')
      // A template's file opens in no viewer: the app adds it to the library's templates.
      if (message === AUXX_HOLDS_TEMPLATE) return { status: 'template', message }
      usage.failed()
      return { status: 'refused', message }
    }
    if (content.kind === 'design') return { status: 'design-backup', message: AUXX_HOLDS_DESIGN }
    const read = readPdfDocument(content.json)
    if (read.status === 'refused') {
      usage.failed()
      return { status: 'refused', message: read.errors[0] }
    }
    // An independent copy, as a design import: a new identity, the same pages and records.
    const document: PdfDocument = {
      ...read.document,
      documentId: newPdfId(),
      revisionId: newPdfId(),
      parentRevisionId: null,
    }
    delete document.modifiedAt
    const source = content.assets.find((asset) => asset.id === document.source.assetId)
    // The markups' files (stamps, images) go to the store, or stay with this tab.
    for (const asset of content.assets)
      if (asset !== source) await this.putAsset(asset.bytes, asset.mime)
    let kept: { file: PdfFileAvailability; sessionBytes: Uint8Array | null }
    if (source) kept = await this.keepFile(source.bytes)
    else {
      const has = await this.options.assets.has(document.source.assetId).catch(() => false)
      kept = { file: has ? 'persistent' : 'missing', sessionBytes: null }
    }
    const local = this.add(document, null, kept.file, kept.sessionBytes, null)
    await this.writeNow(document.documentId, local)
    usage.done(document.pages.length)
    return {
      status: 'opened',
      documentId: document.documentId,
      reused: false,
      notices: local.notices,
    }
  }

  private cancelTimer(local: LocalPdf): void {
    if (local.timer !== null) clearTimeout(local.timer)
    local.timer = null
  }
  private schedule(id: string, local: LocalPdf): void {
    this.cancelTimer(local)
    if (local.paused || this.disposed) return
    local.status = { state: 'saving' }
    local.timer = setTimeout(() => {
      local.timer = null
      void this.flush(id)
    }, this.options.delayMs ?? AUTOSAVE_DELAY_MS)
  }

  /** A history of `document`, view only while its document is (`setViewOnly`). */
  private historyOf(document: PdfDocument): PdfHistory {
    const history = new PdfHistory(document)
    history.setViewOnly(this.viewOnly(document.documentId))
    const reviewer = this.reviewer(document.documentId)
    if (reviewer)
      history.setEditGate((before, after) => pdfReviewerRefusal(before, after, reviewer))
    return history
  }
  /** Why document `id` takes a reviewer's edits only (`setReviewer`), or null. */
  reviewer(id: string): string | null {
    return this.reviewerReasons.get(id) ?? null
  }
  /**
   * Opens document `id` for a cloud project's Reviewer with `reason`, or for every edit again with
   * null: its history takes markups, comments and statuses only and refuses the rest with `reason`
   * (`pdfReviewerRefusal`, the history's edit gate; also for a document opened later under this
   * id). Saving goes on.
   */
  setReviewer(id: string, reason: string | null): void {
    if (this.reviewer(id) === (reason || null)) return
    if (reason) this.reviewerReasons.set(id, reason)
    else this.reviewerReasons.delete(id)
    this.locals
      .get(id)
      ?.history.setEditGate(
        reason ? (before, after) => pdfReviewerRefusal(before, after, reason) : null,
      )
    this.emit()
  }
  /** Why document `id` is view only, or null when it takes edits. */
  viewOnly(id: string): string | null {
    return this.viewOnlyReasons.get(id) ?? null
  }
  /**
   * Opens document `id` view only with `reason`, or editable again with null (a viewer's cloud
   * document). Its history refuses every command with `reason` (the one gate,
   * `DocumentHistory.setViewOnly`; also for a document opened later under this id), and saving
   * pauses with `reason`. Back to editable, a pause that was the view-only one lifts.
   */
  setViewOnly(id: string, reason: string | null): void {
    const previous = this.viewOnly(id)
    if (previous === (reason || null)) return
    if (reason) this.viewOnlyReasons.set(id, reason)
    else this.viewOnlyReasons.delete(id)
    const local = this.locals.get(id)
    local?.history.setViewOnly(reason || null)
    if (reason) {
      this.pause(id, reason)
      this.emit()
      return
    }
    if (local?.paused && previous !== null && local.pauseMessage === previous) {
      local.paused = false
      delete local.pauseMessage
      local.status = {
        state: local.document.revisionId === local.baseRevisionId ? 'saved' : 'saving',
      }
      if (local.status.state === 'saving') this.schedule(id, local)
    }
    this.emit()
  }

  /** Takes the history's current document as the open one and autosaves it. */
  private take(id: string, local: LocalPdf): void {
    local.document = local.history.currentDocument
    // Undo and redo of added pages change the source: the file is where that source is kept.
    if (local.sessionFiles.has(local.document.source.assetId)) local.file = 'session'
    else if (local.file === 'session') local.file = 'persistent'
    // An edit here is Keep editing here: the app bar's Open in another tab gives way to the save
    // status (the open-elsewhere notice is the status's menu, no banner).
    local.notices = local.notices.filter((notice) => notice.kind !== 'open-elsewhere')
    this.schedule(id, local)
    this.emit()
  }

  /**
   * One atomic command on the open document: committed as one undo step and autosaved.
   * `options.mergeTag`: a run of small edits undone as one step (the arrow-key nudge).
   */
  run(id: string, mutate: HistoryMutation<PdfDocument>, options?: CommitOptions): PdfCommandResult {
    const local = this.locals.get(id)
    if (!local) return { status: 'rejected', errors: ['This PDF is not open.'] }
    if (this.importing.has(id)) return { status: 'rejected', errors: [PDF_IMPORTING_MESSAGE] }
    const result = runPdfCommand(local.history, mutate, options)
    if (result.status === 'committed') this.take(id, local)
    return result
  }
  /**
   * A change that is not the user's edit (the project's takeoff setup put into a member PDF):
   * `mutate` on a copy, `settle` its follow-up, the result validated and taken as a new revision
   * without an undo step (the undo steps kept, as live editing's remote edits) and autosaved.
   * Resolves to the errors when the result is invalid (nothing changes), else null.
   */
  applyExternal(
    id: string,
    mutate: (candidate: PdfDocument, base: PdfDocument) => void,
    settle?: (base: PdfDocument, candidate: PdfDocument) => void,
  ): string[] | null {
    const local = this.locals.get(id)
    if (!local) return ['This PDF is not open.']
    if (this.importing.has(id)) return [PDF_IMPORTING_MESSAGE]
    const base = local.history.document
    const candidate = clonePdfDocument(base)
    mutate(candidate, base)
    settle?.(base, candidate)
    const errors = validatePdfDocument(candidate)
    if (errors.length) return errors
    if (local.history.applyExternal(candidate) !== base) this.take(id, local)
    return null
  }
  /**
   * Live editing (`src/pdf/live/pdf-live.ts`): the room changed the history's document (other
   * people's edits, this tab's replayed on them) without an edit here. Shown and saved as the open
   * document, with no undo step of its own.
   */
  showLive(id: string): void {
    const local = this.locals.get(id)
    if (!local || local.document === local.history.currentDocument) return
    this.take(id, local)
  }
  undo(id: string): boolean {
    const local = this.locals.get(id)
    if (this.importing.has(id) || !local?.history.undo()) return false
    this.take(id, local)
    return true
  }
  redo(id: string): boolean {
    const local = this.locals.get(id)
    if (this.importing.has(id) || !local?.history.redo()) return false
    this.take(id, local)
    return true
  }
  /**
   * Edit sessions: the commands from here until `acceptEditSession` become one undo step, and
   * `cancelEditSession` undoes them all. Undo inside stops at the start. False when the document is
   * not open or a session is already open.
   */
  beginEditSession(id: string): boolean {
    const local = this.locals.get(id)
    if (!local || local.history.sessionOpen) return false
    local.history.beginSession()
    this.emit()
    return true
  }
  editSessionOpen(id: string): boolean {
    return !!this.locals.get(id)?.history.sessionOpen
  }
  /** Squashes the open edit session's commands into one undo step. */
  acceptEditSession(id: string): void {
    const local = this.locals.get(id)
    if (!local?.history.sessionOpen) return
    local.history.acceptSession()
    this.emit()
  }
  /** Undoes everything the open edit session did; the result is saved like any change. */
  cancelEditSession(id: string): void {
    const local = this.locals.get(id)
    if (!local?.history.sessionOpen) return
    if (local.history.cancelSession()) this.take(id, local)
    else this.emit()
  }
  /**
   * Renames the document, also while its import at open runs: the import changes no name, and a name
   * refused then left the old one in a PDF exported right after. The import keeps the new name
   * (`replaceImported`).
   */
  rename(id: string, name: string): PdfCommandResult {
    const local = this.locals.get(id)
    const importOf = this.importing.get(id)
    if (!local || !importOf) return this.run(id, renamePdfMutation(name))
    const applies = local.document === importOf
    const result = runPdfCommand(local.history, renamePdfMutation(name))
    if (result.status === 'committed') {
      this.take(id, local)
      if (applies) this.importing.set(id, local.document)
    }
    return result
  }

  /**
   * Adds pages (Insert pages, paste and duplicate of pages): `additions` are appended to a copy of
   * the source file, which becomes the document's source (`session/page-files`), and the new pages
   * are placed at `index` of the page order in one undoable step with the `markups` built for
   * their ids. `labels` holds per addition the label to keep (a copy's) or null for the next
   * number. The new file is stored like an opened one (or kept for this tab) and its reader opened.
   */
  async addPages(
    id: string,
    request: {
      additions: readonly PdfPageAddition[]
      labels: readonly (string | null)[]
      index: number
      /** The undo step's name (an agent's "Agent: Insert pages"); absent: the default. */
      label?: string
      markups?: (pageIds: readonly string[]) => PdfMarkup[]
      /** Page scales and scale regions for the new pages. */
      calibrations?: (pageIds: readonly string[]) => PdfCalibration[]
      /** Guide lines for the new pages (page paste and duplicate, RG9). */
      guideLines?: (pageIds: readonly string[]) => PdfGuideLine[]
      /** The types the measurements among `markups` use, copied from their document. */
      measurementTypes?: PdfMeasurementType[]
      /** The markup types the plain markups among `markups` follow. */
      markupTypes?: PdfMarkupType[]
      /**
       * The fields the new pages' zones and objects hold (page paste and duplicate), added to the
       * document's list by `insertPagesMutation` (stream K).
       */
      fields?: PdfField[]
      /**
       * The step that places the new pages instead of inserting them at `index` (slip sheets,
       * `slipSheet`): given the new source and the new pages, in the order of `additions`.
       */
      command?: (added: {
        previousAssetId: string
        source: PdfSource
        pages: PdfPage[]
      }) => HistoryMutation<PdfDocument>
    },
  ): Promise<PdfCommandResult & { pageIds?: string[] }> {
    const refused = (message: string) => ({ status: 'rejected' as const, errors: [message] })
    const local = this.locals.get(id)
    if (!local) return refused('This PDF is not open.')
    if (this.importing.has(id)) return refused(PDF_IMPORTING_MESSAGE)
    const viewOnly = this.viewOnly(id)
    if (viewOnly) return refused(viewOnly)
    const before = local.document.source
    const bytes = await this.fileBytes(id)
    if (!bytes) return refused(PDF_MISSING_FILE_MESSAGE)
    let appended: Awaited<ReturnType<typeof appendSourcePages>>
    let assetId: string
    let reader: PdfReaderHandle
    let pages: PdfPage[]
    // The drawing copy of the new source: appending keeps the imported annotations' object numbers,
    // so the copy is written again from the new file; absent when that fails.
    let drawing: { id: string; bytes: Uint8Array } | null = null
    try {
      appended = await appendSourcePages(bytes, request.additions)
      assetId = await sha256Hex(appended.bytes)
      if (before.drawingAssetId) {
        const copy = await writeDrawingCopy(
          appended.bytes,
          importedAnnotationRefs(local.document.records.markups),
        ).catch(() => null)
        if (copy) drawing = { id: await sha256Hex(copy), bytes: copy }
      }
      const drawnId = drawing?.id ?? assetId
      reader = await this.openReader(drawing?.bytes ?? appended.bytes, {
        owned: false,
        fileKey: drawnId,
        file: () => this.drawingFile(drawnId),
      })
    } catch (error) {
      return refused(errorMessage(error, 'The pages could not be added.'))
    }
    try {
      pages = createPdfPages((await pageSources(reader)).slice(appended.first))
    } catch (error) {
      reader.close()
      return refused(errorMessage(error, 'The pages could not be added.'))
    }
    if (this.locals.get(id) !== local || local.document.source.assetId !== before.assetId) {
      reader.close()
      return refused(PAGE_REFUSALS.stale)
    }
    const labels = newPageLabels(local.document.pages, request.labels)
    pages.forEach((page, index) => {
      page.label = labels[index] ?? page.label
    })
    const kept = await this.keepFile(appended.bytes)
    if (kept.sessionBytes) local.sessionFiles.set(assetId, kept.sessionBytes)
    if (drawing) {
      const keptDrawing = await this.keepFile(drawing.bytes)
      if (keptDrawing.sessionBytes) local.sessionFiles.set(drawing.id, keptDrawing.sessionBytes)
    }
    const readerKey = drawing?.id ?? assetId
    const { drawingAssetId: _previousDrawing, ...sourceWithoutDrawing } = before
    const pageIds = pages.map((page) => page.id)
    const opened = Promise.resolve(reader)
    this.keepReader(id, local, readerKey, opened)
    const source: PdfSource = {
      ...sourceWithoutDrawing,
      assetId,
      byteLength: appended.bytes.byteLength,
      pageCount: appended.pageCount,
      ...(drawing ? { drawingAssetId: drawing.id } : {}),
    }
    const result = this.run(
      id,
      request.command
        ? request.command({ previousAssetId: before.assetId, source, pages })
        : insertPagesMutation({
            previousAssetId: before.assetId,
            source,
            index: request.index,
            pages,
            markups: request.markups?.(pageIds),
            calibrations: request.calibrations?.(pageIds),
            guideLines: request.guideLines?.(pageIds),
            measurementTypes: request.measurementTypes,
            ...(request.markupTypes?.length ? { markupTypes: request.markupTypes } : {}),
            ...(request.fields?.length ? { fields: request.fields } : {}),
          }),
      request.label ? { label: request.label } : undefined,
    )
    if (result.status !== 'committed') {
      local.readers.delete(readerKey)
      local.sessionFiles.delete(assetId)
      if (drawing) local.sessionFiles.delete(drawing.id)
      this.readerPool.close(poolKey(id, readerKey))
      return result
    }
    return { ...result, pageIds }
  }

  /**
   * Slip sheets for one open PDF (one member of a set): the new revision's pages of `files` are
   * appended to its source as Insert pages does, then `slipSheetMutation` replaces and adds them in
   * one undoable step. `plan` is the member's part of the review (`slipSheetMemberPlans`).
   */
  slipSheet(
    id: string,
    request: {
      files: ReadonlyMap<string, Uint8Array>
      plan: Pick<SlipSheetMemberPlan, 'replacements' | 'additions'>
      carryMarkups: boolean
      /** The issue the new pages came with; absent: none named. */
      issue?: PdfPageIssue
    },
  ): Promise<PdfCommandResult & { pageIds?: string[] }> {
    const { replacements, additions } = request.plan
    const rows = [...replacements, ...additions]
    if (rows.some((row) => !request.files.has(row.fileId)))
      return Promise.resolve({ status: 'rejected', errors: ['A new revision PDF is missing.'] })
    return this.addPages(id, {
      additions: rows.map((row) => ({
        kind: 'copy' as const,
        from: request.files.get(row.fileId) as Uint8Array,
        sourceIndex: row.pageIndex,
      })),
      labels: [...replacements.map(() => null), ...additions.map((row) => row.label)],
      index: 0,
      command: ({ previousAssetId, source, pages }) =>
        slipSheetMutation({
          previousAssetId,
          source,
          pages,
          replacements: replacements.map((row, i) => ({
            oldPageId: row.oldPageId,
            newPageId: pages[i].id,
          })),
          additions: additions.map((row, i) => ({
            newPageId: pages[replacements.length + i].id,
            afterPageId: row.afterPageId,
          })),
          carryMarkups: request.carryMarkups,
          ...(request.issue && { issue: request.issue }),
        }),
    })
  }

  /** The page labels of a PDF's bytes (null where the file gives none), for the slip sheet review. */
  async readPageLabels(bytes: Uint8Array): Promise<(string | null)[]> {
    const reader = await this.openReader(bytes)
    try {
      return (await reader.pages()).map((page) => page.label ?? null)
    } finally {
      reader.close()
    }
  }

  /**
   * A reader of PDF bytes that no document owns (the Import takeoff dialog's added PDFs, their
   * pages and previews; a project's sheet files, `PS-7` wiring, with `context` so their drawing
   * pool lease uses the sheet file's key); the caller closes it.
   */
  openBytesReader(bytes: Uint8Array, context?: PdfReaderOpenContext): Promise<PdfReaderHandle> {
    return context ? this.openReader(bytes, context) : this.openReader(bytes)
  }

  /**
   * A document built elsewhere, with its file (a takeoff import's): its file kept as `openFile`
   * keeps one, the document saved to the library as a new document, and left open (in no tab)
   * unless `close`. The document must be valid and name `bytes` as its source.
   */
  async addBuiltDocument(
    document: PdfDocument,
    bytes: Uint8Array,
    options: { close?: boolean } = {},
  ): Promise<{ status: 'saved'; documentId: string } | { status: 'refused'; message: string }> {
    if (this.disposed) return { status: 'refused', message: 'The PDF app was closed.' }
    if (this.locals.has(document.documentId))
      return { status: 'refused', message: 'This document is open already.' }
    const kept = await this.keepFile(bytes)
    const local = this.add(document, null, kept.file, kept.sessionBytes, null)
    // Saved once is enough: an edit the app makes as the document arrives (its revision moving on
    // while the first write runs) saves with the next write, or with `close`.
    await this.writeNow(document.documentId, local)
    if (local.baseRevisionId === null) {
      const message = this.status(document.documentId).message ?? 'The PDF could not be saved.'
      return { status: 'refused', message }
    }
    if (options.close) await this.close(document.documentId)
    return { status: 'saved', documentId: document.documentId }
  }

  /** Whether the import at open of `id` runs now (its commands wait, `PDF_IMPORTING_MESSAGE`). */
  isImporting(id: string): boolean {
    return this.importing.has(id)
  }

  /**
   * The import at open: a document not imported yet (no `importedAt`, as every PDF opened before
   * PDF-4) has the annotations of its file read (in a worker by default) and made markups. The
   * assets the import cut and the drawing copy (B9, `source.drawingAssetId`) are stored first, then
   * the document's records are replaced and saved at once: the import is the document's starting
   * state, not an undo step (the history starts after it). Commands on the document are refused
   * while it runs. A document imported before PDF-5 (no `linksImportedAt`) imports its `/Link`
   * annotations alone, once, the same way (L4); a `/GoToR` is matched to a library document by file
   * name.
   */
  async importAnnotations(
    id: string,
    options: { onProgress?: (done: number, total: number) => void } = {},
  ): Promise<PdfImportAtOpenResult> {
    const local = this.locals.get(id)
    if (!local || this.disposed) return { status: 'skipped', reason: 'not-open' }
    if (local.document.importedAt && local.document.linksImportedAt)
      return { status: 'skipped', reason: 'done' }
    // Imported before PDF-5: the links alone, once (L4).
    const linksOnly = !!local.document.importedAt
    if (this.importing.has(id)) return { status: 'skipped', reason: 'running' }
    const bytes = await this.fileBytes(id)
    if (!bytes) return { status: 'skipped', reason: 'missing-file' }
    if (this.importing.has(id)) return { status: 'skipped', reason: 'running' }
    const before = local.document
    this.importing.set(id, before)
    this.emit()
    const current = () =>
      !this.disposed && this.locals.get(id) === local && local.document === this.importing.get(id)
    try {
      const read = this.options.readAnnotations ?? defaultAnnotationReader
      let raw: PdfRawAnnotationFile
      try {
        raw = await read(bytes.slice(), options.onProgress)
      } catch (error) {
        const message = errorMessage(error, 'The markups of this PDF could not be read.')
        // A file pdf-lib cannot read at all would fail at every open: it is marked imported.
        if (message === PDF_ANNOTATIONS_UNREADABLE_REASON && current()) {
          const at = this.now().toISOString()
          await this.replaceImported(id, local, {
            ...before,
            importedAt: before.importedAt ?? at,
            linksImportedAt: at,
          })
        }
        return { status: 'failed', message }
      }
      const candidates = await linkDocumentCandidates(this.repository)
      if (!current()) return { status: 'skipped', reason: 'stale' }
      const outcome = await importPdfAnnotations(before, bytes, raw, {
        now: this.now(),
        linksOnly,
        resolveDocument: (query) => matchLinkDocument(query, candidates),
      })
      if (linksOnly) {
        // No asset and no new drawing copy: links draw nothing of their own.
        await this.replaceImported(id, local, outcome.document)
        return {
          status: 'imported',
          summary: outcome.summary,
          drawingAssetId: before.source.drawingAssetId ?? null,
          linksOnly: true,
        }
      }
      const drawnBefore = pdfDrawingKey(before)
      for (const asset of outcome.assets) await this.putAsset(asset.bytes, asset.mediaType)
      let drawingAssetId: string | null = null
      if (outcome.document.records.markups.some((markup) => markup.imported))
        drawingAssetId = await storeDrawingCopy({
          bytes,
          markups: outcome.document.records.markups,
          keep: (copy) => this.putAsset(copy, PDF_MIME),
        }).catch(() => null)
      if (!current()) return { status: 'skipped', reason: 'stale' }
      await this.replaceImported(id, local, {
        ...outcome.document,
        source: {
          ...outcome.document.source,
          ...(drawingAssetId ? { drawingAssetId } : {}),
        },
      })
      this.retireReader(id, local, drawnBefore)
      return { status: 'imported', summary: outcome.summary, drawingAssetId }
    } catch (error) {
      return {
        status: 'failed',
        message: errorMessage(error, 'The markups of this PDF could not be imported.'),
      }
    } finally {
      this.importing.delete(id)
      this.emit()
    }
  }

  /** The exported file name of every stored PDF document by id (`linkTargetFileNames`). */
  linkTargetFileNames(): Promise<Map<string, string>> {
    return linkTargetFileNames(this.repository, (id) => this.locals.get(id)?.document)
  }

  /**
   * The import's document as a new revision with a fresh history (not an undo step), saved now. A
   * rename made while the import ran is applied again on it, as the history's first undo step.
   */
  private async replaceImported(id: string, local: LocalPdf, document: PdfDocument): Promise<void> {
    const { name } = local.document
    local.history = this.historyOf({
      ...document,
      revisionId: newPdfId(),
      parentRevisionId: local.document.revisionId,
    })
    if (name !== document.name) runPdfCommand(local.history, renamePdfMutation(name))
    local.document = local.history.currentDocument
    this.emit()
    await this.writeNow(id, local)
  }

  /** Saves now what is unsaved; true when every given document is saved. */
  async flush(id?: string): Promise<boolean> {
    const ids = id === undefined ? this.openIds : [id]
    let saved = true
    for (const each of ids) {
      const local = this.locals.get(each)
      if (local && !(await this.writeNow(each, local))) saved = false
    }
    return saved
  }

  private async writeNow(id: string, local: LocalPdf): Promise<boolean> {
    this.cancelTimer(local)
    // A view-only document has nothing of this tab's to save: leaving it is safe.
    if (this.viewOnly(id) && local.document.revisionId === local.baseRevisionId) return true
    let success = true
    const write = async () => {
      if (this.disposed || this.locals.get(id) !== local || local.paused) {
        success = false
        return
      }
      if (local.document.revisionId === local.baseRevisionId) return
      const snapshot = local.document
      try {
        const savedAt = await this.store(
          id,
          snapshot,
          local.baseRevisionId,
          () => !this.disposed && this.locals.get(id) === local && !local.paused,
        )
        if (this.disposed || this.locals.get(id) !== local || local.paused) {
          success = false
          return
        }
        local.baseRevisionId = snapshot.revisionId
        local.savedAt = savedAt
        local.status = {
          state: local.document.revisionId === snapshot.revisionId ? 'saved' : 'saving',
        }
        this.emit()
      } catch (error) {
        success = false
        if (error instanceof PersistenceError && error.code === 'cancelled') return
        if (error instanceof PersistenceError && error.code === 'quota') {
          local.status = { state: 'session', message: PDF_DOCUMENT_SESSION_ONLY_MESSAGE }
          this.emit()
          return
        }
        const conflict = error instanceof PersistenceError && error.code === 'conflict'
        if (conflict) {
          local.paused = true
          delete local.pauseMessage
          // What paused it, read once now (the confirmation of Keep mine names its time).
          local.other = await this.otherRevision(id)
        }
        local.status = {
          state: conflict ? 'conflict' : 'failed',
          message: errorMessage(error, 'Could not save. Download a backup of your work.'),
        }
        this.emit()
      }
    }
    await this.inTurn(write)
    return (
      success &&
      !this.disposed &&
      this.locals.get(id) === local &&
      !local.paused &&
      local.document.revisionId === local.baseRevisionId
    )
  }

  /** Runs `task` in turn with this tab's saves and checks (one at a time, in order). */
  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writes.then(task, task)
    this.writes = run.then(
      () => {},
      () => {},
    )
    return run
  }

  /**
   * Writes `snapshot` over stored revision `baseRevisionId` (the writer lock re-checks it: another
   * tab's newer revision is a `conflict`); returns the `modifiedAt` written. Saved as serialized:
   * validated, markup points on the 0.01 mm grid (brief decision 2).
   */
  private async store(
    id: string,
    snapshot: PdfDocument,
    baseRevisionId: string | null,
    shouldWrite: () => boolean,
  ): Promise<string> {
    const savedAt = this.now().toISOString()
    let saved: unknown
    try {
      saved = JSON.parse(serializePdfDocument({ ...snapshot, modifiedAt: savedAt }))
    } catch (error) {
      throw new PersistenceError('invalid', errorMessage(error, 'Invalid PDF document.'))
    }
    await this.repository.savePdf(
      saved,
      baseRevisionId,
      this.activeId === null || this.activeId === id,
      shouldWrite,
      pdfDocumentAssetIds(snapshot),
    )
    return savedAt
  }

  /** The stored revision of `id` as the library has it now (`removed`: in Trash or gone). */
  private async otherRevision(id: string): Promise<OtherTabRevision> {
    try {
      const entry = (await this.repository.readLibrary()).documents[id]
      return otherOf(entry)
    } catch {
      return { revisionId: null, savedAt: null, removed: false }
    }
  }

  /**
   * Another tab wrote the library (`storage` event): an open document whose stored revision is no
   * longer the one this tab saved pauses its saving with a conflict.
   */
  storageChanged(): Promise<void> {
    // In turn with this tab's saves, so a save in flight is never taken for another tab's.
    return this.inTurn(() => this.checkStorage())
  }
  private async checkStorage(): Promise<void> {
    if (this.disposed) return
    let documents: Awaited<ReturnType<LibraryStore['readLibrary']>>['documents']
    try {
      documents = (await this.repository.readLibrary()).documents
    } catch (error) {
      for (const local of this.locals.values()) {
        this.cancelTimer(local)
        local.status = { state: 'failed', message: errorMessage(error, UNAVAILABLE_MESSAGE) }
      }
      this.emit()
      return
    }
    for (const [id, local] of this.locals) {
      const entry = documents[id]
      const revision = entry?.kind === 'pdf' ? entry.document.revisionId : null
      if (local.baseRevisionId !== null && (entry?.trashed || revision !== local.baseRevisionId)) {
        local.paused = true
        delete local.pauseMessage
        local.other = otherOf(entry)
        this.cancelTimer(local)
        local.status = { state: 'conflict', message: PDF_OTHER_TAB_CHANGED_MESSAGE }
      }
    }
    this.emit()
  }

  /**
   * Stops saving `id` with `message`, exactly as another tab's save does (Reload saved version or
   * Download local version): the cloud sync step's conflict, a viewer's read-only copy or a removed
   * membership. Nothing is saved until `reload`.
   */
  pause(id: string, message: string): void {
    const local = this.locals.get(id)
    if (!local || this.disposed) return
    local.paused = true
    local.pauseMessage = message
    this.cancelTimer(local)
    local.status = { state: 'conflict', message }
    this.emit()
  }

  /** Discards this tab's unsaved changes of `id` and reads the stored document again. */
  async reload(id: string): Promise<boolean> {
    const local = this.locals.get(id)
    if (!local) return false
    let stored: unknown
    try {
      stored = await this.repository.readPdf(id)
    } catch (error) {
      local.status = {
        state: 'conflict',
        message: errorMessage(error, PDF_OTHER_TAB_REMOVED_MESSAGE),
      }
      this.emit()
      return false
    }
    const read = readPdfDocument(stored)
    if (read.status === 'refused') {
      local.status = { state: 'failed', message: read.errors[0] }
      this.emit()
      return false
    }
    this.cancelTimer(local)
    local.history = this.historyOf(read.document)
    local.document = local.history.currentDocument
    local.baseRevisionId = read.document.revisionId
    local.savedAt = read.document.modifiedAt ?? null
    local.paused = false
    delete local.pauseMessage
    delete local.other
    local.status = { state: 'saved' }
    this.emit()
    return true
  }

  // ── Two tabs on one PDF ─────────────────────────────────────────

  /**
   * Whether `id` is paused by another tab's save (not by the cloud, a viewer's copy or this tab's
   * read-only choice): Keep mine is offered then.
   */
  pausedByOtherTab(id: string): boolean {
    const local = this.locals.get(id)
    return !!local?.paused && local.pauseMessage === undefined && !this.viewOnly(id)
  }
  /** Whether `id` holds changes of this tab that are not stored (in memory only). */
  hasUnsavedChanges(id: string): boolean {
    const local = this.locals.get(id)
    return !!local && local.document.revisionId !== local.baseRevisionId
  }
  /** The other tab's revision that paused `id`, as last read, or null. */
  otherTab(id: string): OtherTabRevision | null {
    return this.locals.get(id)?.other ?? null
  }
  /**
   * Reads the other tab's revision now (in turn with this tab's saves), for the confirmation of
   * Keep mine: its id, when it was saved, or that the PDF left the library.
   */
  refreshOtherTab(id: string): Promise<OtherTabRevision | null> {
    return this.inTurn(async () => {
      const local = this.locals.get(id)
      if (!local) return null
      local.other = await this.otherRevision(id)
      this.emit()
      return local.other
    })
  }

  /**
   * Keep mine: this tab's version of paused `id` becomes the newest stored revision, on top of
   * revision `otherRevisionId` of the other tab (the one the person confirmed). Under the writer
   * lock the stored revision must still be that one, else nothing is written and the refusal
   * names the newer one (confirm again). The other tab's next check finds a revision that is not
   * its own and pauses in turn. Saving here resumes. Refused when the PDF left the library (Save
   * mine as a copy keeps the work then).
   */
  keepMine(id: string, otherRevisionId: string): Promise<PdfKeepMineResult> {
    return this.inTurn(async (): Promise<PdfKeepMineResult> => {
      const local = this.locals.get(id)
      if (!local || this.disposed) return { status: 'refused', message: 'This PDF is not open.' }
      if (!this.pausedByOtherTab(id))
        return { status: 'refused', message: 'This PDF is not paused by another tab.' }
      const other = await this.otherRevision(id)
      local.other = other
      if (other.removed || other.revisionId === null) {
        this.emit()
        return { status: 'refused', message: PDF_OTHER_TAB_REMOVED_MESSAGE, other }
      }
      if (other.revisionId !== otherRevisionId) {
        this.emit()
        return {
          status: 'refused',
          message: 'The other tab saved this PDF again. Check its time and choose again.',
          other,
        }
      }
      // A revision never stored before: this tab's own unsaved one, or a fresh one of the same
      // content when this tab has nothing unsaved (its history starts there; undo steps go).
      if (local.document.revisionId === local.baseRevisionId)
        local.history = this.historyOf({
          ...local.document,
          revisionId: newPdfId(),
          parentRevisionId: other.revisionId,
        })
      local.document = local.history.currentDocument
      const snapshot: PdfDocument = { ...local.document, parentRevisionId: other.revisionId }
      try {
        const savedAt = await this.store(
          id,
          snapshot,
          other.revisionId,
          () => !this.disposed && this.locals.get(id) === local,
        )
        if (this.disposed || this.locals.get(id) !== local)
          return { status: 'refused', message: 'This PDF is not open.' }
        local.baseRevisionId = snapshot.revisionId
        local.savedAt = savedAt
        local.paused = false
        delete local.other
        local.status = {
          state: local.document.revisionId === snapshot.revisionId ? 'saved' : 'saving',
        }
        if (local.status.state === 'saving') this.schedule(id, local)
        this.emit()
        return { status: 'saved', revisionId: snapshot.revisionId }
      } catch (error) {
        // Still paused: the work stays in memory.
        local.other = await this.otherRevision(id)
        this.emit()
        return {
          status: 'refused',
          message: errorMessage(error, 'Your version could not be saved.'),
          other: local.other,
        }
      }
    })
  }

  /**
   * Save mine as a copy in the library: this tab's version of `id` (paused or not) becomes a new
   * document with a fresh identity, as a duplicate (name "… (my copy)", the same files), opened in
   * this tab and saved. Once it is stored, `id` itself takes the stored version (`reload`, as the
   * cloud's Save mine as a copy does: mine is kept as the copy) when it was paused;
   * `originalReloaded` false when it could not (the PDF left the library), so the caller can close
   * it. An original that is not paused is left as it is.
   */
  async saveMineAsCopy(id: string): Promise<PdfSaveCopyResult> {
    const local = this.locals.get(id)
    if (!local) return { status: 'refused', message: 'This PDF is not open.' }
    const name = `${local.document.name || 'Untitled PDF'} (my copy)`
    const copy: PdfDocument = {
      ...local.document,
      documentId: newPdfId(),
      revisionId: newPdfId(),
      parentRevisionId: null,
      name,
    }
    delete copy.modifiedAt
    const copyLocal = this.add(copy, null, local.file, null, null)
    for (const [assetId, bytes] of local.sessionFiles) copyLocal.sessionFiles.set(assetId, bytes)
    if (!(await this.writeNow(copy.documentId, copyLocal)))
      return {
        status: 'refused',
        message:
          copyLocal.status.message ??
          'The copy could not be saved. It stays open in this tab; download it to keep it.',
      }
    // An original that is not paused keeps its own work and saving.
    const originalReloaded =
      this.locals.get(id) !== local || !local.paused || (await this.reload(id))
    return { status: 'saved', documentId: copy.documentId, originalReloaded }
  }

  /**
   * Read-only: `id` takes no edit and never saves (the view-only gate with `PDF_READ_ONLY_REASON`);
   * what this tab holds unsaved is saved first, and read-only is refused when that fails.
   */
  async openReadOnly(id: string): Promise<boolean> {
    const local = this.locals.get(id)
    if (!local || this.viewOnly(id)) return false
    if (local.document.revisionId !== local.baseRevisionId && !(await this.writeNow(id, local)))
      return false
    this.setViewOnly(id, PDF_READ_ONLY_REASON)
    this.dismissNotice(id, 'open-elsewhere')
    return true
  }
  /** Whether `id` is read-only by this tab's choice (`openReadOnly`). */
  readOnly(id: string): boolean {
    return this.viewOnly(id) === PDF_READ_ONLY_REASON
  }
  /**
   * Edit in this tab: a read-only `id` takes edits again. When another tab saved meanwhile, the
   * document stays paused with that conflict (Reload first).
   */
  editHere(id: string): void {
    if (this.readOnly(id)) this.setViewOnly(id, null)
    this.dismissNotice(id, 'open-elsewhere')
  }

  /**
   * Saves `id` now and says what is stored (the agents' edits wait for it, IL-94 d): the stored
   * revision and when it was saved, or why nothing was, with `paused` when saving is paused (a
   * conflict). Changes made while it saves are saved too.
   */
  async saveNow(id: string): Promise<PdfSaveOutcome> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const local = this.locals.get(id)
      if (!local) return { saved: false, reason: 'This PDF is not open.', paused: false }
      if (await this.writeNow(id, local))
        return { saved: true, revisionId: local.document.revisionId, savedAt: local.savedAt }
      // Another change came in while it saved: save that too, else say why it stopped.
      if (local.paused || local.status.state !== 'saving' || this.locals.get(id) !== local)
        return {
          saved: false,
          paused: local.paused,
          reason: local.status.message ?? 'The PDF could not be saved.',
        }
    }
    return { saved: false, reason: 'The PDF is still saving. Try again.', paused: false }
  }
  /**
   * Why saving `id` is paused (the status message), or null while it saves. A view-only or
   * read-only document says null: its history refuses every edit with its own reason.
   */
  savePaused(id: string): string | null {
    const local = this.locals.get(id)
    if (!local?.paused || this.viewOnly(id)) return null
    return local.status.message ?? PDF_OTHER_TAB_CHANGED_MESSAGE
  }

  /**
   * Closes the document: saves it first and refuses (false) when that fails, unless `discard`
   * (the user chose to lose the unsaved changes). Its reader is closed.
   */
  async close(id: string, discard = false): Promise<boolean> {
    const local = this.locals.get(id)
    if (!local) return true
    if (
      !discard &&
      !(await this.writeNow(id, local)) &&
      local.document.revisionId !== local.baseRevisionId
    )
      return false
    // The next start does not reopen it; the next active tab is marked again (`activate`). Before
    // `forget`: the caller closes the tab right after it, so no render shows the tab without its
    // document (which would open it again).
    await this.repository.forgetOpen(id).catch(() => {})
    if (this.locals.get(id) !== local) return true
    this.forget(id, local)
    return true
  }
  private forget(id: string, local: LocalPdf): void {
    this.cancelTimer(local)
    this.options.presence?.release('pdf', id)
    // Read-only was this tab's choice for this opening only (a cloud viewer's reason stays).
    if (this.viewOnly(id) === PDF_READ_ONLY_REASON) this.viewOnlyReasons.delete(id)
    // Its readers stay in the pool a while: opening it again finds them.
    for (const key of local.readers.keys()) this.readerPool.release(poolKey(id, key), id)
    this.locals.delete(id)
    if (this.activeId === id) this.activeId = null
    this.emit()
  }

  /** Moves the document to Trash (after saving it) and closes it. */
  async trash(id: string): Promise<{ status: 'ok' } | { status: 'refused'; message: string }> {
    const local = this.locals.get(id)
    if (!local) return { status: 'refused', message: 'This PDF is not open.' }
    if (!(await this.writeNow(id, local)))
      return {
        status: 'refused',
        message:
          local.status.message ?? 'The PDF could not be saved, so it was not moved to Trash.',
      }
    try {
      await this.repository.trash(id, local.baseRevisionId!)
    } catch (error) {
      return {
        status: 'refused',
        message: errorMessage(error, 'The PDF could not be moved to Trash.'),
      }
    }
    this.forget(id, local)
    return { status: 'ok' }
  }

  /** File › Export PDF (brief decision 4): the original bytes, unchanged. */
  async exportPdf(id: string): Promise<PdfExportResult> {
    const local = this.locals.get(id)
    if (!local) return { status: 'refused', message: 'This PDF is not open.' }
    const bytes = await this.fileBytes(id)
    if (!bytes) return { status: 'refused', message: PDF_MISSING_FILE_MESSAGE }
    return { status: 'ok', bytes, fileName: pdfExportFileName(local.document), mime: PDF_MIME }
  }

  /**
   * The document and its PDF as an `.auxx` (brief decision 3). No File command writes it since
   * pdf-as-file.md D6 (Export PDF carries the Auxx data); kept for the tests that make the `.auxx`
   * backups Open and Import still read. Without the
   * file the backup holds the document only (`missing`); a PDF over the limit is `too-large`.
   */
  async exportBackup(id: string): Promise<PdfBackupResult> {
    const local = this.locals.get(id)
    if (!local) return { status: 'refused', message: 'This PDF is not open.' }
    const document = local.document
    const bytes = await this.fileBytes(id)
    try {
      const file = await writePdfAuxx(
        serializePdfDocument(document),
        bytes ? { id: document.source.assetId, mime: PDF_MIME, bytes } : null,
        await this.markupAssets(document),
      )
      return {
        status: 'ok',
        bytes: file,
        fileName: `${document.name || 'Untitled PDF'}.auxx`,
        mime: AUXX_MIME,
        missing: !bytes,
      }
    } catch (error) {
      const message = errorMessage(error, 'The backup could not be written.')
      return message === PDF_TOO_LARGE_FOR_AUXX
        ? { status: 'too-large', message }
        : { status: 'refused', message }
    }
  }

  dispose(): void {
    for (const id of this.locals.keys()) this.options.presence?.release('pdf', id)
    for (const local of this.locals.values()) this.cancelTimer(local)
    this.readerPool.dispose()
    this.disposed = true
  }
}
