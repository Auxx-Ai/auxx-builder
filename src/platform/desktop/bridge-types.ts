/**
 * The API the desktop app's preload script exposes to the renderer as `window.auxxDesktop`
 * (desktop app plan, D4). Both sides compile against this file: `desktop/preload/preload.ts`
 * builds the object, the desktop platform factory (`src/platform/desktop/`) reads it. Types only:
 * nothing here may import from `desktop/` or hold run-time values, so the web and Shopify bundles never
 * carry it.
 *
 * DT-2 exposes what the shell knows; DT-3 adds `documents` and `files` (documents as files), each
 * in its own section below; DT-5 adds the updater (`updates`). AG-3 adds `agent`, the desktop MCP
 * endpoint, and raises `bridgeVersion` to 2. CL-4 adds `cloud`, the account through the main
 * process, and raises it to 3. PS-5 adds `sheets`, a project's sheet files and sheet records in its
 * working folder, and raises it to 4. PS-12 adds the project's full archive to `sheets`
 * (`exportArchive`, `readArchiveProject`, `importArchive`: `.auxx` format 11, streamed in the main
 * process) and raises it to 5. The default PDF app adds the optional `defaultPdfApp`, no version
 * step: an older preload just lacks it. Tile windows add the optional `tileWindows`, no version
 * step either. Document windows add the optional `windows` and the optional working-copy change
 * feed of `documents`, no version step. Project folders add the optional `projectFolders`, no
 * version step. Project in a workspace adds `readSync`, `applySync`, `readHeads`, `writeHeads`,
 * `fileSizes` and `deleteFiles` to `sheets` and raises it to 6. `RD-7` adds the optional piecewise
 * write of `files` (`beginWrite`, `writeChunk`, `endWrite`, `abortWrite`), no version step.
 */
import type {
  AnalyticalSolveRequest,
  AnalyticalSolveResponse,
} from '../../cloud/contract/analytical-solve'
import type { WindowBounds } from '../../app-windows/window-bounds'
import type { DefaultPdfAppHost } from '../default-pdf-app'
import type { AgentClientSetupHost } from '../agent-clients'
import type { TileWindowDisplay, TileWindowPlacement } from '../../app-windows/tile-window-host'
import type { NewVersionHost } from '../new-version'
import type { UpdateHost } from '../update-status'
import type {
  ExistingFilesChoice,
  FolderFile,
  FolderFileState,
  FolderSourceKey,
  ProjectFolderBound,
  ProjectFolderChange,
  ProjectFolderHintPlace,
  ProjectFolderHintResolved,
  ProjectFolderStatus,
} from '../project-folders'
import type {
  DocumentFileClaim,
  DocumentWindowPlacement,
  DocumentWindowRecentReport,
  DocumentWindowState,
  DocumentWindowSummary,
  DocumentWindowTarget,
} from '../../app-windows/document-window-host'

/** The operating systems the desktop app runs on (`process.platform` values). */
export type DesktopOs = 'darwin' | 'win32' | 'linux'

export interface AuxxDesktopBridge {
  /** Bumped when the bridge changes shape, so a renderer can refuse an older preload. */
  readonly bridgeVersion: 6
  readonly platform: DesktopOs
  /** The app's version (the repository's release version). */
  readonly appVersion: string
  /** Working copies and their files. */
  readonly documents: AuxxDesktopDocuments
  /** Native dialogs, reading and writing user files, recent files, settings. */
  readonly files: AuxxDesktopFiles
  /** A project's sheet files and sheet records (`working/<projectId>/`, SH11). */
  readonly sheets: AuxxDesktopSheets

  // --- Updates ---
  /** The self-update (plan D8): present only in a packaged app with updates enabled. */
  readonly updates?: UpdateHost
  /** The new version notice: present only in packaged Auxx PDF as its own app. */
  readonly newVersion?: NewVersionHost

  // --- Default PDF app ---
  /** Which app opens PDFs and Make default: present on macOS and Windows. */
  readonly defaultPdfApp?: DefaultPdfAppHost

  // --- Tile windows ---
  /** The tile windows' operating system side (TW13, TW14); absent in an older preload. */
  readonly tileWindows?: AuxxDesktopTileWindows

  // --- Document windows ---
  /** A window per project or loose document; absent in an older preload. */
  readonly windows?: AuxxDesktopWindows

  // --- Project folders ---
  /** Folders on disk bound to projects; absent in an older preload. */
  readonly projectFolders?: AuxxDesktopProjectFolders

  // --- Agents ---
  /** The desktop MCP endpoint. */
  readonly agent: AuxxDesktopAgent

  // --- Cloud ---
  /** The account and the cloud API through the main process; absent when the app has no API. */
  readonly cloud?: AuxxDesktopCloud

  // --- Structural analytical offline solver (AMS-6A) ---
  /** Runs the local OOFEM sidecar in the main process; absent in older preloads. */
  readonly analyticalSolve?: (request: AnalyticalSolveRequest) => Promise<AnalyticalSolveResponse>
}

// ---------------------------------------------------------------------------------------------
// DT-3: documents as files (desktop app plan, D5, D6, D9)
// ---------------------------------------------------------------------------------------------

