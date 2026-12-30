/**
 * The sheet store: what every PDF feature asks for pages, page content, whole-set answers and
 * edits, so no feature is written twice (SH7). A factory (`factory.ts`) gives a feature the file
 * store (one PDF, `file-store.ts`) or the project store (project sheets).
 *
 * Three seams ("The sheet store against the code"):
 *
 * 1. **The view** (`viewOf`, `applyView`) for code that works on some pages and the setup: a valid
 *    `PdfDocument`; in the file store the document itself.
 * 2. **Content per page** (`contentOf`) for code that reads the file: a reader, the page in it and
 *    the caching key (`fileKey + sourceIndex`, since every page of a sheet file is `sourceIndex` 0).
 * 3. **Queries** (`query`, `SheetQuery`) for code that needs every page or markup. Whole-set
 *    functions take a `SheetQuery`, never a `PdfDocument`, so a partial view cannot be passed to
 *    them and give totals for the window without any error. `SheetQuery` is branded for that.
 *
 * Rows and filters reuse the existing types (`ConditionTotals`, `ZonedObjectQuantities`, the
 * Markups List's filter and facets, the Summary's breakdown levels), so the file store answers
 * every primitive with today's helpers and the project store with its indexes.
 */
import type { PdfField, PdfFieldPlaceValues, PdfFieldValues } from '../model/field'
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { PdfPageText, PdfReader, PdfSearchHit } from '../../integrations/pdf'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectSheet } from '../../persistence/project-register'
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import type { DocumentIndex, DocumentIndexReader } from '../drawing-index/index-view'
import type { PdfExportOutcome, PdfMarkupExportOptions } from '../export/options'
import type { MarkupsListQuantityColumn } from '../list/columns'
import type { PdfCustomColumnDraft } from '../list/commands'
import type {
  MarkupsListEntry,
  MarkupsListFacetOption,
  MarkupsListFilterFacet,
} from '../list/entries'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument, PdfPageIssue, PdfPageRotation } from '../model/document'
import type { ProjectScrollFilter } from './project-types'
import type { PdfMarkup, PdfMarkupKind } from '../model/markup'
import type { PdfCustomColumn, PdfMarkupsListFilter } from '../model/markups-list'
import type { PdfTakeoffBreakdown } from '../model/takeoff'
import type { ConditionTotals, ZonedObjectQuantities, ZoneRestriction } from '../takeoff/quantities'
import type { ProjectExportInput, ProjectExportResult } from '../project/project-export'
import type { SheetRevisionPage } from './sheet-revisions'

export type { PageRef }

/** Which store answers: one PDF (`file`) or the project's sheets (`project`). */
export type SheetStoreMode = 'file' | 'project'

// ── Seam 2: content per page ────────────────────────────────────────────────────────────────────

/**
 * What draws and reads a page: the reader of the file the page is in and the page's index in it.
 * Caches of tiles, linework, text and snap content key by `fileKey` and `sourceIndex`, never by
 * the reader or the document.
 */
export interface PageContent {
  reader: PdfReader
  /** The page of `reader`'s file, from 0. */
  sourceIndex: number
  /**
   * The file's key: the asset id of the bytes the reader drew (the drawing copy's, else the
   * source's; a sheet file's in project mode).
   */
  fileKey: string
}

/**
 * The content of a page by its id, as a view resolves each slot (`PdfPageViewProps.contentOf`): a
 * single PDF's are `filePageContentOf` (every page from the one reader), a project's come from the
 * sheet files. Null for a page whose file is not open yet.
 */
export type PageContentOf = (pageId: string) => PageContent | null

// ── References and revisions ───────────────────────────────────────────────────────────────────

/** A `PageRef` resolved by the store: the page it names now. */
export interface ResolvedPage {
  /** The store's own reference to the page (with `sheetId` in project mode). */
  ref: PageRef
  documentId: string
  pageId: string
  /** False for an earlier version (a slip sheet's superseded page, a sheet's older revision). */
  current: boolean
  /** The current page of the same sheet (`pageId` itself when current); null: none any more. */
  currentPageId: string | null
}

/** One revision of a page or sheet, oldest first in `revisionsOf`. */
export interface PageRevision {
  ref: PageRef
  pageId: string
  label: string
  /** The issue it came with (`PdfPage.issue`); absent: none named. */
  issue?: PdfPageIssue
  current: boolean
}

// ── Seam 3: queries ─────────────────────────────────────────────────────────────────────────────

/** A page as whole-set code reads it: order, label, size and scale; no records. */
export interface PageRow {
  ref: PageRef
  /** The page's id (`ref.pageId`). */
  id: string
  /** Its place in the order, from 0 (page n of N). */
  index: number
  label: string
  widthMm: number
  heightMm: number
  rotation: PdfPageRotation
  /** The page scale's short tag ("1/4″", "1:50"); null: not calibrated. */
  scaleTag: string | null
  issue?: PdfPageIssue
}

/** `SheetQuery.pages` filter; absent fields match every page. Fields combine with "and". */
export interface PageFilter {
  ids?: readonly string[]
  /** Labels, trimmed and ignoring case. */
  labels?: readonly string[]
  /**
   * A typed range of numbers and labels (`parsePageTargetRange`); a range that does not read
   * matches no page (callers that show the error parse the rows themselves).
   */
  range?: string
}

/**
 * Which markups `markups`, `records` and `facets` read: the Markups List's filter (every facet
 * optional, empty or absent: every value), plus ids and a category value.
 */
export interface MarkupFilter extends Partial<PdfMarkupsListFilter> {
  ids?: readonly string[]
  /**
   * The takeoff objects with this value of set `setId` (`categoryValueMarkupIds`: zones, hand
   * values and condition defaults); `name` null: those without a value.
   */
  category?: { setId: string; name: string | null }
}

/**
 * A markup's index row: what lists, facets and counts read, without geometry. The rows are the
 * Markups List's: zones and markups of earlier page versions are not listed.
 */
