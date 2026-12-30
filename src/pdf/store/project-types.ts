/**
 * The project store's contracts: what the project store reads its sheets, setup, files and page
 * sizes through, so it never imports the app, the session or a platform. The app passes them in
 * through `sheetStoreFor({ kind: 'project', ... })`.
 *
 * In project mode (SH6) a sheet's records are project records (`ProjectSheetStorage`), and the
 * setup a PDF document holds (conditions, folders, zone sets, layers, statuses, the list and
 * Summary setup, saved scales) is the project's, one source for every sheet.
 */
import type { ColorPalette } from '../../config/color-palette'
import type { PdfReader } from '../../integrations/pdf'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { SetDiscipline } from '../../persistence/set-disciplines'
import type { PdfCalibration } from '../model/calibration'
import type {
  PdfDocumentRecords,
  PdfMarkupLayer,
  PdfMarkupStatus,
  PdfPageRotation,
} from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import type { ProjectRegisterState } from './project-history'

// ── The setup ───────────────────────────────────────────────────────────────────────────────────

/** The records of a PDF document that are setup: everything but the per-sheet records. */
export type ProjectSetupRecords = Omit<
  PdfDocumentRecords,
  'markups' | 'groups' | 'calibrations' | 'guideLines'
>

/**
 * The project's setup in project mode: the document-level parts of a PDF document (its statuses,
 * layers, palettes and setup records), the same for every sheet. A view (`viewOf`) holds it whole,
 * so `reconcile` and the markup validation find every condition, layer, status and set.
 */
export interface ProjectSheetSetup {
  markupStatuses: PdfMarkupStatus[]
  layers: PdfMarkupLayer[]
  colorPalettes?: ColorPalette[]
  records: ProjectSetupRecords
}

/**
 * Where the setup is kept: read when the store opens, written on the store's flush with the setup
 * revision (raised by every eager cascade, `ProjectDocument.setupRevision`). `write` answers
 * `conflict` when the project moved on since it was read (another tab), and writes nothing then.
 * `projectDocumentSetupSource` (`project-setup.ts`) keeps it on the project document.
 */
export interface ProjectSetupSource {
  read(): { setup: ProjectSheetSetup; setupRevision: number }
  write(setup: ProjectSheetSetup, setupRevision: number): Promise<'saved' | 'conflict'>
}

/**
 * Where the register is kept: the project document's `sheets` and `issues`, written on the store's
 * flush after a register step, Undo or Redo (after the sheets' records). `write` answers `conflict`
 * when the stored register is no longer `base` (the register the store last knew stored: another
 * writer changed it), or the project moved on (compare-and-swap on its revision); it writes nothing
 * then. `projectDocumentRegisterSource` (`project-register-source.ts`) keeps it on the project
 * document.
 */
export interface ProjectRegisterSource {
  write(register: ProjectRegisterState, base: ProjectRegisterState): Promise<'saved' | 'conflict'>
}

// ── Sheet records ───────────────────────────────────────────────────────────────────────────────

/**
 * One sheet's records as the store keeps and stores them (`SheetRecords` content): in the record
 * order (SH12), and **without subject and style** on measurements (SH10): those are resolved from
 * the condition when the sheet enters a view (`settleSheetRecords`).
 */
export interface ProjectSheetContent {
  /** The project setup revision whose cascades the records have applied. */
  setupRevision: number
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
}

// ── Pages and files ─────────────────────────────────────────────────────────────────────────────

/** The size and rotation of a sheet file's page (its first: a sheet file is one sheet). */
export interface SheetPageInfo {
  widthMm: number
  heightMm: number
  rotation: PdfPageRotation
}

/**
 * Where page sizes come from: intake may store them with the sheet file; otherwise they are read
 * once from the file's first page and kept (`cachedSheetPageInfo`, `project-pages.ts`). Until
 * known, a page takes `PROJECT_STORE.unknownPageSize` and the store reads it in the background.
 */
export interface SheetPageInfoSource {
  /** Page `sourceIndex` (default 0) of sheet file `sha256`, when known now. */
  pageInfo(sha256: string, sourceIndex?: number): SheetPageInfo | null
  /**
   * Reads it (from the file), and the file's page count with it (`pageCount`); null when it cannot
   * be read.
   */
  readPageInfo?(sha256: string, sourceIndex?: number): Promise<SheetPageInfo | null>
  /**
   * How many pages sheet file `sha256` has, when known now (absent or null: not known). A spec
   * section's file has one per page of the section, and the view shows every one (`sheetPagesOf`);
   * until its count is known it shows the first (and any page records lie on), then the rest.
   */
  pageCount?(sha256: string): number | null
}

/**
 * Seam 2 in project mode: a sheet file's reader by its SHA-256 (the shared drawing pool of `PS-3`
 * and the app supply the real one). `readerOf` answers at once (null: not open now); `load` opens it.
 */
export interface SheetContentResolver {
  readerOf(sha256: string): PdfReader | null
  load?(sha256: string): Promise<PdfReader | null>
}

// ── The scroll ──────────────────────────────────────────────────────────────────────────────────