/**
 * `set` since PDF-5b: a set's working copy stays inline in the index, as a PDF's header. `template`
 * since `TPL-1`: a PDF template, inline in the index as a set. `cost-book` and `estimate` since
 * `ES-S4`: the header inline in the index and the body in the body store, as a PDF document's;
 * written to an `.auxx` file (format 5). `guide` since `TG-1`: a company takeoff guide, inline in
 * the index as a template; written to an `.auxx` file (format 6). `board` since `DB-1`: a detail
 * board, inline in the index as a guide; written to an `.auxx` file (format 7). `directory` since
 * `PH-7`: the Company directory, inline in the index as a guide; written to an `.auxx` file (format
 * 9).
 */
export type DesktopDocumentKind =
  | 'design'
  | 'pdf'
  | 'project'
  | 'template'
  | 'cost-book'
  | 'estimate'
  | 'guide'
  | 'board'
  | 'directory'

/** A file's size and modification time, as last written or opened by the app. */
export interface DesktopFileStamp {
  size: number
  mtimeMs: number
}

/**
 * What a document's file is: a PDF document opened from a `.pdf`, or created as one, is written
 * into that PDF; everything else (and PDF documents linked to an `.auxx` before, until Save As) is
 * an `.auxx`.
 */
export type DesktopFileFormat = 'pdf' | 'auxx'

/** The file a document's working copy is written to (`working/<id>/file.json`). */
export interface DesktopFileLink {
  path: string
  /**
   * The file's format. Links saved before it have none: the main process reads it from the path's
   * extension (`normalizeLink`).
   */
  kind: DesktopFileFormat
  /** The file's stamp after the app last wrote or opened it; null when it could not be read. */
  stamp: DesktopFileStamp | null
  /** The document revision the file holds (D9); null when unknown. */
  fileRevisionId: string | null
  /** When the app last wrote the file (ISO time); on open, the file's modification time. */
  writtenAt: string | null
}

/**
 * The library index the renderer writes to `working/index.json`: the library collection without
 * the designs' and projects' documents (each in `working/<id>/design.json` or
 * `working/<id>/project.json`), and per document what the main process reads (dirty and recovery
 * checks) without parsing documents.
 */
export interface DesktopWorkingIndex {
  format: 1
  /**
   * The library collection, each design and project entry's `document` replaced by null once its
   * own file is written (until then, and in an index written before projects moved out, the entry
   * keeps its document).
   */
  collection: unknown
  documents: Record<
    string,
    {
      kind: DesktopDocumentKind
      name: string
      revisionId: string
      trashed: boolean
      /** The working copy of a cloud document: saved to the cloud, a file optional. */
      cloud?: true
    }
  >
}

/**
 * What `loadWorkingCopies` returns: the stored index and the document JSON of every design and
 * project the index names whose own file exists (`design.json` or `project.json`).
 */
export interface DesktopWorkingCopies {
  index: string | null
  designs: Record<string, string>
}

/** The kinds whose document is a working file of its own, not in the index. */
export type DesktopWorkingFileKind = 'design' | 'project'

/**
 * Why a file is written: the user's Save or Save As, the interval, closing a document or the app,
 * or a document created with a **Save in** folder (`create`). Only Save and Save As ever ask for a
 * location (D8).
 */
export type DesktopWriteReason = 'save' | 'save-as' | 'interval' | 'close' | 'quit' | 'create'

/** Where a new document's file goes (D9): a folder the main process handed out and a file name. */
export interface DesktopNewFileLocation {
  folder: string
  /** A plain file name with its extension (`A-101.pdf`); no folder. */
  fileName: string
}

export interface DesktopWriteRequest {
  documentId: string
  kind: DesktopDocumentKind
  /** The document's name: the suggested file name when a location is asked for. */
  name: string
  /** The revision packed in `bytes`. */
  revisionId: string
  /** The packed file: an `.auxx`, or the PDF itself (`format` `pdf`). */
  bytes: Uint8Array
  /** What `bytes` are, and so the extension of an asked-for location. */
  format: DesktopFileFormat
  reason: DesktopWriteReason
  /** `create` only: the file to write (a free name in that folder), without a question. */
  location?: DesktopNewFileLocation
}

export type DesktopWriteResult =
  | { status: 'written'; link: DesktopFileLink }
  /** The user cancelled a location or changed-on-disk question. */
  | { status: 'cancelled' }
  /** An interval, close or quit write of a document with no file: it stays in its working copy. */
  | { status: 'skipped' }
  | { status: 'failed'; message: string }

export interface DesktopRecoveryChoice {
  documentId: string
  kind: DesktopDocumentKind
  path: string
  /** `restore`: keep the working copy; `file`: replace it with the file as saved. */
  choice: 'restore' | 'file'
}

/** The main process asks the renderer to write the documents that need it. */
export interface DesktopFlushRequest {
  token: string
  reason: 'interval' | 'quit'
  /**
   * Document windows: `own` writes only the documents this window holds; `all` (the default, and a
   * single window's) every document that needs it except `skip`, the library ids other windows hold
   * and write themselves.
   */
  scope?: 'own' | 'all'
  skip?: string[]
}

