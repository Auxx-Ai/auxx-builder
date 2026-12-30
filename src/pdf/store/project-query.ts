/**
 * Seam 3 in project mode (from the index since `PS-10`): every `SheetQuery` primitive over the
 * project, **for every sheet**, without loading every sheet's records.
 *
 * The store hands in one document of every current page holding every covered sheet's records
 * (`ProjectQueryInput.window`): a loaded sheet's records as loaded, every other sheet's from its
 * index rows (`project-index.ts`: the records in record shape, with their base measures and zone
 * cells kept as a cache of the measuring functions). The primitives are **the file query's** over
 * that document (`fileSheetQuery`), so every answer is a single PDF's by construction (SH7): the
 * markup rows, facets and list entries, takeoff objects, totals, groups, splits and sums, usage,
 * zones, record references and category use.
 *
 * - **`records`** returns full records: it loads the sheets the index names (narrowed by the rows'
 *   kinds, conditions, pages, layers and statuses) and reads them (a row of a sheet that is not
 *   loaded is a light record: pen strokes and highlight quads are left out of the index).
 * - **`searchText`** reads every page's stored text (the `text` pass: `project-text.ts`), opening
 *   no reader; a sheet file not stored yet is read through its file (seam 2), opening the files it
 *   must. A spec section's every page, each hit with its own page's id (`sectionPageOf`); with
 *   `includeSuperseded`, the sheets' earlier revisions too, each hit naming its revision.
 * - **`indexRecords`**: the window's records as they are, with no sheet loads.
 * - **Coverage:** a sheet whose records have no readable summary and that is not loaded is
 *   uncovered (an older writer, or a summary of an earlier index version until the store's reindex
 *   job rewrites it). While any is, `coverage.complete` is false and the markup primitives
 *   (`COVERED_PRIMITIVES`) answer for the covered sheets only, so a total is never silently
 *   partial.
 *
 * References carry the sheet (`PageRef.sheetId`); `order` is the project-wide order (SH12: the
 * sheet's place in the register × `PROJECT_STORE.orderSpan`, plus the record's place on it).
 */
import type { PageRef } from '../../persistence/page-ref'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { fileSheetQuery } from './file-query'
import type { ProjectIndex } from './project-index'
import type { ProjectRegister } from './project-pages'
import { readRegisterPageTexts, searchRegisterText } from './project-text'
import { projectViewMeta } from './project-view'
import { PROJECT_STORE, type SheetContentResolver, type SheetPageInfo } from './project-types'
import {
  type CategoryUse,
  type MarkupFilter,
  type MarkupRow,
  type PageRow,
  type QueryCoverage,
  type QueryScope,
  type RecordRef,
  SHEET_QUERY,
  type SheetQuery,
  type SheetQueryPrimitive,
  type TextHit,
  type TextSearchOptions,
  type ZoneRow,
} from './types'

/** The primitives that read markups: they answer for the covered sheets only while any is not. */
export const COVERED_PRIMITIVES: readonly SheetQueryPrimitive[] = Object.freeze([
  'markups',
  'usedConditionIds',
  'facets',
  'listEntries',
  'objects',
  'totals',
  'group',
  'categoryUse',
  'fieldUse',
  'usage',
  'zones',
  'recordRefs',
  'indexRecords',
])

/** What a project query reads. */
export interface ProjectQueryInput {
  revision: string
  register: ProjectRegister
  index: ProjectIndex
  /**
   * One document of every current page in register order with every covered sheet's records: the
   * loaded ones as loaded, the others from their index rows (see the file comment).
   */
  window: PdfDocument
  /**
   * A page's size and rotation now (the `pages` rows'): sizes read after the query was made do not
   * make a new query, so the rows read them here. Absent: `window`'s.
   */
  pageInfo?(pageId: string): SheetPageInfo | null
  /** The sheets that have records (stored or loaded), and how many of them are loaded. */
  sheets: number
  loaded: number
  /** The settled records of `sheetIds` in a view of their pages (loading what is not loaded). */
  viewOfSheets(sheetIds: readonly string[]): Promise<PdfDocument>
  content: SheetContentResolver
  /** What the answers stand on (setup revision, sheet revisions). */
  scope: QueryScope
}

