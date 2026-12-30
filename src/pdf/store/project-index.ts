/**
 * The project index (the index row: the usage index: the summaries store, real since `PS-10`): what
 * whole-set answers read for **every sheet** without loading every sheet's records.
 *
 * **Per sheet, a summary** (`SheetSummaryData`, stored as `SheetSummary.data` through
 * `ProjectSheetStorage` and written with the records in every save) holds:
 *
 * - **the index rows in record shape** (`records`): every markup as stored (SH10: measurements
 *   without subject and style), with what the query reads of it (id, page, kind, `typeId`, group,
 *   author, status, layer, lock, dates, comments, text, categories by hand, custom and input values,
 *   measurement geometry for bounds, view categories and counts' points), without what only drawing
 *   reads (pen and highlighter strokes, text highlights' quads); the sheet's groups and calibrations
 *   (scale ids and regions);
 * - **base measures and zone cells** per measurement (`measures`, `StoredMeasures`): the paper
 *   measure and the measure at its scales (lengths, areas, counts, segments, loop lengths, holes),
 *   the geometric split by every zone set with zones on its page (`zoneSplit`), and the cell split
 *   over all those sets together (`zoneCellSplit`);
 * - the page scale tags and each category set's and choice field's value use (zones, hand values,
 *   edge tags or edge values).
 *
 * The rows are kept in record shape so the project query answers with **the file query's own
 * functions** over one document of every sheet (`project-query.ts`): one implementation (SH7), and
 * an answer that never differs from a single PDF's. Condition settings, formula columns, rule bands
 * and zone multipliers are applied when read, never stored; the stored measures are a cache those
 * functions take only when they were measured under the inputs in force (`stored-measures.ts`), so a
 * condition edit reindexes nothing. The measures are the record's: a count whose items, or a Linear
 * whose segments, hold their own values reads as pieces (`countItemPieces`), which hold none and are
 * measured from the points the row keeps, so a total across sheets is a single PDF's.
 *
 * A sheet whose records have no readable summary (none, or one of an earlier `SHEET_INDEX_VERSION`)
 * and that is not loaded is **uncovered**: its rows are missing and the coverage says so until the
 * store's reindex job has rewritten its summary.
 */
import { isMeasurementMarkup } from '../commands/measurement-types'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup, PdfMarkupKind } from '../model/markup'
import type { PdfLinearSegment } from '../model/measurement'
import { countItemGroupsOf } from '../model/count-geometry'
import type { PdfFieldPlaceValues, PdfFieldValues } from '../model/field'
import { categoryKey, orderedFields } from '../model/zone'
import { bandSpecOf, resolveMeasurementSettings } from '../measure/chain'
import { measurementScale, measureValue } from '../measure/scale'
import {
  keepStoredMeasures,
  measureBasis,
  NO_ZONES_SPLIT,
  type StoredMeasures,
} from '../measure/stored-measures'
import { defaultPerimeterFrom } from '../model/measurement-type'
import { pageScaleTag } from '../panel/page-scale-tag'
import {
  geometricCellSplit,
  geometricZoneSplit,
  isTakeoffMarkup,
  type PdfZoneSplit,
  setZonesOnPage,
} from '../takeoff/zone-split'
import { type SettledSheetRecords, stripSheetMarkup } from './project-content'
import type { ProjectRegister } from './project-pages'
import { PROJECT_STORE, type ProjectSheetContent } from './project-types'

/**
 * The kind tag and version of a sheet summary's data (4: a zone row's field values and each choice
 * field's value use; 3: a zone row's categories, several sets per zone since PDF schema 74; 2: rows
 * in record shape and measures).
 */
export const SHEET_INDEX_KIND = 'auxx-sheet-index'
export const SHEET_INDEX_VERSION = 4