/**
 * Another window's working-copy write, forwarded by the main process (document windows, DW3:
 * several renderers share one library): a design's or project's document, then the index that
 * names it. `generation` counts the index writes main has seen.
 */
export type DesktopWorkingChange =
  | {
      type: 'design'
      documentId: string
      json: string
      kind: DesktopWorkingFileKind
    }
  /**
   * A design's save as a journal entry: `json` is its `DesignRecordChanges`, from revision
   * `baseRevisionId` to `revisionId`.
   */
  | {
      type: 'changes'
      documentId: string
      baseRevisionId: string
      revisionId: string
      json: string
    }
  | { type: 'index'; json: string; generation: number }

export interface AuxxDesktopDocuments {
  loadWorkingCopies(): Promise<DesktopWorkingCopies>
  writeWorkingIndex(json: string): Promise<void>
  /** Writes a design's (`design.json`, the default) or a project's (`project.json`) document. */
  writeWorkingDesign(documentId: string, json: string, kind?: DesktopWorkingFileKind): Promise<void>
  /** Removes a document's working copy folder, its file link included. */
  removeWorkingCopy(documentId: string): Promise<void>
  /**
   * PRS8: appends a design's save of a few records to its journal (`json`, its
   * `DesignRecordChanges`, from `baseRevisionId` to `revisionId`). False: not appended; write the
   * design whole. Absent in an older preload (every save is whole).
   */
  appendWorkingChanges?(
    documentId: string,
    baseRevisionId: string,
    revisionId: string,
    json: string,
  ): Promise<boolean>
  /** PRS8: a design's working copy as stored now (its journal replayed); null when it has none. */
  readWorkingDesign?(documentId: string): Promise<string | null>
  readPdfBody(documentId: string): Promise<string | null>
  writePdfBody(documentId: string, json: string): Promise<void>
  removePdfBody(documentId: string): Promise<void>
  pdfBodyIds(): Promise<string[]>

  /** Every document's file link, by document id. */
  links(): Promise<Record<string, DesktopFileLink>>
  /**
   * Records that the working copy came from the file at `path` holding `revisionId` (an open);
   * null: the file does not hold the working copy (its next write is due).
   */
  linkFile(documentId: string, path: string, revisionId: string | null): Promise<DesktopFileLink>
  /**
   * Move to project: moves document `documentId`'s file into the folder of document `besideId`'s
   * file and links it there; null when either has no file.
   */
  moveBeside(documentId: string, besideId: string): Promise<DesktopFileLink | null>
  /**
   * Writes a packed document to its file. Asks where only on Save of a document with no file and
   * on Save As; asks what to do when the file changed on disk.
   */
  writeFile(request: DesktopWriteRequest): Promise<DesktopWriteResult>
  /** Asks about each working copy newer than its file (start of the app); returns the answers. */
  recover(): Promise<DesktopRecoveryChoice[]>
  /** Interval and quit writes; answer each with `flushDone(token)`. Returns the unsubscribe. */
  onFlushRequest(listener: (request: DesktopFlushRequest) => void): () => void
  flushDone(token: string): void
  /** Files to open (double-click, Open With, Dock drop, second launch). Returns the unsubscribe. */
  onOpenFiles(listener: (paths: string[]) => void): () => void
  /**
   * Document windows: other windows' working-copy writes, forwarded; absent in an older preload
   * (one window, no other writer). Returns the unsubscribe.
   */
  onWorkingCopiesChanged?(listener: (change: DesktopWorkingChange) => void): () => void
  /**
   * The index generation main has written. Its answer comes after every change forwarded before
   * it (one IPC channel, in order), so awaiting it brings this renderer's library up to date.
   */
  workingGeneration?(): Promise<number>
}

/** A file the user manages: where it is and what it is called. */
export interface DesktopUserFile {
  path: string
  name: string
}

export interface DesktopFileFilter {
  name: string
  extensions: string[]
}

export interface DesktopSettings {
  /** Minutes between file writes; null is Off (Save and close only). */
  fileWriteIntervalMinutes: number | null
  /**
   * "Default folder for new documents": the folder the **Save in** row starts in; null is **Last
   * used** (the folder used last for that kind, else Documents).
   */
  newDocumentFolder: string | null
  /** The folder a document of each kind was last created in (set by the main process). */
  lastFolders: Partial<Record<DesktopDocumentKind, string>>
}

