/**
 * Documents as files on desktop (desktop app plan, owner decisions 1, 2 and 11): the desktop
 * `DocumentFileHost`. The library is the working copies (`WorkingCopyStorage`), which autosave
 * fills as in the browser; this host writes them to their files (a PDF document to its `.pdf`,
 * everything else, and PDF documents linked to an `.auxx` before, to an `.auxx`):
 *
 * - every N minutes (the main process's timer asks, `onFlushRequest`), on Save (⌘S / Ctrl S),
 *   on Save As (⇧⌘S), when the document shown closes (`show`'s release) and when the app quits,
 *   each time only when the working copy changed since the file was last written. Only Save of
 *   a document with no file and Save As ask for a location; the others skip it (D8). A document
 *   created with a **Save in** folder is written there at once (`createFile`, D9);
 * - the renderer packs the file (`writeAuxx`, `writePdfAuxx`, the PDF app's `writePdfFileBytes`)
 *   and the main process writes it atomically, comparing the file with what it last wrote
 *   (changed-on-disk dialog);
 * - a `.pdf` opened from disk is linked to the document the PDF app makes of it (D7);
 * - opening (Open file, recent files, double-click, drops) reads a file into the library under the
 *   document's own id (D9), or a copy when another working copy has that id; a file already open
 *   just shows its document. A file from a newer app is refused before anything is stored; an
 *   older one is upgraded on open and written at the current schema with the next write only.
 *
 * Errors and refusals are shown in native message boxes.
 *
 * A project's file holds its sheet records (`.auxx` format 10, read from the project's folder,
 * `projectSheets`): it is written when the project changed or when sheets changed since the last
 * write (`unwrittenSheets`), and the sheets it now holds leave `unwritten.json`
 * (`markSheetsWritten`), which the main process's `project-sheets` unwritten-changes source reads.
 * Opening one restores its records under the id the project gets. The full archive with the sheet
 * files (format 11) is `exportProjectArchive` / `importProjectArchive`, streamed in main; Open and
 * double-click send a format 11 file, and a project file too large for memory, there too
 * (`auxxOpenRoute`, from the file's first bytes, `auxxHead`).
 */
import { APP_NAME, PDF_ONLY } from '../../config/app-edition'
import { OPEN_FILTERS } from './open-filters'
import {
  readAuxxKind,
  readEstimatorAuxx,
  readPdfAuxx,
  readProjectAuxxContent,
  projectAssetIds,
  readBoardAuxx,
  writeBoardAuxx,
  readDirectoryAuxx,
  writeDirectoryAuxx,
  readTemplateAuxx,
  readGuideAuxx,
  writeGuideAuxx,
  writeEstimatorAuxx,
  writePdfAuxx,
  writeProjectAuxx,
  writeTemplateAuxx,
} from '../../persistence/auxx-format'
import {
  projectArchiveContent,
  projectArchiveParts,
  restoreProjectArchive,
} from '../../persistence/auxx-archive'
import {
  type ProjectSheetStorage,
  readProjectSheetRecords,
  sheetRecordsAssetIds,
  type SheetRecords,
} from '../../persistence/project-sheet-storage'
import type { ProjectDocument } from '../../persistence/project-document'
import type { AssetStore } from '../../persistence/asset-store'
import { fileNameOf } from '../../units/file-name'
import { sha256HexOf } from '../../persistence/digest'
import {
  type EstimatorEntryKind,
  estimatorEntryAssetIds,
  isEstimatorEntryKind,
} from '../../persistence/estimator-entry'
import type { DocumentKind, StoredPdfDocument } from '../../persistence/library-entry'
import {
  AUXX,
  LibraryRepository,
  PersistenceError,
  type WriterLocks,
} from '../../persistence/library-store'
import {
  ARCHIVE_READABLE_FORMAT_VERSIONS,
  AUXX_ARCHIVE_FORMAT_VERSION,
} from '../../persistence/auxx-archive-zip'
import type { PdfBodyStore } from '../../persistence/pdf-body-store'
import type { DocumentWindowHost } from '../../app-windows/document-window-host'
import { beginStartOpen, endStartOpen } from '../../app-windows/start-open'
import type {
  DocumentFileHost,
  DocumentFileStatus,
  DocumentOpenTarget,
  NewFileLocation,
  PdfDocumentReader,
  PdfFileWriter,
  PdfLibraryImporter,
  ProjectArchiveExportOptions,
  ProjectArchiveExportResult,
  ProjectArchiveImportResult,
  UserFile,
} from '../platform'
import type {
  AuxxDesktopBridge,
  DesktopAuxxHead,
  DesktopFileFormat,
  DesktopFileLink,
  DesktopFlushRequest,
  DesktopRecoveryChoice,
  DesktopWriteReason,
} from './bridge-types'
import { type DesktopDesignFiles, desktopDesignParts, unsupportedDocument } from './design-parts'
import {
  type DwgFileOpener,
  isDwgPath,
  isRevitPath,
  type RevitFileOpener,
  SystemOpenerQueue,
} from './system-openers'
import type { WorkingCopyStorage } from './working-copy-storage'

/** The file name of a path, re-exported for the desktop file host. */
export { fileNameOf }

/** The interval choices of the main process (`desktop/main/write-interval.ts`). */
export const WRITE_INTERVAL_CHOICES: readonly (number | null)[] = [1, 2, 5, 10, 15, null]

const PDF_MIME = 'application/pdf'
const ARCHIVE_UNAVAILABLE = 'Project archives with their sheet files are written on desktop only.'
export const NEWER_FILE_MESSAGE = `This file was saved by a newer version of ${APP_NAME}. Update the app to open it.`

/** Paths compared as the file systems of macOS and Windows do (case-insensitive). */
const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * How Open reads an `.auxx` file, from what its first bytes say (`auxxHead`, null: nothing said, or
 * the bridge has no `auxxHead`): `archive` (the streamed import, `importProjectArchive`) for a
 * project's full archive (format 11, whose sheet files only the import restores) and for a project
 * file of a readable format too large for the in-memory reader (`AUXX.maxFileBytes`); `file` (read
 * into memory, linked) for everything else, as before. Without archives (`archives` false) always
 * `file`.
 */
export function auxxOpenRoute(head: DesktopAuxxHead | null, archives: boolean): 'archive' | 'file' {
  if (!archives || !head || head.kind !== 'project') return 'file'
  if (head.formatVersion === AUXX_ARCHIVE_FORMAT_VERSION) return 'archive'
  return head.bytes > AUXX.maxFileBytes &&
    ARCHIVE_READABLE_FORMAT_VERSIONS.includes(head.formatVersion)
    ? 'archive'
    : 'file'
}

/** A refusal of a newer file reads as "update the app"; other errors keep their message. */
export function openErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/newer/i.test(message) || (error instanceof PersistenceError && error.code === 'unsupported'))
    return NEWER_FILE_MESSAGE
  return message
}

/**
 * Which documents an interval, close or quit write covers: those written to a file whose working
 * copy holds another revision. A document with no file is never asked about: it stays in its
 * working copy (autosaved, restored at start) until Save or Save As. Documents in Trash are never
 * written.
 */
export function documentsToWrite(
  documents: Readonly<Record<string, { revisionId: string; trashed: boolean }>>,
  links: ReadonlyMap<string, DesktopFileLink>,
): string[] {
  return Object.entries(documents)
    .filter(([id, entry]) => {
      if (entry.trashed) return false
      const link = links.get(id)
      return !!link && link.fileRevisionId !== entry.revisionId
    })
    .map(([id]) => id)
}