export interface MarkupRow {
  ref: PageRef
  id: string
  pageId: string
  /** The global order: in the file the record order; in a project the sheet order, then it (SH12). */
  order: number
  /** Its page's place in the order. */
  pageIndex: number
  kind: PdfMarkupKind
  /** The condition (measurement type); null for the other kinds. */
  typeId: string | null
  groupId?: string
  subject: string
  author: string
  statusId: string
  layerId: string
  locked: boolean
  /** ISO 8601. */
  createdAt: string
  modifiedAt: string
  commentCount: number
  /**
   * A note's, or a text markup's note's, plain text and whether it is one plain paragraph (the
   * Comments column); absent without a note.
   */
  note?: { text: string; plain: boolean }
  /** Its layer is hidden (listed, grayed). */
  hidden: boolean
  /** Lowercased text the search matches (`MarkupsListEntry.haystack`). */
  searchText: string
  /** Base measures: real mm, mm², mm³ or items of each quantity column it has a value in. */
  quantities: Readonly<Partial<Record<MarkupsListQuantityColumn, number>>>
  /** The format its values are written in; null without a scale. */
  format: PdfMeasureFormat | null
  /** A measurement on a page without a scale (adds nothing to lengths and areas). */
  uncalibrated: boolean
  /** Its values by hand by field id (takeoff-fields.md F5 level 2, `PdfMeasurementFields.fields`). */
  fields?: Readonly<PdfFieldValues>
  /** Saved custom column values by column id (formula columns are computed when read). */
  customValues: Readonly<Record<string, string | number>>
}

/** A Markups List filter facet (`MARKUPS_LIST_FILTER_FACETS`). */
export type Facet = MarkupsListFilterFacet
/** One choice of a facet. */
export type FacetOption = MarkupsListFacetOption

/**
 * Which takeoff objects `objects`, `group` read. Absent or empty lists match every value; stale
 * ids are allowed (they match nothing).
 */
export interface ObjectFilter {
  /** Conditions (measurement type ids). */
  typeIds?: readonly string[]
  /** Conditions in these takeoff folders or their subfolders. */
  folderIds?: readonly string[]
  pageIds?: readonly string[]
  layerIds?: readonly string[]
  statusIds?: readonly string[]
  /**
   * Only the parts inside these values (`restrictObjectToZones`), several sets clipped together in
   * set order; an object with nothing there is left out; a set that is gone matches nothing.
   */
  zones?: readonly ZoneRestriction[]
  /**
   * Only the parts holding one of these values of each field (`restrictObjectToFieldChoices`, a takeoff
   * total's filter, PO18): `keys` are `categoryKey`s, '' for "(No value)". A field that does not reach
   * an object leaves it out (U5); either-of on a tags field counts a piece once.
   */
  fields?: readonly { fieldId: string; keys: ReadonlySet<string> }[]
}

/** `SheetQuery.totals` filter: an `ObjectFilter` on one condition. */
export type TotalsFilter = Omit<ObjectFilter, 'typeIds' | 'folderIds'>

/** A takeoff object or its part: today's `TakeoffObjectQuantities` with its zone restrictions. */
export type TakeoffObject = ZonedObjectQuantities

/** A grouping level: the Summary's breakdown levels, and the condition. */
export type Breakdown = PdfTakeoffBreakdown | { kind: 'condition' }

/**
 * What `group` sums per group, when the group lies in one condition (sums across conditions are
 * not made: their units differ):
 * - `totals`: the condition's quantities, as the Conditions panel and the Summary show them;
 * - `measures`: every measure, as `get_takeoff` and allowances read them (`summedTakeoffMeasures`);
 * - `formulas`: the condition's own formulas, summed as a quantity is (`summedFormulaMeasures`);
 * - `fields`: the fields asked added up over the objects (`summedFieldValues`, PO36): Repeat and Levels
 *   count, unlike a field in `measures`, so a total reads it as it reads a drawn measure. New reads
 *   only: nothing the estimate reads comes through here.
 * - `each`: what the function gives each object, added up by name (the work items as each object's
 *   workbook row reads them, a hosted one's worked out on its host's tab).
 */
export type Measure =
  | 'totals'
  | 'measures'
  | 'formulas'
  | { fields: readonly FieldSumRead[] }
  | { each: (object: ZonedObjectQuantities) => readonly AgentTakeoffMeasure[] }

/** One field read added up: `fieldIds` in turn, the first with a value (Depth and Thickness are one). */
export interface FieldSumRead {
  key: string
  fieldIds: readonly string[]
  /** A Rows field's total as a bracket reads it, filters and all (OP12): read in place of `fieldIds`. */
  rowsTotal?: string
}

/** One line of a grouping, with its sub-lines by the next level. */
export interface Group {
  /** Unique among its siblings ('' for "no value" lines). */
  key: string
  label: string
  /** Sort rank among siblings (already sorted). */
  rank: number
  level: Breakdown | null
  /** The condition, when every object of the group is of one. */
  typeId?: string
  /** The objects it stands for, each once. */
  markupIds: readonly string[]
  /** Objects or parts in it. */
  objectCount: number
  totals?: ConditionTotals
  measures?: AgentTakeoffMeasure[]
  formulas?: AgentTakeoffMeasure[]
  /** By `FieldSumRead.key`; absent where no object holds a value. */
  fieldSums?: Readonly<Record<string, number>>
  /** A `{ each }` measure's sums by name, in the order first read. */
  eachSums?: AgentTakeoffMeasure[]
  /** The groups of the next level; empty at the last. */
  children: Group[]
}

/** What `usage` counts: a layer, a status, a condition, a zone set or one value of a set. */
export type UsageRef =
  | { kind: 'layer'; id: string }
  | { kind: 'status'; id: string }
  | { kind: 'condition'; id: string }
  | { kind: 'zoneSet'; id: string }
  | { kind: 'categoryValue'; setId: string; name: string }

