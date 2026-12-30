/**
 * The Zones tab of the Markups List (zones set fields since takeoff-fields.md F12): zones stay out
 * of the markups' list (`entries.ts`), so their values are filled in here, forty zones from one
 * table. A row per zone (by page order, then label) with its Name (its label: its choices, or with
 * none its typed name), Page and a column per field the zones set, choice or number, in field
 * order, editable as custom columns are (a choice of the field, a length typed in the page scale's
 * units, a number, yes/no). Rows and columns are the grid engine's. A grid edit over the zones is
 * one undo step (`zonesListEditMutation`: `setZoneFieldsMutation`, `renameZoneMutation`); a cleared
 * cell takes the value off, never a zone's last.
 */
import { naturalCollator } from '../../units/collation'
import type { HistoryMutation } from '../../shell/history/document-history'
import { type DisplayPreferences, defaultUnitFor, formatDimensionLabel } from '../../units/display'
import { parseLength } from '../../units/length'
import { choiceField, type GridColumn, type GridField, textField } from '../../ui/grid/fields'
import type { GridEdit, GridRow } from '../../ui/grid/types'
import { renameZoneMutation, setZoneFieldsMutation } from '../commands/zones'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldValue } from '../model/field'
import { orderedFields } from '../model/zone'
import type { SheetQuery, ZoneRow } from '../store/types'
import { zoneLengthPreferences } from '../takeoff/zone-values'
import { fieldChoiceRows, zoneFieldOf, zoneFieldsLabel, zonePickerFields } from '../takeoff/zones'
import { markupsListEditIds } from './selection'

export const ZONES_LIST_NAME_COLUMN = 'name'
export const ZONES_LIST_PAGE_COLUMN = 'page'
const VALUE_PREFIX = 'value:'
export const zonesListValueColumn = (fieldId: string) => `${VALUE_PREFIX}${fieldId}`

/** A length field's cell: millimeters and the units of the zone's page (its scale's). */
export interface ZonesListLength {
  mm: number
  length: DisplayPreferences
}

const isZoneLength = (value: unknown): value is ZonesListLength =>
  typeof value === 'object' && value !== null && typeof (value as ZonesListLength).mm === 'number'

export type ZonesListRow = GridRow

export interface ZonesListTable {
  /** The fields shown as columns, in field order. */
  fieldIds: string[]
  columns: GridColumn[]
  rows: ZonesListRow[]
  /** The zone ids in row order. */
  itemIds: string[]
}

/** A number as the table writes it: as typed, without float noise. */
const numberText = (value: unknown): string =>
  typeof value === 'number' ? String(Number(value.toFixed(6))) : ''

/**
 * A length field's column: written in the zone's page units; what is typed (or pasted, a copied
 * length as its text) stays text, read in the units of the zone it lands on.
 */
function lengthField(): GridField {
  const format = (value: unknown) =>
    isZoneLength(value)
      ? formatDimensionLabel(value.mm, value.length)
      : typeof value === 'string'
        ? value
        : ''
  return {
    ...textField(),
    align: 'end',
    format,
    seed: format,
    clip: (value) => [{ text: format(value) }],
    accepts: (value) => value === null || typeof value === 'string',
  }
}

/** A number field's column; typed text reads as a number (a comma decimal too). */
function numberColumnField(): GridField {
  return {
    type: 'number',
    align: 'end',
    format: numberText,
    seed: numberText,
    parse: (text) => {
      const typed = text.trim()
      if (!typed) return { ok: true, value: null }
      const number = Number(typed.replace(',', '.'))
      return Number.isFinite(number)
        ? { ok: true, value: number }
        : { ok: false, reason: 'not-a-number' }
    },
    aggregate: 'none',
    clip: (value) =>
      typeof value === 'number'
        ? [{ text: numberText(value), number: value, format: 'number' }]
        : [{ text: '' }],
    accepts: (value) => value === null || typeof value === 'number',
  }
}

const YES = 'Yes'
const NO = 'No'

const columnField = (field: PdfField): GridField =>
  field.kind === 'length'
    ? lengthField()
    : field.kind === 'number'
      ? numberColumnField()
      : field.kind === 'boolean'
        ? choiceField([
            { value: YES, label: YES },
            { value: NO, label: NO },
          ])
        : choiceField(fieldChoiceRows(field).map((row) => ({ value: row.name, label: row.name })))

/**
 * The table of every zone whose label holds `search`: the zones and pages from `query`, the fields
 * and page units from `setup` (`PS-1` step 2). A column per field a zone can set (U3) that some zone
 * gives, in field order.
 */
