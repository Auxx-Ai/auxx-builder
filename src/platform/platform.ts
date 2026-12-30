/**
 * The platform seam (desktop app and build targets plan, D1): what storage, file access and imports
 * the app runs on, chosen once per target by its entry file (`src/app/main-*.tsx`) and handed down
 * through `PlatformProvider`. Nothing below the entries asks which target it runs as, only what the
 * platform can do (`capabilities`).
 */
import type { Cloud, CloudDocuments, CloudUserRoomHost } from '../cloud/types'
import type { AgentClientSetupHost } from './agent-clients'

// Cloud documents as the apps see them, named here so `src/ui` reaches them through the platform it
// already depends on.
export type {
  CloudDocuments,
  CloudDocumentStatus,
  CloudOpenDocument,
  CloudOrganizationListing,
  CloudRoomTarget,
  CloudShownControls,
  CloudSyncState,
  CloudRevisionMeta,
  CloudUserRoomHost,
  LocalDocumentRef,
} from '../cloud/types'
import type { AnalyticalSolverTransport } from '../cloud/contract/analytical-solve'
export { cloudApiBase } from '../cloud/contract/api-base'
export type { CloudDocument } from '../cloud/contract/documents'
import type { GuideDocument } from '../guides/document'
import type { BoardDocument } from '../board/document'
import type { CompanyDirectoryDocument } from '../directory/document'
import type { DesignCollection } from '../persistence/design-collection'
import type { AnyDesign } from '../model/design-slot'
import type { PlanRangeDefault } from '../model/saved-plan-range'
import type { AssetStore } from '../persistence/asset-store'
import type { EstimatorEntryKind, StoredEstimatorDocument } from '../persistence/estimator-entry'
import type {
  AppKind,
  CloudLink,
  DocumentKind,
  LibraryEntry,
  LibraryFolder,
  ListProjectsOptions,
  StoredPdfDocument,
  UnreadableEntry,
} from '../persistence/library-entry'
import type { AgentChanges, AgentChangesUpdate } from '../persistence/agent-changes'
import type {
  LibraryCollection,
  ProjectContaining,
  SavedEntry,
  StoredEntry,
  ProjectJoinHook,
} from '../persistence/library-store'
import type { PdfBodyStore } from '../persistence/pdf-body-store'
import type { ProjectSheetStorage } from '../persistence/project-sheet-storage'
import type { ProjectDocument, ProjectMember } from '../persistence/project-document'
import type { StoredTemplateDocument } from '../persistence/template-document'
import type { EncodedRaster, RasterEncoding, RasterSize } from './raster'
import type { DefaultPdfAppHost } from './default-pdf-app'
import type { TileWindowHost } from '../app-windows/tile-window-host'
import type { DocumentWindowHost } from '../app-windows/document-window-host'
import type { NewVersionHost } from './new-version'
import type { UpdateHost } from './update-status'
import type { ProjectFolderHost } from './project-folder-host'

/** The three builds of one source (owner decision 6). */
export type Target = 'web' | 'shopify' | 'desktop'

/** What a target offers; the only thing code below the entries may branch on. */
export interface PlatformCapabilities {
  /** The PDF app and the design app's ways into it; false in `shopify`. */
  pdfApp: boolean
  /** The Shopify parent bridge (`use-editor-embed.ts`); true in `shopify` only. */
  hostBridge: boolean
  /** Designs are files the user manages (plan D5); `desktop` only. */
  userFiles: boolean
  /** The app updates itself (plan D8); `desktop` only. */
  autoUpdate: boolean
  /**
   * Agents may control the app through `window.auxx` when the user allows them; `web` and
   * `desktop`, never `shopify`.
   */
  agentApi: boolean
  /**
   * Accounts and organizations on the cloud backend: `web` where its host has an API; never
   * `shopify`, which loads no cloud code; `desktop` from CL-4.
   */
  cloud: boolean
  /**
   * The New design dialog's parametric shapes: Empty design, Rectangle and L-shape with their units
   * and ceiling fields in place of the template picker; `shopify` only.
   */
  designShapes: boolean
  /**
   * The plan range default every new design gets (`preferences.planRangeDefault`, design step
   * `plan-range-default`; `withNewDesignDefaults`): `'ceiling'` in `shopify`, so a lift hosted on
   * the ceiling plane stays in the floor plans; null elsewhere (Revit's stock ranges).
   */
  planRangeDefault: PlanRangeDefault | null
}

/** Where the app switcher goes for a kind: the last open document, the library, or the empty app. */
export type DocumentSwitchTarget = { open: string } | 'library' | 'empty'

/**
 * The design and PDF library as every target offers it (plan D3): asynchronous, so a store over
 * `localStorage`, IndexedDB or the desktop's working copies has one shape. The methods and their
 * errors (`PersistenceError`) are `LibraryRepository`'s; a write whose `baseRevisionId` is not the
 * stored revision is a `conflict`. Designs are read as stored, unvalidated; `DesignLibraryStore`
 * validates them.
 */