/** Who uses a piece of setup (in-use refusals, "Delete with N objects", value rows). */
export interface Usage {
  /** The markups that use it (zones included for sets and values), in order. */
  markupIds: readonly string[]
  /** Markups per page id. */
  byPage: Readonly<Record<string, number>>
  /** Locked markups among them (a locked zone refuses a rename or a delete). */
  locked: number
  /** Conditions that default to it (sets and values only). */
  conditionIds?: readonly string[]
}

/** A zone as the zones table and zone lookups read it. */
export interface ZoneRow {
  ref: PageRef
  id: string
  pageId: string
  /** The zone set, or the choice field the zone gives a value of. */
  setId: string
  name: string
  locked: boolean
  /**
   * Its property values by property id; for a zone holding fields, its number and length field
   * values by field id.
   */
  values?: Readonly<Record<string, number | string>>
  /** takeoff-fields.md F12: every value the zone gives, by field id (`PdfZoneFields.zoneFields`). */
  zoneFields?: Readonly<PdfFieldPlaceValues>
  /** Its typed name (its label when it gives no choice, F12). */
  subject?: string
}

/** A text hit of `searchText`: the reader's hit on a page of the store. */
export interface TextHit extends Omit<PdfSearchHit, 'pageIndex'> {
  ref: PageRef
  pageId: string
  /**
   * The register revision the hit is on, given on every hit of a project search with
   * `includeSuperseded`: `pageId` the revision's own page (a spec section's first), `label` its
   * name ("3", "B") when known, `current` false on an earlier (superseded) revision. Absent
   * otherwise (a single PDF has no revisions).
   */
  revision?: TextHitRevision
  /**
   * With `TextSearchOptions.withMatch`: the matched text itself (a slice of the page's search
   * text) and whether no letter or digit stands just before or after it (an agent's `wholeWord`).
   */
  match?: { text: string; wholeWord: boolean }
}

/** The revision of a project text hit (`TextHit.revision`). */
export interface TextHitRevision {
  pageId: string
  label?: string
  /** Its issue's name, when it came with one. */
  issue?: string
  current: boolean
}

/** `searchText` options. */
export interface TextSearchOptions {
  /** Only these pages; absent: every page in order. */
  pageIds?: readonly string[]
  /** At most this many hits (default 1000, `searchText`'s). */
  limit?: number
  contextChars?: number
  /**
   * A project search (current revisions by default): also the earlier (superseded) revisions of
   * each sheet searched, after the sheet's current one, newest first; every hit then names its
   * revision (`TextHit.revision`). With `pageIds`, the earlier revisions of the sheets those pages
   * are of. A single PDF has none and ignores it.
   */
  includeSuperseded?: boolean
  /**
   * A project search from the stored text only (an agent's whole-project `find_text`): a sheet
   * file whose pages are not stored yet is skipped, never opened, and named to `onNotStored`
   * (called once, before the first hit, with the skipped revisions' page ids). A single PDF ignores
   * it.
   */
  storedOnly?: boolean
  onNotStored?: (pageIds: readonly string[]) => void
  /** Each hit with its `match` (the matched text and whether it is a whole word). */
  withMatch?: boolean
  /**
   * Only hits with no letter or digit just before or after them (an agent's `wholeWord`; the search
   * field's Whole word); `limit` counts those only.
   */
  wholeWord?: boolean
  /** Case must match (the search field's Match case); `limit` counts those only. */
  matchCase?: boolean
}

/**
 * The brand that keeps a `PdfDocument` (or a view of some pages) from being passed where every
 * page is meant: only a store's query has it.
 */
export const SHEET_QUERY: unique symbol = Symbol('SheetQuery')

/**
 * The whole-set questions (plan, "The query interface"): every page and markup of the file or the
 * project, never a window of them. Answers are pure reads; a query object answers for one
 * `revision` and is replaced after an edit, so memoize on `revision` (or the object).
 */
export interface SheetQuery {
  readonly [SHEET_QUERY]: true
  /** Memo key: changes with every edit the answers could see. */
  readonly revision: string
  /** The pages in order (the current ones: earlier versions are `revisionsOf`'s). */
  pages(filter?: PageFilter): PageRow[]
  /** The page labeled `label` (exactly, else ignoring case), or null. */
  pageOf(label: string): PageRow | null
  /** Whether a page other than `exceptId` has `label` (trimmed, ignoring case). */
  labelTaken(label: string, exceptId?: string): boolean
  /** Index rows of the listed markups, in order. */
  markups(filter?: MarkupFilter): MarkupRow[]
  /**
   * The `typeId`s of the takeoff rows of `markups()`, without building the rows: a read after each
   * edit (Hide taken off, Isolate condition) that must not cost every markup's quantities.
   */
  usedConditionIds(): ReadonlySet<string>
  /**
   * Those of `ids` whose alignment onto their sheet's current revision failed (`MarkupRow`'s
   * `unconfirmed`), without building a row: the takeoff reads this per condition after each edit.
   */
  unconfirmedMarkupIds(ids: readonly string[]): readonly string[]
  /** Full records, only where the record itself is needed (points, CSV, cell edits): loads sheets. */
  records(
    which: readonly string[] | MarkupFilter,
    options?: { limit?: number },
  ): Promise<PdfMarkup[]>
  /**
   * The takeoff objects (or their parts inside the filter's zones), by condition then order. A count
   * whose items hold their own values is one object per piece (`countItemPieces`): each sums as a
   * count of its own, `object.markup` is the piece (its id the record's, so an id may repeat), and
   * what must name the record takes `countRecordOf`.
   */
  objects(filter?: ObjectFilter): TakeoffObject[]
  /** A condition's totals (`conditionTotals`); null when it is no takeoff condition. */
  totals(typeId: string, filter?: TotalsFilter): ConditionTotals | null
  /** The objects grouped by `by` in turn (the Summary, `get_takeoff`, mark breakdown, allowances). */
  group(filter: ObjectFilter, by: readonly Breakdown[], measures?: readonly Measure[]): Group[]
  /** Who uses a piece of setup. */
  usage(ref: UsageRef): Usage
  /** The choices of each Markups List facet, plus the values `filter` holds that no markup has. */
  facets(filter?: MarkupFilter): Record<Facet, FacetOption[]>
  /** The zones, in order. */
  zones(filter?: { setId?: string; name?: string }): ZoneRow[]
  /** Text hits through the pages' content (seam 2), in page order. */
  searchText(query: string, options?: TextSearchOptions): AsyncIterable<TextHit>
  /**
   * The text of pages `pageIds`, in their order, from the stored text pass (a project's; pages not
   * stored yet through their files); null for a page it cannot read. Absent: a single PDF's, whose
   * text is read through its reader page by page.
   */
  pageTexts?(pageIds: readonly string[]): Promise<(PdfPageText | null)[]>