/** One markup record of a sheet as the index's cheap answers read it (from its record). */
export interface SheetIndexRow {
  id: string
  pageId: string
  kind: PdfMarkupKind
  layerId: string
  statusId: string
  /** The measurement type of a measurement; null for the other kinds. */
  typeId: string | null
  locked: boolean
  groupId?: string
  /** The linked item across a seam: a piece on a sheet not loaded is found by it. */
  seamItemId?: string
  /** A zone's field values and own color (null: its value's swatch, schema 73). */
  zone?: {
    /** Its field values by field id. */
    zoneFields?: Readonly<PdfFieldPlaceValues>
    color: string | null
  }
  /** The custom column ids it holds values of. */
  columns?: readonly string[]
  /**
   * The field ids it holds values of (by hand, on its items or edges, or as a zone), so a field's
   * edit reaches its sheet.
   */
  fields?: readonly string[]
}

/** One value of a category set on a sheet: the records that give it. */
export interface SheetValueUse {
  name: string
  zones: readonly string[]
  hand: readonly string[]
  edges: readonly string[]
}

/** A sheet's records as its index keeps them (see the file comment). */
export interface SheetIndexRecords {
  markups: readonly PdfMarkup[]
  groups: readonly PdfMarkupGroup[]
  calibrations: readonly PdfCalibration[]
}

/** A sheet's summary (`SheetSummary.data`). */
export interface SheetSummaryData {
  kind: typeof SHEET_INDEX_KIND
  version: typeof SHEET_INDEX_VERSION
  /** Its records as index rows, in record order (SH12). */
  records: SheetIndexRecords
  /** Base measures and zone cells of its measurements, by markup id. */
  measures: Readonly<Record<string, StoredMeasures>>
  /** Page scale tags by page id ("1/4″"), the pages with a page scale. */
  scales: Readonly<Record<string, string>>
  /** Each category set's and choice field's values used on the sheet, by set or field id. */
  values: Readonly<Record<string, readonly SheetValueUse[]>>
}

/** A set id no zone set has: `geometricZoneSplit` by it is the split of a page without zones. */
const NO_SET = '\u0000no-zones'

/**
 * `markup` as an index row (stored shape, SH10): without what only drawing reads (pen and
 * highlighter strokes, the quads of a text highlight) and a link's place, target and look, which only
 * a loaded sheet uses (a sheet index holds hundreds of links, which kept whole would fill its summary).
 * Everything a query reads stays: the Markups List rows read the subject, author, dates and comments
 * of sheets that are not loaded.
 */
export function indexMarkup(markup: PdfMarkup): PdfMarkup {
  const stored = stripSheetMarkup(markup)
  switch (stored.kind) {
    case 'pen':
    case 'highlighter':
      return { ...stored, geometry: { ...stored.geometry, strokes: [] } }
    case 'text-markup':
      return { ...stored, geometry: { ...stored.geometry, quads: [] } }
    case 'link': {
      const { style: _style, generated: _generated, ...row } = stored
      return { ...row, geometry: { shape: stored.geometry.shape } } as unknown as PdfMarkup
    }
    default:
      return stored
  }
}

/** What the index keeps of one measurement of `view` (see `StoredMeasures`). */
function storedMeasures(view: PdfDocument, markup: PdfMarkup): StoredMeasures | null {
  if (!isMeasurementMarkup(markup)) return null
  const value = measureValue(view, markup)
  const settings = resolveMeasurementSettings(view, markup)
  const perimeterFrom = settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
  const out: StoredMeasures = {
    basis: measureBasis(
      perimeterFrom,
      bandSpecOf(settings.type, markup.overrides),
      measurementScale(view, markup),
    ),
    paper: value.paper,
    measured: value.measured,
  }
  if (!isTakeoffMarkup(markup)) return out
  // The fields zones set.
  const sets = orderedFields(view.records.fields ?? [])
    .map((field) => field.id)
    .filter((setId) => setZonesOnPage(view, setId, markup.pageId).length)
  const splits: Record<string, PdfZoneSplit> = {}
  const none = geometricZoneSplit(view, markup, NO_SET)
  if (none) splits[NO_ZONES_SPLIT] = none
  for (const setId of sets) {
    const split = geometricZoneSplit(view, markup, setId)
    if (split) splits[setId] = split
  }
  out.splits = splits
  if (sets.length > 1) {
    const cells = geometricCellSplit(view, markup, sets)
    if (cells) out.cells = cells
  }
  return out
}

