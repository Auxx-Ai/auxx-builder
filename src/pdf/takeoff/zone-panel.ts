/**
 * The Zones section of the PDF sidebar as pure queries: field, value, zone. A zone giving values of
 * two fields is under both (ZS6), and a zone counts on the sheet it was drawn on (ZS1). Built from
 * the store's query, so a project's zones come from its index with no sheet loaded; pages the query
 * does not list (a superseded sheet's) leave their zones out (CL4 of condition-locate.md). Nothing
 * here is saved.
 */
import { naturalCollator } from '../../units/collation'
import type { PageRef } from '../../persistence/page-ref'
import type { PdfDocument } from '../model/document'
import { fieldOnObjects, type PdfField } from '../model/field'
import type { PdfFillPattern } from '../model/markup'
import { orderedFields } from '../model/zone'
import type { SheetQuery, ZoneRow } from '../store/types'
import { categoryKey } from './categories'
import {
  documentFields,
  fieldChoiceColor,
  fieldChoiceRows,
  nextZoneValue,
  zoneChoiceFields,
  zoneNameTaken,
} from './zones'

export const NAMED_ZONES_LABEL = 'Named zones'

/** A zone's row: where it is, and what else it gives (ZS7). */
export interface ZonePanelZone {
  id: string
  ref: PageRef
  pageId: string
  /** Its page's place in the reading order. */
  pageIndex: number
  /** The sheet's number, or a plain PDF's page label. */
  sheetLabel: string
  sheetTitle: string | undefined
  /** What leads its row under a value: "S-203 · Level 3 plan". */
  sheetText: string
  /** Its typed name (the row's label under Named zones). */
  name: string
  /** Its choice values in the other fields, in field order. */
  others: readonly string[]
}

/** A value of a field with its zones in reading order. */
export interface ZonePanelValue {
  name: string
  color: string
  pattern: PdfFillPattern | undefined
  zones: ZonePanelZone[]
  /** The sheets holding its zones (it has at most one zone on each). */
  sheetCount: number
}

export interface ZonePanelField {
  field: PdfField
  /** A zone can be given its values now (U3, F23), so it can draw, color and hatch by them. */
  drawable: boolean
  values: ZonePanelValue[]
  /** Every value it has, whatever a search left. */
  valueCount: number
}

export interface ZonePanel {
  fields: ZonePanelField[]
  /** Zones with a typed name and no field value (ZS8), by name. */
  named: ZonePanelZone[]
  /** How many zones the panel holds, each once. */
  zoneCount: number
}

/**
 * The section's tree: each field a zone can set with all its values (those without zones too: a +
 * starts their first zone), and a field zones hold a value of though they can no longer set it (made
 * read-only since). A field of edges only is never listed (a zone cannot set it, U3); a zone holding
 * nothing else goes by its name rather than be lost.
 */
export function zonePanel(sheets: SheetQuery, document: PdfDocument): ZonePanel {
  const rows = sheets.zones()
  const pages = new Map(
    sheets
      .pages({ ids: [...new Set(rows.map((row) => row.pageId))] })
      .map((page) => [page.id, page]),
  )
  const order = orderedFields(documentFields(document))
  const ranks = new Map(order.map((field, at) => [field.id, at]))
  const zoneOf = (row: ZoneRow): ZonePanelZone | null => {
    const page = pages.get(row.pageId)
    if (!page) return null
    const others = Object.entries(row.zoneFields ?? {})
      .filter(
        (entry): entry is [string, string] =>
          entry[0] !== row.setId && typeof entry[1] === 'string' && entry[1].trim() !== '',
      )
      .sort(([a], [b]) => (ranks.get(a) ?? order.length) - (ranks.get(b) ?? order.length))
      .map(([, value]) => value.trim())
    const title = sheets.scope?.sheetTitleOf(page.id)
    return {
      id: row.id,
      ref: row.ref,
      pageId: row.pageId,
      pageIndex: page.index,
      sheetLabel: page.label,
      sheetTitle: title,
      sheetText: title ? `${page.label} · ${title}` : page.label,
      name: (row.subject ?? row.name).trim(),
      others,
    }
  }
  const drawable = new Set(zoneChoiceFields(document).map((field) => field.id))
  const held = new Set(rows.map((row) => row.setId))
  const listed = order.filter(
    (field) =>
      field.kind === 'choice' &&
      fieldOnObjects(field) &&
      (drawable.has(field.id) || held.has(field.id)),
  )
  const listedIds = new Set(listed.map((field) => field.id))
  const fields = listed.map((field): ZonePanelField => {
    const byValue = new Map<string, ZonePanelZone[]>()
    const names = new Map<string, string>()
    for (const row of rows) {
      if (row.setId !== field.id) continue
      const zone = zoneOf(row)
      if (!zone) continue
      const key = categoryKey(row.name)
      if (!names.has(key)) names.set(key, row.name.trim())
      const zones = byValue.get(key)
      if (zones) zones.push(zone)
      else byValue.set(key, [zone])
    }
    const choices = fieldChoiceRows(field)
    const known = new Set(choices.map((choice) => categoryKey(choice.name)))
    const value = (
      name: string,
      color: string,
      pattern: PdfFillPattern | undefined,
    ): ZonePanelValue => {
      const zones = [...(byValue.get(categoryKey(name)) ?? [])].sort(
        (a, b) => a.pageIndex - b.pageIndex,
      )
      return {
        name,
        color,
        pattern,
        zones,
        sheetCount: new Set(zones.map((zone) => zone.pageId)).size,
      }
    }
    const values = [
      ...choices.map((choice) => value(choice.name, choice.color, choice.choice.fillPattern)),
      // A value the field does not list: the field's choices are what is edited, so never lost.
      ...[...names]
        .filter(([key]) => !known.has(key))
        .map(([, name]) => value(name, fieldChoiceColor(document, field.id, name), undefined)),
    ]
    return { field, drawable: drawable.has(field.id), values, valueCount: values.length }
  })
  const underField = new Set(
    rows.filter((row) => listedIds.has(row.setId) && pages.has(row.pageId)).map((row) => row.id),
  )
  const named = new Map<string, ZonePanelZone>()
  for (const row of rows) {
    if (underField.has(row.id) || named.has(row.id)) continue
    const zone = zoneOf(row)
    if (zone) named.set(row.id, zone)
  }
  return {
    fields,
    named: [...named.values()].sort(
      (a, b) => naturalCollator.compare(a.name, b.name) || a.pageIndex - b.pageIndex,
    ),
    zoneCount: underField.size + named.size,
  }
}