  // PS-1 step 2 (list)
  /**
   * The Markups List's entries (`MarkupsListEntry`: each column's cells, the custom cells, zone
   * parts and multipliers) of the listed markups, in `markups`' order: what the list shows of a
   * row. In project mode (SH13) the list takes its rows from `markups` and asks this for the rows
   * on screen only (`ids`), the full records loaded for them.
   */
  listEntries(options?: ListEntriesOptions): readonly MarkupsListEntry[]

  // PS-1 step 2 (takeoff)
  /**
   * One grouping level over `objects` (from `objects`): its lines in the Summary's order, each with
   * its objects or their parts. What `group` does one level at a time, for code that reads each
   * line's objects (the Summary's per-object columns, `get_takeoff`).
   */
  split(level: Breakdown, objects: readonly TakeoffObject[]): ObjectLine[]
  /**
   * The totals of some objects of condition `typeId` (from `objects`, `split`), summed as `totals`
   * sums (zone multipliers, waste, the format); null when it is no takeoff condition.
   */
  sum(typeId: string, objects: readonly TakeoffObject[]): ConditionTotals | null
  /**
   * How the takeoff uses the values of category set `setId` (the Categories section, Select › All
   * "<value>" and Same categories): per value (by `categoryKey`, in no set order) the takeoff objects
   * with a part in it and the length of the edges tagged with it.
   */
  categoryUse(setId: string): CategoryUse[]
  /**
   * takeoff-fields.md F1 (the Fields dialog's uses): as `categoryUse`, per choice of choice field
   * `fieldId` by the one order (F5).
   */
  fieldUse(fieldId: string): CategoryUse[]
  /**
   * Works out the use of `fieldIds` for about `budgetMs`, so a section can scan a cold document
   * between paints. True when `fieldUse` of each answers at once; call again to go on. Answers
   * nothing itself: `fieldUse` stays the one answer, and stays synchronous.
   */
  warmFieldUse(fieldIds: readonly string[], budgetMs: number): boolean
}

// PS-1 step 2 (takeoff)
/** One line of `split`: its objects (or their parts) under one label. */
export interface ObjectLine {
  /** Unique among the lines ('' for "no value" lines). */
  key: string
  label: string
  /** Sort rank (already sorted). */
  rank: number
  objects: TakeoffObject[]
}

/** One value of a category set as `categoryUse` reports it. */
export interface CategoryUse {
  /** The name as first met (trimmed); null: (No value). */
  name: string | null
  /**
   * The takeoff objects with a part in it, in the global order (`order`, as `MarkupRow.order`),
   * with their pages. Every takeoff object is under at least one value or (No value).
   */
  objects: readonly { id: string; pageId: string; order: number }[]
  /** The real length of the edges tagged with it, mm (0 for none). */
  edgeLengthMm: number
}

// ── Capabilities ────────────────────────────────────────────────────────────────────────────────

/**
 * Mode-only features as store capabilities, not branches in features: the project store answers
 * them another way or reports them unavailable.
 */
export interface SheetStoreCapabilities {
  mode: SheetStoreMode
  /** Insert, delete and reorder pages (`commands/pages.ts`). */
  insertPages: boolean
  deletePages: boolean
  reorderPages: boolean
  /** Slip sheets (`slip-sheet.ts`). */
  slipSheet: boolean
  /** The file's form fields and the owned form. */
  forms: boolean
  /** The file's bookmarks and the document's own outline. */
  outline: boolean
  /** Optional content groups (the PDF's layers, `reader.layers()`). */
  optionalContent: boolean
  headerFooters: boolean
  /** A snapshot's `sourceBytes` (the PDF's bytes). */
  snapshotSourceBytes: boolean
  /** Register sheets (`PageRef.sheetId`) and revisions across files. */
  sheets: boolean
}

/** The refusal of a capability the store does not have. */
export const sheetStoreUnavailableMessage = (what: string, mode: SheetStoreMode): string =>
  mode === 'file'
    ? `${what} is available in a project only.`
    : `${what} is available when the PDF is opened on its own.`

// ── Setup cascades ──────────────────────────────────────────────────────────────────────────────

/** A cascade running over the sheets that are not loaded (SH9: a background job with progress). */
export interface CascadeJob {
  readonly id: string
  progress(): { done: number; total: number }
  readonly finished: Promise<void>
}

/**
 * How an eager cascade went: applied everywhere at once (the file store), nothing to change,
 * refused, or applied to the loaded sheets with a job running for the others (the project store).
 */
export type CascadeOutcome =
  | { status: 'done' }
  | { status: 'no-change' }
  | { status: 'refused'; message: string }
  | { status: 'running'; job: CascadeJob }

/**
 * The eager setup cascades (plan, "Setup cascades"): edits that rewrite markups on every page, as
 * store operations running the same command code in both stores. Three of them are deltas
 * (rename, remap, retype), so a project store must apply them to every sheet, not replay setup.
 */