export interface LibraryStore {
  /** Resolves once the store is open; never rejects. `writable` is final after it. */
  readonly ready: Promise<void>
  /** False where safe saving is impossible (blocked storage, no writer locks): keep work for download. */
  readonly writable: boolean
  /**
   * After `ready`: a message to show once about where the library is kept, or null (the `web`
   * target when its library could not move to IndexedDB).
   */
  readonly notice?: string | null
  /**
   * After a read: the stored entries of any kind this build cannot open: saved by an older or a
   * newer version, or damaged. They are kept unchanged and left out of the listing until
   * `deleteUnreadable` removes them; the Library lists them as "Can't open".
   */
  readonly unreadable: readonly UnreadableEntry[]
  /** The names of `unreadable`. */
  readonly setAside?: readonly string[]
  /**
   * Deletes entries that cannot be opened (`unreadable`, or a design whose body fails its check)
   * for good, in one write under the writer lock, without parsing them: the entry, its body and
   * its set-aside copy go, so no later write puts it back; the asset release scan frees its files.
   * Returns the ids gone now. The caller confirms first.
   */
  deleteUnreadableMany(ids: readonly string[]): Promise<string[]>
  deleteUnreadable(id: string): Promise<void>
  /** The stored JSON of entry `id`, as it is (Download in "Can't open"); null when not stored. */
  storedJson(id: string): Promise<string | null>
  /**
   * Calls `listener` after another tab or window changed the library (a `BroadcastChannel` for the
   * IndexedDB library, the `storage` event on `STORAGE_KEY` for `localStorage`); returns the
   * unsubscribe.
   */
  subscribe(listener: () => void): () => void

  /** The whole stored collection, both kinds; a PDF entry is its header. */
  readLibrary(): Promise<LibraryCollection>
  /** What the library lists, both kinds, Trash included. */
  listLibrary(): Promise<LibraryEntry[]>
  /** The revision of every document outside Trash, by id, without reading bodies. */
  documentRevisions(): Promise<Record<string, string>>
  /** The document opened last, of either app's kind, or null. */
  lastActiveDocument(): Promise<{ kind: AppKind; id: string } | null>
  documentSwitchTarget(kind: AppKind): Promise<DocumentSwitchTarget>
  /** The stored library as text for a rescue download, or null when it cannot be read. */
  rawBackup(): Promise<string | null>

  trash(id: string, baseRevisionId: string): Promise<void>
  renameDocument(id: string, name: string, baseRevisionId: string): Promise<LibraryEntry>
  restore(id: string): Promise<void>
  /** Deletes a document that is in Trash; refused unless `confirmed`. */
  permanentlyDelete(id: string, confirmed: boolean): Promise<void>
  /** Several in Trash for good in one write (Delete all); returns the ids that are gone now. */
  permanentlyDeleteMany(ids: readonly string[], confirmed: boolean): Promise<string[]>

  /** The library's folders, in their order (flat; a document is in at most one). */
  listFolders(): Promise<LibraryFolder[]>
  createFolder(name: string): Promise<LibraryFolder>
  renameFolder(id: string, name: string): Promise<void>
  /** Deletes a folder; its documents go to the top of the library. */
  deleteFolder(id: string): Promise<void>
  /** Lists documents in a folder, or at the top (null); the documents do not change. */
  moveToFolder(ids: readonly string[], folderId: string | null): Promise<void>
  /**
   * Cloud working copies (records schema 8): this page's own committed writes, the link of an entry
   * to its cloud document, and a cloud revision stored as a working copy
   * (`LibraryRepository.linkCloud`, `storeCloudCopy`).
   */
  subscribeOwnWrites(listener: () => void): () => void
  linkCloud(id: string, link: CloudLink | null, previous: CloudLink | null): Promise<boolean>
  storeCloudCopy(input: {
    kind: DocumentKind
    document: unknown
    cloud: CloudLink
    blobs?: readonly string[]
    force?: boolean
  }): Promise<{ id: string; stored: boolean }>
  /** Runs `task` over every stored document with no write in between (the asset release scan). */
  withStoredDocuments<T>(task: (entries: StoredEntry[]) => Promise<T>): Promise<T>