export interface AuxxDesktopFiles {
  /** The native Open dialog; empty when cancelled. */
  showOpenDialog(options: { filters: DesktopFileFilter[]; multiple?: boolean }): Promise<string[]>
  /** The native Save dialog; null when cancelled. */
  showSaveDialog(options: {
    suggestedName: string
    filters: DesktopFileFilter[]
  }): Promise<string | null>
  /**
   * The native folder dialog (Export set): `title` heads it; the folder, or null when cancelled.
   * Only a folder it returned can be written into (`writeFolderFile`).
   */
  showFolderDialog(options: {
    title: string
    /** The folder it opens in; absent: Documents. */
    defaultPath?: string
    /** The confirm button; absent: Export here. */
    buttonLabel?: string
  }): Promise<string | null>
  /**
   * The folder the **Save in** row of a new document of `kind` starts in: the default folder
   * setting, else the folder used last for that kind, else Documents. The app may create a file in
   * it (`writeFile` with a `location`).
   */
  newDocumentFolder(kind: DesktopDocumentKind): Promise<string>
  /**
   * `fileName` in `folder` if no file has it, else the first free `<name> 2.<ext>`,
   * `<name> 3.<ext>`, … (D9's name collision).
   */
  freeFileName(folder: string, fileName: string): Promise<string>
  readFile(path: string): Promise<Uint8Array>
  /**
   * An `.auxx` file's size and what its manifest names, from its first bytes only (Open sends
   * project archives to the streamed import). Null when the manifest does not say. Optional (no
   * bridge version step): absent, Open reads every file as before.
   */
  auxxHead?(path: string): Promise<DesktopAuxxHead | null>
  /** Writes a file the user chose (an export) atomically. */
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  /**
   * A file the user chose written in pieces, for a large `Blob` that is not read whole:
   * `beginWrite` takes a path the Save dialog returned and answers a token; `writeChunk` appends;
   * `endWrite` renames the finished file over the target atomically; `abortWrite` drops it, leaving
   * the target as it was. A failed piece drops the write too. Optional (no bridge version step):
   * absent, the file is written whole with `writeFile`.
   */
  beginWrite?(path: string): Promise<string>
  writeChunk?(token: string, bytes: Uint8Array): Promise<void>
  endWrite?(token: string): Promise<void>
  abortWrite?(token: string): Promise<void>
  /**
   * Writes `name` (a plain file name, no folder) into a folder `showFolderDialog` returned,
   * atomically, replacing a file of that name.
   */
  writeFolderFile(folder: string, name: string, bytes: Uint8Array): Promise<void>
  /**
   * Writes an export (`fileName`, a plain file name) into the folder of document `documentId`'s own
   * file under a free name (`<name> 2.<ext>`, …), without a dialog (decision 3); a document with no
   * file yet writes into the **Save in** folder of `kind`.
   */
  writeBesideDocument(
    documentId: string,
    fileName: string,
    bytes: Uint8Array,
    kind: DesktopDocumentKind,
  ): Promise<DesktopUserFile>
  /** Adds a file to the recent files (and the system's recent documents). */
  addRecentFile(path: string): Promise<void>
  /** Takes a file off the recent files. */
  removeRecentFile(path: string): Promise<void>
  recentFiles(): Promise<DesktopUserFile[]>
  revealInFolder(path: string): Promise<void>
  /** The path of a dropped or picked `File` (Electron's `webUtils.getPathForFile`); '' if none. */
  pathForFile(file: File): string
  /** A native message box with one OK button. */
  showMessage(options: {
    type: 'info' | 'warning' | 'error'
    message: string
    detail?: string
  }): Promise<void>
  /**
   * An AI agent's import of the file at absolute `path` (a `.pdf` or `.auxx`; improvement plan
   * IM-7): main resolves it to the real file, asks the user by that file's name and then reads it
   * once. Its name and bytes, or null when the user refused. Rejects with the reason for a relative
   * path, a missing file, another kind of file or one over `maxImportBytes`.
   */
  importAgentFile(path: string): Promise<{ fileName: string; bytes: Uint8Array } | null>
  /**
   * The folders AI agents may read images in, as real paths. `addAgentFolder` opens main's folder
   * dialog and grants the folder chosen (the list after); `removeAgentFolder` takes one back.
   */
  agentFolders(): Promise<string[]>
  addAgentFolder(): Promise<string[]>
  removeAgentFolder(folder: string): Promise<string[]>
  /**
   * An image file an agent named by absolute `path`, read by main only inside a granted folder
   * after following every link; rejects with the reason (outside the grants, naming the setting;
   * not an image; over `maxImageFileBytes`).
   */
  readAgentImage(path: string): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }>
  /** The image files directly in `folder` (inside a grant), by name; rejects with the reason. */
  listAgentImages(
    folder: string,
  ): Promise<{ path: string; fileName: string; modifiedAt: string; size: number }[]>
  settings(): Promise<DesktopSettings>
  setSettings(change: Partial<DesktopSettings>): Promise<DesktopSettings>
}

// ---------------------------------------------------------------------------------------------
// PS-5: project sheet files and records
// ---------------------------------------------------------------------------------------------

/**
 * One sheet of an autosave flush as the renderer sends it: the records and summary already as the
 * JSON to store (`SheetRecords`, `SheetSummary` of `src/persistence/project-sheet-storage.ts`,
 * revisions assigned by the renderer), or null for a deletion. Main reads nothing of them but the
 * stored records' `revision`, to compare with `baseRevision`.
 */
export interface DesktopSheetFlushItem {
  sheetId: string
  /** The revision the renderer read; null: none (a new sheet). */
  baseRevision: string | null
  /** The new records' revision (null with `records` null). */
  revision: string | null
  records: string | null
  summary: string | null
}

/** `putIntakeJournal`'s answer. */
export type DesktopIntakeJournalPut =
  | { status: 'written' }
  | { status: 'stale'; stored: string | null }

