/**
 * The search panel's model (docs/tasks/project-sheets-limits; first the project search of
 * project-sheets-review.md): what the left panel's search field finds, through the tab's sheet
 * store, for a single PDF and a project's Sheets tab alike, in three groups, each read through what
 * already answers it (SH7: nothing matched twice, no mode branch: what the store gives decides).
 *
 * - **Sheets** (a store with a register, `SheetStore.register`): number and title, `matchSheets`
 *   (Go to sheet's matcher, the Sheets section's order). **Pages** otherwise: the pages whose label
 *   holds the text (`query.pages`).
 * - **Text:** the store query's `searchText` (a single PDF's reader; a project's stored text pass,
 *   no reader opened), grouped per sheet (or page) and revision in the order the hits come
 *   (register order, a sheet's earlier revisions after its current one).
 * - **Markups:** the Markups List's own query, `SheetQuery.markups` with the list's filter (the
 *   text against each row's haystack, subjects and conditions as the list's facets); a partial
 *   answer says so in the shared wording (`coverageText`, L13).
 *
 * **Match case and Whole word** (the search field's options, `SearchMatch`): the text search asks
 * the matcher for them (`TextSearchOptions`); the Sheets and Pages rows are kept only where their
 * number, title or label holds the text so (`textMatches`). The Markups group is left as it is: it
 * is the Markups List's filter, which has neither option.
 *
 * **Current revisions by default.** With **Include earlier revisions** (a store with
 * `capabilities.sheets`) the text search takes the superseded revisions too (`includeSuperseded`),
 * and the markups kept with each superseded revision (`snapshot~<sheetId>~<pageId>`,
 * `src/pdf/revisions/snapshot.ts`) are matched with the same Markups List filter, through a file
 * query over the snapshot's records under the store's setup (`settleSheetRecords`, as a view holds
 * them). A snapshot markup that is still on the sheet unchanged (same id, same modification time as
 * a current row) is listed once, as the current one. Every earlier row names its revision.
 *
 * **Searching is incremental and cancellable:** Sheets, Pages and Markups answer at once; the text
 * and the snapshots are read in the background, their groups shown as they grow (`onProgress`),
 * and a new query aborts the run (`signal`).
 *
 * **Opening** (`openSearchTarget`): a current revision's place is the tab's `goToPage` (which
 * widens the scroll's filter when it hides the page); an earlier revision opens read-only in the
 * Versions view with its snapshot markups (the host's `openVersion`). Without that view it is shown
 * where the view holds it (an earlier page version), else the sheet's current revision, and its row
 * says so ("Rev 1 · opens current").
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { type ProjectSheet, revisionLabel } from '../../persistence/project-register'
import type { SheetRecords } from '../../persistence/project-sheet-storage'
import { MARKUP_KIND_NAMES } from '../list/columns'
import { isWholeWordAt } from '../../integrations/pdf'
import type { PdfDocument, PdfPage } from '../model/document'
import { revisionSnapshotId } from '../revisions/snapshot'
import { readSheetRecords, settleSheetRecords } from '../store/project-content'
import { fileSheetQuery } from '../store/file-query'
import { projectRegister, registerPageEntry } from '../store/project-pages'
import { setupOfView } from '../store/project-setup'
import { PROJECT_STORE } from '../store/project-types'
import type { MarkupFilter, MarkupRow, PageRow, SheetQuery, TextHit } from '../store/types'
import { coverageText } from '../store/coverage-text'
import { foldQuery } from './panel-model'
import { matchSheets, type SheetMatch } from './sheets-section/go-to-sheet-model'

/** The panel's limits: rows drawn per group (typing narrows the rest) and text hits read. */
export const PROJECT_SEARCH = Object.freeze({
  /** Sheets and markups drawn per group. */
  shownRows: 100,
  /** Text hits read per search (`searchText`'s `limit`). */
  textHits: 500,
  /** Snapshots read per storage call. */
  snapshotBatch: 200,
  /** Text hits between two progress reports. */
  progressHits: 25,
})

/** The search field's Match case and Whole word. */
export interface SearchMatch {
  matchCase?: boolean
  wholeWord?: boolean
}

const spaced = (text: string) => text.replace(/\s+/g, ' ')