  /**
   * Saves a PDF document (header-checked). `shouldWrite` is asked under the writer lock; false
   * cancels. `assetIds`: the other asset store files the document names, kept for the release scan.
   */
  savePdf(
    document: unknown,
    baseRevisionId: string | null,
    makeActive?: boolean,
    shouldWrite?: () => boolean,
    assetIds?: readonly string[],
  ): Promise<void>
  /** A PDF document outside Trash, whole, without marking it open. */
  readPdf(id: string): Promise<StoredPdfDocument>
  /** `readPdf`, and the PDF becomes the last open document when the store is writable. */
  openPdf(id: string): Promise<StoredPdfDocument>
  /** Close: `id` (either kind) stops being the last open document; the document is unchanged. */
  forgetOpen(id: string): Promise<void>
  /**
   * The user is in document `id` (the PDF app's active tab): the last open document of its kind.
   * Kept per browser where the platform can, so a tab switch does not write the library; else
   * written to the library as `openPdf` does.
   */
  markLastOpen(kind: AppKind, id: string): Promise<void>

  /**
   * Cost books and estimates, stored as PDF documents are: the header checked, the whole document
   * in the body store (the Estimator validates the rest). `assetIds` as for `savePdf`.
   */
  saveEstimatorDocument(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
    assetIds?: readonly string[],
  ): Promise<void>
  /** A cost book or estimate of `kind` outside Trash, whole, header-checked. */
  readEstimatorDocument(kind: EstimatorEntryKind, id: string): Promise<StoredEstimatorDocument>
  /**
   * An estimate's history (SQ3, `ES-5`), kept beside its body so whole-revision sync never carries
   * it: read, appended by the saver with each save (a batch appended before is skipped), and
   * cleared by the user. Entries are opaque to the library. `saveEstimatorDocument` moves a
   * `history` its document carries (an import, a body saved before estimate schema 5) here too.
   */
  readEstimateHistory(id: string): Promise<unknown[]>
  appendEstimateHistory(id: string, entries: readonly unknown[]): Promise<number>
  clearEstimateHistory(id: string): Promise<number>
  /**
   * The history entries of an estimate or cost book a cloud push has not taken yet, and recording
   * that it took them (headless follow-up C: the line history travels with the revision).
   */
  historyToPush?(id: string, max: number): Promise<{ entries: unknown[]; upTo: number }>
  markHistoryPushed?(id: string, upTo: number, last: unknown): Promise<boolean>

  /**
   * What an agent changed in a local document while no window had it open (headless document tools;
   * `agent-changes.ts`): the step log and the document before its first step, kept beside the body
   * for "Changed by an agent while closed" and Restore to before. Written by the in-app runner;
   * cleared once the person has seen or restored it.
   */
  readAgentChanges(id: string): Promise<AgentChanges | null>
  recordAgentChanges(
    id: string,
    change: AgentChangesUpdate | { end: { startedAt: string; endedAt: string } },
  ): Promise<AgentChanges | null>
  clearAgentChanges(id: string): Promise<void>

  /**
   * Sets (PDF-5 plan): a set is validated in full and saved whole; `baseRevisionId` null for a new
   * set, another revision is a `conflict`. Trash, rename, restore and permanent deletion are the
   * kind-neutral methods above; none of them touches a set's members.
   */
  saveProject(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
  ): Promise<ProjectDocument>
  /**
   * A new set, saved; returns it. Its guide list starts from the default guides (PG8) of workspace
   * `options.guidesOrgId` (null or absent: this device's first, `newProjectGuideState`).
   */
  createProject(
    name: string,
    members?: readonly ProjectMember[],
    options?: { guidesOrgId?: string | null },
  ): Promise<ProjectDocument>
  /** A set outside Trash. */
  readProject(id: string): Promise<ProjectDocument>
  /** The sets outside Trash; archived sets left out unless `options.archived` says. */
  listProjects(options?: ListProjectsOptions): Promise<LibraryEntry[]>
  /** The sets outside Trash that list `documentId`; never an archived set. */
  projectsContaining(documentId: string): Promise<ProjectContaining[]>
  /**
   * Archives set `id` or brings it back: a flag on its entry, no new revision; the library's
   * subscribers hear it as any other write.
   */
  archiveProject(id: string, archived: boolean): Promise<void>