export interface SheetStoreCascades {
  /** `deleteConditionMutation`, with its objects ("Delete with N objects"). */
  deleteCondition(typeId: string, withObjects?: boolean): CascadeOutcome
  /** `editCustomColumnMutation` (a retype converts every saved value). */
  editCustomColumn(columnId: string, patch: Partial<PdfCustomColumnDraft>): CascadeOutcome
  /** `deleteCustomColumnsMutation`. */
  deleteCustomColumns(columnIds: readonly string[]): CascadeOutcome
  // takeoff-fields.md F2, F15 (owner decision 6: the category set cascades went with the sets)
  /**
   * `editFieldMutation` (stream H): a field of the project's list edited (name, choices, default,
   * Used by, Applies to, switches); the sheets holding its values follow (a renamed choice, a
   * changed kind). A locked zone whose value it would rename or remove refuses it (decision 5).
   */
  editField(fieldId: string, patch: Partial<Omit<PdfField, 'id'>>): CascadeOutcome
  /** `deleteFieldMutation` (stream H): the field with every value held of it on every sheet. */
  deleteField(fieldId: string): CascadeOutcome
}

// ── The store ───────────────────────────────────────────────────────────────────────────────────

/** The sheet store: one interface, two implementations (file, project). */
export interface SheetStore {
  readonly mode: SheetStoreMode
  readonly capabilities: SheetStoreCapabilities
  /** The whole-set questions at the current revision (a new object after each edit). */
  readonly query: SheetQuery
  /**
   * The whole-set questions as they read with view `after`, an edit of view `before` not committed
   * (an `apply_batch` operation on a Sheets tab sees what the ones before it made): `after`'s setup
   * and loaded sheets' records, the other sheets as `query` has them. Project mode only; the file
   * store's is `fileSheetQuery(after)`.
   */
  queryOf?(before: PdfDocument, after: PdfDocument): SheetQuery
  /**
   * Seam 1: a valid `PdfDocument` holding the pages of `pageRefs` (absent: every page), their
   * records and the full setup. The file store returns the document itself (nothing filtered).
   * `scroll` is a project store's scroll filter for this view (absent: its default; several Sheets
   * tabs over one store pass their own); the file store ignores it.
   */
  viewOf(pageRefs?: readonly PageRef[], scroll?: ProjectScrollFilter): PdfDocument
  /**
   * Seam 1: an edited view written back, `before` the view it was made from; in the file store
   * today's commit (one undo step), refused as stale when the document moved on since `before`.
   */
  applyView(before: PdfDocument, after: PdfDocument, options?: CommitOptions): PdfCommandResult
  /** A command on the view (today's commands, unchanged): committed as one undo step or refused. */
  run(mutate: HistoryMutation<PdfDocument>, options?: CommitOptions): PdfCommandResult
  /** Seam 2: the content of a page; null when it cannot be read now (no reader yet, no page). */
  contentOf(ref: PageRef): PageContent | null
  /**
   * `contentOf`, opening the page's file when it is not open (a project's sheet file); absent: the
   * store's files open with the document (a single PDF's reader).
   */
  openContent?(ref: PageRef): Promise<PageContent | null>
  /**
   * Reads the sizes of the pages of `refs` not known yet from their files, then shows them (a
   * project's sheets show a stand-in size until then); absent: the store's pages have their sizes.
   * `refs` absent: the pages of the scroll `scroll` gives (absent: the default).
   */
  readPageSizes?(refs?: readonly PageRef[], scroll?: ProjectScrollFilter): Promise<void>
  /** The page a reference names now; null when it names none of the store's. */
  resolve(ref: PageRef): ResolvedPage | null
  /** The store's reference to a page of the view; null for an unknown page. */
  refOf(pageId: string): PageRef | null
  /** Every revision of the page or sheet, oldest first, the current one last. */
  revisionsOf(ref: PageRef): PageRevision[]
  /**
   * Every revision of the sheet `ref` names as a page to draw, oldest first, with its transform
   * onto the current revision (`sheet-revisions.ts`). Draw one with `contentOf` / `openContent` of
   * its `contentRef`. Absent: no register sheets (the file store).
   */
  sheetRevisions?(ref: PageRef): SheetRevisionPage[]
  readonly cascades: SheetStoreCascades
  /**
   * Undo and Redo of the store's history (the session's for a single PDF, the project history
   * across sheets in project mode); false when there was nothing to undo or redo.
   */
  undo(): boolean
  redo(): boolean
  /** Whether `undo` and `redo` would do something now. */
  readonly canUndo: boolean
  readonly canRedo: boolean
  /**
   * What the Inspector's Document section shows of the store's documents, when it is not one PDF
   * file (a project's sheets: the project, its sheet count, where they are stored). Absent: the
   * section shows the file (name, size, where it is kept). `scroll`: the filter the shown count is
   * of (absent: the default).
   */
  about?(scroll?: ProjectScrollFilter): readonly SheetStoreFact[]
}

/** One row of `SheetStore.about`. */
export interface SheetStoreFact {
  /** The row's title ("Project"). */
  title: string
  /** The value's accessible name ("Project name"). */
  label: string
  value: string
  description?: string
}

// ── PS-1 step 2 (list) ──────────────────────────────────────────────────────────────────────────

/** `SheetQuery.listEntries` options. */
export interface ListEntriesOptions {
  /** Only these markups (in the list's order, not the ids'); absent: every listed one. */
  ids?: readonly string[]
  /** The custom columns whose cells the entries have; absent: the setup's own. */
  customColumns?: readonly PdfCustomColumn[]
  /**
   * The markups' own custom column ids → the ids of `customColumns` they are read as (the set-wide
   * list's columns of the same name, `markupsListSetEntries`); only mapped values are read.
   * Absent: the values as saved.
   */
  customValueIds?: ReadonlyMap<string, string>
}

// PS-1 step 2 (agent) ───────────────────────────────────────────────────────────────────────────

/**
 * `SheetQuery.recordRefs` filter; absent fields match every markup, an empty list none. Fields
 * combine with "and".
 */
export interface RecordFilter {
  ids?: readonly string[]
  pageIds?: readonly string[]
  kinds?: readonly PdfMarkupKind[]
  layerIds?: readonly string[]
  /** Measurements of these measurement types (conditions or not). */
  typeIds?: readonly string[]
}

/**
 * A markup record's reference: every markup the store holds, zones and markups of earlier page
 * versions included (the agent's `list_markups`, `get_measurements` and counts read every record,
 * where `markups` reads the Markups List's rows).
 */