/** Every zone of a value, field or list, each once. */
export const zoneIdsOf = (zones: readonly ZonePanelZone[]): string[] => [
  ...new Set(zones.map((zone) => zone.id)),
]

/** Every zone listed under a field. */
export const fieldZonesOf = (entry: ZonePanelField): ZonePanelZone[] =>
  entry.values.flatMap((value) => value.zones)

/**
 * This sheet (ZS13): every value stays, a + starts its first zone here, with the zones and the counts
 * of `pageId` only (as Categories' This page). Null `pageId`: no page in view, so no zones.
 */
export function scopedZonePanel(panel: ZonePanel, pageId: string | null): ZonePanel {
  const onPage = (zone: ZonePanelZone) => zone.pageId === pageId
  const fields = panel.fields.map((entry) => ({
    ...entry,
    values: entry.values.map((value) => {
      const zones = value.zones.filter(onPage)
      return { ...value, zones, sheetCount: zones.length ? 1 : 0 }
    }),
  }))
  const named = panel.named.filter(onPage)
  const ids = new Set(zoneIdsOf([...fields.flatMap(fieldZonesOf), ...named]))
  return { fields, named, zoneCount: ids.size }
}

/** What Show only these sheets limits to (ZS12): the sheets and pages of `zones`, each once. */
export function zoneSheetLimit(zones: readonly ZonePanelZone[]): {
  sheetIds: string[]
  pageIds: string[]
} {
  return {
    sheetIds: [...new Set(zones.flatMap((zone) => zone.ref.sheetId ?? []))],
    pageIds: [...new Set(zones.map((zone) => zone.pageId))],
  }
}

/**
 * What a search leaves: a field's or a value's name brings all that is under it, a sheet's number or
 * title the zones on it (with their value and field), a named zone also by its name.
 */
export function narrowedZonePanel(panel: ZonePanel, filter: { query: string }): ZonePanel {
  const needle = filter.query.trim().toLocaleLowerCase()
  if (!needle) return panel
  const matches = (text: string | undefined) => !!text?.toLocaleLowerCase().includes(needle)
  const onSheet = (zone: ZonePanelZone) => matches(zone.sheetLabel) || matches(zone.sheetTitle)
  const fields = panel.fields.flatMap((entry) => {
    if (matches(entry.field.name)) return [entry]
    const values = entry.values.flatMap((value) => {
      if (matches(value.name)) return [value]
      const zones = value.zones.filter(onSheet)
      return zones.length ? [{ ...value, zones }] : []
    })
    return values.length ? [{ ...entry, values }] : []
  })
  const named = matches(NAMED_ZONES_LABEL)
    ? panel.named
    : panel.named.filter((zone) => matches(zone.name) || onSheet(zone))
  return { ...panel, fields, named }
}

/**
 * The value a value's + starts Draw zone on (ZS14). A field's value is on a page once, so one already
 * on `pageId` gives way to the field's next free choice, going round, else the name one up, with a
 * note saying why. Null `pageId`: no page in view to ask.
 */
export function zoneDrawStart(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  value: string,
  pageId: string | null,
): { value: string; note: string | null } {
  if (!pageId || !zoneNameTaken(document, fieldId, pageId, value)) return { value, note: null }
  return {
    value: nextZoneValue(document, document, fieldId, pageId, value),
    note: `${value} is already on this sheet.`,
  }
}