  /**
   * PDF templates: the envelope is checked by the library, the sections by the PDF app before it
   * saves (`src/pdf/template/`). `baseRevisionId` null for a new template; another revision is a
   * `conflict`. Trash, rename, restore and permanent deletion are the kind-neutral methods above;
   * Trash takes the default flag away.
   */
  saveTemplate(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
  ): Promise<StoredTemplateDocument>
  /** New templates in one write (refused whole); `defaultId` becomes the default for new PDFs. */
  addTemplates(
    documents: readonly unknown[],
    defaultId?: string | null,
  ): Promise<StoredTemplateDocument[]>
  /** A template outside Trash. */
  readTemplate(id: string): Promise<StoredTemplateDocument>
  /** The templates outside Trash and the default for new PDFs. */
  readTemplates(): Promise<{ templates: StoredTemplateDocument[]; defaultId: string | null }>
  /** A copy under a new id (default name “<name> copy”); never the default. */
  duplicateTemplate(id: string, name?: string): Promise<StoredTemplateDocument>
  /** Makes `id` the default for new PDFs (at most one), or none. */
  setDefaultTemplate(id: string | null): Promise<void>
  /**
   * Company takeoff guides: validated whole and stored whole; `baseRevisionId` null for a new
   * guide, another revision is a `conflict`.
   */
  saveGuide(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
  ): Promise<GuideDocument>
  /** A guide outside Trash. */
  readGuide(id: string): Promise<GuideDocument>
  /** The guides outside Trash, in library order; with `discipline`, only that discipline's. */
  readGuides(discipline?: string): Promise<GuideDocument[]>
  /**
   * Detail boards: validated whole and stored whole; `baseRevisionId` null for a new board, another
   * revision is a `conflict`.
   */
  saveBoard(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
  ): Promise<BoardDocument>
  /** A board outside Trash. */
  readBoard(id: string): Promise<BoardDocument>
  /** Whether `id` is a board of the library (the `/pdf/$id` route sends a board to `/board/$id`). */
  isBoard(id: string): Promise<boolean>
  /**
   * The Company directory: validated whole and stored whole; `baseRevisionId` null for a new
   * directory, another revision is a `conflict`. One per library: `companyDirectory`
   * (`src/directory/library.ts`) reads it, creating it on first use.
   */
  saveDirectory(
    document: unknown,
    baseRevisionId: string | null,
    shouldWrite?: () => boolean,
  ): Promise<CompanyDirectoryDocument>
  /** A directory outside Trash. */
  readDirectory(id: string): Promise<CompanyDirectoryDocument>
  /**
   * The directories outside Trash, the one to use first: workspace `orgId`'s when given and there
   * is one, else the session's first workspace's, then the device's.
   */
  readDirectories(orgId?: string | null): Promise<CompanyDirectoryDocument[]>
  /** The session's workspaces in order, for `readDirectories`; the cloud calls it. */
  setDirectoryOrder?(orgIds: readonly string[]): void
  /**
   * The cloud's step before a workspace project is saved: it moves what the save adds to the
   * workspace, or refuses (PW10). Returns the unlend.
   */
  setProjectJoin?(hook: ProjectJoinHook): () => void
}

/**
 * The library with stored designs validated and upgraded in full (`DesignRepository`): the design
 * app's. Kept apart from `LibraryStore` so the PDF app never loads the building model.
 */
export interface DesignLibraryStore extends LibraryStore {
  /** The design view: design entries only. */
  read(): Promise<DesignCollection>
  /** One stored design entry (`id`), assembling and validating only that design. */
  readDesign?(id: string): Promise<SavedEntry | null>
  /** Saves a design; `shouldWrite` is asked under the writer lock, false cancels. */
  save(
    document: AnyDesign,
    baseRevisionId: string | null,
    makeActive?: boolean,
    shouldWrite?: () => boolean,
  ): Promise<void>
  /** A design outside Trash, which becomes the last open document when the store is writable. */
  open(id: string): Promise<AnyDesign>
  rename(id: string, name: string, baseRevisionId: string): Promise<AnyDesign>
}

/** A file the user manages on desktop: where it is and what it is called. */
export interface UserFile {
  path: string
  name: string
}

/** A file `FileHost.saveFolder` writes: a plain file name (no folder) and its bytes. */
export interface FolderFile {
  name: string
  bytes: Uint8Array
}

/**
 * File access (plan D6): pickers and saving instead of direct `<input type="file">` and download
 * links. The desktop-only methods are present exactly when `capabilities.userFiles`.
 */
export interface FileHost {
  /** Asks for files matching `accept` (an `<input accept>` list); empty when cancelled. */
  pickFiles(accept: string, multiple?: boolean): Promise<File[]>
  /**
   * Asks for a folder and gives every file in it and its subfolders, each with its
   * `webkitRelativePath`; empty when cancelled. Absent where the browser cannot pick folders (then
   * pick many files instead).
   */
  pickFolder?(): Promise<File[]>
  /** Saves bytes under a suggested name: a download on the web; false when the user cancelled. */
  saveFile(bytes: Blob | Uint8Array, suggestedName: string, mime: string): Promise<boolean>
  /** The file at `path` (a recent file, a double-click, a drop on the Dock icon). */
  openPath?(path: string): Promise<File>
  /** Asks for a location and writes there; null when cancelled. */
  saveAs?(bytes: Blob | Uint8Array, suggestedName: string, mime: string): Promise<UserFile | null>
  /**
   * Asks for a folder (`suggestedName` titles the dialog) and writes `files` into it under their
   * names, replacing files of the same name (Export set); the folder, or null when cancelled. Names
   * are plain file names: one with a folder in it is refused before anything is written. The web
   * saves one `.zip` through `saveFile` instead.
   */
  saveFolder?(
    suggestedName: string,
    files: readonly FolderFile[],
    options?: { onProgress?(written: number, total: number): void },
  ): Promise<UserFile | null>
  /** The recent files of the start screen, newest first. */
  recentFiles?(): Promise<UserFile[]>
  /** Show in Finder / Show in Explorer. */
  revealInFolder?(path: string): Promise<void>
}