export interface RecordRef {
  ref: PageRef
  id: string
  pageId: string
  kind: PdfMarkupKind
  layerId: string
  /** The measurement type of a measurement; null for the other kinds. */
  typeId: string | null
  /** The global order (as `MarkupRow.order`). */
  order: number
}

export interface SheetQuery {
  /** References of every markup record matching `filter`, in order (no geometry, no sheet loads). */
  recordRefs(filter?: RecordFilter): RecordRef[]
}

export interface ZoneRow {
  /**
   * Its own color (`#rrggbb`; null: none, it draws its value's swatch, schema 73), which
   * `get_takeoff_setup` lists with the swatch in its place.
   */
  color?: string | null
}

// PS-7 ──────────────────────────────────────────────────────────────────────────────────────────

/** The primitives of a `SheetQuery` (for `QueryCoverage.partial`). */
export type SheetQueryPrimitive = {
  [K in keyof SheetQuery]: SheetQuery[K] extends (...args: never[]) => unknown ? K : never
}[keyof SheetQuery]

/**
 * Which sheets a query's answers cover (project mode; the file store's cover the whole file and
 * leave it out). Until the project index holds measures, some primitives answer from the loaded
 * sheets only: a caller showing a total must show that it is partial, never a silent total.
 */
export interface QueryCoverage {
  /** Every primitive answers for every sheet. */
  complete: boolean
  /** Sheets that have records. */
  sheets: number
  /** Sheets whose records the `partial` primitives read (the loaded ones). */
  loaded: number
  /** Sheets whose records even the index does not cover yet (no summary, not loaded). */
  uncovered: number
  /** The primitives that answer from the loaded sheets only while `complete` is false. */
  partial: readonly SheetQueryPrimitive[]
}

export interface SheetQuery {
  /** Absent: the answers cover every page and markup (the file store). */
  readonly coverage?: QueryCoverage
}

// PS-10 ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * What a project query's answers stand on (project mode only; the file store's queries leave it
 * out): the Estimator's revision token (`SourceRevision`: the setup revision plus the record
 * revisions of the sheets an answer read) and the sheet of a row's page.
 */
export interface QueryScope {
  readonly kind: 'project'
  readonly projectId: string
  /** The project setup revision the answers read (`ProjectDocument.setupRevision`, raised by cascades). */
  readonly setupRevision: number
  /** The register sheet a page id (of any revision) belongs to; null: not the project's. */
  sheetOf(pageId: string): string | null
  /** The title of the sheet a page belongs to ("Level 3 plan"), if it has one. */
  sheetTitleOf(pageId: string): string | undefined
  /** The current revision's page id of a sheet; null: no such sheet. */
  currentPageOf(sheetId: string): string | null
  /**
   * The revision of a sheet's records the answers read: the stored compare-and-swap token, with a
   * local edit stamp while this tab holds unsaved edits of it; null when it has no records.
   */
  sheetRevision(sheetId: string): string | null
}

export interface SheetQuery {
  /** Absent: a single PDF (the file store). */
  readonly scope?: QueryScope
  /**
   * The one document a project query answers from: every current page and every covered sheet's
   * records, loaded or not (`ProjectQueryInput.window`). What measures a markup of a sheet that is
   * not loaded reads this, since a store's view holds the loaded sheets only. Absent: a single PDF.
   */
  readonly window?: PdfDocument
}

export interface MarkupRow {
  /**
   * The markup's alignment onto its sheet's current revision failed (`PS-9` sets it): still
   * returned, so it does not read as gone. Absent: confirmed, or never moved.
   */
  unconfirmed?: boolean
}

// ── SG-1: the drawing index through the store ──────────────────────────────────────────────────
// (docs/tasks/project-sheets-store-gaps, "Missing store surface" 1, R1, R9.) A project's view has
// no file of its own (`PROJECT_VIEW_SOURCE`): its index is read per real document (`sf-<sha256>`),
// each made without opening the file. Features ask these instead of reading the view's index.

/**
 * Where a page's drawing index entries are kept (`DrawingIndexKey` without the pass): its real
 * document, the asset the entries are keyed by and the page's place in that file.
 */
export interface PageIndexKey {
  /** The page's real document: the PDF itself (file store), the sheet file `sf-<sha256>` (project). */
  documentId: string
  /** The index's asset key: the document's `source.assetId`, a sheet file's SHA-256. */
  fileKey: string
  /** The page of the file, from 0 (a drawing sheet's file: 0). */
  sourceIndex: number
}

/** `SheetStore.indexOf` options. */
export interface StoreIndexOptions {
  /** The index store read; absent: the configured one (`drawingIndexStore`). */
  store?: DrawingIndexStore | null
  /** A reader kept across reads (values cached per file, `DocumentIndexReader`); absent: a new one. */
  reader?: DocumentIndexReader
  signal?: AbortSignal
}

export interface SheetStore {
  /** The index key of the page `ref` names, without opening its file; null: none (no file, no page). */
  indexKeyOf(ref: PageRef): PageIndexKey | null
  /**
   * The document the index of `ref`'s page is read through (`readDocumentIndex`,
   * `storedDocumentSheetIndex`, `storedPageViews`): the PDF itself in the file store, the page's
   * sheet file made without opening it in the project store (`projectSheetDocument`), its pages
   * the view's page ids. Null: none (an unknown page, a page with no file of its own).
   */
  indexDocumentOf(ref: PageRef): PdfDocument | null
  /**
   * The stored index of the real documents of `refs` (absent: every drawing sheet of the store),
   * one `DocumentIndex` per document in the store's order: in the file store the PDF's; in the
   * project store one per sheet file, named by the register (`namedProjectIndex`). Never the view's.
   */
  indexOf(refs?: readonly PageRef[], options?: StoreIndexOptions): Promise<DocumentIndex[]>
}

// SG-2 (reads through the store) ────────────────────────────────────────────────────────────────