/**
 * Whether `haystack` holds `query` (any run of white space matching any run of white space), case
 * ignored unless `matchCase`, and with `wholeWord` only where no letter or digit stands just before
 * or after it. An empty query matches nothing.
 */
export function textMatches(haystack: string, query: string, match: SearchMatch = {}): boolean {
  const fold = (text: string) => (match.matchCase ? spaced(text) : spaced(text).toLowerCase())
  const needle = fold(query.trim())
  if (!needle) return false
  const text = fold(haystack)
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1))
    if (!match.wholeWord || isWholeWordAt(text, at, at + needle.length)) return true
  return false
}

/** Whether either option is on. */
const narrows = (match: SearchMatch | undefined): match is SearchMatch =>
  !!(match?.matchCase || match?.wholeWord)

/**
 * The register sheets the search names pages by: the store's register (`SheetStore.register`) or a
 * project document; null (a single PDF): pages are named by their labels.
 */
export type SearchSheets = { readonly sheets?: readonly ProjectSheet[] } | null

/** The toggle and the markup chips (the Markups List's facets). */
export interface ProjectSearchOptions {
  /** **Include earlier revisions**: superseded revisions' text and snapshot markups. */
  includeEarlier: boolean
  /** Subject chips (the list's `subjects` facet); empty: every subject. */
  subjects?: readonly string[]
  /** Condition chips (the list's `typeIds` facet); empty: every condition. */
  typeIds?: readonly string[]
}

/** An earlier revision a row is on. */
export interface SearchRevision {
  /** The revision's own page (`ProjectSheetRevision.pageId`). */
  pageId: string
  /** "Rev 2", "#1" (`revisionLabel`). */
  label: string
}

// ── Sheets ─────────────────────────────────────────────────────────────────────────────────────

/** A row of the Sheets group: Go to sheet's match, an earlier one naming its revision. */
export interface ProjectSearchSheetRow {
  key: string
  match: SheetMatch
  /** Null on a current revision. */
  earlier: SearchRevision | null
}

/**
 * The Sheets group: `matchSheets` over the register (current revisions unless `includeEarlier`);
 * with Match case or Whole word (`match`) only the sheets whose number or title holds the text so
 * (`textMatches`; Go to sheet's looser number matching, "s201" for S-201, no longer counts).
 */
export function projectSearchSheets(
  sheets: readonly ProjectSheet[],
  query: string,
  includeEarlier: boolean,
  match?: SearchMatch,
): ProjectSearchSheetRow[] {
  if (!foldQuery(query)) return []
  const matched = matchSheets(sheets, query, { includeEarlier })
  const kept = narrows(match)
    ? matched.filter(
        (each) => textMatches(each.number, query, match) || textMatches(each.title, query, match),
      )
    : matched
  return kept.map((found) => ({
    key: found.key,
    match: found,
    earlier: found.revision.current
      ? null
      : {
          pageId: found.revision.pageId,
          label: found.revision.label ?? `#${found.revision.index + 1}`,
        },
  }))
}

/** A row of the Pages group (a store without register sheets): a page whose label holds the text. */
export interface SearchPageRow {
  key: string
  pageId: string
  label: string
  /** Page n of N, from 1. */
  number: number
}

/**
 * The Pages group: the query's pages whose label holds the text, in page order (with Match case or
 * Whole word, `match`, as `textMatches` reads them).
 */
export function storeSearchPages(
  query: Pick<SheetQuery, 'pages'>,
  text: string,
  match?: SearchMatch,
): SearchPageRow[] {
  const folded = foldQuery(text)
  if (!folded) return []
  const holds = narrows(match)
    ? (label: string) => textMatches(label, text, match)
    : (label: string) => foldQuery(label).includes(folded)
  return query
    .pages()
    .filter((page: PageRow) => holds(page.label))
    .map((page) => ({ key: page.id, pageId: page.id, label: page.label, number: page.index + 1 }))
}

// ── Text ───────────────────────────────────────────────────────────────────────────────────────

/** One sheet's (or one earlier revision's) text hits. */
export interface ProjectTextGroup {
  /** The sheet and the revision: unique in the answer. */
  key: string
  sheetId: string | null
  /** The sheet number (or the page's id when the register does not know it). */
  number: string
  title: string
  earlier: SearchRevision | null
  hits: ProjectTextHit[]
}