/**
 * A document's file on desktop (plan D5): where the working copy is written and whether the file
 * has everything yet. The app bar shows it beside the working copy's save status.
 */
export interface DocumentFileStatus {
  /** The `.auxx` file the document is written to; null until its first Save. */
  file: UserFile | null
  /** When the app last wrote the file (ISO time; on open, the file's modification time). */
  writtenAt: string | null
  /** The working copy holds changes the file does not have yet. */
  pending: boolean
  /** A write of the file runs now. */
  writing: boolean
}

/**
 * Where an opened file goes: a stored document (a design, a PDF document, or a set, which opens
 * the PDF app with its members), or PDFs the PDF app opens as new documents.
 */
export type DocumentOpenTarget =
  | { kind: DocumentKind; id: string }
  | { kind: 'pdf-files'; files: File[] }

/** The PDF app's document reader (`readPdfDocument`): refused, or read. */
export type PdfDocumentReader = (value: unknown) => { status: string; errors?: string[] }

/**
 * The PDF app's file writer (`writePdfFileBytes`, lent by the router): a stored PDF document (read
 * and upgraded by the PDF app) as the bytes of its `.pdf`.
 */
export type PdfFileWriter = (
  document: unknown,
  options: { assetBytes: (id: string) => Promise<Uint8Array | null> },
) => Promise<Uint8Array>

/** Copies a `.pdf` into the library (the PDF app's `importPdfIntoLibrary`); throws the refusal. */
export type PdfLibraryImporter = (
  fileName: string,
  bytes: Uint8Array,
) => Promise<{ documentId: string; reused: boolean }>

/**
 * Where a new document's file goes (the **Save in** row): a folder and a plain file name with its
 * extension.
 */
export interface NewFileLocation {
  folder: string
  fileName: string
}

/**
 * Documents as files the user manages (plan D5): present exactly when `capabilities.userFiles`.
 * Autosave keeps going to the library, which on desktop is the working copies; this host writes
 * them to their `.auxx` files (every N minutes, on Save and on close), opens files, and keeps the
 * recent files.
 */
/** What a project archive export did (`DocumentFileHost.exportProjectArchive`). */
export interface ProjectArchiveExportResult {
  path: string
  /** The sheet files written. */
  sheets: number
  /** Sheet files the project's storage lacks. */
  missing: string[]
}
/** How an archive export reports (`DocumentFileHost.exportProjectArchive`). */
export interface ProjectArchiveExportOptions {
  /** Sheet files not on this device are coming down first: `done` of `total`. */
  onDownloading?(done: number, total: number): void
}
/** What a project archive import did (`DocumentFileHost.importProjectArchive`). */
export interface ProjectArchiveImportResult {
  /** The project's id in the library: the archive's own, or a new one for a copy. */
  id: string
  /** The sheet files written into the project's storage. */
  sheets: number
  /** Sheet files the register names that the archive does not hold. */
  missing: string[]
  /** Sheets whose records were restored. */
  saved: string[]
  /** Sheets that had records already (left as they were). */
  conflicts: string[]
}