/** A link's format; links from before `FILE-3` by their extension. */
export const linkFormat = (link: Pick<DesktopFileLink, 'path'> & { kind?: unknown }) =>
  link.kind === 'pdf' || link.kind === 'auxx'
    ? link.kind
    : /\.pdf$/i.test(link.path)
      ? ('pdf' as const)
      : ('auxx' as const)

/**
 * What a write of a document of `kind` produces: a PDF document is written into a PDF, except one
 * linked to an `.auxx` before, which keeps it until Save As (PDF only). Every other kind is an
 * `.auxx`.
 */
export function writeFormat(
  kind: DocumentKind,
  link: DesktopFileLink | undefined,
  reason: DesktopWriteReason,
): DesktopFileFormat {
  if (kind !== 'pdf') return 'auxx'
  if (!link || reason === 'save-as' || reason === 'create') return 'pdf'
  return linkFormat(link)
}

export interface DesktopDocumentFilesOptions {
  bridge: Pick<AuxxDesktopBridge, 'documents' | 'files'>
  storage: WorkingCopyStorage
  locks: WriterLocks | null
  pdfBodies: PdfBodyStore
  assets: AssetStore
  links: Record<string, DesktopFileLink>
  /** Loads the design codec (the building model); a test passes its own. */
  designFiles?: () => Promise<DesktopDesignFiles>
  /** Loads the PDF model's reader; the router sets it (`setPdfReader`), a test may pass it. */
  pdfReader?: () => Promise<PdfDocumentReader>
  /** Loads the PDF app's file writer; the router sets it (`setPdfFileWriter`), a test may pass it. */
  pdfFileWriter?: () => Promise<PdfFileWriter>
  /** Loads the PDF app's library import; the router sets it (`setPdfImporter`), a test may pass it. */
  pdfImporter?: () => Promise<PdfLibraryImporter>
  /**
   * The projects' sheet records and files (`Platform.projectSheets`): a project's file holds its
   * records (format 10) and its full archive its sheet files (format 11). Absent: project files
   * hold the project and its Home files only.
   */
  projectSheets?: ProjectSheetStorage
  /**
   * What a project's file and archive read its sheets through when the project may be in a
   * workspace (the synced storage). `projectSheets` above stays this computer's own, which main
   * writes from. Absent or null: `projectSheets`.
   */
  readingSheets?: () => ProjectSheetStorage | null
  /**
   * The desktop's document windows: a file another window holds is shown there instead of opened
   * here (one file, one window), and a window made for a file opens it at start (`start`). Absent:
   * one window.
   */
  windows?: Pick<DocumentWindowHost, 'claimFile' | 'releaseFile' | 'start'> | null
  /** The library ids this window's apps have open (a flush with `scope: 'own'` writes these). */
  openDocumentIds?: () => Iterable<string>
}

/**
 * How long a write nobody asked for (interval, close, quit) waits on the cloud for a linked project's
 * sheets. Closing and quitting wait for that write with no limit of their own, and the working copy
 * holds everything meanwhile, so a connection that stalls leaves the file for the next write.
 */
const AUTOMATIC_SHEET_READ_MS = 15_000

export class DesktopDocumentFiles implements DocumentFileHost {
  readonly writeIntervalChoices = WRITE_INTERVAL_CHOICES
  private readonly bridge: DesktopDocumentFilesOptions['bridge']
  private readonly storage: WorkingCopyStorage
  private readonly library: LibraryRepository
  private readonly assets: AssetStore
  private readonly links: Map<string, DesktopFileLink>
  private readonly shown = new Map<string, { kind: DocumentKind; flush: () => Promise<boolean> }>()
  /** The document shown last (Save's default). */
  private current: string | null = null
  private readonly writes = new Map<string, Promise<void>>()
  private readonly listeners = new Set<() => void>()
  private openHandler: ((target: DocumentOpenTarget) => void) | null = null
  private readonly pendingTargets: DocumentOpenTarget[] = []
  private readonly revitOpener = new SystemOpenerQueue()
  private readonly dwgOpener = new SystemOpenerQueue()
  private readonly loadDesignFiles: () => Promise<DesktopDesignFiles>
  private loadPdfReader: (() => Promise<PdfDocumentReader>) | null
  private loadPdfFileWriter: (() => Promise<PdfFileWriter>) | null
  private loadPdfImporter: (() => Promise<PdfLibraryImporter>) | null
  private designFilesPromise: Promise<DesktopDesignFiles> | null = null
  /**
   * `.pdf` files opened as new documents (D7), by the SHA-256 of their bytes (the source asset id
   * the PDF app gives the document): the document made from one is linked to its path once it is
   * in the library.
   */
  private readonly pendingPdfLinks = new Map<string, string>()
  /**
   * The files handed to the PDF app for those pending links, with the SHA-256 they wait under: the
   * PDF app tells which document it made of one (`pdfFileOpened`), which links it even when its
   * source is not the file's bytes (a saved PDF with earlier page versions appended).
   */
  private readonly handedPdfFiles = new WeakMap<File, string>()
  /** Linked PDF documents whose import at open has not run yet (`claimPdfLinks`). */
  private readonly openingPdfs = new Set<string>()
  private claiming: Promise<void> | null = null
  private claimAgain = false
  private readonly projectSheets: ProjectSheetStorage | null
  private readonly readingSheets: (() => ProjectSheetStorage | null) | null
  /** Tests shorten it. */
  sheetReadWaitMs = AUTOMATIC_SHEET_READ_MS
  /** Projects last told a Save could not check the cloud, so it is said once until it can. */
  private readonly toldNotCurrent = new Set<string>()
  /** Projects whose sheets changed since their file was written, as last asked (`status`). */
  private readonly unwrittenProjects = new Set<string>()
  private readonly windows: NonNullable<DesktopDocumentFilesOptions['windows']> | null
  private readonly openDocumentIds: () => Iterable<string>

  constructor(options: DesktopDocumentFilesOptions) {
    this.bridge = options.bridge
    this.storage = options.storage
    this.assets = options.assets
    this.links = new Map(Object.entries(options.links))
    this.library = new LibraryRepository(
      options.storage.library(),
      options.locks,
      null,
      options.pdfBodies,
    )
    this.windows = options.windows ?? null
    this.openDocumentIds = options.openDocumentIds ?? (() => [])
    this.loadDesignFiles =
      options.designFiles ??
      (async () => {
        const parts = desktopDesignParts()
        if (!parts) throw unsupportedDocument('design')
        const { storage, locks, pdfBodies, assets } = options
        return parts.files(storage.library(), locks, pdfBodies, assets)
      })
    this.loadPdfReader = options.pdfReader ?? null
    this.loadPdfFileWriter = options.pdfFileWriter ?? null
    this.loadPdfImporter = options.pdfImporter ?? null
    this.projectSheets = options.projectSheets ?? null
    this.readingSheets = options.readingSheets ?? null
    this.storage.subscribe(() => {
      if (this.pendingPdfLinks.size || this.openingPdfs.size) void this.claimPdfLinks()
      this.notify()
    })
    this.storage.onFailure(
      (error) =>
        void this.message(
          'error',
          'The working copy could not be saved.',
          error instanceof Error ? error.message : String(error),
        ),
    )
  }

  private designFiles(): Promise<DesktopDesignFiles> {
    this.designFilesPromise ??= this.loadDesignFiles()
    return this.designFilesPromise
  }
  private notify(): void {
    for (const listener of this.listeners) listener()
  }
  private message(type: 'info' | 'warning' | 'error', message: string, detail?: string) {
    return this.bridge.files.showMessage({ type, message, detail }).catch(() => {})
  }

  // ── Wiring: flush requests, open requests and keys ───────────────────────────────────────