/** A text hit with its page's label ("092900 (2)" on a spec section's second page). */
export interface ProjectTextHit {
  hit: TextHit
  label: string
}

const searchRegisters = new WeakMap<object, ReturnType<typeof projectRegister>>()

/**
 * The register over `source`'s sheets, one per source object. `projectRegister` reads the sheets
 * (and the issues, which the search does not ask for) of what it is given.
 */
function registerOf(source: SearchSheets) {
  if (!source?.sheets?.length) return null
  let register = searchRegisters.get(source)
  if (!register) {
    register = projectRegister(source as ProjectDocument)
    searchRegisters.set(source, register)
  }
  return register
}

/**
 * How the panel names sheets and revisions: the register of `source`; a page it does not know by
 * `labelOf` (a single PDF's page labels).
 */
function sheetsOf(source: SearchSheets, labelOf?: (pageId: string) => string | undefined) {
  const register = registerOf(source)
  return {
    register,
    sheet: (sheetId: string | undefined | null) =>
      sheetId ? (register?.sheet(sheetId) ?? null) : null,
    /** The revision `pageId` is a page of, when it is an earlier one. */
    earlier(pageId: string): SearchRevision | null {
      const page = register?.page(pageId)
      if (!page || page.current) return null
      return {
        pageId: page.revision.pageId,
        label: revisionLabel(page.sheet, page.revisionIndex),
      }
    },
    label(pageId: string, fallback: string): string {
      const page = register?.page(pageId)
      if (!page) return labelOf?.(pageId) ?? fallback
      return page.sectionPage ? `${page.sheet.number} (${page.sectionPage + 1})` : page.sheet.number
    },
  }
}

/** Adds `hit` to `groups` (the group of its sheet and revision, made when it starts). */
function addTextHit(
  groups: ProjectTextGroup[],
  names: ReturnType<typeof sheetsOf>,
  hit: TextHit,
): void {
  const sheetId = hit.ref.sheetId ?? names.register?.page(hit.pageId)?.sheet.id ?? null
  const earlier = hit.revision && !hit.revision.current ? names.earlier(hit.pageId) : null
  const key = `${sheetId ?? hit.pageId}|${earlier?.pageId ?? ''}`
  let group = groups.at(-1)
  if (group?.key !== key) {
    group = groups.find((each) => each.key === key)
    if (!group) {
      const sheet = names.sheet(sheetId)
      group = {
        key,
        sheetId,
        number: sheet?.number ?? names.label(hit.pageId, hit.pageId),
        title: sheet?.title ?? '',
        earlier,
        hits: [],
      }
      groups.push(group)
    }
  }
  group.hits.push({ hit, label: names.label(hit.pageId, group.number) })
}

/** The text hits of `groups`. */
export const textHitCount = (groups: readonly ProjectTextGroup[]): number =>
  groups.reduce((sum, group) => sum + group.hits.length, 0)

/**
 * The Text group: `search.searchText` (current revisions, or with the superseded ones), grouped
 * per sheet and revision; `onProgress` hears the groups as they grow. Stops (and stops the store's
 * search) once `signal` aborts; resolves with what was found until then.
 */
export async function searchProjectText(
  search: Pick<SheetQuery, 'searchText'>,
  sheets: SearchSheets,
  query: string,
  options: {
    includeEarlier: boolean
    signal?: AbortSignal
    onProgress?(groups: ProjectTextGroup[]): void
    limit?: number
    /** A page's label where the register does not name it (a single PDF's pages). */
    labelOf?(pageId: string): string | undefined
    /** Match case (the search field's option). */
    matchCase?: boolean
    /** Whole word (the search field's option). */
    wholeWord?: boolean
  },
): Promise<{ groups: ProjectTextGroup[]; truncated: boolean }> {
  const groups: ProjectTextGroup[] = []
  const limit = options.limit ?? PROJECT_SEARCH.textHits
  if (!foldQuery(query)) return { groups, truncated: false }
  const names = sheetsOf(sheets, options.labelOf)
  let count = 0
  let reported = 0
  const report = () => {
    reported = count
    options.onProgress?.(groups.map((group) => ({ ...group, hits: [...group.hits] })))
  }
  try {
    for await (const hit of search.searchText(query, {
      limit,
      ...(options.includeEarlier ? { includeSuperseded: true } : {}),
      ...(options.matchCase ? { matchCase: true } : {}),
      ...(options.wholeWord ? { wholeWord: true } : {}),
    })) {
      if (options.signal?.aborted) break
      const before = groups.length
      addTextHit(groups, names, hit)
      count++
      if (groups.length !== before || count - reported >= PROJECT_SEARCH.progressHits) report()
      if (options.signal?.aborted) break
    }
  } catch {
    /* the hits found so far */
  }
  return { groups, truncated: count >= limit }
}

