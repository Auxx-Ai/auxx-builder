/**
 * The Markups List as a table (PDF-3 plan): the entries that pass the filter, sorted, grouped by
 * Subject (default), Type, Page, Status, Layer, Author, a custom column's value or none, with a
 * subtotal per group and a total, as rows and columns of the grid engine (`src/ui/grid/`): typed
 * values by column id (TE9), each column's `GridField` writing them (`fields.ts`), items as `line`
 * rows, a count's points, a split markup's field parts and an area's edge tags as `child` rows,
 * groups as `group-header` rows, subtotals as `group-footer` rows and the total as the
 * `grand-total` row.
 *
 * Mixed units (M6, brief decision 4): a group's totals are written in the format of its first
 * measurement by creation date that has a scale (`totalFormat`), so a total does not change its
 * units when the list is re-sorted and is never blank while one member is calibrated. Items keep
 * their own scale's format. A total that sums values of another format shows them in its tooltip.
 *
 * The rows do not depend on the selection (B10: a click among 6,000 markups renders only the rows
 * whose selected flag changes); the panel hands the selected row ids to the grid.
 *
 * The set-wide list (`markupsListSetTable`) is the same table over every member's markups, with the
 * File column first, members in set reading order where nothing else orders the rows, and statuses,
 * layers and types told apart by name across documents (their ids are the documents' own).
 */
import { naturalCollator } from '../../units/collation'
import type { GridColumn, GridField } from '../../ui/grid/fields'
import type { GridCellMark, GridRow } from '../../ui/grid/types'
import { AREA_UNIT_LABELS } from '../../units/area'
import { VOLUME_UNIT_LABELS } from '../../units/volume'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { MarkupRow, SheetQuery } from '../store/types'
import {
  customColumnIdOf,
  isBuiltinGrouping,
  isBuiltinListColumn,
  type PdfCustomColumn,
  type PdfMarkupsListColumnKey,
  type PdfMarkupsListGrouping,
  type PdfMarkupsListSetup,
} from '../model/markups-list'
import { formatMeasureQuantity, measureLengthFormat } from '../measure/format'
import { isMeasurementMarkup, measurementScale } from '../measure/scale'
import { isMeasurementKind } from '../model/measurement'
import {
  COLUMN_QUANTITY,
  fieldColumnIdOf,
  fieldColumnKey,
  fieldSourceColumnIdOf,
  fieldSourceColumnKey,
  isEditableColumn,
  isQuantityColumn,
  isUnsavedListColumn,
  MARKUPS_LIST_FACTOR_COLUMN,
  MARKUPS_LIST_FACTOR_COLUMN_INFO,
  MARKUPS_LIST_FILE_COLUMN,
  MARKUPS_LIST_FILE_COLUMN_INFO,
  type MarkupsListColumnInfo,
  markupsListDefaultWidth,
  type MarkupsListQuantityColumn,
  markupsListColumnInfo,
} from './columns'
import {
  type CustomColumnCell,
  customColumnInfo,
  customColumnOfKey,
  customFormulaErrors,
  formatCustomNumber,
  formulaFieldsOf,
} from './custom-columns'
import {
  customChoiceField,
  customNumberField,
  labelListField,
  listChoiceField,
  listTextField,
  type MarkupsListMeasureValue,
  measureField,
} from './fields'
import {
  documentRepeats,
  formatListTime,
  type MarkupsListEntry,
  type MarkupsListPart,
  markupFieldTexts,
  matchesMarkupsListFilter,
  LIST_VARIES,
} from './entries'
import { countItemPieceOf } from '../model/count-geometry'
import {
  byRowCreation,
  groupMarkupRows,
  type MarkupRowNames,
  markupRowCustomValue,
  markupRowNames,
  markupRowText,
  sortMarkupRows,
} from './window'
import {
  type MarkupsListSetMember,
  markupsListSetEntries,
  matchesSetListFilter,
  setListFilterNames,
} from './set-list'
import type { PdfField } from '../model/field'
import {
  entryFieldSource,
  entrySourceText,
  fieldPartSourceText,
  type MarkupsListFieldSource,
} from './field-source'
import { fieldResolvedText, fieldValue } from '../takeoff/field-values'
import { isTakeoffMarkup } from '../takeoff/zone-split'
import { isCountEntry, isPointColumn, markupsListPoints } from './point-rows'
import { isSegmentColumn, isSegmentEntry, markupsListSegmentGroups } from './segment-rows'
import { markupsListNote } from './note-cells'
import { hasEdgeTagRows, markupsListEdgeTags } from './edge-rows'

/** A field with no value in a part or point cell ("(No value)", as the Summary writes it). */
const NO_FIELD_VALUE = '(No value)'

/**
 * A field's column of the list: headed by the field's name ("Phase", "Clear height"), left aligned,
 * sortable, not edited (values by hand are set in the Inspector).
 */
export const fieldColumnInfo = (field: Pick<PdfField, 'id' | 'name'>): MarkupsListColumnInfo => ({
  id: fieldColumnKey(field.id),
  heading: field.name,
  align: 'left',
  numeric: false,
})

/** A field's Source column (F29): its value's source as text, sortable, not edited. */
export const fieldSourceColumnInfo = (
  field: Pick<PdfField, 'id' | 'name'>,
): MarkupsListColumnInfo => ({
  id: fieldSourceColumnKey(field.id),
  heading: `${field.name} source`,
  align: 'left',
  numeric: false,
})

/**
 * A row of the list: a grid row with the markups it stands for and its plain numbers. `id` is the
 * grid's (unique per row); `rowId` the entry's (`MarkupsListEntry.rowId`) that selection, editing
 * and expanding go by. They differ only where a grouping by a column lists a markup in several
 * groups: there each copy's `id` is `<rowId>@<group key>`.
 */
export interface MarkupsListRow extends GridRow {
  /** Item, point, part and edge tag rows: the entry's row id (the markup id in one document). */
  rowId?: string
  /** An item row's markup (its id in its document). */
  markupId?: string
  /** The set-wide list: an item row's document. */
  documentId?: string
  /**
   * The rows an item, group, subtotal or total row stands for, by row id (`MarkupsListEntry.rowId`:
   * the markup ids in one document's list).
   */
  markupIds: readonly string[]
  /** Real quantities of the row (an item's own, a subtotal's or total's sums). */
  numbers: Partial<Record<MarkupsListQuantityColumn, number>>
  /** A count's point row: the point's index in its count. */
  pointIndex?: number
  /** A point, part or edge tag row: its markup's row id. */
  parentId?: string
  /** An item row's markup is locked: its cells take no edits. */
  locked?: boolean
  /** An item row is a measurement (only measurements take a Label). */
  measurement?: boolean
  /**
   * An item row's markup is a note or carries one: its Comments cell takes typed text when the note
   * is one plain paragraph (`plain`), else it opens the Inspector.
   */
  note?: 'plain' | 'rich'
  /**
   * An item, point or part row: the source of its value of a field (F26, F27), worked out when the
   * row draws its mark; null: not a takeoff value.
   */
  fieldSource?: (fieldId: string) => MarkupsListFieldSource | null
}

export interface MarkupsListTable {
  columns: readonly MarkupsListColumnInfo[]
  /** The grid's columns, in `columns`' order: headings, widths, fields and which take edits. */
  gridColumns: readonly GridColumn[]
  rows: readonly MarkupsListRow[]
  /**
   * The item rows' ids in shown order (Shift ranges, Select all in the list): the markup ids in one
   * document's list.
   */
  itemIds: readonly string[]
  /**
   * Row id → the grid ids of its rows, when a grouping by a column lists a markup in several
   * groups; `null` when every grid id is its row id.
   */
  aliases: ReadonlyMap<string, readonly string[]> | null
  /** The format of the whole list's total (the CSV's plain-number units); `null`: none calibrated. */
  format: PdfMeasureFormat | null
  /** Markups in the document (every member's in the set-wide list), before the filter. */
  markupCount: number
  /** Whether a shown row is a count with points or a Linear with value sets (the per-point CSV). */
  hasCounts: boolean
  /**
   * Per rule column, the shown measurements with a part (or, unsplit, the row) in no band: the
   * column's "N without a band", by row id.
   */
  withoutBand: Readonly<Record<string, readonly string[]>>
}