export type DesktopSheetAnswer = {
  sheetId: string
  status: 'saved' | 'conflict'
  /** `saved`: the new revision (null when deleted); `conflict`: the stored one (null: none). */
  revision: string | null
}

/** An interrupted save found at start or on first use: replayed, or set aside unread. */
export interface DesktopSheetRecovery {
  projectId: string
  status: 'replayed' | 'unreadable'
  sheetIds: string[]
}

/**
 * The project folder of SH11 in the working copies: `working/<projectId>/` holds `project.json`
 * (the register and setup), `sheets/<sha256>.pdf` (sheet files, written once), `records/<sheet>.json`
 * and `summaries/<sheet>.json` (one per sheet, only changed ones written), `pending.json` (the
 * journal of a save in progress) and `unwritten.json` (sheets changed since the project's file was
 * last written). Main checks every id and never leaves the folder.
 */
export interface AuxxDesktopSheets {
  /** Writes a sheet file once; refused when its bytes do not hash to `sha256`. */
  writeFile(projectId: string, sha256: string, bytes: Uint8Array): Promise<void>
  readFile(projectId: string, sha256: string): Promise<Uint8Array | null>
  /** Of `sha256s`, the ones the project folder does not hold, in order. */
  missingFiles(projectId: string, sha256s: string[]): Promise<string[]>
  /**
   * Deletes the sheet files not in `referenced` that have gone unreferenced for `graceMs`, counted
   * from the later of their write and the first scan that found them unreferenced; their ids.
   */
  releaseFiles(projectId: string, referenced: string[], graceMs: number): Promise<string[]>
  /** The size in bytes of those of `sha256s` the project folder holds (PW16). */
  fileSizes(projectId: string, sha256s: string[]): Promise<Record<string, number>>
  /** Deletes these sheet files now, with no grace period; the ids deleted (PW16). */
  deleteFiles(projectId: string, sha256s: string[]): Promise<string[]>
  /** The stored records JSON of those of `sheetIds` that have any, by sheet id. */
  readRecords(projectId: string, sheetIds: string[]): Promise<Record<string, string>>
  sheetIds(projectId: string): Promise<string[]>
  /** One flush: journaled, then each matching sheet written; answered per sheet, in order. */
  saveRecords(projectId: string, items: DesktopSheetFlushItem[]): Promise<DesktopSheetAnswer[]>
  /** Every stored summary JSON of the project. */
  summaries(projectId: string): Promise<string[]>
  /** The stored summaries of those of `sheetIds` that have one, as JSON. */
  readSummaries(projectId: string, sheetIds: string[]): Promise<string[]>
  /** The project folders holding sheet files, records, summaries or intake journal entries. */
  projectIds(): Promise<string[]>
  /**
   * Removes the project's sheet files, records, summaries, journal and intake journal (not
   * `project.json`).
   */
  deleteProject(projectId: string): Promise<void>
  unwritten(projectId: string): Promise<string[]>
  markWritten(projectId: string, sheetIds: string[]): Promise<void>
  /** Replays (or sets aside) every interrupted save; what it found since the app started. */
  recover(): Promise<DesktopSheetRecovery[]>
  /**
   * The project's `sync.json`, any interrupted write applied first: `{ format: 1, files: [id,
   * entry][], sheets: [id, entry][] }`, or null when there is none.
   */
  readSync(projectId: string): Promise<string | null>
  /**
   * Applies `SheetSyncChanges`, as JSON, to `sync.json`: journaled, then written. Refused when it
   * is not a patch's shape; the entries themselves are the renderer's to check.
   */
  applySync(projectId: string, patch: string): Promise<void>
  /** The project's `heads.json`, the cloud's sheet heads as last read; null when there is none. */
  readHeads(projectId: string): Promise<string | null>
  /** Writes `heads.json` whole. */
  writeHeads(projectId: string, heads: string): Promise<void>

  // --- IR-7: the intake journal, `intake/<id>.json` in the folder ---

  /** The stored entries' JSON of `projectId`'s folder, or of every project folder when null. */
  intakeJournals(projectId: string | null): Promise<string[]>
  /**
   * Writes entry `id` (`json`, the renderer's serialization, with `revision` in it), atomically,
   * when `revision` is newer than the stored entry's, or is 1 with none stored
   * (`intakeJournalWritable`); otherwise answers `stale` with the stored JSON (null: none).
   */
  putIntakeJournal(
    projectId: string,
    id: string,
    revision: number,
    json: string,
  ): Promise<DesktopIntakeJournalPut>
  deleteIntakeJournal(projectId: string, id: string): Promise<void>

  // --- PS-12: the project's full archive (`.auxx` format 11), streamed in main ---

  /**
   * Writes the project's full archive to `request.path` (a path a Save dialog returned in this
   * run), atomically, with every sheet file of `request.sha256s` read from the project's folder
   * one at a time (`src/persistence/auxx-archive-zip.ts`); the bytes never cross IPC.
   */
  exportArchive(projectId: string, request: DesktopArchiveExport): Promise<DesktopArchiveExported>
  /** The `project.json` of the archive at `path` (an `.auxx`), without reading its files. */
  readArchiveProject(path: string): Promise<string>
  /**
   * Reads the archive at `path`, writing its sheet files (SHA-256 checked) into project
   * `projectId`'s folder as they arrive; the project, records and Home files come back unvalidated.
   */
  importArchive(path: string, projectId: string): Promise<DesktopArchiveImported>
}