/**
 * The summary of one sheet, from a view holding the sheet's records (settled, `sheetView`) and its
 * pages.
 */
export function sheetSummaryData(view: PdfDocument): SheetSummaryData {
  const measures: Record<string, StoredMeasures> = {}
  for (const markup of view.records.markups) {
    const kept = storedMeasures(view, markup)
    if (kept) measures[markup.id] = kept
  }
  const scales: Record<string, string> = {}
  for (const page of [...view.pages, ...(view.pageVersions ?? [])]) {
    const tag = pageScaleTag(view, page.id)
    if (tag) scales[page.id] = tag.short
  }
  // takeoff-fields.md F1: the choice fields' uses (the category sets went with the upgrade, M1).
  const values: Record<string, SheetValueUse[]> = choiceFieldUses(view)
  return {
    kind: SHEET_INDEX_KIND,
    version: SHEET_INDEX_VERSION,
    records: {
      markups: view.records.markups.map(indexMarkup),
      groups: view.records.groups,
      calibrations: view.records.calibrations,
    },
    measures,
    scales,
    values,
  }
}

/**
 * Each choice field's values used on a sheet: the zones that give a value, the objects and count
 * items that hold it by hand, and the objects with an edge holding it. A field of several values
 * (F11) counts each of its values. By field id, values in first-use order.
 */
function choiceFieldUses(view: PdfDocument): Record<string, SheetValueUse[]> {
  const choiceIds = new Set(
    (view.records.fields ?? []).filter((field) => field.kind === 'choice').map((field) => field.id),
  )
  const out: Record<string, SheetValueUse[]> = {}
  const use = (fieldId: string, value: unknown, kind: 'zones' | 'hand' | 'edges', id: string) => {
    if (!choiceIds.has(fieldId)) return
    const names = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
    for (const name of names) {
      if (typeof name !== 'string') continue
      const uses = (out[fieldId] ??= [])
      let entry = uses.find((held) => categoryKey(held.name) === categoryKey(name))
      if (!entry) uses.push((entry = { name, zones: [], hand: [], edges: [] }))
      const list = entry[kind] as string[]
      if (!list.includes(id)) list.push(id)
    }
  }
  const each = (values: PdfFieldPlaceValues, kind: 'zones' | 'hand' | 'edges', id: string) => {
    for (const [fieldId, value] of Object.entries(values)) use(fieldId, value, kind, id)
  }
  for (const markup of view.records.markups)
    forEachHeldValues(markup, (values, where) =>
      each(values, where === 'zone' ? 'zones' : where === 'edge' ? 'edges' : 'hand', markup.id),
    )
  return out
}

/**
 * Calls `visit` with every set of field values `markup` holds: a zone's `zoneFields`, an object's
 * values by hand, its count items' and its edges'.
 */
export function forEachHeldValues(
  markup: PdfMarkup,
  visit: (values: PdfFieldPlaceValues, where: 'zone' | 'object' | 'items' | 'edge') => void,
): void {
  if (markup.kind === 'zone') {
    if (markup.zoneFields) visit(markup.zoneFields, 'zone')
    return
  }
  if ('fields' in markup && markup.fields) visit(markup.fields, 'object')
  for (const group of countItemGroupsOf(markup)) if (group.fields) visit(group.fields, 'items')
  const geometry = 'geometry' in markup ? (markup.geometry as object) : null
  const chains: unknown[] = []
  if (geometry && 'points' in geometry && Array.isArray(geometry.points))
    chains.push(geometry.points)
  if (geometry && 'loops' in geometry && Array.isArray(geometry.loops))
    chains.push(...geometry.loops)
  for (const chain of chains)
    for (const vertex of chain as { fields?: PdfFieldValues; segment?: PdfLinearSegment }[]) {
      if (vertex.fields) visit(vertex.fields, 'edge')
      // A Linear's segment holds values as a count's item does.
      if (vertex.segment?.fields) visit(vertex.segment.fields, 'items')
    }
}