/**
 * The file a page is drawn from, as bytes (`SheetStore.pageFileOf`): what reads the file itself
 * rather than through a reader (the `/VP` viewports, a snapshot's source).
 */
export interface PageFile {
  /**
   * The id of the file's bytes: caches of what is read from them key by it, never by the view's
   * document. A sheet file's SHA-256 (its `fileKey`); a single PDF's source asset id.
   */
  readonly assetId: string
  /** The page in the file, from 0. */
  readonly sourceIndex: number
  /** The file's bytes; null when this device does not have them. */
  bytes(): Promise<Uint8Array | null>
}

export interface SheetStore {
  /**
   * The file page `ref` is drawn from, without opening it; null for a page the store does not have
   * or whose file it cannot give (no bytes lent, a member PDF's page in a project).
   */
  pageFileOf(ref: PageRef): PageFile | null
  /**
   * Calls `listener` when a page's content arrives after the store was made (a project's sheet file
   * opened), so caches over `contentOf` (text, linework) read again; returns the unsubscribe. A
   * single PDF's content comes with its reader: its store calls it when the reader arrives (the app
   * also makes the store again then).
   */
  onContent(listener: () => void): () => void
}

// SG-8 (the store's project) ─────────────────────────────────────────────────────────────────────

export interface SheetStore {
  /**
   * The project whose sheets the store holds (docs/tasks/project-sheets-store-gaps, "Missing store
   * surface" 3): the project store's, the id its `query.scope.projectId` names. The file store's
   * PDF is no project's own: null (a member PDF finds its project through the library). What the
   * checklist, units, the Project menu, estimate links, guides and the project scopes read instead
   * of matching the tab id against `members` or `projectsContaining`.
   */
  projectId(): string | null
}

/**
 * The content of `ref` now, else opened (`openContent`); null when the store cannot give it (no
 * page, no reader, the file not on this device).
 */
export async function pageContentAt(
  store: Pick<SheetStore, 'contentOf' | 'openContent'>,
  ref: PageRef,
): Promise<PageContent | null> {
  return store.contentOf(ref) ?? (await store.openContent?.(ref)) ?? null
}

// SG-9 (capabilities and the tab) ───────────────────────────────────────────────────────────────

/** A capability a feature needs (`SheetStoreCapabilities` but its `mode`). */
export type SheetStoreCapability = keyof Omit<SheetStoreCapabilities, 'mode'>

/**
 * What writes the page list (insert, delete, reorder, rotate, labels): `frameRefusal` refuses any
 * change of `pages`, so these features need all three.
 */
export const PAGE_LIST_CAPABILITIES: readonly SheetStoreCapability[] = Object.freeze([
  'insertPages',
  'deletePages',
  'reorderPages',
])

/**
 * Why a store without `needed` (one capability or all of several) refuses `what`, in the store's
 * wording (`sheetStoreUnavailableMessage`); null when it has them, or with no store (R8: features
 * ask up front rather than fail late in `applyView`).
 */
export function capabilityRefusal(
  capabilities: SheetStoreCapabilities | null | undefined,
  needed: SheetStoreCapability | readonly SheetStoreCapability[],
  what: string,
): string | null {
  if (!capabilities) return null
  const all = typeof needed === 'string' ? [needed] : needed
  return all.every((capability) => capabilities[capability])
    ? null
    : sheetStoreUnavailableMessage(what, capabilities.mode)
}

/**
 * The store's tab (missing surface 7, the tab's lifecycle): what File › Rename, Close, Export PDF
 * and Move to Trash act on.
 */
export interface SheetStoreTab {
  /**
   * The tab is a file of its own (a single PDF, the session's document): Close saves and closes
   * it, and Export PDF and Move to Trash apply. False (a project's sheets): Close closes the tab
   * only, its sheets saved as the tab goes, and those two are not offered.
   */
  readonly ownFile: boolean
  /** Renames the tab's document: the refusal, or null. Null: the tab is not renamed here. */
  readonly rename: ((name: string) => string | null) | null
}

export interface SheetStore {
  readonly tab: SheetStoreTab
}

// ── SG-10: whole-set reads ──────────────────────────────────────────────────────────────────────
// (docs/tasks/project-sheets-store-gaps, "Missing store surface" 6, R7.) A project's view gains
// markups two ways: an edit (the history) and a sheet loading as it scrolls into view. Code that
// follows what was made this session (Hide/Isolate's new objects) asks the store.

export interface SheetStore {
  /**
   * Of `markupIds` (markups a view of this store gained since it was last read), those the store's
   * history made: committed edits and Undo or Redo, never markups read in. A project store answers
   * from its history's sheets against the records each sheet was loaded with, so a sheet loading
   * adds none. A single PDF's view is the whole file and only its history changes it: every id.
   */
  createdMarkups(markupIds: readonly string[]): string[]
}

// ── SG-13: Auto-setup applies what works ────────────────────────────────────────────────────────
// (docs/tasks/project-sheets-limits, L2.) Apply runs its steps on one candidate; a step whose
// writes the store would refuse at commit is taken back and listed as skipped, so the store says
// up front what `run` or `applyView` would refuse.

export interface SheetStore {
  /**
   * Why committing `after` over view `before` (one of this store's views, as `run` hands its
   * mutation) would be refused, or null: the refusals at commit, without committing. The project
   * store's: the view's frame (pages, outline, headers and footers), a record on a sheet not
   * loaded, validation. The file store's: validation. Apply asks it after each step (L2).
   */
  checkView?(before: PdfDocument, after: PdfDocument): string | null
  /**
   * `run` without committing (an agent's dry run): every refusal `run` would answer, its history's
   * gates included, or the view `mutate` makes, or no change. Absent: the store's dry runs go
   * through the session's history (the file store's).
   */
  preview?(mutate: HistoryMutation<PdfDocument>): SheetStorePreview
  /**
   * Why the store's documents are view only, or null (a project's sheets for a cloud Viewer).
   * Absent: the session's history says it (a single PDF's, `PdfSession.viewOnly`).
   */
  viewOnly?(): string | null
}