/** What an `.auxx` file is, read from its first bytes (`AuxxDesktopFiles.auxxHead`). */
export interface DesktopAuxxHead {
  /** The file's size. */
  bytes: number
  /** The manifest's `formatVersion`. */
  formatVersion: number
  /** The manifest's `kind` (`project`, `design`, …), or null when it names none. */
  kind: string | null
}

/** A Home file of a project archive (`id` the SHA-256 of `bytes`). */
export interface DesktopArchiveAsset {
  id: string
  mime: string
  bytes: Uint8Array
}

/** What the renderer sends for a full archive: the parts validated and serialized. */
export interface DesktopArchiveExport {
  path: string
  projectJson: string
  recordsJsonl: string | null
  /** Every register revision's sheet file, in register order. */
  sha256s: string[]
  assets: DesktopArchiveAsset[]
}

export interface DesktopArchiveExported {
  /** The sheet files written. */
  sheets: string[]
  /** Sheet files the folder lacks (or holds with other content). */
  missing: string[]
  /** The archive's size. */
  bytes: number
}

export interface DesktopArchiveImported {
  projectJson: string
  recordsJsonl: string | null
  assets: DesktopArchiveAsset[]
  /** The sheet files written into the project's folder. */
  sheets: string[]
  /** Sheet files the archive lists but does not hold. */
  missing: string[]
}

// ---------------------------------------------------------------------------------------------
// AG-3: the desktop MCP endpoint
// ---------------------------------------------------------------------------------------------

/** A tool as the renderer lists it (`describeAgentTools` in `src/agent/core/registry.ts`). */
export interface DesktopAgentTool {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
}

/** A tool's answer as plain JSON (`AgentResult` in `src/agent/core/types.ts`). */
export type DesktopAgentResult =
  | { ok: true; value: unknown; undoLabel?: string }
  | { ok: false; reason: string; refusedIds?: string[] }

/** A client asks to control the app for the first time in this app session. */
export interface DesktopAgentConsentRequest {
  /** The client's `clientInfo.name` (`claude-ai`, `claude-code`, …). */
  clientId: string
  /** What the dialog names: "Claude Desktop", "Claude Code" or the client's own title. */
  clientName: string
}

/** One MCP session of a client. */
export interface DesktopAgentClient {
  /** The MCP session id. */
  id: string
  clientName: string
  /** The user allowed the client in this app session. */
  allowed: boolean
  /** The user refused this session; `allow` lets it in. Neither flag: not asked yet (no call). */
  denied: boolean
}

export interface DesktopAgentStatus {
  /** The endpoint listens ("Allow AI agents" is on and it started). */
  listening: boolean
  /** Why it could not start, when it could not. */
  error: string | null
  clients: DesktopAgentClient[]
}

/** How an MCP client starts the stdio shim (`desktop/agent-shim/auxx-mcp.ts`). */
export interface DesktopAgentConfiguration {
  /** The server's name in the AI apps' configuration: `auxx-desktop`, `auxx-desktop-dev` unpackaged. */
  name: string
  /** The app's own executable, run as Node. */
  command: string
  /** The shim and the endpoint file it reads. */
  args: string[]
  env: Record<string, string>
}

export type {
  AgentClientApp as DesktopAgentClientApp,
  AgentClientFile as DesktopAgentClientFile,
  AgentClientWrite as DesktopAgentClientWrite,
  AgentRemoteServer as DesktopAgentRemoteServer,
  ClaudeExtensionResult as DesktopClaudeExtensionResult,
  ClaudeExtensionStatus as DesktopClaudeExtensionStatus,
} from '../agent-clients'
/** D-17 in the main process (`desktop/main/agent-clients.ts`). */
export type AuxxDesktopAgentClients = AgentClientSetupHost

/** What the renderer answers for the main process; `call` and `consent` may take their time. */
export interface DesktopAgentHandlers {
  /** The tool list (OP3: a fixed list; it may wait for the in-app runner's descriptions). */
  listTools(): DesktopAgentTool[] | Promise<DesktopAgentTool[]>
  /**
   * One call. `held`: the main process routed it to this window because the window holds its
   * document (OP2: run on the open document, never in the in-app runner).
   */
  call(
    name: string,
    input: unknown,
    options?: { readonly held?: boolean },
  ): Promise<DesktopAgentResult>
  consent(request: DesktopAgentConsentRequest): Promise<boolean>
  /**
   * Whether this window's open document answers to `documentId` (a cloud id, a Sheets tab's id,
   * a sheet file), for routing a call that names it (DW12). Absent: never.
   */
  holds?(documentId: string): boolean
}