/** Stored summary data as this version reads it, or null (another version, not a summary). */
export function readSheetSummaryData(data: unknown): SheetSummaryData | null {
  if (typeof data !== 'object' || data === null) return null
  const value = data as Partial<SheetSummaryData>
  if (value.kind !== SHEET_INDEX_KIND || value.version !== SHEET_INDEX_VERSION) return null
  const records = value.records as Partial<SheetIndexRecords> | undefined
  if (
    !records ||
    !Array.isArray(records.markups) ||
    !Array.isArray(records.groups) ||
    !Array.isArray(records.calibrations) ||
    typeof value.measures !== 'object' ||
    value.measures === null ||
    typeof value.scales !== 'object' ||
    !value.values
  )
    return null
  return value as SheetSummaryData
}

const contents = new WeakMap<SheetSummaryData, ProjectSheetContent>()

/**
 * The index rows of a summary as sheet content (one object per summary, so a view settles them
 * once per setup): what the project query's document holds for a sheet that is not loaded.
 */
export function indexContent(data: SheetSummaryData): ProjectSheetContent {
  let content = contents.get(data)
  if (!content)
    contents.set(
      data,
      (content = {
        setupRevision: 0,
        markups: data.records.markups as PdfMarkup[],
        groups: data.records.groups as PdfMarkupGroup[],
        calibrations: data.records.calibrations as PdfCalibration[],
      }),
    )
  return content
}

/** Hands a sheet's stored measures to the settled records a query reads (`stored-measures.ts`). */
export function keepIndexMeasures(settled: SettledSheetRecords, data: SheetSummaryData): void {
  for (const markup of settled.markups) {
    const kept = data.measures[markup.id]
    if (kept) keepStoredMeasures(markup, kept)
  }
}

/** The cheap row of a record (usage, refusals, record references, zones). */
export function sheetIndexRow(markup: PdfMarkup): SheetIndexRow {
  const row: SheetIndexRow = {
    id: markup.id,
    pageId: markup.pageId,
    kind: markup.kind,
    layerId: markup.layerId,
    statusId: markup.statusId,
    typeId: isMeasurementMarkup(markup) ? markup.typeId : null,
    locked: markup.locked,
  }
  if (markup.groupId) row.groupId = markup.groupId
  if (markup.seamItemId) row.seamItemId = markup.seamItemId
  if (markup.kind === 'zone')
    row.zone = {
      ...(markup.zoneFields ? { zoneFields: markup.zoneFields } : {}),
      color: markup.style.strokeColor,
    }
  const columns = Object.keys(markup.customValues ?? {})
  if (columns.length) row.columns = columns
  const fields = new Set<string>()
  forEachHeldValues(markup, (values) => {
    for (const fieldId of Object.keys(values)) fields.add(fieldId)
  })
  if (fields.size) row.fields = [...fields]
  return row
}

// ── The index ───────────────────────────────────────────────────────────────────────────────────

/** A row of the index: a sheet's row with its sheet and its place in the global order (SH12). */
export interface ProjectIndexRow extends SheetIndexRow {
  sheetId: string
  order: number
}

/** A category value's use across the project, merged by `categoryKey`. */
export interface ProjectValueUse {
  /** As first met in the global order. */
  name: string
  /** Zones, hand values and edge tags, each record once, in the global order. */
  markupIds: readonly string[]
}