  /**
   * Answers the main process's interval and quit writes and its open requests, and takes Save and
   * Save As from `target`'s keys; returns the stop.
   */
  connect(target: Pick<Window, 'addEventListener' | 'removeEventListener'> | null): () => void {
    const stopFlush = this.bridge.documents.onFlushRequest((request) => void this.flush(request))
    const stopOpen = this.bridge.documents.onOpenFiles((paths) => void this.openPaths(paths))
    // A window made for a file (document windows, DW2) opens it at start: the main process named
    // it in the start URL and claimed it for this window.
    const start = this.windows?.start
    if (start?.kind === 'file') {
      beginStartOpen(start.path)
      void this.openPaths([start.path]).finally(endStartOpen)
    }
    if (!target) {
      return () => {
        stopFlush()
        stopOpen()
      }
    }
    const keys = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key !== 's') return
      // Taken before the apps see them: Save and Save As are the desktop's here. ⌘O stays the
      // apps' (the library, as in a browser); Open file is in File › Open.
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (event.shiftKey) void this.saveAs()
      else void this.save()
    }
    // File drops are the shell's drop layer's: it opens dropped `.pdf` and `.auxx` files through
    // `openDropped` and keeps every other drop from the window.
    target.addEventListener('keydown', keys, true)
    return () => {
      stopFlush()
      stopOpen()
      target.removeEventListener('keydown', keys, true)
    }
  }

  private async flush(request: DesktopFlushRequest): Promise<void> {
    try {
      await this.writeAll(request.reason, { scope: request.scope, skip: request.skip })
      await this.storage.settled()
    } finally {
      this.bridge.documents.flushDone(request.token)
    }
  }

  /**
   * Writes every document that needs it (`documentsToWrite`), one after another. Document windows:
   * `own` writes only the documents this window holds; `skip` leaves out the ones other windows
   * hold (they write them).
   */
  async writeAll(
    reason: DesktopWriteReason,
    options: { scope?: 'own' | 'all'; skip?: readonly string[] } = {},
  ): Promise<void> {
    // The documents shown hand over their pending edits first.
    for (const shown of this.shown.values()) await shown.flush().catch(() => false)
    // Another window may have linked files since this one loaded (one library, several windows).
    if (options.scope || options.skip?.length) await this.refreshLinks()
    const own = new Set([...this.shown.keys(), ...this.openDocumentIds()])
    const skip = new Set(options.skip ?? [])
    for (const id of await this.idsToWrite())
      if ((options.scope !== 'own' || own.has(id)) && !skip.has(id)) await this.write(id, reason)
  }

  /** The file links as main has them now (another window may have linked a file). */
  private async refreshLinks(): Promise<void> {
    const links = await this.bridge.documents.links().catch(() => null)
    if (!links) return
    for (const [id, link] of Object.entries(links)) this.links.set(id, link)
  }

  /**
   * `documentsToWrite` and the linked projects whose sheets changed since their file was written
   * (the file holds the records, so a records-only change is a write too).
   */
  private async idsToWrite(): Promise<string[]> {
    const documents = this.storage.documents()
    const ids = documentsToWrite(documents, this.links)
    for (const [id, entry] of Object.entries(documents))
      if (
        entry.kind === 'project' &&
        !entry.trashed &&
        this.links.has(id) &&
        !ids.includes(id) &&
        (await this.unwrittenSheets(id)).length
      )
        ids.push(id)
    return ids
  }

  /** The project's sheets changed since its file was written; kept for `status`'s `pending`. */
  private async unwrittenSheets(id: string): Promise<string[]> {
    const ids = (await this.projectSheets?.unwrittenSheets?.(id).catch(() => [])) ?? []
    const had = this.unwrittenProjects.has(id)
    if (ids.length) this.unwrittenProjects.add(id)
    else this.unwrittenProjects.delete(id)
    if (had !== ids.length > 0) this.notify()
    return ids
  }

  // ── Status ─────────────────────────────────────────────────────────────────────────────────

  show(kind: DocumentKind, id: string, flush: () => Promise<boolean>): () => void {
    const entry = { kind, flush }
    this.shown.set(id, entry)
    this.current = id
    this.notify()
    return () => {
      if (this.shown.get(id) !== entry) return
      this.shown.delete(id)
      if (this.current === id) this.current = null
      // Closing a document writes its file (D5); one without a file is left as it is (D8).
      void flush()
        .catch(() => false)
        .then(() => this.writeIfChanged(id, 'close'))
      this.notify()
    }
  }

  async moveBeside(id: string, besideId: string): Promise<UserFile | null> {
    const link = await this.bridge.documents.moveBeside(id, besideId)
    if (!link) return null
    this.links.set(id, link)
    this.notify()
    return { path: link.path, name: fileNameOf(link.path) }
  }

  status(id: string): DocumentFileStatus {
    const link = this.links.get(id)
    const entry = this.storage.documents()[id]
    return {
      file: link ? { path: link.path, name: fileNameOf(link.path) } : null,
      writtenAt: link?.writtenAt ?? null,
      // A cloud working copy with no file is saved where it belongs, to the cloud.
      pending: entry
        ? link
          ? link.fileRevisionId !== entry.revisionId || this.unwrittenProjects.has(id)
          : !entry.cloud
        : false,
      writing: this.writes.has(id),
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // ── Writing ────────────────────────────────────────────────────────────────────────────────

  async save(id = this.current ?? undefined): Promise<void> {
    if (id) await this.write(id, 'save')
  }
  async saveAs(id = this.current ?? undefined): Promise<void> {
    if (id) await this.write(id, 'save-as')
  }
  async reveal(id = this.current ?? undefined): Promise<void> {
    const link = id ? this.links.get(id) : undefined
    if (link) await this.bridge.files.revealInFolder(link.path)
    else
      await this.message(
        'info',
        'This document has not been saved to a file yet.',
        'Save it first (⌘S / Ctrl S).',
      )
  }

  private async writeIfChanged(id: string, reason: DesktopWriteReason): Promise<void> {
    if ((await this.idsToWrite()).includes(id)) await this.write(id, reason)
  }

  /**
   * Writes a document just created to its file in the **Save in** folder (D9), without a
   * question; a document that has a file already keeps it.
   */
  async createFile(id: string, location: NewFileLocation): Promise<boolean> {
    if (this.links.has(id)) return true
    await this.write(id, 'create', location)
    if (!this.links.has(id)) return false
    // A new PDF's import at open follows; its file holds what it reads (`claimPdfLinks`).
    if (this.storage.documents()[id]?.kind === 'pdf') {
      this.openingPdfs.add(id)
      await this.claimPdfLinks()
    }
    return true
  }

  /**
   * Writes one document to its file: one write per document at a time. Save, interval, close and
   * quit write only a document that changed since its file was last written; interval, close and
   * quit skip a document with no file (D8); Save As always writes.
   */
  write(id: string, reason: DesktopWriteReason, location?: NewFileLocation): Promise<void> {
    const before = this.writes.get(id) ?? Promise.resolve()
    const next = before.then(() => this.writeNow(id, reason, location))
    const settled = next.finally(() => {
      if (this.writes.get(id) === settled) this.writes.delete(id)
      this.notify()
    })
    this.writes.set(id, settled)
    this.notify()
    return settled
  }

  private async writeNow(
    id: string,
    reason: DesktopWriteReason,
    location?: NewFileLocation,
  ): Promise<void> {
    const asks = reason === 'save' || reason === 'save-as' || reason === 'create'
    if (!asks && !this.links.has(id)) return
    const shown = this.shown.get(id)
    if (shown && !(await shown.flush().catch(() => false)) && reason !== 'quit') {
      await this.message(
        'error',
        'The document could not be saved to its working copy, so its file was not written.',
      )
      return
    }
    await this.storage.settled()
    const entry = this.storage.documents()[id]
    if (!entry || entry.trashed) return
    const link = this.links.get(id)
    // Save of a cloud working copy with no file: the working copy is saved and syncs to the cloud;
    // no location is asked (Save As still writes a file).
    if (reason === 'save' && !link && entry.cloud) return
    if (
      reason !== 'save-as' &&
      link &&
      link.fileRevisionId === entry.revisionId &&
      !(entry.kind === 'project' && (await this.unwrittenSheets(id)).length)
    )
      return
    if (reason === 'create' && (link || !location)) return
    const format = writeFormat(entry.kind, link, reason)
    let packed: {
      bytes: Uint8Array
      revisionId: string
      name: string
      /** After the file is written (a project's records leave `unwritten.json`). */
      written?: () => Promise<void>
      /** What to say of the file once written. */
      note?: string
    }
    try {
      packed =
        entry.kind === 'design'
          ? await this.packDesign(id)
          : entry.kind === 'project'
            ? await this.packSet(id, !asks)
            : entry.kind === 'template'
              ? await this.packTemplate(id)
              : entry.kind === 'guide'
                ? await this.packGuide(id)
                : entry.kind === 'board'
                  ? await this.packBoard(id)
                  : entry.kind === 'directory'
                    ? await this.packDirectory(id)
                    : isEstimatorEntryKind(entry.kind)
                      ? await this.packEstimator(entry.kind, id)
                      : format === 'pdf'
                        ? await this.packPdfFile(id)
                        : await this.packPdf(id)
    } catch (error) {
      // A write nobody asked for, of a project whose sheets need a connection. Close and quit wait for
      // this write (a dialog here could hold them up for good, on a hidden window), and the interval
      // would ask every few minutes. The working copy holds everything and the file stays pending,
      // so nothing is lost and the next write tries again.
      if (
        !asks &&
        entry.kind === 'project' &&
        error instanceof PersistenceError &&
        error.code === 'unavailable'
      )
        return
      await this.message(
        'error',
        `“${entry.name}” could not be written to a file.`,
        error instanceof Error ? error.message : String(error),
      )
      return
    }
    const result = await this.bridge.documents.writeFile({
      documentId: id,
      kind: entry.kind,
      name: packed.name,
      revisionId: packed.revisionId,
      bytes: packed.bytes,
      format,
      reason,
      ...(reason === 'create' && location ? { location } : {}),
    })
    if (result.status === 'written') {
      this.links.set(id, result.link)
      await packed.written?.().catch(() => {})
      if (packed.note) await this.message('info', `“${entry.name}” was written.`, packed.note)
    } else if (result.status === 'failed')
      await this.message('error', `“${entry.name}” could not be written.`, result.message)
  }

  private async packDesign(id: string) {
    return (await this.designFiles()).pack(id)
  }
  /**
   * A set's file (format 3) holds the set only. Its members' `relativePath`s are kept as they
   * are: written somewhere else (Save As), the set finds its members by id until the PDF app's
   * set session records new relative paths, which it does when it sees the file move (P5-l).
   */
  private async packSet(id: string, automatic = false) {
    const document = await this.library.readProject(id)
    // The project's sheet records (format 10). The sheets unwritten before reading them are the
    // ones this file brings up to date, each as long as its records are still the ones written (a
    // save in between keeps it unwritten for the next write).
    const sheets = this.projectSheets
    const unwritten = sheets ? await this.unwrittenSheets(id) : []
    // Through what follows the project into a workspace: a sheet not on this computer is fetched,
    // and one that cannot be is refused rather than written out empty. This is the device's working
    // file, so being behind the cloud does not stop it: Save checks and says so, and a write nobody
    // asked for neither asks the cloud first nor waits on it for long.
    const reading = this.sheetsToRead()
    const current =
      !reading || automatic ? true : ((await reading.refreshHeads?.(document.documentId)) ?? true)
    const linked = automatic && !!this.storage.documents()[id]?.cloud
    const waited = <T>(work: Promise<T>) => (linked ? this.withinSheetWait(work) : work)
    const records = reading
      ? await waited(readProjectSheetRecords(reading, document, { asKnown: true }))
      : []
    await waited(
      Promise.resolve(
        reading?.fetchNamedSheetFiles?.(document.documentId, [...sheetRecordsAssetIds(records)]),
      ),
    ).catch(() => {})
    const note = !automatic ? this.notCurrentNote(id, current) : undefined
    const assets = await this.projectAssets(document, records)
    return {
      bytes: await writeProjectAuxx(document, assets, records),
      revisionId: document.revisionId,
      name: document.name || 'Untitled project',
      ...(note && { note }),
      written: async () => {
        if (!sheets?.markSheetsWritten || !unwritten.length) return
        await sheets.markSheetsWritten(id, await this.stillWritten(id, unwritten, records))
        await this.unwrittenSheets(id)
      },
    }
  }
  /** `work`, or a rejection as unavailable once the wait for a write nobody asked for is over. */
  private withinSheetWait<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new PersistenceError('unavailable', 'The sheets did not come in time.')),
          this.sheetReadWaitMs,
        )
      }),
    ]).finally(() => clearTimeout(timer))
  }

  /** What to say of a project's file when the cloud could not be asked, once until it can be. */
  private notCurrentNote(id: string, current: boolean): string | undefined {
    if (current) {
      this.toldNotCurrent.delete(id)
      return undefined
    }
    if (this.toldNotCurrent.has(id)) return undefined
    this.toldNotCurrent.add(id)
    return 'The cloud could not be checked, so it holds this device’s copy of the sheets and may lack what others saved since.'
  }

  /** Of `sheetIds`, those whose stored records are still `written`'s (or still none). */
  private async stillWritten(
    id: string,
    sheetIds: readonly string[],
    written: readonly SheetRecords[],
  ): Promise<string[]> {
    if (!this.projectSheets) return []
    const now = await this.projectSheets.getRecords(id, sheetIds)
    const revisions = new Map(written.map((records) => [records.sheetId, records.revision]))
    return sheetIds.filter(
      (sheetId) => (now.get(sheetId)?.revision ?? null) === (revisions.get(sheetId) ?? null),
    )
  }
  /** The sheet records as a file or an archive reads them: the synced storage where there is one. */
  private sheetsToRead(): ProjectSheetStorage | null {
    return this.readingSheets?.() ?? this.projectSheets
  }

  /**
   * H20: the project's Home files, as an estimate's attachments, and the images and stamps its
   * sheet records name (`projectAssetIds`).
   */
  private async projectAssets(document: ProjectDocument, records: readonly SheetRecords[]) {
    const assets = []
    for (const assetId of projectAssetIds(document, records)) {
      const blob = await this.assets.get(assetId).catch(() => null)
      if (blob)
        assets.push({
          id: assetId,
          mime: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        })
    }
    return assets
  }

  // ── The project's full archive (`.auxx` format 11) ────────────────────────────────

  /**
   * Export of a project with its sheet files (File › Export project archive, to wire): asks where
   * (`<name>.auxx`), then main writes the archive streamed from the project's folder. The caller
   * flushes the open project store first (its sheet records). Null when cancelled; throws a
   * `PersistenceError` for a project or records the library refuses.
   */
  async exportProjectArchive(
    id: string,
    options: ProjectArchiveExportOptions = {},
  ): Promise<ProjectArchiveExportResult | null> {
    const sheets = this.projectSheets
    if (!sheets?.exportArchive) throw new PersistenceError('unavailable', ARCHIVE_UNAVAILABLE)
    await this.storage.settled()
    const document = await this.library.readProject(id)
    // A sheet that cannot be read refuses the archive here, before anything is asked or written.
    const reading = this.sheetsToRead() ?? sheets
    const records = await readProjectSheetRecords(reading, document)
    await reading.fetchNamedSheetFiles?.(document.documentId, [...sheetRecordsAssetIds(records)])
    const assets = await this.projectAssets(document, records)
    const parts = projectArchiveParts(document, assets, records)
    const path = await this.bridge.files.showSaveDialog({
      suggestedName: `${document.name || 'Untitled project'}.auxx`,
      filters: [{ name: 'Auxx project archive', extensions: ['auxx'] }],
    })
    if (!path) return null
    await this.downloadSheetFiles(reading, document.documentId, parts.sha256s, options)
    const answer = await sheets.exportArchive(id, {
      path,
      projectJson: parts.projectJson,
      recordsJsonl: parts.recordsJsonl,
      sha256s: [...parts.sha256s],
      assets: [...parts.assets],
    })
    // Said, not dropped: what could not be had is listed with the sheet files main did not find.
    const written = new Set(assets.map((asset) => asset.id))
    const lost = projectAssetIds(document, records).filter((asset) => !written.has(asset))
    return { path, sheets: answer.sheets.length, missing: [...answer.missing, ...lost] }
  }

  /**
   * Brings the sheet files this computer lacks into the project's folder, which main reads: a sheet
   * not downloaded or cleared (PW16) comes down, one at a time so a large set is never held whole.
   * One that cannot be had stays missing, which main's answer then says.
   */
  private async downloadSheetFiles(
    sheets: ProjectSheetStorage,
    projectId: string,
    sha256s: readonly string[],
    options: ProjectArchiveExportOptions,
  ): Promise<void> {
    const missing = await sheets.missingSheetFiles(projectId, sha256s)
    let done = 0
    for (const sha256 of missing) {
      options.onDownloading?.(done, missing.length)
      await sheets.getSheetFile(projectId, sha256).catch(() => null)
      done += 1
    }
  }

  /**
   * Import of a project archive (File › Import project archive, to wire): `path`, else the Open
   * dialog's. The project is read first (main reads up to `project.json`) and given its own id, or
   * a new one when another working copy has it; main then streams the sheet files into that
   * project's folder; the project, its records (one batch) and Home files are validated and
   * stored. Nothing is stored in the library for an archive refused before its end; sheet files
   * already written fall to the release scan. Null when cancelled.
   */
  async importProjectArchive(path?: string): Promise<ProjectArchiveImportResult | null> {
    const sheets = this.projectSheets
    if (!sheets?.readArchiveProject || !sheets.importArchive)
      throw new PersistenceError('unavailable', ARCHIVE_UNAVAILABLE)
    const chosen =
      path ??
      (
        await this.bridge.files.showOpenDialog({
          filters: [{ name: 'Auxx project archive', extensions: ['auxx'] }],
        })
      )[0]
    if (!chosen) return null
    const first = projectArchiveContent({
      projectJson: await sheets.readArchiveProject(chosen),
      recordsJsonl: null,
      assets: [],
      sheets: [],
    }).document
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, first.documentId)
    const id = taken ? globalThis.crypto.randomUUID() : first.documentId
    const imported = await sheets.importArchive(chosen, id)
    const content = projectArchiveContent(imported)
    const document = content.document
    if (document.documentId !== first.documentId || document.revisionId !== first.revisionId)
      throw new PersistenceError('invalid', 'The archive changed while it was read. Try again.')
    if (taken) {
      document.documentId = id
      document.revisionId = globalThis.crypto.randomUUID()
    }
    for (const asset of content.assets)
      await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    await this.library.saveProject(document, null)
    const restored = await restoreProjectArchive(sheets, id, content)
    return { id, ...restored, sheets: content.sheets.length, missing: content.missing }
  }
  /** A detail board's file (format 7): the board only, as a set's. */
  private async packBoard(id: string) {
    const document = await this.library.readBoard(id)
    return {
      bytes: await writeBoardAuxx(document),
      revisionId: document.revisionId,
      name: document.name || 'Untitled board',
    }
  }
  /** The Company directory's file (format 9): the directory only. */
  private async packDirectory(id: string) {
    const document = await this.library.readDirectory(id)
    return {
      bytes: await writeDirectoryAuxx(document),
      revisionId: document.revisionId,
      name: document.name || 'Company directory',
    }
  }
  /** A template's file (format 4) with the files its Tool Chest sets name. */
  private async packTemplate(id: string) {
    const document = await this.library.readTemplate(id)
    const assets = []
    for (const assetId of document.assetIds ?? []) {
      const blob = await this.assets.get(assetId).catch(() => null)
      if (blob)
        assets.push({
          id: assetId,
          mime: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        })
    }
    return {
      bytes: await writeTemplateAuxx(document, assets),
      revisionId: document.revisionId,
      name: document.name || 'Untitled template',
    }
  }
  /** A guide's file (format 6) with the image files its entries name. */
  private async packGuide(id: string) {
    const document = await this.library.readGuide(id)
    const assets = []
    for (const assetId of document.assetIds ?? []) {
      const blob = await this.assets.get(assetId).catch(() => null)
      if (blob)
        assets.push({
          id: assetId,
          mime: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        })
    }
    return {
      bytes: await writeGuideAuxx(document, assets),
      revisionId: document.revisionId,
      name: document.name || 'Untitled guide',
    }
  }
  /**
   * A cost book's or an estimate's file (format 5) with the files its header names: the header's
   * `assetIds` go into the file's JSON (the body store never holds them).
   */
  private async packEstimator(kind: EstimatorEntryKind, id: string) {
    const document = await this.library.readEstimatorDocument(kind, id)
    const entry = (await this.library.readLibrary()).documents[id]
    const assetIds =
      entry && (entry.kind === 'cost-book' || entry.kind === 'estimate')
        ? estimatorEntryAssetIds(entry.document)
        : []
    const assets = []
    for (const assetId of assetIds) {
      const blob = await this.assets.get(assetId).catch(() => null)
      if (blob)
        assets.push({
          id: assetId,
          mime: blob.type || 'application/octet-stream',
          bytes: new Uint8Array(await blob.arrayBuffer()),
        })
    }
    const json = JSON.stringify(assetIds.length ? { ...document, assetIds } : document)
    return {
      bytes: await writeEstimatorAuxx(json, assets),
      revisionId: document.revisionId,
      name: document.name || (kind === 'estimate' ? 'Untitled estimate' : 'Untitled cost book'),
    }
  }
  private async packPdf(id: string) {
    const document = await this.library.readPdf(id)
    const blob = await this.assets.get(document.source.assetId).catch(() => null)
    const source = blob
      ? {
          id: document.source.assetId,
          mime: PDF_MIME,
          bytes: new Uint8Array(await blob.arrayBuffer()),
        }
      : null
    return {
      bytes: await writePdfAuxx(JSON.stringify(document), source),
      revisionId: document.revisionId,
      name: typeof document.name === 'string' && document.name ? document.name : 'Untitled PDF',
    }
  }
  /**
   * A PDF document as its `.pdf`: the PDF app's writer (loaded on first use from the PDF chunk)
   * writes the source with the markups and the Auxx data.
   */
  private async packPdfFile(id: string) {
    const document = await this.library.readPdf(id)
    if (!this.loadPdfFileWriter) throw new Error('The PDF app is not ready to write PDF files yet.')
    const write = await this.loadPdfFileWriter()
    const bytes = await write(document, {
      assetBytes: async (assetId) => {
        const blob = await this.assets.get(assetId).catch(() => null)
        return blob ? new Uint8Array(await blob.arrayBuffer()) : null
      },
    })
    return {
      bytes,
      revisionId: document.revisionId,
      name: typeof document.name === 'string' && document.name ? document.name : 'Untitled PDF',
    }
  }

  // ── Opening ────────────────────────────────────────────────────────────────────────────────

  setPdfReader(load: () => Promise<PdfDocumentReader>): void {
    this.loadPdfReader = load
  }
  setPdfFileWriter(load: () => Promise<PdfFileWriter>): void {
    this.loadPdfFileWriter = load
  }
  setPdfImporter(load: () => Promise<PdfLibraryImporter>): void {
    this.loadPdfImporter = load
  }

  /**
   * An AI agent's import (improvement plan IM-7; decision 6): the user confirms the file by name
   * and the main process reads it (`importAgentFile`), then it is copied into the library as Open
   * reads it but not opened, not linked to the file and not added to the recent files. A `.pdf`
   * goes through the PDF app's library import (a document made from the same bytes before is
   * reused); an `.auxx` is read as Open reads it (a copy under a new id when the library has its
   * id).
   */
  // Images for agents, read by main only inside the folders the user granted.
  agentImageFolders(): Promise<string[]> {
    return this.bridge.files.agentFolders()
  }
  addAgentImageFolder(): Promise<string[]> {
    return this.bridge.files.addAgentFolder()
  }
  removeAgentImageFolder(folder: string): Promise<string[]> {
    return this.bridge.files.removeAgentFolder(folder)
  }
  readAgentImage(
    path: string,
  ): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }> {
    return this.bridge.files.readAgentImage(path)
  }
  listAgentImages(
    folder: string,
  ): Promise<{ path: string; fileName: string; modifiedAt: string; size: number }[]> {
    return this.bridge.files.listAgentImages(folder)
  }

  async importPath(
    path: string,
    options?: { only?: 'design' },
  ): Promise<{ id: string; kind: DocumentKind; fileName: string; reused: boolean }> {
    const onlyDesign = options?.only === 'design'
    if (onlyDesign && !/\.auxx$/i.test(path.trim()))
      throw new PersistenceError('invalid', 'This is not an .auxx design file.')
    // Main names the real file to the user and reads it once, after the answer.
    const read = await this.bridge.files.importAgentFile(path)
    if (!read) throw new Error(`The user did not allow importing “${fileNameOf(path)}”.`)
    const { fileName, bytes } = read
    // MF4: read as a design only (`readAuxx` refuses another kind with its reason), nothing stored before.
    if (onlyDesign) {
      if (!/\.auxx$/i.test(fileName))
        throw new PersistenceError('invalid', 'This is not an .auxx design file.')
      const stored = await this.readDesign(bytes)
      this.notify()
      return { id: stored.id, kind: 'design', fileName, reused: false }
    }
    if (fileName.toLowerCase().endsWith('.pdf')) {
      if (!this.loadPdfImporter) throw new Error('PDFs cannot be imported here.')
      const imported = await (await this.loadPdfImporter())(fileName, bytes)
      return { id: imported.documentId, kind: 'pdf', fileName, reused: imported.reused }
    }
    const kind = await readAuxxKind(bytes)
    if (!kind) throw new PersistenceError('invalid', 'This is not an .auxx file.')
    const stored = await this.readFile(kind, bytes)
    this.notify()
    return { id: stored.id, kind, fileName, reused: false }
  }

  /** The PDF documents of the library (not in Trash) whose source is the file `assetId`. */
  private async pdfDocumentsOf(assetId: string): Promise<string[]> {
    const ids: string[] = []
    try {
      for (const [id, entry] of Object.entries((await this.library.readLibrary()).documents))
        if (entry.kind === 'pdf' && !entry.trashed && entry.document.source.assetId === assetId)
          ids.push(id)
    } catch {
      /* no library: nothing to link to */
    }
    return ids
  }

  async pdfFileOpened(file: File, documentId: string): Promise<void> {
    const assetId = this.handedPdfFiles.get(file)
    if (!assetId) return
    this.handedPdfFiles.delete(file)
    // Linked already: by its source's hash (`claimPdfLinks`), or the path went to another one.
    const path = this.pendingPdfLinks.get(assetId)
    if (!path || this.links.has(documentId)) return
    const entry = this.storage.documents()[documentId]
    if (!entry || entry.kind !== 'pdf' || entry.trashed) return
    this.pendingPdfLinks.delete(assetId)
    this.openingPdfs.add(documentId)
    await this.linkPdf(documentId, path, entry.revisionId).catch(() => {})
    await this.claimPdfLinks()
  }

  private async linkPdf(id: string, path: string, revisionId: string | null): Promise<void> {
    this.links.set(id, await this.bridge.documents.linkFile(id, path, revisionId))
    this.notify()
  }

  /**
   * Links the documents the PDF app made from opened `.pdf` files to their paths (D7), with the
   * revision first seen: the file holds the document as it was created from it. Then, until the PDF
   * app's import at open has run (`importedAt` and `linksImportedAt`: the pages are read-only
   * meanwhile), the link follows its revisions: what the import reads is what the file holds, so
   * opening a PDF never makes its file due for a write.
   */
  private claimPdfLinks(): Promise<void> {
    if (this.claiming) {
      // A change during a pass is looked at by one more pass.
      this.claimAgain = true
      return this.claiming
    }
    this.claiming = (async () => {
      try {
        for (const [assetId, path] of [...this.pendingPdfLinks]) {
          const id = (await this.pdfDocumentsOf(assetId)).find((found) => !this.links.has(found))
          if (!id) continue
          this.pendingPdfLinks.delete(assetId)
          this.openingPdfs.add(id)
          const entry = this.storage.documents()[id]
          await this.linkPdf(id, path, entry?.revisionId ?? null).catch(() => {})
        }
        for (const id of [...this.openingPdfs]) {
          const link = this.links.get(id)
          const entry = this.storage.documents()[id]
          if (!link || !entry || entry.trashed) {
            this.openingPdfs.delete(id)
            continue
          }
          const document = await this.library.readPdf(id).catch(() => null)
          if (!document || document.revisionId !== entry.revisionId) continue
          if (document.importedAt && document.linksImportedAt) this.openingPdfs.delete(id)
          if (link.fileRevisionId !== document.revisionId)
            await this.linkPdf(id, link.path, document.revisionId).catch(() => {})
        }
      } finally {
        this.claiming = null
      }
      if (this.claimAgain) {
        this.claimAgain = false
        await this.claimPdfLinks()
      }
    })()
    return this.claiming
  }

  onOpen(handler: (target: DocumentOpenTarget) => void): () => void {
    this.openHandler = handler
    for (const target of this.pendingTargets.splice(0)) handler(target)
    return () => {
      if (this.openHandler === handler) this.openHandler = null
    }
  }
  private dispatch(target: DocumentOpenTarget): void {
    if (this.openHandler) this.openHandler(target)
    else this.pendingTargets.push(target)
  }

  /** Lends the Revit route (RVED6); projects opened before it wait for it. Returns the release. */
  setRevitOpener(open: RevitFileOpener): () => void {
    return this.revitOpener.set(open)
  }

  /** Lends the DWG route (DWED3, DWED9); drawings opened before it wait for it. Returns the release. */
  setDwgOpener(open: DwgFileOpener): () => void {
    return this.dwgOpener.set(open)
  }

  async openDialog(): Promise<void> {
    await this.openPaths(
      await this.bridge.files.showOpenDialog({ filters: OPEN_FILTERS, multiple: true }),
    )
  }

  async openDropped(files: readonly File[]): Promise<boolean> {
    const paths = files.map((file) => this.bridge.files.pathForFile(file)).filter(Boolean)
    if (!paths.length) return false
    await this.openPaths(paths)
    return true
  }

  async openPaths(paths: readonly string[]): Promise<void> {
    for (const path of paths) {
      try {
        if (isRevitPath(path) || isDwgPath(path)) {
          await this.openRoutedPath(path, isDwgPath(path) ? this.dwgOpener : this.revitOpener)
          continue
        }
        const target = await this.openPath(path)
        if (target) this.dispatch(target)
      } catch (error) {
        await this.message(
          'error',
          `${fileNameOf(path)} could not be opened.`,
          openErrorMessage(error),
        )
      }
    }
  }

  /**
   * A Revit project or family (to the Revit route, RVED6, RVED10) or an AutoCAD drawing (to the DWG
   * route, DWED9) is never opened as a document: no window claim and no link, so a dropped or picked
   * drawing never meets "This is not an .auxx file.". Recent files keep it, so it opens again.
   */
  private async openRoutedPath(path: string, route: SystemOpenerQueue): Promise<void> {
    const bytes = await this.bridge.files.readFile(path)
    await this.bridge.files.addRecentFile(path).catch(() => {})
    route.open(new File([bytes as BlobPart], fileNameOf(path)), path)
  }

  /** The document open from `path` in the library, if any. */
  private openFrom(path: string): { kind: DocumentKind; id: string } | null {
    const documents = this.storage.documents()
    for (const [id, link] of this.links) {
      const entry = documents[id]
      if (entry && !entry.trashed && samePath(link.path, path)) return { kind: entry.kind, id }
    }
    return null
  }

  private async openPath(path: string): Promise<DocumentOpenTarget | null> {
    // One file, one window (document windows, DW2): another window holding the file shows it.
    const claim = await this.windows?.claimFile(path).catch(() => null)
    if (claim && !claim.granted) return null
    try {
      return await this.openClaimedPath(path)
    } catch (error) {
      this.windows?.releaseFile(path)
      throw error
    }
  }

  private async openClaimedPath(path: string): Promise<DocumentOpenTarget | null> {
    if (this.windows) await this.refreshLinks()
    const open = this.openFrom(path)
    if (open) {
      await this.bridge.files.addRecentFile(path).catch(() => {})
      return open
    }
    // A project archive goes to the streamed import, never into memory (`auxxOpenRoute`).
    if (/\.auxx$/i.test(path) && (await this.openRouteOf(path)) === 'archive')
      return this.openArchive(path)
    const bytes = await this.bridge.files.readFile(path)
    const name = fileNameOf(path)
    if (name.toLowerCase().endsWith('.pdf')) {
      await this.bridge.files.addRecentFile(path).catch(() => {})
      // A PDF opens in the PDF app as a new document (or the one made from it before), which is
      // linked to this path: Save writes the PDF in place. A document made from these bytes before
      // and not linked yet is linked now; its file lacks its markups, so its next write is due.
      // Linked elsewhere: it is shown and keeps its file.
      const assetId = await sha256HexOf(bytes)
      const known = await this.pdfDocumentsOf(assetId)
      const unlinked = known.find((id) => !this.links.has(id))
      const file = new File([bytes as BlobPart], name, { type: PDF_MIME })
      if (unlinked) await this.linkPdf(unlinked, path, null)
      else if (!known.length) {
        this.pendingPdfLinks.set(assetId, path)
        this.handedPdfFiles.set(file, assetId)
      }
      return { kind: 'pdf-files', files: [file] }
    }
    const kind = await readAuxxKind(bytes)
    if (!kind) throw new PersistenceError('invalid', 'This is not an .auxx file.')
    const stored = await this.readFile(kind, bytes)
    const link = await this.bridge.documents.linkFile(stored.id, path, stored.revisionId)
    this.links.set(stored.id, link)
    this.notify()
    if (stored.missing)
      await this.message(
        'warning',
        `${name} is missing ${stored.missing} of its files.`,
        'The document opened without them; underlays or the source PDF may need to be imported again.',
      )
    return { kind, id: stored.id }
  }

  /** How Open reads the `.auxx` at `path` (`auxxOpenRoute`); `file` when the head is unread. */
  private async openRouteOf(path: string): Promise<'archive' | 'file'> {
    const archives = !!this.projectSheets?.readArchiveProject && !!this.projectSheets.importArchive
    if (!archives || !this.bridge.files.auxxHead) return 'file'
    const head = await this.bridge.files.auxxHead(path).catch(() => null)
    return auxxOpenRoute(head, archives)
  }

  /**
   * A project archive opened (Open, double-click): imported streamed (`importProjectArchive`),
   * then shown; what was missing or kept is said in a message. The archive is not linked: the
   * project's own file is written on its first Save.
   */
  private async openArchive(path: string): Promise<DocumentOpenTarget | null> {
    const result = await this.importProjectArchive(path)
    if (!result) return null
    await this.bridge.files.addRecentFile(path).catch(() => {})
    if (result.missing.length || result.conflicts.length)
      await this.message(
        'warning',
        `${fileNameOf(path)} was imported with ${result.sheets} sheet ${result.sheets === 1 ? 'file' : 'files'}.`,
        [
          result.missing.length
            ? `${result.missing.length} sheet ${result.missing.length === 1 ? 'file is' : 'files are'} missing from the archive.`
            : '',
          result.conflicts.length
            ? `${result.conflicts.length} ${result.conflicts.length === 1 ? 'sheet keeps the markups it had' : 'sheets keep the markups they had'}.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    return { kind: 'project', id: result.id }
  }

  /** Reads a file of `kind` into the library; `replace` overwrites that working copy instead. */
  private readFile(
    kind: DocumentKind,
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    if (kind === 'design') return this.readDesign(bytes, replace)
    if (kind === 'project') return this.readProject(bytes, replace)
    if (kind === 'template') return this.readTemplate(bytes, replace)
    if (kind === 'guide') return this.readGuide(bytes, replace)
    if (kind === 'board') return this.readBoard(bytes, replace)
    if (kind === 'directory') return this.readDirectory(bytes, replace)
    if (isEstimatorEntryKind(kind)) {
      if (PDF_ONLY) return Promise.reject(unsupportedDocument('other'))
      return this.readEstimator(kind, bytes, replace)
    }
    return this.readPdf(bytes, replace)
  }

  /**
   * Reads a template's file into the library (under its own id, or a new one when another
   * working copy has it), with the files it names. Its sections are checked by the PDF app when it
   * reads the template (`src/pdf/template/`); here the library checks the envelope.
   */
  private async readTemplate(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const content = await readTemplateAuxx(bytes)
    const document = content.document
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      document.parentRevisionId = null
    }
    for (const asset of content.assets)
      await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    await this.library.saveTemplate(document, replace?.baseRevisionId ?? null)
    return {
      id: document.documentId,
      revisionId: document.revisionId,
      missing: content.missing.length,
    }
  }

  /**
   * Reads a guide's file into the library (under its own id, or a new one when another working copy
   * has it), with the image files it names; validated as a whole by the library.
   */
  private async readGuide(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const content = await readGuideAuxx(bytes)
    const document = content.document
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      document.parentRevisionId = null
    }
    for (const asset of content.assets)
      await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    await this.library.saveGuide(document, replace?.baseRevisionId ?? null)
    return {
      id: document.documentId,
      revisionId: document.revisionId,
      missing: content.missing.length,
    }
  }

  /**
   * Reads a cost book's or an estimate's file into the library (under its own id, or a new one when
   * another working copy has it), with the files its header names. The library checks the header;
   * the Estimator validates and upgrades the rest when it opens the document.
   */
  private async readEstimator(
    kind: EstimatorEntryKind,
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const content = await readEstimatorAuxx(bytes, kind)
    const document = structuredClone(content.json)
    const assetIds = Array.isArray(document.assetIds) ? [...document.assetIds] : []
    delete document.assetIds
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      delete document.modifiedAt
    }
    for (const asset of content.assets)
      await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    await this.library.saveEstimatorDocument(
      document,
      replace?.baseRevisionId ?? null,
      undefined,
      assetIds,
    )
    return {
      id: document.documentId,
      revisionId: document.revisionId,
      missing: content.missing.length,
    }
  }

  /**
   * Reads a set's file into the library (under its own id, or a new one when another working
   * copy has it). Its members are not opened here: the PDF app resolves them when it shows the
   * set (`src/pdf/project/resolve.ts`).
   */
  private async readProject(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const { document, assets, records } = await readProjectAuxxContent(bytes)
    for (const asset of assets) await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
    }
    await this.library.saveProject(document, replace?.baseRevisionId ?? null)
    // Its sheet records (format 10 and 11) under the id the project got. A sheet that has records
    // there already (the same project opened again) keeps them: answered `conflict`. The ones
    // restored are what the file holds: not unwritten.
    const sheets = this.projectSheets
    if (records?.length && sheets) {
      const restored = await restoreProjectArchive(sheets, document.documentId, { records }).catch(
        () => null,
      )
      if (restored?.saved.length)
        await sheets.markSheetsWritten?.(document.documentId, restored.saved).catch(() => {})
    }
    return { id: document.documentId, revisionId: document.revisionId, missing: 0 }
  }

  /**
   * Reads a detail board's file into the library (under its own id, or a new one when another
   * working copy has it); validated as a whole by the library.
   */
  private async readBoard(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const { document } = await readBoardAuxx(bytes)
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      document.parentRevisionId = null
    }
    await this.library.saveBoard(document, replace?.baseRevisionId ?? null)
    return { id: document.documentId, revisionId: document.revisionId, missing: 0 }
  }

  /**
   * Reads the Company directory's file into the library (under its own id, or a new one when
   * another working copy has it); validated as a whole by the library.
   */
  private async readDirectory(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const { document } = await readDirectoryAuxx(bytes)
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      document.parentRevisionId = null
    }
    await this.library.saveDirectory(document, replace?.baseRevisionId ?? null)
    return { id: document.documentId, revisionId: document.revisionId, missing: 0 }
  }

  /** Reads a design file into the library; `replace` overwrites that working copy instead. */
  private async readDesign(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    return (await this.designFiles()).read(bytes, replace)
  }

  /** Reads a PDF document's file into the library; `replace` overwrites that working copy. */
  private async readPdf(
    bytes: Uint8Array,
    replace?: { id: string; baseRevisionId: string },
  ): Promise<{ id: string; revisionId: string; missing: number }> {
    const content = await readPdfAuxx(bytes)
    if (content.kind !== 'pdf') throw new PersistenceError('invalid', 'This is not a PDF document.')
    // Without the PDF app's reader (before the routes mount: recovery of a file this app wrote)
    // only the library's header check applies.
    const read = this.loadPdfReader
      ? (await this.loadPdfReader())(content.json)
      : { status: 'read' as string, errors: [] as string[] }
    if (read.status === 'refused')
      throw new PersistenceError('invalid', read.errors?.[0] ?? 'This PDF document is not valid.')
    // Stored as the file holds it: the PDF app upgrades an older document when it opens it.
    const document = structuredClone(content.json) as StoredPdfDocument
    const taken = Object.hasOwn((await this.library.readLibrary()).documents, document.documentId)
    if (replace) document.documentId = replace.id
    else if (taken) {
      document.documentId = globalThis.crypto.randomUUID()
      document.revisionId = globalThis.crypto.randomUUID()
      if (Object.hasOwn(document, 'parentRevisionId')) document.parentRevisionId = null
      delete document.modifiedAt
    }
    for (const asset of content.assets)
      await this.assets.put(asset.bytes, asset.mime).catch(() => {})
    await this.library.savePdf(document, replace?.baseRevisionId ?? null, !replace)
    return {
      id: document.documentId,
      revisionId: document.revisionId,
      missing: content.missing.length,
    }
  }

  /**
   * Recovery at start (D5): the main process asks about each working copy newer than its file;
   * for **Open the file as saved** the working copy is replaced by the file's content.
   */
  async recover(): Promise<void> {
    let choices: DesktopRecoveryChoice[]
    try {
      choices = await this.bridge.documents.recover()
    } catch {
      return
    }
    for (const choice of choices) {
      if (choice.choice !== 'file') continue
      try {
        const current = this.storage.documents()[choice.documentId]
        if (!current) continue
        const link = this.links.get(choice.documentId)
        if (choice.kind === 'pdf' && link && linkFormat(link) === 'pdf') {
          // A `.pdf` as saved is opened as the PDF app opens a file (D7); the working copy with
          // the unsaved changes goes to Trash, where it can still be restored.
          await this.bridge.files.readFile(choice.path)
          await this.library.trash(choice.documentId, current.revisionId)
          await this.openPaths([choice.path])
          continue
        }
        const bytes = await this.bridge.files.readFile(choice.path)
        const replace = { id: choice.documentId, baseRevisionId: current.revisionId }
        const stored = await this.readFile(choice.kind, bytes, replace)
        this.links.set(
          stored.id,
          await this.bridge.documents.linkFile(stored.id, choice.path, stored.revisionId),
        )
      } catch (error) {
        await this.message(
          'error',
          `${fileNameOf(choice.path)} could not be opened; the unsaved changes were kept.`,
          openErrorMessage(error),
        )
      }
    }
    await this.storage.settled()
    this.notify()
  }

  // ── Recent files and settings ─────────────────────────────────────────────────────────────

  /** The recent files, without those whose documents are all in Trash or deleted. */
  async recentFiles(): Promise<UserFile[]> {
    return (await this.bridge.files.recentFiles()).filter((file) => !this.deletedFile(file.path))
  }
  /**
   * Whether `path` is only the file of documents in Trash or deleted. Opening such a file again
   * would import it as a new document, so Recent leaves it out; the file itself stays.
   */
  private deletedFile(path: string): boolean {
    const documents = this.storage.documents()
    let linked = false
    for (const [id, link] of this.links) {
      if (!samePath(link.path, path)) continue
      const entry = documents[id]
      if (entry && !entry.trashed) return false
      linked = true
    }
    return linked
  }
  async removeRecentFile(path: string): Promise<void> {
    await this.bridge.files.removeRecentFile(path)
    this.notify()
  }
  async writeInterval(): Promise<number | null> {
    return (await this.bridge.files.settings()).fileWriteIntervalMinutes
  }
  async setWriteInterval(minutes: number | null): Promise<void> {
    await this.bridge.files.setSettings({ fileWriteIntervalMinutes: minutes })
    this.notify()
  }

  // ── New documents: the Save in row ────────────────────────────────────

  newDocumentFolder(kind: DocumentKind): Promise<string> {
    return this.bridge.files.newDocumentFolder(kind)
  }
  chooseFolder(current?: string): Promise<string | null> {
    return this.bridge.files.showFolderDialog({
      title: 'Save in',
      buttonLabel: 'Choose',
      ...(current ? { defaultPath: current } : {}),
    })
  }
  freeFileName(folder: string, fileName: string): Promise<string> {
    return this.bridge.files.freeFileName(folder, fileName)
  }
  writeBeside(id: string, fileName: string, bytes: Uint8Array): Promise<UserFile> {
    const kind = this.storage.documents()[id]?.kind ?? this.shown.get(id)?.kind ?? 'pdf'
    return this.bridge.files.writeBesideDocument(id, fileName, bytes, kind)
  }
  async defaultFolder(): Promise<string | null> {
    return (await this.bridge.files.settings()).newDocumentFolder
  }
  async setDefaultFolder(folder: string | null): Promise<void> {
    await this.bridge.files.setSettings({ newDocumentFolder: folder })
    this.notify()
  }
}