// ── Markups ────────────────────────────────────────────────────────────────────────────────────

/** A row of the Markups group: a markup of a sheet, or one kept with an earlier revision. */
export interface ProjectMarkupRow {
  key: string
  row: MarkupRow
  sheetId: string | null
  /** The sheet number. */
  number: string
  /** What the row shows: the subject, else the kind's name. */
  label: string
  /** The condition's name, for a takeoff object. */
  condition: string | null
  /** A snapshot markup: the earlier revision it was kept with; null on the current records. */
  earlier: SearchRevision | null
}

/** A chip of the Markups group: a subject or a condition among the text's matches. */
export interface ProjectMarkupChip {
  facet: 'subjects' | 'typeIds'
  value: string
  label: string
  count: number
  on: boolean
}

/** The Markups List filter of the search (the text and the chips; every other facet open). */
export function projectMarkupFilter(
  query: string,
  options: Pick<ProjectSearchOptions, 'subjects' | 'typeIds'> = {},
): MarkupFilter {
  return {
    text: query,
    ...(options.subjects?.length ? { subjects: [...options.subjects] } : {}),
    ...(options.typeIds?.length ? { typeIds: [...options.typeIds] } : {}),
  }
}

/** The condition names of the setup (the list's `typeIds` facet labels). */
function conditionNames(query: Pick<SheetQuery, 'facets'>): Map<string, string> {
  return new Map(query.facets().typeIds.map((option) => [option.value, option.label]))
}

function markupRowOf(
  row: MarkupRow,
  names: ReturnType<typeof sheetsOf>,
  conditions: ReadonlyMap<string, string>,
  earlier: SearchRevision | null,
  scope?: SheetQuery['scope'],
): ProjectMarkupRow {
  const sheetId = row.ref.sheetId ?? scope?.sheetOf(row.pageId) ?? null
  const sheet = names.sheet(sheetId)
  return {
    key: earlier ? `${earlier.pageId}:${row.id}` : row.id,
    row,
    sheetId,
    number: sheet?.number ?? names.label(row.pageId, row.pageId),
    label: row.subject || MARKUP_KIND_NAMES[row.kind],
    condition: row.typeId ? (conditions.get(row.typeId) ?? null) : null,
    earlier,
  }
}

/** What the Markups group shows of the current records. */
export interface ProjectMarkupResult {
  rows: ProjectMarkupRow[]
  chips: ProjectMarkupChip[]
  /** The partial answer's note (`coverageText`, L13); null: the answer covers every sheet. */
  coverage: string | null
}

/**
 * The Markups group from the current records: the Markups List's `query.markups` with the text
 * and the chips; the chips are the subjects and conditions of the text's matches, with counts.
 */
export function projectSearchMarkups(
  query: Pick<SheetQuery, 'markups' | 'facets' | 'coverage' | 'scope'>,
  sheets: SearchSheets,
  text: string,
  options: Pick<ProjectSearchOptions, 'subjects' | 'typeIds'> & {
    labelOf?(pageId: string): string | undefined
  } = {},
): ProjectMarkupResult {
  const coverage = coverageText(query.coverage)
  if (!foldQuery(text)) return { rows: [], chips: [], coverage }
  const names = sheetsOf(sheets, options.labelOf)
  const conditions = conditionNames(query)
  const matching = query.markups(projectMarkupFilter(text))
  const chips = markupChips(matching, conditions, options)
  const narrowed = options.subjects?.length || options.typeIds?.length
  const rows = narrowed ? query.markups(projectMarkupFilter(text, options)) : matching
  return {
    rows: rows.map((row) => markupRowOf(row, names, conditions, null, query.scope)),
    chips,
    coverage,
  }
}