export interface MarkupsListTableOptions {
  /** The rows shown with their point rows (counts) or zone part rows, by row id (the panel's own state). */
  expandedIds?: readonly string[]
  /**
   * One row per point instead of each count's row (the per-point CSV, a column schedule): point
   * rows carry their count's other columns, and the Mark, Size and Rotation columns are added when
   * not shown.
   */
  perPoint?: boolean
  /** The windowed project table: a Linear's value set rows are not expanded there (v1). */
  windowed?: boolean
  /**
   * The count points with no filled shape under them (`countPointsOffShapeIn`), by row id: their
   * point rows and their count's row carry a warning on the label cell and in Warning.
   */
  offShape?: ReadonlyMap<string, readonly number[]>
}

/** A count's warning for its points off their shapes: "Point 3 has no shape under it". */
export function offShapeCountWarning(indexes: readonly number[]): string {
  const names = indexes.map((index) => index + 1)
  return names.length === 1
    ? `Point ${names[0]} has no shape under it`
    : `Points ${names.join(', ')} have no shape under them`
}

/** A point row's warning for a point off its shape. */
export const OFF_SHAPE_POINT_WARNING = 'No shape under this point'

/** `text` with `warning` added (the Warning column joins with "; "). */
const withWarning = (text: string, warning: string) => (text ? `${text}; ${warning}` : warning)

/** The point columns the per-point CSV adds when the list does not show them. */
const PER_POINT_COLUMNS = ['mark', 'size', 'rotation'] as const
/** And when items hold values of their own. */
const PER_ITEM_COLUMNS = ['height', 'inputs'] as const

const GROUP_INDENT = 1
/** Most source values a converted total's tooltip lists. */
const SOURCE_LIMIT = 12
/** Page positions of one member before the next member's (page sort and groups across a set). */
const MEMBER_PAGE_SPAN = 1e6

/** A page's position across the list: the member's place, then the page's in its document. */
const pageOrder = (entry: MarkupsListEntry): number =>
  entry.memberIndex * MEMBER_PAGE_SPAN + entry.pageIndex

// ---------------------------------------------------------------------------------------------
// Sorting

/** Members in set reading order (one document's list has one), then creation. */
const byCreation = (a: MarkupsListEntry, b: MarkupsListEntry): number =>
  a.memberIndex !== b.memberIndex
    ? a.memberIndex - b.memberIndex
    : a.markup.createdAt === b.markup.createdAt
      ? a.index - b.index
      : a.markup.createdAt < b.markup.createdAt
        ? -1
        : 1

/** A field column's text for one entry (`fieldColumnKey`). */
type ZoneText = (entry: MarkupsListEntry, fieldId: string) => string

/** The key a column sorts by: a number, a text, or `null` for none (always sorted last). */
function sortKey(
  entry: MarkupsListEntry,
  column: PdfMarkupsListColumnKey,
  zoneText?: ZoneText,
): number | string | null {
  const fieldId = fieldColumnIdOf(column)
  if (fieldId !== null) return zoneText?.(entry, fieldId) || null
  const sourceId = fieldSourceColumnIdOf(column)
  if (sourceId !== null) return entrySourceText(entry, sourceId) || null
  if (!isBuiltinListColumn(column)) {
    const id = customColumnIdOf(column)
    return id === null ? null : (entry.custom[id]?.sort ?? null)
  }
  if (isQuantityColumn(column)) return entry.quantities[column] ?? null
  switch (column) {
    case 'date':
      return entry.markup.createdAt
    case 'modified':
      return entry.markup.modifiedAt
    case 'comments':
      return markupsListNote(entry.markup)?.text || entry.markup.comments.length
    case 'page':
      return pageOrder(entry)
    case 'slope':
      return entry.value?.settings.quantities.slopeRad || null
    case 'waste':
      return entry.value?.settings.quantities.wastePercent || null
    default:
      return entry.text[column] || null
  }
}

/** The entries in the setup's order: by the sorted column, ties and no sort by creation. */
export function sortMarkupsListEntries(
  entries: readonly MarkupsListEntry[],
  sort: PdfMarkupsListSetup['sort'],
  zoneText?: ZoneText,
): MarkupsListEntry[] {
  const sorted = [...entries]
  if (!sort) return sorted.sort(byCreation)
  const sign = sort.direction === 'descending' ? -1 : 1
  const keys = new Map(sorted.map((entry) => [entry, sortKey(entry, sort.columnId, zoneText)]))
  return sorted.sort((a, b) => {
    const ka = keys.get(a)!
    const kb = keys.get(b)!
    if (ka === null || kb === null) return ka === kb ? byCreation(a, b) : ka === null ? 1 : -1
    const order =
      typeof ka === 'number' && typeof kb === 'number'
        ? ka - kb
        : naturalCollator.compare(String(ka), String(kb))
    return order ? sign * order : byCreation(a, b)
  })
}

// ---------------------------------------------------------------------------------------------
// Grouping

interface Group {
  key: string
  label: string
  /** Order of the groups (document order for pages, statuses and layers; else by label). */
  rank: number
  entries: MarkupsListEntry[]
}

/**
 * An entry's group. Across a set (`set`) a page is its member's (the label names the file) and
 * types, statuses and layers group by name, as each document has its own ids.
 */
function groupOf(
  entry: MarkupsListEntry,
  groupBy: Exclude<PdfMarkupsListGrouping, 'none'>,
  set: boolean,
): Omit<Group, 'entries'> {
  const { markup, document } = entry
  switch (groupBy) {
    case 'subject':
      return { key: markup.subject, label: markup.subject, rank: 0 }
    case 'author':
      return { key: markup.author, label: markup.author, rank: 0 }
    case 'type': {
      if (!entry.typeId) return { key: '', label: 'No type', rank: 1 }
      const label = `${entry.text.type} (${entry.text.kind})`
      return { key: set ? `type:${label}` : entry.typeId, label, rank: 0 }
    }
    case 'page':
      return set
        ? {
            key: `${document.documentId} ${markup.pageId}`,
            label: `${entry.text.page} (${entry.file})`,
            rank: pageOrder(entry),
          }
        : { key: markup.pageId, label: entry.text.page, rank: entry.pageIndex }
    case 'status': {
      const rank = document.markupStatuses.findIndex((status) => status.id === markup.statusId)
      return {
        key: set ? entry.text.status : markup.statusId,
        label: entry.text.status,
        rank: rank < 0 ? 1e9 : rank,
      }
    }
    case 'layer': {
      const rank = document.layers.findIndex((layer) => layer.id === markup.layerId)
      return {
        key: set ? entry.text.layer : markup.layerId,
        label: entry.text.layer,
        rank: rank < 0 ? 1e9 : rank,
      }
    }
  }
}

/** The sorted entries in groups, each group keeping the sorted order of its entries. */
function groupEntries(
  entries: readonly MarkupsListEntry[],
  groupBy: Exclude<PdfMarkupsListGrouping, 'none'>,
  set: boolean,
): Group[] {
  const groups = new Map<string, Group>()
  for (const entry of entries) {
    const info = groupOf(entry, groupBy, set)
    let group = groups.get(info.key)
    if (!group) groups.set(info.key, (group = { ...info, entries: [] }))
    group.entries.push(entry)
  }
  return [...groups.values()].sort(
    (a, b) => a.rank - b.rank || naturalCollator.compare(a.label, b.label),
  )
}

/** A group's line for rows with no value of the column grouped by (a rule's "without a band"). */
const NO_VALUE_GROUP = '—'

/**
 * The part of a split entry (`entry.parts`) whose parts have one value of a column: their
 * quantities and number cells summed, other cells kept where its parts agree.
 */
function entryOfParts(
  entry: MarkupsListEntry,
  parts: readonly MarkupsListPart[],
): MarkupsListEntry {
  const quantities: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  for (const part of parts)
    for (const [key, value] of Object.entries(part.quantities) as [
      MarkupsListQuantityColumn,
      number,
    ][])
      quantities[key] = (quantities[key] ?? 0) + value
  const text = { ...entry.text }
  for (const key of Object.keys(COLUMN_QUANTITY) as MarkupsListQuantityColumn[]) {
    const number = quantities[key]
    text[key] =
      number === undefined
        ? ''
        : COLUMN_QUANTITY[key] === 'count'
          ? String(number)
          : entry.format
            ? formatMeasureQuantity(number, COLUMN_QUANTITY[key], entry.format)
            : ''
  }
  const custom: Record<string, CustomColumnCell> = {}
  for (const id of Object.keys(parts[0]?.custom ?? {})) {
    const cells = parts.map((part) => part.custom[id])
    const numbers = cells.flatMap((cell) => (cell?.number === undefined ? [] : [cell.number]))
    if (numbers.length) {
      const number = numbers.reduce((sum, n) => sum + n, 0)
      const decimals = entry.document.records.markupsList.customColumns.find((c) => c.id === id)
      custom[id] = {
        text: formatCustomNumber(number, decimals?.decimals),
        sort: number,
        number,
      }
    } else if (cells.every((cell) => cell?.text === cells[0]?.text) && cells[0])
      custom[id] = cells[0]
    else custom[id] = { text: '', sort: null }
  }
  return { ...entry, text, quantities, custom, parts }
}