/** The project's whole-set queries at one revision (see the file comment). */
export function createProjectSheetQuery(input: ProjectQueryInput): SheetQuery {
  const { register, index, window } = input
  const base = fileSheetQuery(window)
  const meta = projectViewMeta(window)
  const refOf = (pageId: string): PageRef =>
    register.page(pageId)?.ref ?? { documentId: window.documentId, pageId }

  // The global order of a record: its sheet's rank, then its place on the sheet.
  let orders: Map<string, number> | null = null
  const orderOf = (id: string): number => {
    if (!orders) {
      orders = new Map()
      for (const [sheetId, records] of meta?.sheets ?? []) {
        const rank = register.rank(sheetId) * PROJECT_STORE.orderSpan
        records.markups.forEach((markup, i) => orders!.set(markup.id, rank + i))
      }
    }
    return orders.get(id) ?? index.row(id)?.order ?? Number.MAX_SAFE_INTEGER
  }

  const uncovered = index.uncovered().length
  const complete = uncovered === 0
  const coverage: QueryCoverage = {
    complete,
    sheets: input.sheets,
    loaded: input.loaded,
    // Loaded or indexed sheets are covered.
    covered: Math.max(0, input.sheets - uncovered),
    uncovered,
    partial: complete ? [] : COVERED_PRIMITIVES,
  }

  // ── Rows with the project's references and order ──
  let pageRows: Map<string, PageRow> | null = null
  const rowOfPage = (row: PageRow): PageRow => {
    pageRows ??= new Map()
    const info = input.pageInfo?.(row.id)
    let kept = pageRows.get(row.id)
    if (
      !kept ||
      (info &&
        (kept.widthMm !== info.widthMm ||
          kept.heightMm !== info.heightMm ||
          kept.rotation !== info.rotation))
    ) {
      const tag = row.scaleTag ?? index.scaleTag(row.id) ?? null
      const size = info
        ? { widthMm: info.widthMm, heightMm: info.heightMm, rotation: info.rotation }
        : {}
      pageRows.set(row.id, (kept = { ...row, ...size, ref: refOf(row.id), scaleTag: tag }))
    }
    return kept
  }
  const markupRows = new Map<string, MarkupRow>()
  const markupRow = (row: MarkupRow): MarkupRow => {
    let kept = markupRows.get(row.id)
    if (!kept)
      markupRows.set(row.id, (kept = { ...row, ref: refOf(row.pageId), order: orderOf(row.id) }))
    return kept
  }
  const recordRef = (row: RecordRef): RecordRef => ({
    ...row,
    ref: refOf(row.pageId),
    order: orderOf(row.id),
  })
  const zoneRow = (row: ZoneRow): ZoneRow => ({ ...row, ref: refOf(row.pageId) })

  // ── Records: load the sheets the index names, then read them ──
  const sheetsFor = (which: readonly string[] | MarkupFilter): string[] => {
    const sheets = new Set<string>(index.uncovered())
    if (Array.isArray(which)) {
      for (const id of which as readonly string[]) {
        const row = index.row(id)
        if (row) sheets.add(row.sheetId)
      }
      return [...sheets]
    }
    const filter = which as MarkupFilter
    const set = (list?: readonly string[]) => (list?.length ? new Set<string>(list) : null)
    const ids = set(filter.ids)
    const kinds = set(filter.kinds)
    const typeIds = set(filter.typeIds)
    const pageIds = set(filter.pageIds)
    const layerIds = set(filter.layerIds)
    const statusIds = set(filter.statusIds)
    for (const row of index.rows())
      if (
        (!ids || ids.has(row.id)) &&
        (!kinds || kinds.has(row.kind)) &&
        (!typeIds || (row.typeId !== null && typeIds.has(row.typeId))) &&
        (!pageIds || pageIds.has(row.pageId)) &&
        (!layerIds || layerIds.has(row.layerId)) &&
        (!statusIds || statusIds.has(row.statusId))
      )
        sheets.add(row.sheetId)
    return [...sheets]
  }
  const records = async (
    which: readonly string[] | MarkupFilter,
    options: { limit?: number } = {},
  ): Promise<PdfMarkup[]> => {
    const sheets = sheetsFor(which).sort((a, b) => register.rank(a) - register.rank(b))
    if (!sheets.length) return []
    const view = await input.viewOfSheets(sheets)
    return fileSheetQuery(view).records(which, options)
  }

  const categoryUses = new Map<string, CategoryUse[]>()
  const fieldUses = new Map<string, CategoryUse[]>()

  // ── Text: the stored text pass, else through each page's sheet file ──
  const searchText = (query: string, options: TextSearchOptions = {}): AsyncIterable<TextHit> =>
    searchRegisterText({ register, content: input.content }, query, options)
  const pageTexts = (pageIds: readonly string[]) =>
    readRegisterPageTexts({ register, content: input.content }, pageIds)

  return {
    [SHEET_QUERY]: true,
    revision: input.revision,
    coverage,
    scope: input.scope,
    window,
    pages: (filter) => base.pages(filter).map(rowOfPage),
    pageOf(label) {
      const row = base.pageOf(label)
      return row ? rowOfPage(row) : null
    },
    labelTaken: (label, exceptId) => base.labelTaken(label, exceptId),
    markups: (filter) => base.markups(filter).map(markupRow),
    usedConditionIds: () => base.usedConditionIds(),
    // Nothing sets `MarkupRow.unconfirmed` yet: when it does, this answers from the same place.
    unconfirmedMarkupIds: () => [],
    records,
    objects: (filter) => base.objects(filter),
    totals: (typeId, filter) => base.totals(typeId, filter),
    group: (filter, by, measures) => base.group(filter, by, measures),
    usage: (ref) => base.usage(ref),
    facets: (filter) => base.facets(filter),
    zones: (filter) => base.zones(filter).map(zoneRow),
    searchText,
    pageTexts,
    listEntries: (options) => base.listEntries(options),
    split: (level, objects) => base.split(level, objects),
    sum: (typeId, objects) => base.sum(typeId, objects),
    categoryUse(setId) {
      let uses = categoryUses.get(setId)
      if (!uses)
        categoryUses.set(
          setId,
          (uses = base.categoryUse(setId).map((use) => ({
            ...use,
            objects: use.objects.map((object) => ({ ...object, order: orderOf(object.id) })),
          }))),
        )
      return uses
    },
    fieldUse(fieldId) {
      let uses = fieldUses.get(fieldId)
      if (!uses)
        fieldUses.set(
          fieldId,
          (uses = base.fieldUse(fieldId).map((use) => ({
            ...use,
            objects: use.objects.map((object) => ({ ...object, order: orderOf(object.id) })),
          }))),
        )
      return uses
    },
    warmFieldUse: (fieldIds, budgetMs) => base.warmFieldUse(fieldIds, budgetMs),
    recordRefs: (filter) => base.recordRefs(filter).map(recordRef),
    indexRecords: (filter) => base.indexRecords(filter),
  }
}