/** The subjects and conditions of `rows` as chips, most used first, the chosen ones kept. */
export function markupChips(
  rows: readonly MarkupRow[],
  conditions: ReadonlyMap<string, string>,
  options: Pick<ProjectSearchOptions, 'subjects' | 'typeIds'> = {},
): ProjectMarkupChip[] {
  const counted = (facet: ProjectMarkupChip['facet'], values: (string | null)[]) => {
    const counts = new Map<string, number>()
    for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
    const chosen = facet === 'subjects' ? (options.subjects ?? []) : (options.typeIds ?? [])
    for (const value of chosen) if (!counts.has(value)) counts.set(value, 0)
    return [...counts]
      .map(
        ([value, count]): ProjectMarkupChip => ({
          facet,
          value,
          label: facet === 'typeIds' ? (conditions.get(value) ?? value) : value,
          count,
          on: chosen.includes(value),
        }),
      )
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }
  return [
    ...counted(
      'typeIds',
      rows.map((row) => row.typeId),
    ),
    // A takeoff object's subject is its condition's name: its chip is the condition's.
    ...counted(
      'subjects',
      rows.map((row) => (row.typeId ? null : row.subject)),
    ),
  ]
}

/** What the snapshot search reads: the stored snapshots and the project's setup. */
export interface SnapshotSearchInput {
  projectId: string
  /** The register whose superseded revisions are read. */
  sheets: SearchSheets
  /** The tab's view: its setup (conditions, layers, statuses) is the snapshots' setup. */
  setupDocument: PdfDocument
  storage: {
    getRecords(projectId: string, ids: readonly string[]): Promise<Map<string, SheetRecords>>
  }
}

/** A snapshot's records as a document of its pages under `setupDocument`'s setup. */
function snapshotDocument(
  input: SnapshotSearchInput,
  setup: ReturnType<typeof setupOfView>,
  names: ReturnType<typeof sheetsOf>,
  stored: SheetRecords,
): PdfDocument | null {
  const read = readSheetRecords(stored)
  if (!read.ok) return null
  const settled = settleSheetRecords(setup, read.content)
  const pageIds = new Set<string>()
  for (const list of [settled.markups, settled.groups, settled.calibrations])
    for (const record of list) pageIds.add(record.pageId)
  const pages: PdfPage[] = [...pageIds].map((pageId, sourceIndex) => {
    const page = names.register?.page(pageId)
    const entry = page
      ? registerPageEntry(names.register!, page, PROJECT_STORE.unknownPageSize)
      : {
          id: pageId,
          sourceIndex: 0,
          label: pageId,
          ...PROJECT_STORE.unknownPageSize,
          scaleRegions: [],
        }
    return { ...entry, sourceIndex }
  })
  const { pageVersions: _versions, ...document } = input.setupDocument
  return {
    ...document,
    pages,
    records: {
      ...input.setupDocument.records,
      markups: settled.markups,
      groups: settled.groups,
      calibrations: settled.calibrations,
    },
  }
}

/**
 * The markups kept with the superseded revisions (`snapshot~<sheetId>~<pageId>`) that the Markups
 * List filter of the search matches, in register order, newest revision first; those still on
 * the sheet unchanged (`current`, the current rows) are left out. Read in batches; stops once
 * `signal` aborts.
 */
