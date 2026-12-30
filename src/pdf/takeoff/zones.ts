/**
 * Zones as pure queries (zones are markups of kind `zone` since schema 16; zones set fields since
 * takeoff-fields.md F12, schema 75): the fields a zone can set, the zones of a page or a field, a
 * zone's label, and the values and colors offered to a new zone. Page mm. The rules among zones
 * live with the saved data (`../model/zone-validation.ts`).
 *
 * A zone's values are `zoneFields` (never `fields`, which are values by hand). A choice field's
 * value is the choice's name (trimmed, case-insensitive, as `categoryKey` matches), and a zone's
 * choice value is unique on its page within its field.
 */
import { naturalCollator } from '../../units/collation'
import type { PdfDocument } from '../model/document'
import {
  fieldOnObjects,
  type PdfField,
  type PdfFieldChoice,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfFillPattern, PdfZoneMarkup } from '../model/markup'
import {
  orderedFields,
  ZONE_COLORS,
  ZONE_LABEL_SEPARATOR,
  zoneCanHoldField,
  zoneChoiceOf,
  zoneGives,
  zoneMarkups,
  zoneOwnColor,
} from '../model/zone'
import { fieldsInContext, projectFieldsOf } from './field-list'

const key = (name: string) => name.trim().toLowerCase()

// ── Fields a zone sets ───────────────────────────────────────────────────────────────────────

/** The document's field list (`records.fields`), empty before the upgrade. */
export const documentFields = (document: Pick<PdfDocument, 'records'>): readonly PdfField[] =>
  document.records.fields ?? []

/**
 * Field `fieldId` as a zone reads it: the project's, or Repeat's built-in definition (F18);
 * undefined when gone. Read afresh (safe on a command's candidate).
 */