export function zonesListTable(query: SheetQuery, setup: PdfDocument, search = ''): ZonesListTable {
  const pages = query.pages()
  const pageIndex = new Map(pages.map((page, index) => [page.id, index]))
  const text = search.trim().toLowerCase()
  // One row per zone, however many rows the query gives it.
  const byId = new Map<string, ZoneRow>()
  for (const row of query.zones()) if (!byId.has(row.id)) byId.set(row.id, row)
  const labelled = [...byId.values()].map((zone) => ({
    zone,
    label: zoneFieldsLabel(setup, {
      zoneFields: zone.zoneFields ?? {},
      subject: zone.subject ?? zone.name,
    }),
  }))
  const zones = labelled
    .filter(({ label }) => !text || label.toLowerCase().includes(text))
    .sort(
      (a, b) =>
        (pageIndex.get(a.zone.pageId) ?? 0) - (pageIndex.get(b.zone.pageId) ?? 0) ||
        naturalCollator.compare(a.label, b.label),
    )
  const given = new Set(labelled.flatMap(({ zone }) => Object.keys(zone.zoneFields ?? {})))
  const fields = orderedFields(zonePickerFields(setup).filter((field) => given.has(field.id)))
  const columns: GridColumn[] = [
    {
      id: ZONES_LIST_NAME_COLUMN,
      header: 'Name',
      width: 160,
      field: textField(),
      editable: true,
    },
    { id: ZONES_LIST_PAGE_COLUMN, header: 'Page', width: 70, field: textField(), editable: false },
    ...fields.map(
      (field): GridColumn => ({
        id: zonesListValueColumn(field.id),
        header: field.name,
        width: 120,
        field: columnField(field),
        editable: true,
      }),
    ),
  ]
  const rows = zones.map(({ zone, label }): ZonesListRow => {
    const length = zoneLengthPreferences(setup, zone.pageId)
    const values: Record<string, unknown> = {
      [ZONES_LIST_NAME_COLUMN]: label,
      [ZONES_LIST_PAGE_COLUMN]: pages[pageIndex.get(zone.pageId) ?? -1]?.label ?? '',
    }
    for (const field of fields) {
      const value = zone.zoneFields?.[field.id]
      if (value === undefined) continue
      values[zonesListValueColumn(field.id)] =
        field.kind === 'length' && typeof value === 'number'
          ? { mm: value, length }
          : field.kind === 'boolean'
            ? value === true
              ? YES
              : NO
            : value
    }
    return { id: zone.id, kind: 'line', depth: 0, values }
  })
  return {
    fieldIds: fields.map((field) => field.id),
    columns,
    rows,
    itemIds: zones.map(({ zone }) => zone.id),
  }
}

/**
 * The edit of a cell typed as `text` over the zones `ids` (the edited row's, or the selected rows
 * with it), or a refusal: a blank value clears it; a length reads in the first zone's page units.
 * The Name renames a zone's one choice, or a zone of no choice's typed name (`renameZoneMutation`).
 */
export function zonesListCellEdit(
  document: PdfDocument,
  ids: readonly string[],
  column: string,
  text: string,
): HistoryMutation<PdfDocument> | string {
  if (column === ZONES_LIST_NAME_COLUMN) return renameZoneMutation(ids, text)
  if (!column.startsWith(VALUE_PREFIX)) return 'This column cannot be edited.'
  const fieldId = column.slice(VALUE_PREFIX.length)
  const field = zoneFieldOf(document, fieldId)
  if (!field) return 'The field no longer exists.'
  const typed = text.trim()
  if (!typed) return setZoneFieldsMutation(ids, { [fieldId]: null })
  let value: PdfFieldValue = typed
  if (field.kind === 'length') {
    const first = document.records.markups.find((markup) => markup.id === ids[0])
    const length = zoneLengthPreferences(document, first?.pageId ?? '')
    const parsed = parseLength(typed, defaultUnitFor(length))
    if (!parsed.ok) return parsed.error
    value = parsed.millimeters
  } else if (field.kind === 'number') {
    value = Number(typed.replace(',', '.'))
    if (!Number.isFinite(value)) return `${field.name} needs a number.`
  } else if (field.kind === 'boolean') {
    const word = typed.toLowerCase()
    if (word === 'yes' || word === 'true') value = true
    else if (word === 'no' || word === 'false') value = false
    else return `${field.name} needs yes or no.`
  }
  return setZoneFieldsMutation(ids, { [fieldId]: value })
}

/**
 * One grid edit over the zones as one mutation (one undo step), or the first refusal: an inline
 * edit on one of several selected rows writes them all (`markupsListEditIds`); a paste, fill or
 * clear writes each cell, a length read in its own zone's page units.
 */
export function zonesListEditMutation(
  document: PdfDocument,
  edit: GridEdit,
  itemIds: readonly string[],
  selectedIds: readonly string[],
): HistoryMutation<PdfDocument> | string {
  const parts: HistoryMutation<PdfDocument>[] = []
  const inline = edit.kind === 'edit' && edit.updates.length === 1
  for (const update of edit.updates) {
    if (update.columnId === ZONES_LIST_PAGE_COLUMN) continue
    const value = update.value
    const text = value == null ? '' : typeof value === 'string' ? value : String(value)
    const ids = inline ? markupsListEditIds(itemIds, selectedIds, update.rowId) : [update.rowId]
    const made = zonesListCellEdit(document, ids, update.columnId, text)
    if (typeof made === 'string') return made
    parts.push(made)
  }
  if (!parts.length) return 'Nothing here takes that edit.'
  return (candidate, base) => {
    for (const part of parts) part(candidate, base)
  }
}