export async function searchSnapshotMarkups(
  input: SnapshotSearchInput,
  text: string,
  options: Pick<ProjectSearchOptions, 'subjects' | 'typeIds'> & {
    current?: readonly MarkupRow[]
    signal?: AbortSignal
  } = {},
): Promise<ProjectMarkupRow[]> {
  const names = sheetsOf(input.sheets)
  const register = names.register
  if (!foldQuery(text) || !register) return []
  const wanted: { sheetId: string; revision: SearchRevision; id: string }[] = []
  for (const sheet of register.sheets) {
    const revisions = register.revisions(sheet.id)
    for (let i = revisions.length - 2; i >= 0; i--) {
      const page = revisions[i]!
      wanted.push({
        sheetId: sheet.id,
        revision: {
          pageId: page.revision.pageId,
          label: revisionLabel(sheet, page.revisionIndex),
        },
        id: revisionSnapshotId(sheet.id, page.revision.pageId),
      })
    }
  }
  if (!wanted.length) return []
  const setup = setupOfView(input.setupDocument)
  const unchanged = new Map((options.current ?? []).map((row) => [row.id, row.modifiedAt]))
  const filter = projectMarkupFilter(text, options)
  const rows: ProjectMarkupRow[] = []
  for (let at = 0; at < wanted.length; at += PROJECT_SEARCH.snapshotBatch) {
    if (options.signal?.aborted) break
    const batch = wanted.slice(at, at + PROJECT_SEARCH.snapshotBatch)
    let found: Map<string, SheetRecords>
    try {
      found = await input.storage.getRecords(
        input.projectId,
        batch.map((each) => each.id),
      )
    } catch {
      continue
    }
    if (options.signal?.aborted) break
    for (const { sheetId, revision, id } of batch) {
      const stored = found.get(id)
      const document = stored && snapshotDocument(input, setup, names, stored)
      if (!document) continue
      const snapshot = fileSheetQuery(document)
      const conditions = conditionNames(snapshot)
      for (const row of snapshot.markups(filter)) {
        if (unchanged.get(row.id) === row.modifiedAt) continue
        const shown = markupRowOf(
          { ...row, ref: { ...row.ref, sheetId } },
          names,
          conditions,
          revision,
        )
        rows.push(shown)
      }
    }
  }
  return rows
}

// ── Opening ────────────────────────────────────────────────────────────────────────────────────

/** Where a row goes. */
export interface SearchTarget {
  sheetId: string
  /** The page to show (a spec section's later page names its own). */
  pageId: string
  pointMm?: { x: number; y: number }
  /** An earlier revision the row is on; absent: the current one. */
  earlier?: SearchRevision
}

/** What opening needs of the tab and its store. */
export interface SearchTargetHost {
  /** The current revision's page of a sheet (`QueryScope.currentPageOf`); null: none. */
  currentPageOf(sheetId: string): string | null
  /** Whether the tab's view holds the page (`viewHoldsRevision`). */
  holds(pageId: string): boolean
  /** The tab's `goToPage` (widens the filter when it hides the page). */
  goToPage(pageId: string, pointMm?: { x: number; y: number }): void
  /** Opens an earlier revision read-only (`PdfPageOps.openVersion`). */
  openVersion?(pageId: string): void
}

/**
 * Whether the tab's view holds the earlier revision `pageId` (an earlier page version, where the
 * markups' alignment has not moved them): there a row goes to that revision itself.
 */
export const viewHoldsRevision = (
  view: Pick<PdfDocument, 'pages' | 'pageVersions'>,
  pageId: string,
): boolean =>
  view.pages.some((page) => page.id === pageId) ||
  !!view.pageVersions?.some((page) => page.id === pageId)

/**
 * An earlier revision's row: the superseded revision opened read-only (the Versions view with its
 * snapshot markups). Without `openVersion`: that revision where the tab's view holds it, else the
 * sheet's current revision (answers which).
 */
export async function openEarlierRevision(
  host: SearchTargetHost,
  target: SearchTarget & { earlier: SearchRevision },
): Promise<'revision' | 'current' | null> {
  if (host.openVersion) {
    host.openVersion(target.earlier.pageId)
    return 'revision'
  }
  if (host.holds(target.earlier.pageId)) {
    host.goToPage(target.pageId, target.pointMm)
    return 'revision'
  }
  const pageId = host.currentPageOf(target.sheetId)
  if (!pageId) return null
  host.goToPage(pageId)
  return 'current'
}

/** Shows a row's place through the tab (see the file comment). */
export async function openSearchTarget(
  host: SearchTargetHost,
  target: SearchTarget,
): Promise<'revision' | 'current' | null> {
  if (target.earlier) return openEarlierRevision(host, { ...target, earlier: target.earlier })
  host.goToPage(target.pageId, target.pointMm)
  return 'current'
}

/**
 * A row's revision note: "Rev 2", or "Rev 2 · opens current" where the view does not hold it and
 * no read-only view opens it (`readOnly`).
 */
export function earlierNote(
  earlier: SearchRevision,
  view: Pick<PdfDocument, 'pages' | 'pageVersions'>,
  readOnly = false,
): string {
  return readOnly || viewHoldsRevision(view, earlier.pageId)
    ? earlier.label
    : `${earlier.label} · opens current`
}