/**
 * The sorted entries grouped by custom column `column`'s value: a markup whose zone parts have
 * different values (a deck across Shoring A and B) is listed in each group with only those parts
 * (`entryOfParts`), so subtotals add up to the total; groups in band or choice order, other values
 * by name, "—" (no value, "without a band") last.
 */
function groupEntriesByColumn(
  entries: readonly MarkupsListEntry[],
  column: PdfCustomColumn,
): Group[] {
  const groups = new Map<string, Group>()
  const rankOf = (cell: CustomColumnCell | undefined): number => {
    if (!cell?.text) return Number.MAX_SAFE_INTEGER
    if (cell.rule)
      return cell.rule.band === 'otherwise' ? (column.bands?.length ?? 0) : cell.rule.band
    if (column.kind === 'choice') {
      const index = column.choices?.indexOf(cell.text) ?? -1
      return index < 0 ? 1e9 : index
    }
    return 1e9
  }
  const add = (cell: CustomColumnCell | undefined, entry: MarkupsListEntry) => {
    const label = cell?.text ?? ''
    const key = label ? `value:${label.toLocaleLowerCase()}` : ''
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, label, rank: rankOf(cell), entries: [] }))
    group.entries.push(entry)
  }
  for (const entry of entries) {
    const parts = entry.parts
    const labels = new Map<string, MarkupsListPart[]>()
    for (const part of parts ?? []) {
      const label = part.custom[column.id]?.text ?? ''
      const same = labels.get(label)
      if (same) same.push(part)
      else labels.set(label, [part])
    }
    if (labels.size < 2) {
      const only = parts?.[0]?.custom[column.id]
      add(parts ? only : entry.custom[column.id], entry)
      continue
    }
    for (const group of labels.values()) add(group[0].custom[column.id], entryOfParts(entry, group))
  }
  return [...groups.values()].sort(
    (a, b) => a.rank - b.rank || naturalCollator.compare(a.label, b.label),
  )
}

// ---------------------------------------------------------------------------------------------
// Totals

/** The unit a plain number of `column` is in, in `format` (`ft`, `m`, `ft²`, `m³`). */
export function quantityUnitLabel(
  column: MarkupsListQuantityColumn,
  format: PdfMeasureFormat,
): string {
  switch (column) {
    case 'length':
    case 'outer-length':
    case 'inner-length':
    case 'total-length':
    case 'count-perimeter':
    case 'length-waste': {
      const units = measureLengthFormat(format).displayUnits
      return units === 'imperial' || units === 'feet'
        ? 'ft'
        : units === 'inches' || units === 'decimal-inches'
          ? 'in'
          : units === 'survey-feet'
            ? 'US ft'
            : units === 'meters'
              ? 'm'
              : 'mm'
    }
    case 'area':
    case 'wall-area':
    case 'footprint-area':
    case 'contact-area':
    case 'area-waste':
    case 'wall-area-waste':
      return AREA_UNIT_LABELS[format.areaUnit]
    case 'volume':
    case 'volume-waste':
      return VOLUME_UNIT_LABELS[format.volumeUnit]
    case 'count':
    case 'count-waste':
      return ''
  }
}