export interface DocumentFileHost {
  /**
   * The document the user sees now; `flush` writes its pending edits to the working copy (the
   * session's autosave, at once). Returns the release, which closes it: its file is written.
   */
  show(kind: DocumentKind, id: string, flush: () => Promise<boolean>): () => void
  status(id: string): DocumentFileStatus
  /** Calls `listener` when a status may have changed; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** Save (⌘S): writes the document (the one shown by default) to its file, asking where once. */
  save(id?: string): Promise<void>
  /** Save As (⇧⌘S): writes to a new file, which the document then follows. */
  saveAs(id?: string): Promise<void>
  /** Show in Finder / Show in Explorer. */
  reveal(id?: string): Promise<void>
  /**
   * Move to project: moves document `id`'s file into the folder of document `besideId`'s file (its
   * project's) and links it there; the file now, or null when either has no file. Absent: files are
   * not moved.
   */
  moveBeside?(id: string, besideId: string): Promise<UserFile | null>
  /**
   * A project's full archive with its sheet files (`.auxx` format 11; desktop only, streamed in the
   * main process): asks where, then writes it. The caller flushes the open project store first.
   * Null when cancelled. Absent: no archives.
   */
  exportProjectArchive?(
    id: string,
    options?: ProjectArchiveExportOptions,
  ): Promise<ProjectArchiveExportResult | null>
  /**
   * Imports a project archive (`path`, else the Open dialog's) under its own id or a new one for a
   * copy: the project, its records and its sheet files. Null when cancelled. Absent: no archives.
   */
  importProjectArchive?(path?: string): Promise<ProjectArchiveImportResult | null>
  /** Open file (File › Open): the system's Open dialog for `.auxx` documents and PDFs. */
  openDialog(): Promise<void>
  /** Opens files by path (recent files, the system's open requests). */
  openPaths(paths: readonly string[]): Promise<void>
  /** Opens dropped files that have a path on disk; false when none has (handled elsewhere). */
  openDropped(files: readonly File[]): Promise<boolean>
  /**
   * How a PDF document read from a file is checked (the PDF app's reader, which the router lends
   * from the PDF chunk): refused documents (a newer app's) are not stored.
   */
  setPdfReader(load: () => Promise<PdfDocumentReader>): void
  /**
   * How a PDF document linked to a `.pdf` is written: the PDF app's writer, which the router lends
   * from the PDF chunk.
   */
  setPdfFileWriter(load: () => Promise<PdfFileWriter>): void
  /**
   * How a `.pdf` is copied into the library without opening it (`importPath`): the PDF app's
   * library import, which the router lends from the PDF chunk (improvement plan IM-7).
   */
  setPdfImporter(load: () => Promise<PdfLibraryImporter>): void
  /**
   * Where a Revit project opened from the system goes: the router lends the Revit route; files
   * opened before it wait. Returns the release.
   */
  setRevitOpener?(open: (file: File, path: string) => void): () => void
  /**
   * Where an AutoCAD drawing opened from the system goes: the router lends the DWG route
   * (`requestDwgOpen`, which asks what to do); files opened before it wait. Returns the release.
   */
  setDwgOpener?(open: (file: File, path: string) => void): () => void
  /**
   * An AI agent's `import_document` (decision 6): asks the user by the file's name, then copies the
   * `.pdf` or `.auxx` at `path` into the library without opening it or linking it to the file.
   * Throws the refusal (declined, missing file, another kind of file). With `only: 'design'`
   * (`import_design`) anything but an `.auxx` design is refused, a path not ending in `.auxx`
   * before the user is asked, another kind of `.auxx` before it is stored.
   */
  importPath(
    path: string,
    options?: { only?: 'design' },
  ): Promise<{ id: string; kind: DocumentKind; fileName: string; reused: boolean }>
  /**
   * The image folders granted to AI agents on this computer: `agentImageFolders` lists them,
   * `addAgentImageFolder` asks the user for one (main's own folder dialog) and
   * `removeAgentImageFolder` takes one back; each answers the list after. Absent: a host that reads
   * no paths.
   */
  agentImageFolders?(): Promise<string[]>
  addAgentImageFolder?(): Promise<string[]>
  removeAgentImageFolder?(folder: string): Promise<string[]>
  /**
   * An image at absolute `path` an agent named, read by the main process only inside a granted
   * folder, after following every link. Rejects with the reason, naming the setting.
   */
  readAgentImage?(
    path: string,
  ): Promise<{ fileName: string; bytes: Uint8Array; modifiedAt: string }>
  /** The image files directly in a granted `folder`, by name. Rejects with the reason. */
  listAgentImages?(
    folder: string,
  ): Promise<{ path: string; fileName: string; modifiedAt: string; size: number }[]>
  /**
   * The PDF app opened `file` (one this host handed over from a `.pdf` on disk, or any other) as
   * `documentId`: a `.pdf` opened from disk is linked to that document even when its source is not
   * the file's bytes (a saved PDF with earlier page versions). Other files are ignored.
   */
  pdfFileOpened(file: File, documentId: string): Promise<void>
  /**
   * The **Save in** row: the folder a new document of `kind` starts in (the default folder setting,
   * else the folder used last for the kind, else Documents).
   */
  newDocumentFolder(kind: DocumentKind): Promise<string>
  /** The native folder picker of **Choose…**, opening at `current`; null when cancelled. */
  chooseFolder(current?: string): Promise<string | null>
  /** `fileName` in `folder`, or `<name> 2.<ext>`, … when a file has that name. */
  freeFileName(folder: string, fileName: string): Promise<string>
  /**
   * Writes a document just created to its file at `location` (a free name there) and links it,
   * without asking (D9); false when it could not (a message has been shown).
   */
  createFile(id: string, location: NewFileLocation): Promise<boolean>
  /**
   * Writes an export of the document `id` beside its file (else in the **Save in** folder of its
   * kind) under a free name (`<name> 2.<ext>`, …), without a dialog: an agent's export (decision
   * 3). Returns where it was written.
   */
  writeBeside(id: string, fileName: string, bytes: Uint8Array): Promise<UserFile>
  /** "Default folder for new documents": a folder, or null for Last used. */
  defaultFolder(): Promise<string | null>
  setDefaultFolder(folder: string | null): Promise<void>
  /** Who shows opened documents (the routes); targets wait until there is one. */
  onOpen(handler: (target: DocumentOpenTarget) => void): () => void
  recentFiles(): Promise<UserFile[]>
  /** Takes a file off the recent files; subscribers hear of it. */
  removeRecentFile(path: string): Promise<void>
  /** The file write interval in minutes; null is Off. */
  writeInterval(): Promise<number | null>
  setWriteInterval(minutes: number | null): Promise<void>
  readonly writeIntervalChoices: readonly (number | null)[]
}