/**
 * `SheetStore.preview`'s answer, as `DocumentHistory.preview` answers; `before` is the view the
 * candidate was made from, to count the changes against (it may hold more than the tab shows).
 */
export type SheetStorePreview =
  | { status: 'ready'; candidate: PdfDocument; before?: PdfDocument }
  | { status: 'no-change' }
  | { status: 'rejected'; errors: string[] }

// ── SG-14: reads through the store ──────────────────────────────────────────────────────────────
// (docs/tasks/project-sheets-limits, `SG-14` item 4.) The read tools name a page of a project's
// Sheets tab by its register sheet (`pageOf('A-101')`): the register comes from the store's own
// project rather than a read of the project after every save.

/** A project's drawing register as the readers name sheets by it (`SheetRegister`'s shape). */
export interface SheetStoreRegister {
  readonly projectId: string
  readonly sheets: readonly ProjectSheet[]
}

export interface SheetStore {
  /**
   * The register of the store's project as loaded now (the project store's; the same object while
   * the project document is), or null: no register sheets. Absent or null for the file store,
   * whose PDF is no project's own.
   */
  register?(): SheetStoreRegister | null
}

// ── SG-17: a page as a document of its own file; Export ─────────────────────────────────────────
// (docs/tasks/project-sheets-limits, L4 and L5.) Snapshot cuts a page from its own file with its
// markups, and File › Export PDF… and `export_pdf` write the tab's pages, through the store: a
// project's view renumbers `sourceIndex` over a stand-in source, so neither can take the view.

/** A page as a document of the file it is drawn from (`SheetStore.pageDocumentOf`). */
export interface PageDocument {
  /**
   * A valid document over that file: the page at its own `sourceIndex` in `bytes`, the setup
   * (conditions, layers, statuses) and the records on the page. The file store's: the PDF itself.
   */
  document: PdfDocument
  /** The file's bytes (`document.source`). */
  bytes: Uint8Array
}

/**
 * The writers an export runs, lent by the caller (the app loads pdf-lib and the writer on first
 * use: `sheetExportWriters`), so the stores, which headless code loads, never import them.
 */
export interface SheetExportWriters {
  /** A single PDF's export (`runPdfExport`). */
  pdf(
    document: PdfDocument,
    source: Uint8Array,
    options: PdfMarkupExportOptions & { fileName: string },
  ): Promise<PdfExportOutcome>
  /** Export as PDF from a project (`exportProjectPdf`); rejects as it does. */
  project(input: ProjectExportInput): Promise<ProjectExportResult>
}

/** What File › Export PDF… asks a store to write (the dialog's request with the app's parts). */
export interface SheetStoreExportRequest extends Omit<PdfMarkupExportOptions, 'pageIds'> {
  writers: SheetExportWriters
  /** Page ids of the store's view (`viewOf()`) to write; absent: every page of the view. */
  pageIds?: readonly string[]
  /** The file name of a single PDF's export (the dialog's); a project names its files itself. */
  fileName: string
  /** One PDF (default) or one per sheet (offered with `capabilities.sheets`). */
  split?: 'one' | 'perSheet'
}

/** A written file of an export. */
export interface SheetStoreExportFile {
  name: string
  bytes: Uint8Array
}

/** What a store's export ended with: its files, the pages written and what was left out. */
export type SheetStoreExportOutcome =
  | { status: 'done'; files: SheetStoreExportFile[]; pages: number; notes: string[] }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

/** Refusals of `pageDocumentOf`. */
export const PAGE_DOCUMENT_TEXT = Object.freeze({
  page: 'The page is not in this tab.',
  file: 'This device does not have the PDF file of this page.',
})

export interface SheetStore {
  /**
   * Page `ref` as a document of its own file with its bytes (L5: Snapshot cuts from it), or the
   * refusal (`PAGE_DOCUMENT_TEXT`). The file store's: the PDF and its source bytes. The project
   * store's: the page from `viewOf([ref])` with its records and the setup, over its sheet file
   * (the SHA-256 as asset id, the page at its place in the file); the sheet is loaded first.
   */
  pageDocumentOf(ref: PageRef): Promise<PageDocument | { refusal: string }>
  /**
   * Writes the view's pages (L4). The file store's: today's export of the PDF. The project store's:
   * Export as PDF of the chosen sheets at their current revision (`exportProjectPdf`), with the
   * request's mode, statuses, layers and options. Never rejects.
   */
  exportPdf(request: SheetStoreExportRequest): Promise<SheetStoreExportOutcome>
}

// ── SG-16: whole-set reads ──────────────────────────────────────────────────────────────────────
// (docs/tasks/project-sheets-limits, L9, L13.) A partial answer counts the sheets loaded or indexed
// (`covered`, one wording: `coverage-text.ts`). An edit reaching sheets that are not loaded loads
// them first, then applies, as one undo step. A whole-set read of non-takeoff markups reads the
// index's records in record shape.

export interface QueryCoverage {
  /** Sheets with records whose markups the answers cover: loaded, or held by the index. */
  covered: number
}

export interface SheetQuery {
  /**
   * Every markup record matching `filter` as the index holds it, in order, without loading a sheet:
   * a loaded sheet's records as loaded, every other covered sheet's index rows in record shape
   * (measurement geometry kept; pen strokes and highlight quads left out). The file store's: the
   * document's own records.
   */
  indexRecords(filter?: RecordFilter): PdfMarkup[]
}

export interface SheetStore {
  /**
   * Loads the records of the sheets `refs` name, so `run` reaches them (the project store's
   * `load`); resolves at once in the file store, whose view holds every page's records.
   */
  ensureLoaded(refs: readonly PageRef[]): Promise<void>
  /**
   * The pages of sheets this store does not hold that `mutate` writes records to, run on a copy of
   * the view `run` edits (nothing committed): what to `ensureLoaded` before running it again when
   * `run` refused it for a sheet not loaded. Empty in the file store, and when `mutate` throws.
   */
  unloadedReach(mutate: HistoryMutation<PdfDocument>): PageRef[]
}