export interface AuxxDesktopAgent {
  /** Answers tool listing, tool calls and consent requests until the returned stop is called. */
  serve(handlers: DesktopAgentHandlers): () => void
  /** The renderer's tool list changed (MCP `notifications/tools/list_changed`). */
  toolsChanged(): void
  /** "Allow AI agents" changed: the endpoint starts or stops, and the choice is kept for start-up. */
  setEnabled(enabled: boolean): Promise<DesktopAgentStatus>
  status(): Promise<DesktopAgentStatus>
  /** Connections and listening changes. Returns the unsubscribe. */
  onStatus(listener: (status: DesktopAgentStatus) => void): () => void
  /** Ends one session, or every session; the client is asked again when it reconnects. */
  disconnect(sessionId?: string): Promise<void>
  /** Allows the client of a session the user refused. */
  allow(sessionId: string): Promise<void>
  configuration(): Promise<DesktopAgentConfiguration>
  /** One-click setup of the AI apps; absent in older apps. */
  readonly clients?: AuxxDesktopAgentClients
  /**
   * Document windows: one renderer joins the person's user room for agents, elected by the main
   * process; absent in older apps (the renderer then joins).
   */
  readonly userRoom?: AuxxDesktopUserRoom
}

/** A document another window of the app has open, as the main process's registry has it. */
export interface DesktopWindowOpenDocument {
  kind: string
  libraryId: string
  filePath?: string
}

/**
 * The user room host election and its relays. Calls are plain data: the user room protocol's `call`
 * message (`src/cloud/contract/user-room.ts`) and its `RoomToolResult`.
 */
export interface AuxxDesktopUserRoom {
  /**
   * Offers this renderer as the user room's host; `listener` hears whether it hosts now, at once
   * when the main process answers and on every hand-over. The returned function withdraws.
   */
  candidate(listener: (host: boolean) => void): () => void
  /** The documents the other windows have open (sent to the host only). */
  onOthers(listener: (documents: DesktopWindowOpenDocument[]) => void): () => void
  /**
   * The host runs a relayed call on the window holding `libraryId`: its result, or null when no
   * other window serves it (the host runs it itself).
   */
  forward(libraryId: string, call: unknown): Promise<unknown>
  /** Answers calls the host forwards to this window, until the returned stop is called. */
  serve(run: (call: unknown) => Promise<unknown>): () => void
  /** The host's remote clients changed (the "Agent connected" chip of every window). */
  setClients(names: string[]): void
  onClients(listener: (names: string[]) => void): () => void
}

// ---------------------------------------------------------------------------------------------
// CL-4: the cloud account. The same shapes as `DesktopCloudHost` in `src/cloud/desktop-cloud.ts`,
// which the platform hands the entry.
// ---------------------------------------------------------------------------------------------

/** A request to the cloud API (or a presigned storage URL) that the main process sends. */
export interface DesktopCloudRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: string | Uint8Array | null
  /** Attach the session's bearer token (false for a presigned URL). */
  authenticated: boolean
}