/** A file to import: picked in the page, or (desktop) one the main process reads by path. */
export type ImportSource = File | (UserFile & { size: number })

export interface ImportOptions {
  signal?: AbortSignal
  onProgress?(loaded: number, total: number): void
}

/** A page of a PDF as an import reads it: its number from 1 and its size on paper, upright. */
export interface PdfPageSize {
  page: number
  widthMm: number
  heightMm: number
}

/**
 * A PDF opened for drawing its pages as images (the underlay import), in a Web Worker where the
 * browser can. Errors carry the refusal to show. Call `close` when done.
 */
export interface PdfPages {
  readonly pageCount: number
  /** The size of page `page` (from 1) on paper, with its rotation and `UserUnit` applied. */
  pageSize(page: number): Promise<PdfPageSize>
  /**
   * Page `page` drawn on white at exactly `size` pixels (the page's shape, from `pageSize`), then
   * encoded as `encoding` asks.
   */
  encodePage(
    page: number,
    size: RasterSize,
    encoding: RasterEncoding,
    options?: ImportOptions,
  ): Promise<EncodedRaster>
  /** Page `page` drawn at `size` as a PNG `data:` URL, for a page list. */
  thumbnail(page: number, size: RasterSize): Promise<string>
  close(): void
}

/**
 * Reading and parsing large files (plan D7): bytes in, structured results out. The browser
 * platforms run the parsers in Web Workers (above the thresholds of `IMPORT_WORKERS`) and on the
 * main thread where workers cannot (no `OffscreenCanvas`); both give the same results. `.auxx`
 * unpacking follows (after PDF-4), then the desktop's native path.
 */
export interface ImportHost {
  /** The whole file; rejects with an `AbortError` when `signal` aborts. */
  readBytes(source: ImportSource, options?: ImportOptions): Promise<Uint8Array>
  /**
   * An image file (PNG, JPEG, WebP) decoded upright (its EXIF orientation applied), scaled and
   * encoded as `encoding` asks. Rejects with an error named `RASTER_DECODE_ERROR` when the browser
   * cannot read the file, and with an `AbortError` when `signal` aborts.
   */
  encodeImage(
    image: Blob,
    encoding: RasterEncoding,
    options?: ImportOptions,
  ): Promise<EncodedRaster>
  /**
   * Opens the PDF in `bytes` (handed over: do not read them afterwards). Rejects with the refusal
   * to show: a password, no readable PDF, no pages, or the reader failing to load.
   */
  openPdfPages(bytes: Uint8Array, options?: ImportOptions): Promise<PdfPages>
}

/** Everything that differs between targets (plan D1). */
export interface Platform {
  readonly target: Target
  readonly capabilities: PlatformCapabilities
  /** The library as the PDF app and the start route read it (designs unvalidated). */
  readonly library: LibraryStore
  /**
   * The same library with design validation, loaded on demand so the entry and the PDF chunk do
   * not carry the building model. One store per platform: repeated calls give the same instance.
   */
  designLibrary(): Promise<DesignLibraryStore>
  /**
   * `designLibrary()`'s store once it has loaded, else null, without loading it: the Library's
   * "Can't open" group takes its unreadable designs where the design app has it (SU12), and the PDF
   * app never loads the building model for it.
   */
  loadedDesignLibrary?(): DesignLibraryStore | null
  readonly assets: AssetStore
  readonly pdfBodies: PdfBodyStore
  /**
   * Project-owned sheet files and per-sheet records: the asset store and IndexedDB on the web, the
   * project's working folder on desktop.
   */
  readonly projectSheets: ProjectSheetStorage
  readonly files: FileHost
  /** Documents as files (plan D5); present exactly when `capabilities.userFiles`. */
  readonly documentFiles?: DocumentFileHost
  readonly imports: ImportHost
  /** The app's self-update (plan D8); present exactly when `capabilities.autoUpdate`. */
  readonly updates?: UpdateHost
  /** Says that a newer version can be downloaded; an app that does not update itself. */
  readonly newVersion?: NewVersionHost
  /** Which app opens PDFs on this computer and Make default; desktop on macOS and Windows. */
  readonly defaultPdfApp?: DefaultPdfAppHost
  /**
   * Tabs popped out into windows of their own: `desktop`, later `web` (Q4); never `shopify`, where
   * tabs stay in the page.
   */
  readonly tileWindows?: TileWindowHost
  /**
   * A window per project or loose document: `desktop` only; absent on the web, where Open in new
   * window is a browser tab (DW13).
   */
  readonly documentWindows?: DocumentWindowHost
  /**
   * Folders on disk bound to projects: `desktop` only, with a preload that has the bridge's group;
   * absent on the web and in the embed.
   */
  readonly projectFolders?: ProjectFolderHost
  /**
   * The one window of several that joins the person's user room for agents: `desktop` with document
   * windows only; absent, the page joins on its own.
   */
  readonly userRoomHost?: CloudUserRoomHost
  /**
   * The structural solver that runs on this computer: `desktop` with the solver's sidecar only;
   * absent, a solve goes over HTTP.
   */
  readonly offlineAnalyticalSolver?: () => AnalyticalSolverTransport
  /** The desktop MCP endpoint for AI agents; `desktop` only. */
  readonly agentEndpoint?: AgentEndpointHost
  /** The cloud backend's client and session; present exactly when `capabilities.cloud`. */
  readonly cloud?: Cloud
  /**
   * Cloud documents in the library and their sync step: present when `cloud` is and the entry
   * handed the platform their factory (the web entry), so the Shopify embed loads none of it.
   */
  readonly cloudDocuments?: CloudDocuments
}