const sameFormat = (a: PdfMeasureFormat | null, b: PdfMeasureFormat | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

/**
 * The format totals over `entries` are written in: that of the first measurement by creation date
 * with a scale (as `totalFormat` of `measure/scale`, each markup's scale read in its own document).
 */
export function entriesTotalFormat(entries: readonly MarkupsListEntry[]): PdfMeasureFormat | null {
  const measurements = entries
    .filter((entry) => isMeasurementMarkup(entry.markup))
    .sort((a, b) =>
      a.markup.createdAt === b.markup.createdAt
        ? a.markup.id.localeCompare(b.markup.id)
        : a.markup.createdAt < b.markup.createdAt
          ? -1
          : 1,
    )
  for (const { markup, document } of measurements) {
    if (!isMeasurementMarkup(markup)) continue
    const scale = measurementScale(document, markup)
    if (scale) return scale.format
  }
  return null
}

/** One cell of a row being built: its value and, optionally, a mark (a tooltip or a warning). */
interface BuiltCell {
  value: unknown
  mark?: GridCellMark
}

const title = (text: string): GridCellMark => ({ kind: 'title', title: text })

/** A quantity of `column` as a cell value (`fields.ts`). */
const measureValue = (
  amount: number,
  column: MarkupsListQuantityColumn,
  format: PdfMeasureFormat | null,
): MarkupsListMeasureValue => ({
  amount,
  quantity: COLUMN_QUANTITY[column],
  format,
})

interface TotalCell {
  cell: BuiltCell
  value: number | undefined
}

/**
 * The sum of `column` over `entries` in `format`. Counts need no format. A sum that takes values
 * written in another format says so in its tooltip, with those values as their rows show them.
 */
function totalCell(
  entries: readonly MarkupsListEntry[],
  column: MarkupsListQuantityColumn,
  format: PdfMeasureFormat | null,
): TotalCell {
  const members = entries.filter((entry) => entry.quantities[column] !== undefined)
  if (!members.length) return { cell: { value: null }, value: undefined }
  // Each markup counts its Factor (F18): a Repeat ×9 zone's markups nine times.
  const value = members.reduce(
    (sum, entry) => sum + (entry.repeat?.counted[column] ?? entry.quantities[column]!),
    0,
  )
  const multiplied = members.some((entry) => entry.repeat)
  const factorNote = multiplied ? 'Each markup counted by its Factor' : ''
  const noted = (cell: BuiltCell): BuiltCell =>
    factorNote ? { ...cell, mark: title(factorNote) } : cell
  if (COLUMN_QUANTITY[column] === 'count')
    return { cell: noted({ value: measureValue(value, column, null) }), value }
  if (!format) return { cell: { value: null }, value: undefined }
  const cell: BuiltCell = { value: measureValue(value, column, format) }
  const converted = members.filter((entry) => !sameFormat(entry.format, format))
  if (!converted.length) return { cell: noted(cell), value }
  const sources = converted
    .slice(0, SOURCE_LIMIT)
    .map((entry) => `${entry.text[column]} (${entry.text.page}, ${entry.text.scale})`)
  if (converted.length > SOURCE_LIMIT) sources.push(`and ${converted.length - SOURCE_LIMIT} more`)
  return {
    cell: {
      ...cell,
      mark: title(
        `${factorNote ? `${factorNote}. ` : ''}Converted to ${quantityUnitLabel(column, format)} from: ${sources.join('; ')}`,
      ),
    },
    value,
  }
}

// ---------------------------------------------------------------------------------------------
// Rows

/**
 * The Factor column's text of a markup or part (F18): "×9", "×4, ×9" across parts, "×1" for a
 * takeoff markup that counts once.
 */
function factorText(entry: MarkupsListEntry, repeat: MarkupsListEntry['repeat']): string {
  if (!entry.value || !isTakeoffMarkup(entry.markup)) return ''
  return repeat ? repeat.text : '×1'
}

/** `text`, or `null` when blank (a cell with nothing in it). */
const textValue = (text: string): string | null => text || null

/** A custom column's cell as a value: its number (number, formula), else its text. */
const customValue = (cell: CustomColumnCell | undefined): unknown =>
  cell?.number ?? textValue(cell?.text ?? '')

/**
 * A cell's value: a built-in column's (a quantity, a count, a status or layer id, a text), a zone
 * set's, a custom column's, or the File or Factor column's. Across a set (`set`) a status or layer
 * is its name (the set-wide choices).
 */
function cellValue(
  entry: MarkupsListEntry,
  column: MarkupsListColumnInfo['id'],
  zoneText: ZoneText,
  set: boolean,
): unknown {
  if (column === MARKUPS_LIST_FILE_COLUMN) return textValue(entry.file)
  if (column === MARKUPS_LIST_FACTOR_COLUMN) return textValue(factorText(entry, entry.repeat))
  if (isBuiltinListColumn(column)) {
    if (isQuantityColumn(column)) {
      const amount = entry.quantities[column]
      // Not calibrated, or blank.
      return amount === undefined
        ? textValue(entry.text[column])
        : measureValue(amount, column, entry.format)
    }
    switch (column) {
      case 'label':
        // The label as shown, and its saved text for the editor.
        return entry.value
          ? { shown: entry.text.label, text: entry.value.settings.labelText }
          : textValue(entry.text.label)
      case 'comments':
        // A note's text (N14), else the replies counted.
        return textValue(entry.text.comments)
      case 'status':
        return set ? entry.text.status : entry.markup.statusId
      case 'layer':
        return set ? entry.text.layer : entry.markup.layerId
      default:
        return textValue(entry.text[column])
    }
  }
  const fieldId = fieldColumnIdOf(column)
  if (fieldId !== null) return textValue(zoneText(entry, fieldId))
  const sourceId = fieldSourceColumnIdOf(column)
  if (sourceId !== null) return textValue(entrySourceText(entry, sourceId))
  const id = customColumnIdOf(column)
  return id === null ? null : customValue(entry.custom[id])
}

/** Values and marks by column id, from the cells built in column order. */
function rowCells(
  columns: readonly MarkupsListColumnInfo[],
  cells: readonly BuiltCell[],
): Pick<GridRow, 'values' | 'marks'> {
  const values: Record<string, unknown> = {}
  let marks: Record<string, GridCellMark> | undefined
  cells.forEach((cell, index) => {
    const id = columns[index].id
    if (cell.value != null) values[id] = cell.value
    if (cell.mark) (marks ??= {})[id] = cell.mark
  })
  return marks ? { values, marks } : { values }
}

function itemRow(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
): MarkupsListRow {
  const { formulaErrors, set } = context
  const offShape = context.offShape?.get(entry.rowId)
  const offShapeText = offShape?.length ? offShapeCountWarning(offShape) : ''
  const cells = columns.map((column, index): BuiltCell => {
    let value = cellValue(entry, column.id, context.zoneText, set)
    let mark: GridCellMark | undefined
    if (offShapeText && column.id === 'warning')
      value = withWarning(typeof value === 'string' ? value : '', offShapeText)
    if (column.id === 'warning' && typeof value === 'string' && value) mark = title(value)
    if (column.id === 'scale' && entry.value?.issues.length) mark = title(entry.text.warning)
    const formulaError = formulaErrors.get(customColumnIdOf(column.id) ?? '')
    if (formulaError) mark = title(formulaError)
    if (offShapeText && index === 0) mark = { kind: 'warning', title: offShapeText }
    return mark ? { value, mark } : { value }
  })
  return {
    id: entry.rowId,
    kind: 'line',
    depth,
    ...rowCells(columns, cells),
    ...(entry.hidden ? { dimmed: true } : {}),
    rowId: entry.rowId,
    markupId: entry.markup.id,
    ...(set ? { documentId: entry.document.documentId } : {}),
    markupIds: [entry.rowId],
    numbers: { ...entry.quantities },
    fieldSource: (fieldId) => entryFieldSource(entry, fieldId),
    ...(entry.markup.locked ? { locked: true } : {}),
    ...(entry.value ? { measurement: true } : {}),
    ...noteFlag(markupsListNote(entry.markup)),
  }
}

/** An item row's `note` flag. */
const noteFlag = (note: { plain: boolean } | null | undefined): Pick<MarkupsListRow, 'note'> =>
  note ? { note: note.plain ? 'plain' : 'rich' } : {}

/** What every item row of one table shares. */
interface RowContext {
  /** Each formula column's fault (`customFormulaErrors`). */
  formulaErrors: ReadonlyMap<string, string | null>
  /** The set-wide list. */
  set: boolean
  zoneText: ZoneText
  /** Counts shown with their points (row ids). */
  expanded: ReadonlySet<string>
  perPoint: boolean
  offShape: MarkupsListTableOptions['offShape']
  /** The windowed project table: a Linear's segment rows are not expanded there (v1). */
  windowed?: boolean
}

/** The grid id of a count's point row. */
export const markupsListPointRowId = (rowId: string, index: number): string =>
  `${rowId}#point-${index}`

/**
 * A count's point rows (`markupsListPoints`): the point columns and field columns from the point
 * (its item's value by the one order, its center's zone, SC10, F17); the label cell `Point 3` when
 * its column has nothing of the point's. With `full` (the per-point CSV) the other columns are the
 * count's.
 */
function pointRows(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
  full: boolean,
): MarkupsListRow[] {
  const zoneOf = (fieldId: string, index: number): string => {
    if (entry.markup.kind !== 'measure-count') return ''
    const resolved = fieldValue(entry.document, entry.markup, fieldId, { pointIndex: index })
    return resolved.notUsed || resolved.value === null
      ? ''
      : fieldResolvedText(entry.document, entry.markup, fieldId, resolved)
  }
  const offShape = new Set(context.offShape?.get(entry.rowId) ?? [])
  return markupsListPoints(entry).map((point): MarkupsListRow => {
    const off = offShape.has(point.index)
    const cells = columns.map((column, i): BuiltCell => {
      const fieldId = isUnsavedListColumn(column.id) ? null : fieldColumnIdOf(column.id)
      const sourceId = fieldSourceColumnIdOf(column.id)
      let value: unknown =
        fieldId !== null
          ? textValue(zoneOf(fieldId, point.index))
          : sourceId !== null
            ? textValue(fieldPartSourceText(entry, sourceId, { pointIndex: point.index }))
            : isPointColumn(column.id)
              ? textValue(point.text[column.id])
              : full
                ? cellValue(entry, column.id, context.zoneText, context.set)
                : null
      if (i === 0 && !full && value == null) value = point.name
      if (off && column.id === 'warning')
        value = withWarning(full && typeof value === 'string' ? value : '', OFF_SHAPE_POINT_WARNING)
      if (off && i === 0)
        return {
          value,
          mark: { kind: 'warning', title: OFF_SHAPE_POINT_WARNING },
        }
      if (off && column.id === 'warning') return { value, mark: title(String(value)) }
      return { value }
    })
    return {
      id: markupsListPointRowId(entry.rowId, point.index),
      kind: 'child',
      depth,
      ...rowCells(columns, cells),
      ...(entry.hidden ? { dimmed: true } : {}),
      rowId: entry.rowId,
      markupId: entry.markup.id,
      ...(context.set ? { documentId: entry.document.documentId } : {}),
      markupIds: [entry.rowId],
      numbers: { ...point.quantities },
      fieldSource: (id) => entryFieldSource(entry, id, { pointIndex: point.index }),
      pointIndex: point.index,
      parentId: entry.rowId,
    }
  })
}

/** The grid id of a Linear's value set row (decision 6). */
export const markupsListSegmentRowId = (rowId: string, groupId: string): string =>
  `${rowId}#segments-${groupId || 'own'}`

/**
 * A Linear's value set rows (`markupsListSegmentGroups`): the segment columns, field, Factor and
 * custom columns from the set's piece; the label cell `Segments 1, 3` when its column has nothing of
 * the set's. With `full` (the per-point CSV) the other columns are the Linear's and the Mark column
 * names the set. Not selectable, and never summed: the Linear's own row is.
 */
function segmentRows(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
  full: boolean,
): MarkupsListRow[] {
  return markupsListSegmentGroups(entry).map((group): MarkupsListRow => {
    const piece = group.entry
    const cells = columns.map((column, i): BuiltCell => {
      const own =
        column.id === MARKUPS_LIST_FACTOR_COLUMN ||
        isSegmentColumn(column.id) ||
        (!isBuiltinListColumn(column.id) && !isUnsavedListColumn(column.id))
      let value: unknown = own
        ? cellValue(piece, column.id, context.zoneText, context.set)
        : full && column.id === 'mark'
          ? group.name
          : full
            ? cellValue(entry, column.id, context.zoneText, context.set)
            : null
      if (i === 0 && !full && value == null) value = group.name
      return { value }
    })
    return {
      id: markupsListSegmentRowId(entry.rowId, group.groupId),
      kind: 'child',
      depth,
      ...rowCells(columns, cells),
      ...(entry.hidden ? { dimmed: true } : {}),
      rowId: entry.rowId,
      markupId: entry.markup.id,
      ...(context.set ? { documentId: entry.document.documentId } : {}),
      markupIds: [entry.rowId],
      numbers: { ...piece.quantities },
      fieldSource: (fieldId) => entryFieldSource(piece, fieldId),
      parentId: entry.rowId,
    }
  })
}

/** A part's label: its values ("Podium · 6 m"), or (No value). */
const partLabel = (part: MarkupsListPart): string => part.name ?? NO_FIELD_VALUE

/**
 * The field part rows of an expanded markup (`entry.parts`): the part's values in the label cell
 * and its field columns, quantities (length, area, volume, wall area, count) and custom cells;
 * other columns blank. Not selectable: the markup's own row is.
 */
function partRows(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
): MarkupsListRow[] {
  const format = entry.format
  return (entry.parts ?? []).map((part): MarkupsListRow => {
    const cells = columns.map((column, i): BuiltCell => {
      let value: unknown = null
      const fieldId = isUnsavedListColumn(column.id) ? null : fieldColumnIdOf(column.id)
      const customId = customColumnIdOf(column.id)
      const sourceId = fieldSourceColumnIdOf(column.id)
      if (fieldId !== null)
        value = part.fieldIds.includes(fieldId) ? part.texts[fieldId] || NO_FIELD_VALUE : null
      else if (sourceId !== null)
        value = part.part ? textValue(fieldPartSourceText(entry, sourceId, part.part)) : null
      else if (column.id === MARKUPS_LIST_FACTOR_COLUMN)
        value = textValue(factorText(entry, part.repeat))
      else if (isQuantityColumn(column.id)) {
        const number = part.quantities[column.id]
        if (number !== undefined && (column.id === 'count' || format))
          value = measureValue(number, column.id, format)
      } else if (customId !== null) value = customValue(part.custom[customId])
      if (i === 0 && value == null) value = partLabel(part)
      return { value }
    })
    return {
      id: `${entry.rowId}#part-${part.index}`,
      kind: 'child',
      depth,
      ...rowCells(columns, cells),
      ...(entry.hidden ? { dimmed: true } : {}),
      rowId: entry.rowId,
      markupId: entry.markup.id,
      ...(context.set ? { documentId: entry.document.documentId } : {}),
      markupIds: [entry.rowId],
      numbers: { ...part.quantities },
      ...(part.part ? { fieldSource: (id: string) => entryFieldSource(entry, id, part.part) } : {}),
      parentId: entry.rowId,
    }
  })
}

/**
 * The edge tag rows of an expanded area, perimeter or Linear (`markupsListEdgeTags`): the tag in
 * the label cell, its length in the Length column, else Total length, else after the label; other
 * columns blank. Not selectable: the markup's own row is.
 */
function edgeTagRows(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
): MarkupsListRow[] {
  const format = entry.format
  const target: MarkupsListQuantityColumn | null = columns.some((column) => column.id === 'length')
    ? 'length'
    : columns.some((column) => column.id === 'total-length')
      ? 'total-length'
      : null
  return markupsListEdgeTags(entry).map((tag): MarkupsListRow => {
    const length = format ? formatMeasureQuantity(tag.lengthMm, 'length', format) : ''
    const cells = columns.map((column, i): BuiltCell => {
      let value: unknown =
        column.id === target && format ? measureValue(tag.lengthMm, target, format) : null
      if (i === 0 && value == null) value = target ? tag.label : `${tag.label}: ${length}`
      return { value }
    })
    return {
      id: `${entry.rowId}#edge-tag-${tag.key}`,
      kind: 'child',
      depth,
      ...rowCells(columns, cells),
      ...(entry.hidden ? { dimmed: true } : {}),
      rowId: entry.rowId,
      markupId: entry.markup.id,
      ...(context.set ? { documentId: entry.document.documentId } : {}),
      markupIds: [entry.rowId],
      numbers: target ? { [target]: tag.lengthMm } : {},
      parentId: entry.rowId,
    }
  })
}

/**
 * An entry's rows: its own and, expanded, a count's points (per point: the points only) or a
 * Linear's value sets (per point: the sets only) and a split markup's zone parts, then an area's,
 * perimeter's or Linear's edge tags (ET9).
 */
function entryRows(
  entry: MarkupsListEntry,
  columns: readonly MarkupsListColumnInfo[],
  context: RowContext,
  depth: number,
): MarkupsListRow[] {
  const count = isCountEntry(entry)
  if (count && context.perPoint) return pointRows(entry, columns, context, depth, true)
  const segments = !context.windowed && isSegmentEntry(entry)
  if (segments && context.perPoint) return segmentRows(entry, columns, context, depth, true)
  const row = itemRow(entry, columns, context, depth)
  const edges = !count && !context.perPoint && hasEdgeTagRows(entry)
  if (context.perPoint || (!count && !segments && !entry.parts && !edges)) return [row]
  const open = context.expanded.has(entry.rowId)
  row.expandable = true
  row.expanded = open
  if (!open) return [row]
  return [
    row,
    ...(count
      ? pointRows(entry, columns, context, depth + 1, false)
      : [
          ...(segments ? segmentRows(entry, columns, context, depth + 1, false) : []),
          ...partRows(entry, columns, context, depth + 1),
        ]),
    ...(edges ? edgeTagRows(entry, columns, context, depth + 1) : []),
  ]
}

/**
 * The sum of a number or formula column over `entries` (as Bluebeam totals them; a formula over
 * lengths of different formats sums the numbers its rows show); blank for text and choice columns.
 */
function customTotalCell(
  entries: readonly MarkupsListEntry[],
  column: PdfCustomColumn | undefined,
): BuiltCell {
  if (!column || (column.kind !== 'number' && column.kind !== 'formula')) return { value: null }
  // Each markup counts its Factor (F18), as its quantities do.
  // A count's pieces each count their own Factor, on their part of it.
  const values = entries.flatMap((entry) =>
    (entry.pieces ?? [entry]).flatMap((member) => {
      const value = member.custom[column.id]?.number
      return value === undefined ? [] : [value * (member.repeat?.factor ?? 1)]
    }),
  )
  if (!values.length) return { value: null }
  const value = values.reduce((sum, item) => sum + item, 0)
  return entries.some((entry) => entry.repeat)
    ? { value, mark: title('Each markup counted by its Factor') }
    : { value }
}

/**
 * A subtotal (`group-footer`) or total (`grand-total`) row: `label` in the first column unless it
 * is a quantity or the Factor column.
 */
function sumRow(
  kind: 'group-footer' | 'grand-total',
  id: string,
  label: string,
  entries: readonly MarkupsListEntry[],
  columns: readonly MarkupsListColumnInfo[],
  depth: number,
  customColumns: readonly PdfCustomColumn[],
  groupKey?: string,
): MarkupsListRow {
  const format = entriesTotalFormat(entries)
  const numbers: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  let labelled = false
  const cells = columns.map((column, index): BuiltCell => {
    if (isQuantityColumn(column.id)) {
      const total = totalCell(entries, column.id, format)
      if (total.value !== undefined) numbers[column.id] = total.value
      return total.cell
    }
    if (column.id === MARKUPS_LIST_FACTOR_COLUMN) return { value: null }
    if (index > 0 && !isBuiltinListColumn(column.id))
      return customTotalCell(entries, customColumnOfKey(customColumns, column.id))
    if (index === 0) labelled = true
    return { value: null }
  })
  return {
    id,
    kind,
    depth,
    ...(labelled ? { label } : {}),
    ...(groupKey !== undefined ? { groupKey } : {}),
    ...rowCells(columns, cells),
    markupIds: entries.map((entry) => entry.rowId),
    numbers,
  }
}

const markupWord = (count: number) => `${count} ${count === 1 ? 'markup' : 'markups'}`

/** What one table is built over: its entries and how a set differs from one document. */
interface TableSource {
  /** Every entry before the filter. */
  all: readonly MarkupsListEntry[]
  /** Whether an entry passes the setup's filter. */
  matches: (entry: MarkupsListEntry) => boolean
  /** The choices of the Status and Layer cells. */
  statusOptions: readonly { value: string; label: string }[]
  layerOptions: readonly { value: string; label: string }[]
  /** The set-wide list: the File column first, names across documents. */
  set: boolean
  /**
   * The fields the field columns and formulas can name (`formulaFieldsOf`, Repeat included).
   */
  fields: readonly PdfField[]
  /** Whether anything sets Repeat (`documentRepeats`): the Factor column is shown (F18). */
  repeats: boolean
}

// A field column lists the values an object holds across its parts ("Podium, Tower"), in the
// entry's own document; its quantity columns stay whole. A value some items of a count hold by hand
// (F17) reads Varies where the items differ: values the items merely take from zones stay listed.
const entryZoneText: ZoneText = (entry, fieldId) => {
  const texts = ({ document, markup }: MarkupsListEntry) =>
    markupFieldTexts(document, markup, fieldId).join(', ')
  const held = entry.pieces?.some(
    (piece) => countItemPieceOf(piece.markup)?.group?.fields?.[fieldId] !== undefined,
  )
  return held && new Set(entry.pieces?.map(texts)).size > 1 ? LIST_VARIES : texts(entry)
}

/** Per rule column, the measurements of `entries` with a part (or the row) in no band. */
function withoutBandIds(
  entries: readonly MarkupsListEntry[],
  columns: readonly PdfCustomColumn[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const column of columns) {
    if (column.kind !== 'rule') continue
    out[column.id] = entries.flatMap((entry) => {
      if (!entry.value) return []
      const blank = entry.parts
        ? entry.parts.some((part) => !part.custom[column.id]?.text)
        : !entry.custom[column.id]?.text
      return blank ? [entry.rowId] : []
    })
  }
  return out
}

/**
 * A column's field and whether its cells take edits: Status and Layer pick from the lists, Subject
 * and Label are typed, custom text, number and choice columns take their values; formula and rule
 * columns, quantities and the rest are read only.
 */
function columnField(
  column: MarkupsListColumnInfo,
  source: Pick<TableSource, 'statusOptions' | 'layerOptions'>,
  customColumns: readonly PdfCustomColumn[],
): { field: GridField; editable: boolean } {
  const align = column.align === 'right' ? 'end' : 'start'
  if (isUnsavedListColumn(column.id)) return { field: listTextField(align), editable: false }
  if (!isBuiltinListColumn(column.id)) {
    const custom = customColumnOfKey(customColumns, column.id)
    if (!custom) return { field: listTextField(align), editable: false }
    switch (custom.kind) {
      case 'number':
        return { field: customNumberField(custom.decimals), editable: true }
      case 'formula':
        return { field: customNumberField(custom.decimals), editable: false }
      case 'choice':
        return { field: customChoiceField(custom), editable: true }
      case 'text':
        return { field: listTextField(), editable: true }
      default:
        return { field: listTextField(align), editable: false }
    }
  }
  if (isQuantityColumn(column.id)) return { field: measureField(), editable: false }
  // Notes of one plain paragraph only (`isMarkupsListCellEditable`, N14).
  if (column.id === 'comments') return { field: listTextField(), editable: true }
  if (column.id === 'status')
    return { field: listChoiceField(source.statusOptions), editable: true }
  if (column.id === 'layer') return { field: listChoiceField(source.layerOptions), editable: true }
  if (column.id === 'label') return { field: labelListField(), editable: true }
  return { field: listTextField(align), editable: isEditableColumn(column.id) }
}

/** A table's columns and what its item rows share (`buildTable`, `buildWindowTable`). */
interface TableLayout {
  columns: MarkupsListColumnInfo[]
  gridColumns: GridColumn[]
  context: RowContext
}

function tableLayout(
  source: Omit<TableSource, 'all' | 'matches'>,
  setup: PdfMarkupsListSetup,
  options: MarkupsListTableOptions,
  itemValues = false,
): TableLayout {
  const { set } = source
  const customColumns = setup.customColumns
  const zoneText = entryZoneText
  const perPoint = options.perPoint ?? false
  const shownIds = new Set<string>(setup.columns.map((column) => column.id))
  const listed: MarkupsListColumnInfo[] = [
    ...(set ? [MARKUPS_LIST_FILE_COLUMN_INFO] : []),
    ...setup.columns.flatMap((column): MarkupsListColumnInfo[] => {
      if (isBuiltinListColumn(column.id)) return [markupsListColumnInfo(column.id)]
      const fieldId = fieldColumnIdOf(column.id)
      if (fieldId !== null) {
        const field = source.fields.find((item) => item.id === fieldId)
        return field ? [fieldColumnInfo(field)] : []
      }
      const sourceId = fieldSourceColumnIdOf(column.id)
      if (sourceId !== null) {
        const field = source.fields.find((item) => item.id === sourceId)
        return field ? [fieldSourceColumnInfo(field)] : []
      }
      const custom = customColumnOfKey(customColumns, column.id)
      return custom ? [customColumnInfo(custom)] : []
    }),
    ...(perPoint
      ? [...PER_POINT_COLUMNS, ...(itemValues ? PER_ITEM_COLUMNS : [])]
          .filter((id) => !shownIds.has(id))
          .map(markupsListColumnInfo)
      : []),
  ]
  // The Factor column (F18) after the last quantity column (else last) when anything sets Repeat.
  const columns = listed
  if (source.repeats) {
    let at = listed.length
    while (at > 0 && !isQuantityColumn(listed[at - 1].id)) at--
    columns.splice(at || listed.length, 0, MARKUPS_LIST_FACTOR_COLUMN_INFO)
  }
  // A column's saved width (`widthPx`) is the grid layout's (`markupsListSavedWidths`), so a reset
  // returns it to this default.
  const gridColumns = columns.map((column): GridColumn => {
    const { field, editable } = columnField(column, source, customColumns)
    return {
      id: column.id,
      header: column.heading,
      width: markupsListDefaultWidth(column.id),
      field,
      editable,
    }
  })
  const context: RowContext = {
    formulaErrors: customFormulaErrors(customColumns, source.fields),
    set,
    zoneText,
    expanded: new Set(options.expandedIds ?? []),
    perPoint,
    offShape: options.offShape,
    ...(options.windowed ? { windowed: true } : {}),
  }
  return { columns, gridColumns, context }
}

function buildTable(
  source: TableSource,
  setup: PdfMarkupsListSetup,
  options: MarkupsListTableOptions,
): MarkupsListTable {
  const { all, set } = source
  const customColumns = setup.customColumns
  const shown = sortMarkupsListEntries(all.filter(source.matches), setup.sort, entryZoneText)
  const { columns, gridColumns, context } = tableLayout(
    source,
    setup,
    options,
    all.some((entry) => entry.pieces),
  )
  const rows: MarkupsListRow[] = []
  const groupBy = setup.groupBy
  // A grouping by a custom column whose column is gone lists flat.
  const groupColumn = isBuiltinGrouping(groupBy)
    ? undefined
    : customColumnOfKey(customColumns, groupBy)
  const groups =
    groupBy === 'none'
      ? null
      : isBuiltinGrouping(groupBy)
        ? groupEntries(shown, groupBy, set)
        : groupColumn
          ? groupEntriesByColumn(shown, groupColumn)
          : null
  let aliases: Map<string, string[]> | null = null
  if (!groups) for (const entry of shown) rows.push(...entryRows(entry, columns, context, 0))
  else
    for (const group of groups) {
      const ids = group.entries.map((entry) => entry.rowId)
      rows.push({
        id: `group:${group.key}`,
        kind: 'group-header',
        depth: 0,
        groupKey: group.key,
        label: `${group.label || NO_VALUE_GROUP} (${group.entries.length})`,
        values: {},
        markupIds: ids,
        numbers: {},
      })
      for (const entry of group.entries) {
        const entryRowsOf = entryRows(entry, columns, context, GROUP_INDENT)
        if (!groupColumn) rows.push(...entryRowsOf)
        else {
          // A markup listed in several groups by its parts (`groupEntriesByColumn`): grid ids
          // per group, the row id kept for selection and editing.
          aliases ??= new Map()
          for (const row of entryRowsOf) {
            const id = `${row.id}@${group.key}`
            const list = aliases.get(row.id)
            if (list) list.push(id)
            else aliases.set(row.id, [id])
            rows.push({ ...row, id })
          }
        }
      }
      rows.push(
        sumRow(
          'group-footer',
          `subtotal:${group.key}`,
          'Subtotal',
          group.entries,
          columns,
          GROUP_INDENT,
          customColumns,
          group.key,
        ),
      )
    }
  if (shown.length)
    rows.push(
      sumRow(
        'grand-total',
        'total',
        `Total (${markupWord(shown.length)})`,
        shown,
        columns,
        0,
        customColumns,
      ),
    )
  return {
    columns,
    gridColumns,
    rows,
    itemIds: [
      ...new Set(rows.flatMap((row) => (row.kind === 'line' && row.rowId ? [row.rowId] : []))),
    ],
    aliases,
    format: entriesTotalFormat(shown),
    markupCount: all.length,
    hasCounts: shown.some((entry) => isCountEntry(entry) || isSegmentEntry(entry)),
    withoutBand: withoutBandIds(shown, customColumns),
  }
}

// ---------------------------------------------------------------------------------------------
// The windowed list (project mode, SH13)

/** The format totals over index rows are written in (`entriesTotalFormat` over rows). */
function rowsTotalFormat(rows: readonly MarkupRow[]): PdfMeasureFormat | null {
  let first: MarkupRow | null = null
  for (const row of rows) {
    if (!row.format || row.uncalibrated || !isMeasurementKind(row.kind)) continue
    if (
      !first ||
      row.createdAt < first.createdAt ||
      (row.createdAt === first.createdAt && row.id.localeCompare(first.id) < 0)
    )
      first = row
  }
  return first?.format ?? null
}

/** A row whose entry is not held yet: the cells its index row holds (`window.ts`). */
function indexItemRow(
  row: MarkupRow,
  columns: readonly MarkupsListColumnInfo[],
  names: MarkupRowNames,
  customColumns: readonly PdfCustomColumn[],
  depth: number,
): MarkupsListRow {
  const values: Record<string, unknown> = {}
  for (const column of columns) {
    let value: unknown = null
    const id = column.id
    if (isQuantityColumn(id)) {
      const amount = row.quantities[id]
      if (amount !== undefined) value = measureValue(amount, id, row.format)
    } else if (isBuiltinListColumn(id))
      switch (id) {
        case 'subject':
        case 'kind':
        case 'type':
        case 'page':
        case 'author':
          value = textValue(markupRowText(row, id, names))
          break
        case 'status':
          value = row.statusId
          break
        case 'layer':
          value = row.layerId
          break
        case 'date':
          value = formatListTime(row.createdAt)
          break
        case 'modified':
          value = formatListTime(row.modifiedAt)
          break
        case 'comments':
          value = row.note?.text || String(row.commentCount)
          break
      }
    else {
      const customId = customColumnIdOf(id)
      const custom = customColumns.find((each) => each.id === customId)
      if (custom) value = markupRowCustomValue(row, custom)
    }
    if (value != null) values[id] = value
  }
  return {
    id: row.id,
    kind: 'line',
    depth,
    values,
    ...(row.hidden ? { dimmed: true } : {}),
    rowId: row.id,
    markupId: row.id,
    markupIds: [row.id],
    numbers: { ...row.quantities },
    ...(row.locked ? { locked: true } : {}),
    ...(isMeasurementKind(row.kind) ? { measurement: true } : {}),
    ...noteFlag(row.note),
  }
}

/**
 * A subtotal or total over index rows: the entries' (`sumRow`) when every one is held, else the
 * rows' base quantities and saved numbers (no Factor, no formula sums), said in a tooltip.
 */
function windowSumRow(
  kind: 'group-footer' | 'grand-total',
  id: string,
  label: string,
  rows: readonly MarkupRow[],
  entryOf: (id: string) => MarkupsListEntry | undefined,
  columns: readonly MarkupsListColumnInfo[],
  depth: number,
  customColumns: readonly PdfCustomColumn[],
  groupKey?: string,
): MarkupsListRow {
  const entries: MarkupsListEntry[] = []
  for (const row of rows) {
    const entry = entryOf(row.id)
    if (!entry) break
    entries.push(entry)
  }
  if (entries.length === rows.length)
    return sumRow(kind, id, label, entries, columns, depth, customColumns, groupKey)
  const format = rowsTotalFormat(rows)
  const note = columns.some((column) => column.id === MARKUPS_LIST_FACTOR_COLUMN)
    ? 'Base quantities of the rows not read yet (no Factor)'
    : ''
  const numbers: Partial<Record<MarkupsListQuantityColumn, number>> = {}
  let labelled = false
  const cells = columns.map((column, index): BuiltCell => {
    if (isQuantityColumn(column.id)) {
      const members = rows.filter(
        (row) => row.quantities[column.id as MarkupsListQuantityColumn] !== undefined,
      )
      const counted = COLUMN_QUANTITY[column.id] === 'count'
      if (!members.length || (!counted && !format)) return { value: null }
      const value = members.reduce(
        (sum, row) => sum + row.quantities[column.id as MarkupsListQuantityColumn]!,
        0,
      )
      numbers[column.id] = value
      const converted = counted
        ? 0
        : members.filter((row) => !sameFormat(row.format, format)).length
      const cell: BuiltCell = { value: measureValue(value, column.id, counted ? null : format) }
      const titles = [
        ...(note ? [note] : []),
        ...(converted && format
          ? [
              `Converted to ${quantityUnitLabel(column.id, format)} from ${markupWord(converted)} in other units`,
            ]
          : []),
      ]
      return titles.length ? { ...cell, mark: title(titles.join('. ')) } : cell
    }
    if (index > 0 && !isBuiltinListColumn(column.id) && !isUnsavedListColumn(column.id)) {
      const custom = customColumnOfKey(customColumns, column.id)
      if (custom?.kind !== 'number') return { value: null }
      const values = rows.flatMap((row) => {
        const value = markupRowCustomValue(row, custom)
        return typeof value === 'number' ? [value] : []
      })
      return values.length
        ? { value: values.reduce((sum, value) => sum + value, 0) }
        : { value: null }
    }
    if (index === 0) labelled = true
    return { value: null }
  })
  return {
    id,
    kind,
    depth,
    ...(labelled ? { label } : {}),
    ...(groupKey !== undefined ? { groupKey } : {}),
    ...rowCells(columns, cells),
    markupIds: rows.map((row) => row.id),
    numbers,
  }
}

function buildWindowTable(
  input: MarkupsListWindowInput,
  setup: PdfDocument,
  list: PdfMarkupsListSetup,
  options: MarkupsListTableOptions,
): MarkupsListTable {
  const customColumns = list.customColumns
  const names = markupRowNames(setup, input.pages)
  const { columns, gridColumns, context } = tableLayout(
    documentTableSource([], setup, list),
    list,
    { ...options, perPoint: false },
  )
  const shown =
    sortMarkupRows(input.rows, list.sort, names, customColumns) ??
    [...input.rows].sort(byRowCreation)
  const groups = groupMarkupRows(shown, list.groupBy, names, customColumns)
  const { entryOf } = input
  const rowsOf = (row: MarkupRow, depth: number): MarkupsListRow[] => {
    const entry = entryOf(row.id)
    return entry
      ? entryRows(entry, columns, context, depth)
      : [indexItemRow(row, columns, names, customColumns, depth)]
  }
  const rows: MarkupsListRow[] = []
  if (!groups) for (const row of shown) rows.push(...rowsOf(row, 0))
  else
    for (const group of groups) {
      rows.push({
        id: `group:${group.key}`,
        kind: 'group-header',
        depth: 0,
        groupKey: group.key,
        label: `${group.label || NO_VALUE_GROUP} (${group.rows.length})`,
        values: {},
        markupIds: group.rows.map((row) => row.id),
        numbers: {},
      })
      for (const row of group.rows) rows.push(...rowsOf(row, GROUP_INDENT))
      rows.push(
        windowSumRow(
          'group-footer',
          `subtotal:${group.key}`,
          'Subtotal',
          group.rows,
          entryOf,
          columns,
          GROUP_INDENT,
          customColumns,
          group.key,
        ),
      )
    }
  if (shown.length)
    rows.push(
      windowSumRow(
        'grand-total',
        'total',
        `Total (${markupWord(shown.length)})`,
        shown,
        entryOf,
        columns,
        0,
        customColumns,
      ),
    )
  const held = shown.flatMap((row) => {
    const entry = entryOf(row.id)
    return entry ? [entry] : []
  })
  return {
    columns,
    gridColumns,
    rows,
    itemIds: [
      ...new Set(rows.flatMap((row) => (row.kind === 'line' && row.rowId ? [row.rowId] : []))),
    ],
    aliases: null,
    format: rowsTotalFormat(shown),
    markupCount: input.markupCount ?? input.rows.length,
    // A Linear's value sets by the rows read so far: an index row does not know them.
    hasCounts: shown.some((row) => row.kind === 'measure-count') || held.some(isSegmentEntry),
    // Of the rows read so far (a rule's bands and the Factor need the entries).
    withoutBand: withoutBandIds(held, customColumns),
  }
}

/**
 * The grid ids of the rows of `rowIds` (row ids: markups, set rows, points): themselves, or each
 * copy's where a grouping by a column lists a markup in several groups (`aliases`).
 */
export function markupsListGridRowIds(
  table: Pick<MarkupsListTable, 'aliases'>,
  rowIds: readonly string[],
): readonly string[] {
  const { aliases } = table
  if (!aliases) return rowIds
  return rowIds.flatMap((id) => aliases.get(id) ?? [id])
}

/**
 * `rows` without those under a collapsed group (`collapsed` holds group keys): a group header's
 * items and their child rows go, its subtotal stays (Markups List as a tile, "Collapsing groups").
 * Group headers carry whether they are open.
 */
export function collapseMarkupsListGroups(
  rows: readonly MarkupsListRow[],
  collapsed: ReadonlySet<string>,
): readonly MarkupsListRow[] {
  if (!collapsed.size) return rows
  const out: MarkupsListRow[] = []
  let hiding = false
  for (const row of rows) {
    if (row.kind === 'group-header') {
      hiding = collapsed.has(row.groupKey ?? '')
      out.push(hiding ? { ...row, expanded: false } : row)
    } else if (row.kind === 'group-footer' || row.kind === 'grand-total') {
      hiding = false
      out.push(row)
    } else if (!hiding) out.push(row)
  }
  return out
}

/** The group key of the group a row id is listed in (the first), or null. */
export function markupsListGroupOf(rows: readonly MarkupsListRow[], rowId: string): string | null {
  let group: string | null = null
  for (const row of rows) {
    if (row.kind === 'group-header') group = row.groupKey ?? null
    else if (row.rowId === rowId && row.kind === 'line') return group
  }
  return null
}

/**
 * The text a cell shows, as the grid writes it (`index` among `table.columns`): a header's,
 * subtotal's or total's label in the first column, else the column's field over the value. The
 * CSV writes these.
 */
export function markupsListCellText(
  table: Pick<MarkupsListTable, 'gridColumns'>,
  row: MarkupsListRow,
  index: number,
): string {
  if (index === 0 && row.kind !== 'line' && row.label) return row.label
  const column = table.gridColumns[index]
  return column ? column.field.format(row.values[column.id]) : ''
}

/** The saved widths (`widthPx`) of the shown columns, by id: the grid layout's widths (TE7). */
export function markupsListSavedWidths(setup: PdfMarkupsListSetup): Record<string, number> {
  const widths: Record<string, number> = {}
  for (const column of setup.columns)
    if (column.widthPx !== null) widths[column.id] = column.widthPx
  return widths
}

/** One cell as the grid shows it: its text and its tooltip (a mark's title), if any. */
export interface MarkupsListShownCell {
  text: string
  title?: string
  /** The cell's warning (a warning mark's title). */
  warning?: string
}

/** Every cell of `row` as the grid shows it, in column order (tests, the agent's reads). */
export function markupsListRowCells(
  table: Pick<MarkupsListTable, 'gridColumns'>,
  row: MarkupsListRow,
): MarkupsListShownCell[] {
  return table.gridColumns.map((column, index) => {
    const mark = row.marks?.[column.id]
    const cell: MarkupsListShownCell = {
      text: markupsListCellText(table, row, index),
    }
    if (mark) cell.title = mark.title
    if (mark?.kind === 'warning') cell.warning = mark.title
    return cell
  })
}

/**
 * The Markups List of every markup `query` answers for, with the list setup `list` (default: the
 * setup document's), as the tile and the CSV show it. `setup` gives the setup only (statuses,
 * layers, zone sets), never the markups (`PS-1` step 2): a view of some pages cannot list a window.
 */
export function markupsListTable(
  query: SheetQuery,
  setup: PdfDocument,
  list: PdfMarkupsListSetup = setup.records.markupsList,
  options: MarkupsListTableOptions = {},
): MarkupsListTable {
  return markupsListEntriesTable(
    query.listEntries({ customColumns: list.customColumns }),
    setup,
    list,
    options,
  )
}

/** One document's (or project's) table source over `all`, with `setup`'s statuses, layers and sets. */
function documentTableSource(
  all: readonly MarkupsListEntry[],
  setup: PdfDocument,
  list: PdfMarkupsListSetup,
): TableSource {
  return {
    all,
    matches: (entry) => matchesMarkupsListFilter(entry, list.filter),
    statusOptions: setup.markupStatuses.map((s) => ({
      value: s.id,
      label: s.name,
    })),
    layerOptions: setup.layers.map((l) => ({
      value: l.id,
      label: l.name,
    })),
    set: false,
    fields: formulaFieldsOf(setup.records),
    repeats: documentRepeats(setup),
  }
}

/**
 * The Markups List over `entries` (every entry before the filter, or the listed rows' entries:
 * the filter is applied again, which keeps them), with `setup`'s statuses, layers and zone sets:
 * what `markupsListTable` builds from the query's entries, for entries gathered in chunks (the
 * windowed list once it holds every row, the CSV job; SH13).
 */
export function markupsListEntriesTable(
  entries: readonly MarkupsListEntry[],
  setup: PdfDocument,
  list: PdfMarkupsListSetup = setup.records.markupsList,
  options: MarkupsListTableOptions = {},
): MarkupsListTable {
  return buildTable(documentTableSource(entries, setup, list), list, options)
}

/** What the windowed (project) list is built from (`window.ts`). */
export interface MarkupsListWindowInput {
  /** The listed rows (`query.markups(list.filter)`), in any order. */
  rows: readonly MarkupRow[]
  /** The entry of a row when held (`ListEntryCache.get`). */
  entryOf: (id: string) => MarkupsListEntry | undefined
  /** Every page's id and label (`query.pages()`). */
  pages: readonly { id: string; label: string }[]
  /** Markups before the filter (the empty text); default: the rows'. */
  markupCount?: number
}

/**
 * The windowed Markups List (project mode, SH13): when every listed row's entry is held, the table
 * a single PDF builds (`markupsListEntriesTable`). Otherwise the rows from the index (`MarkupRow`),
 * sorted and grouped by what rows hold (`sortMarkupRows`, `groupMarkupRows`; a sort or grouping
 * that needs the entries lists in the default order, ungrouped, until they are held); a held row's
 * cells are its entry's (with its point, part and edge tag rows), the others show what the index
 * row holds (subject, kind, condition, page, status, layer, author, dates, comments, quantities,
 * saved custom values) until the window asks their entries. Subtotals and totals sum the entries
 * when a group's are all held, else the index rows' base quantities and saved numbers (no Factor,
 * no formula totals: said in the total's tooltip).
 */
export function markupsListWindowTable(
  input: MarkupsListWindowInput,
  setup: PdfDocument,
  list: PdfMarkupsListSetup = setup.records.markupsList,
  given: MarkupsListTableOptions = {},
): MarkupsListTable {
  const options = { ...given, windowed: true }
  const held: MarkupsListEntry[] = []
  for (const row of input.rows) {
    const entry = input.entryOf(row.id)
    if (!entry) break
    held.push(entry)
  }
  if (held.length === input.rows.length) {
    const table = markupsListEntriesTable(held, setup, list, options)
    return input.markupCount === undefined ? table : { ...table, markupCount: input.markupCount }
  }
  return buildWindowTable(input, setup, list, options)
}

/** The names of `items` once each, in the order first met (the set-wide Status and Layer choices). */
const uniqueNames = (items: Iterable<{ name: string }>) =>
  [...new Set([...items].map((item) => item.name))].map((name) => ({
    value: name,
    label: name,
  }))

/**
 * The set-wide Markups List: every member's markups in set reading order (`members`, as
 * `setReadingOrder` gives them) with the File column first, shown with `setup` (the followed
 * document's: columns, custom columns, filter, sort and grouping). Row ids are `setListRowId`s.
 */
export function markupsListSetTable(
  members: readonly MarkupsListSetMember[],
  setup: PdfMarkupsListSetup,
  options: MarkupsListTableOptions = {},
): MarkupsListTable {
  const names = setListFilterNames(members, setup.filter)
  return buildTable(
    {
      all: markupsListSetEntries(members, setup.customColumns),
      matches: (entry) => matchesSetListFilter(entry, setup.filter, names),
      statusOptions: uniqueNames(members.flatMap((member) => member.setup.markupStatuses)),
      layerOptions: uniqueNames(members.flatMap((member) => member.setup.layers)),
      set: true,
      fields: members.flatMap((member) => formulaFieldsOf(member.setup.records)),
      repeats: members.some((member) => documentRepeats(member.setup)),
    },
    setup,
    options,
  )
}