/**
 * Which sheets the scroll shows and in which order (SH2): absent fields match every sheet, fields
 * combine with "and". Ordered by the register (SH12), or by discipline first.
 */
export interface ProjectScrollFilter {
  disciplines?: readonly SetDiscipline[]
  /** Sheets whose current revision came with one of these issues. */
  issueIds?: readonly string[]
  /**
   * The set **as issued**: each sheet at its latest revision at or before this issue in issue order
   * (`revisionIndexAsOf`), sheets first issued later left out; the other fields filter those
   * revisions. A view of it is read-only (`ProjectViewMeta.readOnly`). An issue the project does
   * not hold is ignored (the current set).
   */
  asOfIssueId?: string
  /** Sheets whose current revision is named one of these ("3", "B"). */
  revisions?: readonly string[]
  sheetIds?: readonly string[]
  /**
   * Sheets left out whatever else the filter says: the user's hidden sheets, added by the project
   * tab (`withHiddenSheets`). Never a route's field.
   */
  excludeSheetIds?: readonly string[]
  /** Drawing sheets, spec sections (`ProjectSheet.kind: 'spec'`), or both (absent). */
  kinds?: readonly ('drawing' | 'spec')[]
  /** `register` (default): the register's order; `discipline`: by discipline, then the register's. */
  order?: 'register' | 'discipline'
}

// ── The store's input ───────────────────────────────────────────────────────────────────────────

/** What the project store adapts (`sheetStoreFor({ kind: 'project', ... })`). */
export interface ProjectSheetStoreInput {
  /** The project (`ProjectDocument.documentId`). */
  projectId: string
  /**
   * The document id its views carry (the app's tab id for the project's sheets,
   * `projectSheetsDocumentId`); default `projectId`.
   */
  documentId?: string
  /** The project document now: its register (`sheets`), `issues` and name. */
  project(): ProjectDocument
  setup: ProjectSetupSource
  /**
   * Where register steps are saved; absent: the store's register is read-only (a register step is
   * refused).
   */
  register?: ProjectRegisterSource
  storage: ProjectSheetStorage
  content: SheetContentResolver
  pageInfo: SheetPageInfoSource
  /**
   * Something changed that a flush would write (dirty sheets or setup): the app runs `flush` on its
   * autosave debounce (`AUTOSAVE_DELAY_MS`).
   */
  onDirty?(): void
  /** Loaded sheets kept in memory beyond the pinned ones (default `PROJECT_STORE.keptSheets`). */
  keptSheets?: number
  /**
   * Reindex in the background the sheets whose index is missing or out of date (default true):
   * stored without a readable summary, or measured under condition settings that changed.
   */
  reindex?: boolean
  // ── SG-15: the store's project and tab ──
  /**
   * Renames the project (L3: renaming the Sheets tab renames the project): the refusal, or null.
   * Absent: the tab is not renamed here.
   */
  rename?(name: string): string | null
}

/** A sheet whose save met another writer's change (compare-and-swap): nothing was overwritten. */
export interface SheetSaveConflict {
  sheetId: string
  /** The sheet's number. */
  number: string
  /** The stored revision now (null: the stored records are gone). */
  revision: string | null
  /** Found with the cloud's copy by someone who cannot send theirs up: only Take theirs does anything. */
  cannotKeep?: true
}

/** What one flush did. */
export interface ProjectFlushResult {
  saved: readonly string[]
  conflicts: readonly SheetSaveConflict[]
  /**
   * The setup was written (`saved`), met a newer project (`conflict`: no sheet was written either),
   * waits for a running cascade (`waiting`: nor were sheets), or had nothing to write.
   */
  setup: 'saved' | 'conflict' | 'waiting' | 'clean'
  /**
   * The register, written after the sheets: written (`saved`), met another writer's register
   * (`conflict`: sheets wait from then on until it is resolved), waits for the setup or for a sheet
   * its unsaved steps changed that is not stored yet (`waiting`); absent: nothing to write.
   */
  register?: 'saved' | 'conflict' | 'waiting'
  /** A storage failure (quota, unavailable): nothing was marked saved. */
  error?: string
}

/** A sheet that could not be read (an upgrade failed, records the validators refuse). */
export interface UnreadableSheet {
  sheetId: string
  errors: readonly string[]
}

/** Adjustable policy of the project store. */
export const PROJECT_STORE = Object.freeze({
  /** Loaded sheets kept in memory beyond the pinned ones (edited this session, dirty). */
  keptSheets: 200,
  /** Sheets a cascade job loads and applies per step. */
  cascadeBatch: 50,
  /** Sheets a reindex job reads and rewrites per step. */
  reindexBatch: 25,
  /** A page's size until its sheet file's is known (ARCH D landscape, mm). */
  unknownPageSize: Object.freeze({ widthMm: 914.4, heightMm: 609.6, rotation: 0 as const }),
  /** Sheet file pages whose size is read at once (`readPageSizes`). */
  sizeReads: 8,
  /** The global order of markups (SH12): sheet rank × this + the record's place on the sheet. */
  orderSpan: 1_000_000,
})