/** One client connected to the agent endpoint. */
export interface AgentEndpointClient {
  /** The MCP session id. */
  id: string
  /** "Claude Desktop", "Claude Code" or the client's own name. */
  clientName: string
  /** The user allowed it in this app session. */
  allowed: boolean
  /** The user refused it; `allow` lets it in. Neither flag: not asked yet (no call). */
  denied: boolean
}

export interface AgentEndpointStatus {
  listening: boolean
  /** Why the endpoint could not start. */
  error: string | null
  clients: readonly AgentEndpointClient[]
}

/** How an MCP client starts the app's stdio shim. */
export interface AgentEndpointLaunch {
  /** The server's name in the AI apps' configuration (`auxx-desktop`, `auxx-desktop-dev`). */
  name: string
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
}

/**
 * The desktop MCP endpoint as the app sees it: the platform answers tool listing and calls from the
 * agent registry itself; the app reports the "Allow AI agents" setting, answers consent questions
 * (once per client per app session) and shows the connections.
 */
export interface AgentEndpointHost {
  /** "Allow AI agents" changed (or the app started): the endpoint listens only while on. */
  setEnabled(enabled: boolean): void
  /** The latest status (stable between changes, for `useSyncExternalStore`). */
  status(): AgentEndpointStatus
  subscribe(listener: () => void): () => void
  /** Ends one session, or every one. */
  disconnect(clientId?: string): Promise<void>
  /** Allows the client of a session the user refused (Settings › Allow AI agents). */
  allow(sessionId: string): Promise<void>
  /**
   * The app's consent question; the answer allows the client for this app session. Returns the
   * removal. With no handler, every client is refused.
   */
  onConsentRequest(handler: (request: { clientName: string }) => Promise<boolean>): () => void
  launch(): Promise<AgentEndpointLaunch>
  /** One-click setup of the AI apps; absent in older desktop apps. */
  readonly clients?: AgentClientSetupHost
  /**
   * OP2: lends the endpoint the app's in-app runner of closed library documents
   * (`src/app/agent-local-runner.ts`), the one the user room uses, so a call naming a document no
   * window holds runs there; returns the removal. The most recent one not removed is used.
   */
  registerRunner?(runner: AgentEndpointRunner): () => void
}

/** A tool as the in-app runner describes a kind's tools (`AgentEndpointRunner.describe`). */
export interface AgentEndpointRunnerTool {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly effect: 'read' | 'edit'
  readonly inputSchema: Record<string, unknown>
}

/** What a document id is to the in-app runner (`AgentEndpointRunner.target`). */
export type AgentEndpointRunnerTarget =
  /** A library document of a kind it runs. */
  | { readonly kind: string; readonly libraryId: string; readonly name: string }
  /** A project, named by its id or one of its Sheets tabs' ids: no runner kind yet (OP4). */
  | { readonly project: string; readonly name: string }

/** The in-app runner as the desktop MCP endpoint uses it (OP2). */
export interface AgentEndpointRunner {
  /** The kinds it runs without opening them (known before their code loads). */
  kinds(): readonly string[]
  /** The tools of `kind` as the registry describes them; empty when they cannot load. */
  describe(kind: string): Promise<readonly AgentEndpointRunnerTool[]>
  /** What `documentId` names in the library (outside Trash), or null. */
  target(documentId: string): Promise<AgentEndpointRunnerTarget | null>
  /** Runs one call on a closed library document; never rejects. */
  run(call: {
    readonly libraryId: string
    readonly kind: string
    readonly tool: string
    readonly input: unknown
  }): Promise<{ ok: true; value: unknown; undoLabel?: string } | { ok: false; reason: string }>
}