export function zoneFieldOf(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfField | undefined {
  if (fieldId === REPEAT_FIELD_ID) return REPEAT_FIELD as PdfField
  return documentFields(document).find((field) => field.id === fieldId)
}

/**
 * The fields a zone's picker lists (U3, F8, F12): `fieldsInContext` for the zone target (every
 * field that applies to objects but those the drawing reads; not narrowed by family or kind), in
 * list order, with Repeat (F18) among the numbers. A field a zone cannot hold is never listed.
 */
export function zonePickerFields(document: Pick<PdfDocument, 'records'>): PdfField[] {
  const listed = fieldsInContext(document, { familyIds: [], kinds: [], target: 'zone' }).filter(
    zoneCanHoldField,
  )
  return listed.some((field) => field.id === REPEAT_FIELD_ID)
    ? listed
    : [...listed, REPEAT_FIELD as PdfField]
}

/**
 * The fields a zone could hold but for being read-only (F23), which its pickers grey out with the
 * reason, as F8 does, and never list among those it can set.
 */
export const zoneReadOnlyFields = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  projectFieldsOf(document).filter(
    (field) => field.readOnly && !field.drawingReads && fieldOnObjects(field),
  )

/** The choice fields a zone's picker lists, in list order (the zone's Category rows, the chip). */
export const zoneChoiceFields = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  zonePickerFields(document).filter((field) => field.kind === 'choice')

/** The number, length and yes/no fields a zone's picker lists, in list order, Repeat last. */
export const zoneValueFields = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  zonePickerFields(document).filter((field) => field.kind !== 'choice')

const fieldRankCache = new WeakMap<readonly PdfField[], Map<string, number>>()

/** Each field's place in the list order by id, cached per field list (a frozen, committed one). */
function fieldRanks(document: Pick<PdfDocument, 'records'>): Map<string, number> {
  const fields = documentFields(document)
  const frozen = Object.isFrozen(fields)
  const cached = frozen ? fieldRankCache.get(fields) : undefined
  if (cached) return cached
  const ranks = new Map(orderedFields(fields).map((field, at) => [field.id, at]))
  if (frozen) fieldRankCache.set(fields, ranks)
  return ranks
}

// ── Zones ────────────────────────────────────────────────────────────────────────────────────

/** The document's zones (zone markups), in record order. */
export const documentZones = (document: Pick<PdfDocument, 'records'>): PdfZoneMarkup[] =>
  zoneMarkups(document.records.markups)

/** The zones on a page (those that give a value of one field, or every zone), in record order. */
export function pageZones(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
  fieldId?: string,
): PdfZoneMarkup[] {
  return documentZones(document).filter(
    (zone) => zone.pageId === pageId && (fieldId === undefined || zoneGives(zone, fieldId)),
  )
}

/** The zones that give a value of field `fieldId` (`zoneFields`), in record order. */
export const fieldZones = (
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfZoneMarkup[] => documentZones(document).filter((zone) => zoneGives(zone, fieldId))

/**
 * A zone's label: its choice values in the document's field order joined " · " ("Podium · Pour 3"),
 * one value reading as itself; a zone with no choice value, its typed name (`subject`). What the
 * page, the Summary, the bars and "From zone …" show.
 */
export function zoneFieldsLabel(
  document: Pick<PdfDocument, 'records'>,
  zone: Pick<PdfZoneMarkup, 'zoneFields' | 'subject'>,
): string {
  const values = zone.zoneFields ?? {}
  const order = fieldRanks(document)
  const ids = Object.keys(values)
  const rank = (id: string) => order.get(id) ?? order.size + ids.indexOf(id)
  const choices = [...ids]
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((id) => {
      const value = values[id]
      return typeof value === 'string' && value.trim() ? [value.trim()] : []
    })
  return choices.length ? choices.join(ZONE_LABEL_SEPARATOR) : zone.subject.trim()
}

/** @deprecated The schema 74 name of `zoneFieldsLabel`. */
export const zoneLabel = zoneFieldsLabel

// ── Choices and swatches ─────────────────────────────────────────────────────────────────────

/** A choice of a field with the swatch it shows. */
export interface ZoneFieldChoiceRow {
  name: string
  /** Its record. */
  choice: PdfFieldChoice
  /** Its swatch: its own color, else the field's palette in turn (`ZONE_COLORS`). */
  color: string
}

/**
 * The choices of `field` in their order with their swatches: a choice's own color, else the first
 * `ZONE_COLORS` entry no other choice uses, else the palette in turn (as `categoryValueRows`).
 * Never a zone's color: that is an override over the swatch.
 */
export function fieldChoiceRows(
  field: Pick<PdfField, 'choices'> | undefined,
): ZoneFieldChoiceRow[] {
  const rows = (field?.choices ?? []).map((choice) => ({
    name: choice.name.trim(),
    choice,
    color: choice.color ?? '',
  }))
  const used = new Set(rows.flatMap((row) => (row.color ? [row.color.toLowerCase()] : [])))
  let next = 0
  for (const row of rows) {
    if (row.color) continue
    const free = ZONE_COLORS.find((color) => !used.has(color))
    row.color = free ?? ZONE_COLORS[next++ % ZONE_COLORS.length]
    used.add(row.color)
  }
  return rows
}

/** The choice of field `fieldId` named `name` (trimmed, case-insensitive), if it has one. */
export function fieldChoiceNamed(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  name: string,
): PdfFieldChoice | undefined {
  return zoneFieldOf(document, fieldId)?.choices?.find((choice) => key(choice.name) === key(name))
}

/** The swatch of choice `name` of field `fieldId`; the first palette color for one it lacks. */
export function fieldChoiceColor(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  name: string,
): string {
  return (
    fieldChoiceRows(zoneFieldOf(document, fieldId)).find((row) => key(row.name) === key(name))
      ?.color ?? ZONE_COLORS[0]
  )
}

/**
 * Adds choice `name` with swatch `color` to choice field `fieldId` of `document` (a command's
 * candidate, changed in place) unless it has it, and answers the name as the field writes it ("l3"
 * gives "L3"). A choice made by a zone gets no Used by of its own (F16), so it reaches every family
 * the field reaches. Its id is `<field>-choice-<n>`, the first free. Throws when the field is gone
 * or not a choice field.
 */
export function addZoneChoice(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  name: string,
  color?: string,
): string {
  const field = documentFields(document).find((item) => item.id === fieldId)
  if (!field || field.kind !== 'choice') throw new Error('The field is not a choice field.')
  const trimmed = name.trim()
  const known = field.choices?.find((choice) => key(choice.name) === key(trimmed))
  if (known) return known.name
  // Written here, not through `addFieldChoiceMutation`: the zone commands need the name at once,
  // and the id stays the field's own (`<field>-choice-<n>`).
  const ids = new Set((field.choices ?? []).map((choice) => choice.id))
  let n = ids.size + 1
  while (ids.has(`${field.id}-choice-${n}`)) n++
  field.choices = [
    ...(field.choices ?? []),
    { id: `${field.id}-choice-${n}`, name: trimmed, ...(color ? { color } : {}) },
  ]
  return trimmed
}

// ── Values offered to a zone ─────────────────────────────────────────────────────────────────

/** Whether choice `name` of field `fieldId` is taken by a zone on the page (`exceptId` aside). */
export function zoneNameTaken(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  pageId: string,
  name: string,
  exceptId?: string,
): boolean {
  const wanted = key(name)
  return pageZones(document, pageId, fieldId).some((zone) => {
    const held = zoneChoiceOf(zone, fieldId)
    return zone.id !== exceptId && held !== undefined && key(held) === wanted
  })
}

/**
 * The name offered after `name` was used on the page: the same name with its last number one up
 * ("Bay 1" → "Bay 2"), else with " 2" added, the first not taken on the page in the field.
 */
export function nextZoneName(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  pageId: string,
  name = 'Zone 1',
): string {
  const trimmed = name.trim() || 'Zone 1'
  if (!zoneNameTaken(document, fieldId, pageId, trimmed)) return trimmed
  const match = /^(.*?)(\d+)(\D*)$/.exec(trimmed)
  const [stem, start, tail] = match
    ? [match[1], Number(match[2]), match[3]]
    : [`${trimmed} `, 1, '']
  for (let n = start + 1; ; n++) {
    const candidate = `${stem}${n}${tail}`
    if (!zoneNameTaken(document, fieldId, pageId, candidate)) return candidate
  }
}

/** The choice names of field `fieldId` in name order (filters and selects). */
export function fieldChoiceNames(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): string[] {
  return (zoneFieldOf(document, fieldId)?.choices ?? [])
    .map((choice) => choice.name.trim())
    .sort(naturalCollator.compare)
}

/** A choice as a zone's picker lists it. */
export interface ZoneValueChoice {
  value: string
  label: string
  color: string
  /** The choice's hatch, drawn on its swatch in the Inspector. */
  fillPattern?: PdfFillPattern
  /** Another zone of its field has it on one of the pages, so a zone there cannot take it. */
  taken: boolean
}

/** A choice field as a zone's picker lists it: its choices in their order. */
export interface ZoneValueSet {
  /** The field's id. */
  id: string
  /** The field's name. */
  name: string
  options: ZoneValueChoice[]
}

/**
 * The choices zones on `pageIds` can be given (F12, U3): every choice field a zone's picker lists
 * (`zoneChoiceFields`) with its choices in their order, each marked taken when another zone of that
 * field has it on one of the pages. `exceptIds` are the zones being edited, whose own values stay
 * free.
 */
export function zoneValueSets(
  document: Pick<PdfDocument, 'records'>,
  pageIds: readonly string[],
  exceptIds: readonly string[] = [],
): ZoneValueSet[] {
  const except = new Set(exceptIds)
  const pages = new Set(pageIds)
  const taken = new Set<string>()
  for (const zone of documentZones(document))
    if (!except.has(zone.id) && pages.has(zone.pageId))
      for (const [fieldId, value] of Object.entries(zone.zoneFields ?? {}))
        if (typeof value === 'string') taken.add(`${fieldId}\n${key(value)}`)
  return zoneChoiceFields(document).map((field) => ({
    id: field.id,
    name: field.name,
    options: fieldChoiceRows(field).map((row) => ({
      value: row.name,
      label: row.name,
      color: row.color,
      ...(row.choice.fillPattern ? { fillPattern: row.choice.fillPattern } : {}),
      taken: taken.has(`${field.id}\n${key(row.name)}`),
    })),
  }))
}

/** The value a zone starts on: the field's first choice not on the page, else a new numbered name. */
export function firstZoneValue(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  pageId: string,
): string {
  const free = (zoneFieldOf(document, fieldId)?.choices ?? []).find(
    (choice) => !zoneNameTaken(document, fieldId, pageId, choice.name),
  )
  return free?.name.trim() ?? nextZoneName(document, fieldId, pageId)
}

/**
 * The value offered after a zone took `name` on the page: the field's next choice not on the page,
 * going round, when `name` was a choice in `before`; else (a new name, or no choice left) the name
 * one up. `after` is `before` with the new zone.
 */
export function nextZoneValue(
  before: Pick<PdfDocument, 'records'>,
  after: Pick<PdfDocument, 'records'>,
  fieldId: string,
  pageId: string,
  name: string,
): string {
  const names = (zoneFieldOf(before, fieldId)?.choices ?? []).map((choice) => choice.name.trim())
  const at = names.findIndex((value) => key(value) === key(name))
  const free =
    at < 0
      ? undefined
      : [...names.slice(at + 1), ...names.slice(0, at)].find(
          (value) => !zoneNameTaken(after, fieldId, pageId, value),
        )
  return free ?? nextZoneName(after, fieldId, pageId, name)
}

// ── Colors ───────────────────────────────────────────────────────────────────────────────────

/**
 * The first choice value of a zone in the document's field order, as `[fieldId, name]`; null for a
 * zone that gives no choice.
 */
export function firstZoneChoice(
  document: Pick<PdfDocument, 'records'>,
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
): [string, string] | null {
  const values = zone.zoneFields ?? {}
  const order = fieldRanks(document)
  const ids = Object.keys(values)
  const rank = (id: string) => order.get(id) ?? order.size + ids.indexOf(id)
  for (const id of [...ids].sort((a, b) => rank(a) - rank(b))) {
    const value = values[id]
    if (typeof value === 'string' && value.trim()) return [id, value.trim()]
  }
  return null
}

/**
 * The color a zone draws in: its own (an override), else the swatch of its first choice value in
 * field order (`fieldChoiceColor`), else the first zone color (a zone of numbers only).
 */
export function zoneDrawColor(
  document: Pick<PdfDocument, 'records'>,
  zone: Pick<PdfZoneMarkup, 'style' | 'zoneFields'>,
): string {
  const own = zoneOwnColor(zone)
  if (own) return own
  const first = firstZoneChoice(document, zone)
  return first ? fieldChoiceColor(document, first[0], first[1]) : ZONE_COLORS[0]
}

/**
 * The swatch a zone of choice `name` of field `fieldId` shows: the choice's (its own color or the
 * field's palette), else, for a name the field does not have yet, the first `ZONE_COLORS` entry no
 * choice of the field uses, else the next in turn. A new choice made by a zone saves it. Computed
 * afresh (safe on a command's candidate).
 */
export function nextZoneColor(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  name?: string,
): string {
  const rows = fieldChoiceRows(zoneFieldOf(document, fieldId))
  const known = name ? rows.find((row) => key(row.name) === key(name)) : undefined
  if (known) return known.color
  const used = new Set(rows.map((row) => row.color.toLowerCase()))
  return (
    ZONE_COLORS.find((color) => !used.has(color)) ?? ZONE_COLORS[rows.length % ZONE_COLORS.length]
  )
}

/**
 * Gives each zone among `ids` (copies just added to `document`: Copy, Array, paste), for each of its
 * choice fields where its value is taken on its page, the next free name ("Bay 1" → "Bay 2"), made a
 * choice of the field when it is new; a subject that was its label follows. A copy on another page
 * keeps its values (the same zone continuing there). Changes the document in place (a command's
 * candidate).
 */
export function renameCopiedZones(
  document: Pick<PdfDocument, 'records'>,
  ids: Iterable<string>,
): void {
  const wanted = new Set(ids)
  for (const zone of documentZones(document)) {
    if (!wanted.has(zone.id)) continue
    const label = zoneFieldsLabel(document, zone)
    let renamed = false
    for (const [fieldId, value] of Object.entries(zone.zoneFields ?? {})) {
      if (typeof value !== 'string') continue
      if (!zoneNameTaken(document, fieldId, zone.pageId, value, zone.id)) continue
      const others = {
        records: {
          ...document.records,
          markups: document.records.markups.filter((markup) => markup.id !== zone.id),
        },
      }
      let next = nextZoneName(others, fieldId, zone.pageId, value)
      if (zoneFieldOf(document, fieldId)?.kind === 'choice')
        next = addZoneChoice(document, fieldId, next, nextZoneColor(document, fieldId, next))
      zone.zoneFields = { ...zone.zoneFields, [fieldId]: next }
      renamed = true
    }
    if (renamed && (zone.subject === label || !zone.subject.trim()))
      zone.subject = zoneFieldsLabel(document, zone)
  }
}