/** What the cascades and the coverage read for every sheet (see the file comment). */
export interface ProjectIndex {
  /** Changes whenever an answer could. */
  readonly revision: string
  /** Every record's row of every covered sheet, in the global order (SH12). */
  rows(): readonly ProjectIndexRow[]
  /** The row of a record, if any covered sheet holds it. */
  row(id: string): ProjectIndexRow | undefined
  /** The covered sheets' value use of category set `setId`, in the order first met. */
  values(setId: string): readonly ProjectValueUse[]
  /** A page's scale tag; undefined when its sheet is not covered. */
  scaleTag(pageId: string): string | null | undefined
  /** The sheets that have records the index does not cover (no readable summary, not loaded). */
  uncovered(): readonly string[]
  /** Sheets with stored records or loaded. */
  sheetCount(): number
}

/**
 * A sheet as the index reads it: its summary now (computed from the loaded records, else the stored
 * one; null: none readable) and its settled records (loaded, else the summary's rows settled).
 */
export interface IndexedSheet {
  sheetId: string
  data: SheetSummaryData | null
  records?: SettledSheetRecords | null
}

const rowsCache = new WeakMap<object, { key: string; rows: ProjectIndexRow[] }>()

/** A sheet's rows with its id and global order, kept per records object while its place stays. */
function sheetRows(sheet: IndexedSheet, rank: number): ProjectIndexRow[] {
  const markups = sheet.records?.markups ?? sheet.data?.records.markups
  if (!markups) return []
  const key = `${sheet.sheetId}:${rank}`
  const kept = rowsCache.get(markups)
  if (kept?.key === key) return kept.rows
  const base = rank * PROJECT_STORE.orderSpan
  const rows = markups.map((markup, index) => ({
    ...sheetIndexRow(markup),
    sheetId: sheet.sheetId,
    order: base + index,
  }))
  rowsCache.set(markups, { key, rows })
  return rows
}

/** The index over `sheets` (every sheet that has records or is loaded), ranked by `register`. */
export function createProjectIndex(
  register: ProjectRegister,
  sheets: readonly IndexedSheet[],
  revision: string,
): ProjectIndex {
  const ranked = sheets
    .filter((sheet) => register.sheet(sheet.sheetId))
    .sort((a, b) => register.rank(a.sheetId) - register.rank(b.sheetId))
  let all: ProjectIndexRow[] | null = null
  let byId: Map<string, ProjectIndexRow> | null = null
  const rows = (): ProjectIndexRow[] => {
    if (all) return all
    all = []
    for (const sheet of ranked)
      for (const row of sheetRows(sheet, register.rank(sheet.sheetId))) all.push(row)
    return all
  }
  const row = (id: string) => (byId ??= new Map(rows().map((item) => [item.id, item]))).get(id)
  const valueCache = new Map<string, ProjectValueUse[]>()
  const values = (setId: string): ProjectValueUse[] => {
    const cached = valueCache.get(setId)
    if (cached) return cached
    const merged = new Map<string, { name: string; ids: Set<string> }>()
    for (const sheet of ranked)
      for (const use of sheet.data?.values[setId] ?? []) {
        const key = categoryKey(use.name)
        let entry = merged.get(key)
        if (!entry) merged.set(key, (entry = { name: use.name.trim(), ids: new Set() }))
        for (const id of [...use.zones, ...use.hand, ...use.edges]) entry.ids.add(id)
      }
    const out = [...merged.values()].map((entry) => ({
      name: entry.name,
      markupIds: [...entry.ids].sort((a, b) => (row(a)?.order ?? 0) - (row(b)?.order ?? 0)),
    }))
    valueCache.set(setId, out)
    return out
  }
  let scales: Map<string, string | null> | null = null
  const scaleTag = (pageId: string): string | null | undefined => {
    if (!scales) {
      scales = new Map()
      for (const sheet of ranked) {
        if (!sheet.data) continue
        for (const page of register.revisions(sheet.sheetId))
          scales.set(page.revision.pageId, sheet.data.scales[page.revision.pageId] ?? null)
      }
    }
    return scales.get(pageId)
  }
  return {
    revision,
    rows,
    row,
    values,
    scaleTag,
    uncovered: () =>
      ranked.filter((sheet) => !sheet.data && !sheet.records).map((sheet) => sheet.sheetId),
    sheetCount: () => ranked.length,
  }
}