export interface DesktopCloudResponse {
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

export type DesktopSignInResult =
  | { status: 'signed-in' }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

export interface AuxxDesktopCloud {
  /** The API's origin (`https://api.builder.auxx.ai`, or `AUXX_DESKTOP_API_URL`). */
  readonly apiBase: string
  /**
   * Sends a request: to the API with the keychain's bearer token, to a presigned storage URL
   * without; anything else is refused. Rejects when no answer came.
   */
  fetch(request: DesktopCloudRequest): Promise<DesktopCloudResponse>
  /** Opens the system browser on the API's sign-in and waits for the loopback redirect. */
  signIn(): Promise<DesktopSignInResult>
  cancelSignIn(): void
  /** Revokes the session on the server and removes the token from the keychain. */
  signOut(): Promise<void>
  /**
   * Document windows: a sign-in or sign-out in any window, announced to every window; absent in
   * older apps.
   */
  onSessionChanged?(listener: (signedIn: boolean) => void): () => void
}

// ---------------------------------------------------------------------------------------------
// Tile windows
// ---------------------------------------------------------------------------------------------

/** What the renderer sets of a tile window; an absent field stays as it is. */
export interface DesktopTileWindowSettings {
  /** `<tab> — <document>` (TW14). */
  title?: string
  fullScreen?: boolean
  /** The document's file in the title bar and Window menu on macOS; null for none. */
  representedFile?: string | null
}

/**
 * The main process's side of tile windows. The renderer opens a tile window itself with
 * `window.open('about:blank', 'auxx-tile-<id>', features)` (`src/platform/tile-window-frame.ts`),
 * which the main process allows for the app's own visible windows only; these place, name and
 * report it. `id` is the window's `WorkspaceWindow.id`.
 */
export interface AuxxDesktopTileWindows {
  /** Sets a tile window's title, full screen or represented file; sent before `window.open` too. */
  configure(id: string, settings: DesktopTileWindowSettings): void
  close(id: string): void
  setBounds(id: string, bounds: WindowBounds): void
  /** Brings a tile window to the front (restored when minimized) and focuses it. */
  focus(id: string): void
  placement(id: string): Promise<TileWindowPlacement | null>
  displays(): Promise<readonly TileWindowDisplay[]>
  /** A tile window closed (not when the app quits or its opener goes away). */
  onClosed(listener: (id: string) => void): () => void
  onPlacementChanged(listener: (id: string, placement: TileWindowPlacement) => void): () => void
  /** The picture of a dragged tab outside every window (`TileDragGhost`); absent in older apps. */
  ghostPrepare?(windowId: string | null, rect: WindowBounds): void
  ghostMove?(at: { x: number; y: number } | null): void
  ghostEnd?(): void
}

// ---------------------------------------------------------------------------------------------
// Document windows
// ---------------------------------------------------------------------------------------------

/**
 * The main process's window registry, from one document window's renderer. Channels in
 * `desktop/main/document-windows-policy.ts` (`DOCUMENT_WINDOW_CHANNELS`); the platform-neutral
 * side is `DocumentWindowHost` (`src/app-windows/document-window-host.ts`).
 */
export interface AuxxDesktopWindows {
  /** This window's id (`w1`, `w2`, …), from its preload's `--auxx-window-id=` argument. */
  readonly windowId: string
  /** What the window shows now; main keeps the last report. */
  report(state: DocumentWindowState): void
  setTitle(title: string): void
  /** Opens `target` by DW2 (its window, the focused empty one, or a new one). */
  open(target: DocumentWindowTarget): Promise<DocumentWindowPlacement>
  /** A new window on Home. */
  newWindow(): void
  /** Closes this window (its files written first). */
  close(): void
  focus(windowId: string): void
  /** The open document windows, `current` marking this one. */
  list(): Promise<DocumentWindowSummary[]>
  /** Windows opened, closed or retitled. Returns the unsubscribe. */
  onChanged(listener: (windows: DocumentWindowSummary[]) => void): () => void
  /** One file, one window: may this window open `path`? The holder comes forward otherwise. */
  claimFile(path: string): Promise<DocumentFileClaim>
  releaseFile(path: string): void
  /** Targets main sends this window to show. Returns the unsubscribe. */
  onOpenTarget(listener: (target: DocumentWindowTarget) => void): () => void
  /**
   * "Open the last document at startup" (H15) as the renderer has it; the main process keeps the
   * last value and restores the session's windows at the next launch only while it is on.
   */
  setRestoreAtStartup?(on: boolean): void
  /** The recent projects for the Dock, Jump List and tray menus; absent in older preloads. */
  reportRecent?(report: DocumentWindowRecentReport): void
}

// ---------------------------------------------------------------------------------------------
// Project folders on disk
// ---------------------------------------------------------------------------------------------

/**
 * Folders bound to projects on this computer (PF1 to PF13). The main process owns the bindings,
 * the saved listings and the scanner (a utility process, I2); the renderer only asks. Channels are
 * `PROJECT_FOLDER_CHANNELS` (`desktop/main/project-folder-channels.ts`). Nothing here writes into a
 * bound folder (PF11): `read` is the only file access, and only for a file of a bound folder.
 */
export interface AuxxDesktopProjectFolders {
  /**
   * A folder dialog (or `path` when given, e.g. from a PF2 hint), then the binding and its first
   * scan. `null` when cancelled. PF12's question follows with `setExisting`. `hintId`: the binding
   * follows that folder hint of the project (Watch here…).
   */
  bind(
    projectId: string,
    options?: { path?: string; hintId?: string },
  ): Promise<ProjectFolderBound | null>
  /** PF12: offer the PDFs already there, or mark them seen. */
  setExisting(folderId: string, choice: ExistingFilesChoice): Promise<void>
  update(folderId: string, change: ProjectFolderChange): Promise<void>
  unbind(folderId: string): Promise<void>
  /** The project's bound folders with their state and counts. */
  list(projectId: string): Promise<ProjectFolderStatus[]>
  /** The project's folder files, all or in the given states. */
  files(projectId: string, states?: readonly FolderFileState[]): Promise<FolderFile[]>
  /** Scan now (I3); resolves when the scan ended (or the folder is not reachable). */
  scanNow(folderId: string): Promise<void>
  /** PF6: Ignore, or take back an Ignore. */
  ignore(folderId: string, relativePaths: readonly string[], ignored: boolean): Promise<void>
  /**
   * The project's source records for this folder (PF7), so scans mark files `recorded`, `changed`
   * or `removed`. Replaces what was set before; the renderer calls it on open and after intake.
   */
  setKnownSources(folderId: string, keys: readonly FolderSourceKey[]): Promise<void>
  /** A bound file's bytes for intake; downloads an online-only file (PF5). */
  read(folderId: string, relativePath: string): Promise<Uint8Array>
  /** PF3, PF10: mount or map the network folder; whether it is reachable afterwards. */
  connect(folderId: string): Promise<boolean>
  /**
   * PF2 (Watch here…): a folder hint's folder on this computer (a mapped letter or the UNC path on
   * Windows, the mounted share on macOS, the provider's folder and the path inside it), or null
   * when it is not found here. `connect` first opens the hint's share (as `connect` does) and waits
   * for it.
   */
  resolveHint(
    place: ProjectFolderHintPlace,
    options?: { connect?: boolean },
  ): Promise<ProjectFolderHintResolved | null>
  /** Show in Finder / Explorer: the folder, or a file in it. */
  reveal(folderId: string, relativePath?: string): Promise<void>
  /** A project's folders or files changed (a scan ended, a binding changed). */
  onChanged(listener: (projectId: string) => void): () => void
}
