/**
 * Zones as commands (zones are markups since schema 16; zones set fields since takeoff-fields.md
 * F12, schema 75). Each is one atomic `PdfHistory` command (one undo step):
 *
 * - **Add** a zone markup that gives field values (Draw zone, the agent) on a page, on the Zones
 *   layer (seeded with the first zone). The first zone of a document without a choice field makes
 *   one ("Zones") in the same step (`addDrawnZoneMutation`).
 * - **Set fields** on zones (`setZoneFieldMutation`, `setZoneFieldsMutation`: the Inspector, the
 *   bar's chip, the Zones table): any project field a zone can hold (F8, U3), choice or number; null
 *   clears one, never a zone's last. A choice name the field lacks becomes a choice of it, with a
 *   swatch (F16: no Used by of its own).
 * - **Rename** (the typed name of a zone of no choice, or its one choice), **recolor**, **tint**.
 *   Moving, reshaping, copying and deleting a zone are the markup commands'.
 *
 * The rules among zones (no overlap among zones that give one choice field, or Repeat, on a page; a
 * choice value unique per field and page) are the document's validation (`zone-validation.ts`), so
 * every command that breaks one is refused whole with its message. Zones of another number field
 * may overlap: a part in several reads the smallest (`smallestZonesFirst`, `zone-split.ts`). The
 * field list itself is stream H's (`./field-list.ts`); the helpers at the end keep
 * zones right when a field or a choice is deleted or renamed there, or zones are pasted.
 */
import { OFFSET_FIELD_ID, PLACEMENT_FIELD_ID } from '../../project-records/fixed-fields'
import type { HistoryMutation } from '../../shell/history/document-history'
import { fixedFieldOf, type PdfSizeRecords } from '../model/condition-inputs'
import type { PdfDocument, PdfPage } from '../model/document'
import {
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  type PdfFillPattern,
  type PdfMarkup,
  type PdfZoneMarkup,
} from '../model/markup'
import {
  isFieldFormula,
  type PdfField,
  type PdfFieldPlaceValue,
  type PdfFieldPlaceValues,
} from '../model/field'
import { isMarkupColor } from '../model/markup-validation'
import type { PdfMeasureVertex } from '../model/measurement'
import { copyLoops } from '../model/region'
import {
  FIRST_ZONE_SET_NAME,
  isZoneMarkup,
  orderedZoneFields,
  ZONE_NEEDS_FIELD_MESSAGE,
  zoneChoiceOf,
  zoneFieldIdsOf,
  zoneFieldRefusal,
  zoneGives,
  zoneNameTakenMessage,
  zoneOwnColor,
} from '../model/zone'
import {
  addZoneChoice,
  documentFields,
  fieldChoiceColor,
  fieldChoiceNamed,
  nextZoneColor,
  zoneFieldOf,
  zoneFieldsLabel,
  zoneNameTaken,
} from '../takeoff/zones'
import { fieldFormulaRefusal } from '../takeoff/field-values'
import { addFieldMutation } from './field-list'
import { ensureZonesLayer } from './layers'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupCommandId,
  markupCommandTime,
  refuse,
  refuseLocked,
} from './markups'

export { zoneNameTakenMessage, ZONE_NEEDS_FIELD_MESSAGE }
export const ZONE_GONE_MESSAGE = 'The zone no longer exists.'
export const ZONE_FIELD_GONE_MESSAGE = 'The field no longer exists.'
export const ZONE_NAME_BLANK_MESSAGE = 'A zone needs a name.'
export const ZONE_PAGE_GONE_MESSAGE = 'The page is not in the document.'
export const ZONE_COLOR_MESSAGE = 'A zone needs a color.'
export const ZONE_TINT_MESSAGE = 'A zone’s tint is from 0 to 100 %.'
export const ZONE_WHICH_FIELD_MESSAGE = 'Say which field of the zone.'
/** @deprecated The schema 74 name of `ZONE_NEEDS_FIELD_MESSAGE`. */
export const ZONE_NEEDS_CATEGORY_MESSAGE = ZONE_NEEDS_FIELD_MESSAGE

const zoneOf = (candidate: PdfDocument, id: string): PdfZoneMarkup => {
  const markup = candidate.records.markups.find((item) => item.id === id)
  return markup && isZoneMarkup(markup) ? markup : refuse(ZONE_GONE_MESSAGE)
}
const zonesOf = (candidate: PdfDocument, ids: readonly string[]): PdfZoneMarkup[] => {
  if (!ids.length) refuse(ZONE_GONE_MESSAGE)
  return [...new Set(ids)].map((id) => zoneOf(candidate, id))
}
const pageOf = (candidate: PdfDocument, id: string): PdfPage =>
  findOrRefuse(candidate.pages, id, ZONE_PAGE_GONE_MESSAGE)
const fieldOfZone = (candidate: PdfDocument, fieldId: string): PdfField => {
  // TP1: they always exist, and join the list when first set; `zoneFieldRefusal` refuses Placement.
  if (fieldId === OFFSET_FIELD_ID) fixedFieldOf(candidate.records as PdfSizeRecords, 'offset')
  if (fieldId === PLACEMENT_FIELD_ID) fixedFieldOf(candidate.records as PdfSizeRecords, 'placement')
  return zoneFieldOf(candidate, fieldId) ?? refuse(ZONE_FIELD_GONE_MESSAGE)
}
const key = (name: string) => name.trim().toLowerCase()

/**
 * A zone's style for its own `color` (stroke and fill; the look draws the tint and the dashes;
 * `null`: none of its own, its value's swatch, D3), at the tint `fillOpacity`; absent: a new zone's
 * default.
 */
export const zoneStyleOf = (color: string | null, fillOpacity?: number) => ({
  ...defaultMarkupStyle('zone'),
  strokeColor: color,
  fillColor: color,
  ...(fillOpacity !== undefined ? { fillOpacity } : {}),
})

/**
 * `value` checked as zones' value of `field` (F8, F12, F23, F24) and tidied (a choice trimmed, a
 * formula's text too); refuses a field a zone cannot set, a read-only one, a value not of its kind,
 * and a formula the field takes none of, that reads its own field or closes a cycle.
 */
function checkedZoneValue(
  candidate: PdfDocument,
  field: PdfField,
  value: PdfFieldPlaceValue,
  held?: PdfFieldPlaceValue,
): PdfFieldPlaceValue {
  const tidy = typeof value === 'string' ? value.trim() : value
  if (Array.isArray(tidy)) refuse(`A zone gives one value of ${field.name}.`)
  const refusal = zoneFieldRefusal(field, tidy)
  if (refusal) refuse(refusal)
  if (!isFieldFormula(tidy)) return tidy
  const text = tidy.text.trim()
  const unfit = fieldFormulaRefusal(candidate, field.id, text, undefined, {
    everywhere: true,
    ...(isFieldFormula(held) ? { saved: held.text } : {}),
  })
  if (unfit) refuse(unfit)
  return { kind: 'formula', text }
}

/**
 * `zone` with field values `values` (field order), its subject following its label when it was the
 * label or blank (a zone of no choice keeps its typed name). Changes the candidate in place.
 */
function withZoneFields(
  candidate: PdfDocument,
  zone: PdfZoneMarkup,
  values: PdfFieldPlaceValues,
): void {
  const label = zoneFieldsLabel(candidate, zone)
  zone.zoneFields = orderedZoneFields(documentFields(candidate), values)
  if (!zone.subject.trim() || zone.subject === label)
    zone.subject = zoneFieldsLabel(candidate, zone) || zone.subject
}

// ── Adding ───────────────────────────────────────────────────────────────────────────────────

export interface NewZoneInput {
  /**
   * The field values it gives (F12), by field id, at least one: any field a zone can hold, choice or
   * number, or a formula (F24). A choice name the field does not have yet becomes a choice of it.
   */
  zoneFields: Readonly<PdfFieldPlaceValues>
  /** Its typed name: its label when it gives no choice (F12); else its label is its choices. */
  name?: string
  pageId: string
  /** A filled region's closed loops (A5), page mm, first points not repeated. */
  loops: readonly (readonly PdfMeasureVertex[])[]
  /**
   * `#rrggbb`, chosen for it (Draw zone's Color): its first choice (field order), when new, takes it
   * as its swatch, else the zone keeps it as its own unless it is that choice's swatch. Absent: the
   * choice's swatch (a new choice's is `nextZoneColor`).
   */
  color?: string
  /** Its hatch over the tint; absent: none. */
  fillPattern?: PdfFillPattern
  /** Its tint, 0 to 1 (Draw zone's Color popover); absent: a new zone's default. */
  fillOpacity?: number
}

/**
 * Adds a zone markup on the Zones layer (seeded with the first zone), under the markups in the
 * draw order; refuses no field value, a field that is gone or that a zone cannot set (F8), a value
 * not of its field's kind, a choice taken on the page, a zone of no choice without a name, an
 * invalid color here, and an invalid region or an overlap through the document's validation.
 * `options.author` is the markup's author.
 */
export function addZoneMutation(
  input: NewZoneInput,
  options?: MarkupCommandOptions & { author?: string; onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const page = pageOf(candidate, input.pageId)
    const entries = Object.entries(input.zoneFields)
    if (!entries.length) refuse(ZONE_NEEDS_FIELD_MESSAGE)
    const chosen = input.color?.toLowerCase()
    if (chosen !== undefined && !isMarkupColor(chosen)) refuse(ZONE_COLOR_MESSAGE)
    const tint = input.fillOpacity
    if (tint !== undefined && !(tint >= 0 && tint <= 1)) refuse(ZONE_TINT_MESSAGE)
    const values: PdfFieldPlaceValues = {}
    for (const [fieldId, value] of entries) {
      const field = fieldOfZone(candidate, fieldId)
      const tidy = checkedZoneValue(candidate, field, value)
      if (typeof tidy === 'string' && zoneNameTaken(candidate, fieldId, page.id, tidy))
        refuse(zoneNameTakenMessage(tidy))
      values[fieldId] = tidy
    }
    const ordered = orderedZoneFields(documentFields(candidate), values)
    // The choices the fields do not have yet; the first (whose swatch the zone draws) takes `chosen`.
    let color: string | null = chosen ?? null
    let first = true
    for (const [fieldId, value] of Object.entries(ordered)) {
      if (typeof value !== 'string') continue
      const own = zoneColorForChoice(candidate, fieldId, value, first ? chosen : undefined)
      ordered[fieldId] = own.name
      if (first) color = own.color
      first = false
    }
    const name = input.name?.trim() ?? ''
    if (first && !name) refuse(ZONE_NAME_BLANK_MESSAGE)
    const id = markupCommandId(options)
    const now = markupCommandTime(options)
    const zone = {
      id,
      pageId: page.id,
      kind: 'zone',
      geometry: { loops: copyLoops(input.loops) },
      subject: name,
      author: options?.author?.trim() || 'Guest',
      statusId: DEFAULT_MARKUP_STATUS_ID,
      layerId: ensureZonesLayer(candidate),
      comments: [],
      createdAt: now,
      modifiedAt: now,
      locked: false,
      style: {
        ...zoneStyleOf(color, tint),
        ...(input.fillPattern ? { fillPattern: structuredClone(input.fillPattern) } : {}),
      },
      zoneFields: ordered,
    } as PdfZoneMarkup
    // A zone of choices is named by them (F12); one of numbers only keeps its typed name.
    zone.subject = zoneFieldsLabel(candidate, zone) || name
    // Under the page's markups, as zones always drew (A8): first in the draw order.
    candidate.records.markups.unshift(zone as PdfMarkup)
    options?.onAdded?.(id)
  }
}

/**
 * The own color of a zone that takes choice `name` of field `fieldId` (D3), and the name as the
 * field writes it: a name the field does not have yet becomes a choice whose swatch is `chosen`
 * (else `nextZoneColor`), and the zone has none of its own; else `chosen` unless it is the choice's
 * swatch. Adds the choice to `candidate`.
 */
function zoneColorForChoice(
  candidate: PdfDocument,
  fieldId: string,
  name: string,
  chosen: string | undefined,
): { name: string; color: string | null } {
  const known = fieldChoiceNamed(candidate, fieldId, name)
  if (!known) {
    const swatch = chosen ?? nextZoneColor(candidate, fieldId, name)
    return { name: addZoneChoice(candidate, fieldId, name, swatch), color: null }
  }
  const swatch = fieldChoiceColor(candidate, fieldId, known.name).toLowerCase()
  return { name: known.name, color: chosen && chosen !== swatch ? chosen : null }
}

/** The name of the choice field the first zone of a document without one makes (Draw zone). */
export const FIRST_ZONE_FIELD_NAME = FIRST_ZONE_SET_NAME

/**
 * Draw zone's add (the app's handling of its request): `input` as `addZoneMutation`'s; with no field
 * value and `newFieldName` given, the document's first choice field is made first, named
 * `newFieldName`, with `input.name` its first choice (one undo step). F16: a field made from a
 * picker is used by the selection's families, and a zone has none, so it reaches every family; it
 * splits rows (F21, on for a field zones set).
 */
export function addDrawnZoneMutation(
  input: NewZoneInput & { newFieldName?: string },
  options?: MarkupCommandOptions & { author?: string; onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const { newFieldName, ...zone } = input
    let zoneFields = zone.zoneFields
    const name = zone.name?.trim() ?? ''
    if (!Object.keys(zoneFields).length && newFieldName?.trim() && name) {
      const fieldId = markupCommandId(options)
      addFieldMutation({
        id: fieldId,
        name: newFieldName.trim(),
        kind: 'choice',
        choices: [],
        splitRows: true,
      })(candidate, base)
      zoneFields = { [fieldId]: name }
    }
    addZoneMutation({ ...zone, zoneFields }, options)(candidate, base)
  }
}

// ── Setting fields ───────────────────────────────────────────────────────────────────────────

/**
 * Sets fields on zones `ids` (`values` by field id; null clears one), their other values kept, in
 * one undo step (the Inspector's rows, the bar's chip, the Zones table, Draw zone's values).
 * Refuses a locked zone, a field that is gone or a zone cannot set (F8: the drawing reads it; U3:
 * edges only), a value not of its kind, and a zone left with no value (F12, at least one). A choice
 * the field has is written as the field writes it ("l3" picks "L3"); one it lacks becomes a choice,
 * its swatch the first zone's look when it replaces that zone's value (so the zone keeps its look),
 * else the next zone color; the zones' own colors stay. A choice another zone of the field has on
 * the same page, and an overlap with a zone of the same choice field (or of Repeat), are refused
 * whole by the document's validation with their messages.
 */
export function setZoneFieldsMutation(
  ids: readonly string[],
  values: Readonly<Record<string, PdfFieldPlaceValue | null>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const zones = zonesOf(candidate, ids)
    refuseLocked(zones)
    const now = markupCommandTime(options)
    const tidy: Record<string, PdfFieldPlaceValue | null> = {}
    for (const [fieldId, value] of Object.entries(values)) {
      // Clearing needs no field: a value of a field that is gone can be taken off too.
      if (value === null || (typeof value === 'string' && !value.trim())) {
        tidy[fieldId] = null
        continue
      }
      const field = fieldOfZone(candidate, fieldId)
      // One zone's formula re-given as it stands: the unit rule refuses only what is newly typed.
      const held = zones.length === 1 ? zones[0].zoneFields?.[fieldId] : undefined
      const checked = checkedZoneValue(candidate, field, value, held)
      if (typeof checked === 'string') {
        const known = fieldChoiceNamed(candidate, fieldId, checked)
        if (known) tidy[fieldId] = known.name
        else {
          // The choice it replaces keeps the zone's look; one added beside others takes the next.
          const [first] = zones
          const replaced = zoneChoiceOf(first, fieldId)
          const color =
            zoneOwnColor(first) ??
            (replaced !== undefined && fieldChoiceNamed(candidate, fieldId, replaced)
              ? fieldChoiceColor(candidate, fieldId, replaced)
              : undefined) ??
            nextZoneColor(candidate, fieldId, checked)
          tidy[fieldId] = addZoneChoice(candidate, fieldId, checked, color)
        }
      } else tidy[fieldId] = checked
    }
    for (const zone of zones) {
      const next: PdfFieldPlaceValues = { ...(zone.zoneFields ?? {}) }
      for (const [fieldId, value] of Object.entries(tidy)) {
        if (value === null) delete next[fieldId]
        else next[fieldId] = value
      }
      if (!Object.keys(next).length) refuse(ZONE_NEEDS_FIELD_MESSAGE)
      if (JSON.stringify(next) === JSON.stringify(zone.zoneFields ?? {})) continue
      withZoneFields(candidate, zone, next)
      zone.modifiedAt = now
    }
  }
}

/**
 * takeoff-fields.md F12: sets field `fieldId` on zones `ids` to `value`, or with null clears it
 * (never the zone's last field). Refuses a field the drawing reads (F8), a field that does not
 * apply to objects, and a choice (or Repeat) value that would overlap a zone giving the same field
 * on the page, or a choice another zone of the field has there. One undo step (`setZoneFieldsMutation`).
 */
export function setZoneFieldMutation(
  ids: readonly string[],
  fieldId: string,
  value: PdfFieldPlaceValue | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return setZoneFieldsMutation(ids, { [fieldId]: value }, options)
}

/**
 * @deprecated The schema 74 write of a zone's category (`setId` now a choice field's id): use
 * `setZoneFieldMutation`.
 */
export const setZoneValueMutation = (
  ids: readonly string[],
  fieldId: string,
  name: string | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> => setZoneFieldMutation(ids, fieldId, name, options)

/**
 * Renames zones (the Zones table's Name, the agent's rename): with `fieldId`, their choice of that
 * field (as `setZoneFieldMutation` gives it: a new name becomes a choice); without, a zone's one
 * choice, or for a zone of no choice its typed name (F12). A zone of several choices refuses
 * without `fieldId`. Refuses a blank or taken name and a locked zone.
 */
export function renameZoneMutation(
  ids: string | readonly string[],
  name: string,
  options?: MarkupCommandOptions,
  fieldId?: string,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const zones = zonesOf(candidate, typeof ids === 'string' ? [ids] : ids)
    refuseLocked(zones)
    const trimmed = name.trim()
    if (!trimmed) refuse(ZONE_NAME_BLANK_MESSAGE)
    const now = markupCommandTime(options)
    const byField = new Map<string, string[]>()
    for (const zone of zones) {
      const choices = zoneFieldIdsOf(zone).filter((id) => zoneChoiceOf(zone, id) !== undefined)
      const own = fieldId ?? (choices.length > 1 ? refuse(ZONE_WHICH_FIELD_MESSAGE) : choices[0])
      if (own === undefined) {
        // A zone of no choice: its typed name is its label.
        if (zone.subject !== trimmed) {
          zone.subject = trimmed
          zone.modifiedAt = now
        }
        continue
      }
      // Only a choice names a zone; a number field is set in its own row.
      if (zoneFieldOf(candidate, own)?.kind !== 'choice') refuse(ZONE_WHICH_FIELD_MESSAGE)
      if (zoneNameTaken(candidate, own, zone.pageId, trimmed, zone.id))
        refuse(zoneNameTakenMessage(trimmed))
      byField.set(own, [...(byField.get(own) ?? []), zone.id])
    }
    for (const [own, zoneIds] of byField)
      setZoneFieldMutation(zoneIds, own, trimmed, options)(candidate, base)
  }
}

// ── Look ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Gives zones a color of their own (stroke and fill), or with `null` none (Reset: their first
 * choice's swatch again, D3); the tint and the pattern stay. Refuses a locked zone or a color that
 * is not one.
 */
export function setZoneColorMutation(
  ids: readonly string[],
  color: string | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const next = color === null ? null : color.toLowerCase()
    if (next !== null && !isMarkupColor(next)) refuse(ZONE_COLOR_MESSAGE)
    const zones = zonesOf(candidate, ids)
    refuseLocked(zones)
    const now = markupCommandTime(options)
    for (const zone of zones) {
      if (zone.style.strokeColor === next && zone.style.fillColor === next) continue
      zone.style = { ...zone.style, strokeColor: next, fillColor: next }
      zone.modifiedAt = now
    }
  }
}

/**
 * Sets the tint of zones, `style.fillOpacity`, 0 to 1 (each zone Color popover; one undo step).
 * This is the one write of a zone's opacity: the Opacity fields leave zones alone, and its outline
 * and pattern stay at `ZONE_LOOK.lineOpacity`.
 */
export function setZoneTintMutation(
  ids: readonly string[],
  fillOpacity: number,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!Number.isFinite(fillOpacity) || fillOpacity < 0 || fillOpacity > 1)
      refuse(ZONE_TINT_MESSAGE)
    const zones = zonesOf(candidate, ids)
    refuseLocked(zones)
    const now = markupCommandTime(options)
    for (const zone of zones) {
      if (zone.style.fillOpacity === fillOpacity) continue
      zone.style = { ...zone.style, fillOpacity }
      zone.modifiedAt = now
    }
  }
}

// ── Kept right by the field list's commands ──────────────────────────────────────────────────

/**
 * `zone` without its value of `fieldId` (a field or a choice deleted while the zone keeps its
 * others). Changes the candidate in place.
 */
export function withoutZoneField(
  candidate: PdfDocument,
  zone: PdfZoneMarkup,
  fieldId: string,
): void {
  const { [fieldId]: _gone, ...rest } = zone.zoneFields ?? {}
  withZoneFields(candidate, zone, rest)
}

/**
 * Rewrites every zone's value of field `fieldId` through `map` in one pass (undefined: the value
 * goes), their subjects following their labels: a zone that keeps another value loses it, a zone it
 * was the last of is deleted (F12: at least one; Undo brings it back). Each value is mapped once, so
 * swapped choice names do not rename twice. The one zone write of the field list's edits (stream
 * H's `editFieldMutation`, `deleteFieldMutation`). Changes the candidate in place; answers the ids
 * of the zones deleted.
 */
export function mapZoneFieldValues(
  candidate: PdfDocument,
  fieldId: string,
  map: (value: PdfFieldPlaceValue) => PdfFieldPlaceValue | undefined,
): string[] {
  const gone = new Set<string>()
  for (const markup of candidate.records.markups) {
    if (!isZoneMarkup(markup) || !zoneGives(markup, fieldId)) continue
    const held = markup.zoneFields[fieldId]
    const next = map(held)
    if (next === undefined) {
      if (zoneFieldIdsOf(markup).length === 1) gone.add(markup.id)
      else withoutZoneField(candidate, markup, fieldId)
    } else if (JSON.stringify(next) !== JSON.stringify(held))
      withZoneFields(candidate, markup, { ...markup.zoneFields, [fieldId]: next })
  }
  if (gone.size)
    candidate.records.markups = candidate.records.markups.filter((markup) => !gone.has(markup.id))
  return [...gone]
}

/**
 * Takes field `fieldId` off every zone that gives it (only those giving choice `choice`, when
 * given): a zone that keeps another value loses it, a zone it was the last of is deleted (as
 * deleting a set did, F12: at least one). For stream H's `deleteFieldMutation` and a deleted
 * choice. Changes the candidate in place; answers the ids of the zones deleted.
 */
export function removeZoneFieldValues(
  candidate: PdfDocument,
  fieldId: string,
  choice?: string,
): string[] {
  return mapZoneFieldValues(candidate, fieldId, (value) =>
    choice === undefined || (typeof value === 'string' && key(value) === key(choice))
      ? undefined
      : value,
  )
}

/**
 * Renames choice `from` of field `fieldId` to `to` on every zone that gives it, their subjects
 * following their labels (for stream H's rename of a choice). Changes the candidate in place.
 */
export function renameZoneChoiceValues(
  candidate: PdfDocument,
  fieldId: string,
  from: string,
  to: string,
): void {
  const name = to.trim()
  mapZoneFieldValues(candidate, fieldId, (value) =>
    typeof value === 'string' && key(value) === key(from) ? name : value,
  )
}

// ── Pasted zones ─────────────────────────────────────────────────────────────────────────────

/**
 * The fields of pasted zone markups (the page clipboard, the markup clipboard), already added to
 * `candidate`: each value's field becomes the target's field of that id when it has the same name
 * (a paste into the document copied from), else the target's field linked to the same book field
 * (WB44), else the target's field of the same name and kind, else a copy of the copied field added
 * at the end of the list (a new id when its own is taken). A choice the target field lacks becomes
 * one of it with the copied swatch; a value the target field cannot hold is dropped. `fields` are
 * the copied document's fields.
 */
export function adoptPastedZoneFields(
  candidate: PdfDocument,
  pastedIds: ReadonlySet<string>,
  fields: readonly PdfField[],
  newId: () => string,
): void {
  const zones = candidate.records.markups.filter(
    (markup): markup is PdfZoneMarkup => isZoneMarkup(markup) && pastedIds.has(markup.id),
  )
  if (!zones.length) return
  const copied = new Map(fields.map((field) => [field.id, field]))
  const chosen = new Map<string, string | null>()
  const fieldFor = (fieldId: string): string | null => {
    const known = chosen.get(fieldId)
    if (known !== undefined) return known
    const source = copied.get(fieldId)
    const list = (candidate.records.fields ??= [])
    let id: string | null
    if (zoneFieldOf(candidate, fieldId) && !source) id = fieldId
    else if (!source) id = null
    else {
      const same = list.find(
        (field) => field.id === fieldId && key(field.name) === key(source.name),
      )
      const link = source.templateLink
      const linked =
        link &&
        list.find(
          (field) =>
            field.templateLink?.bookId === link.bookId &&
            field.templateLink.templateId === link.templateId,
        )
      const byName = list.find(
        (field) => key(field.name) === key(source.name) && field.kind === source.kind,
      )
      id = (same ?? linked ?? byName)?.id ?? null
      if (!id) {
        // Added in place, as the old sets were: this helper runs inside the paste's command.
        id = list.some((field) => field.id === fieldId) ? newId() : fieldId
        const order = list.reduce((most, field) => Math.max(most, field.order + 1), 0)
        list.push({ ...structuredClone(source), id, order })
      }
    }
    chosen.set(fieldId, id)
    return id
  }
  for (const zone of zones) {
    const values: PdfFieldPlaceValues = {}
    for (const [fieldId, value] of Object.entries(zone.zoneFields ?? {})) {
      const target = fieldFor(fieldId)
      const field = target === null ? undefined : zoneFieldOf(candidate, target)
      if (!field || target === null || zoneFieldRefusal(field, value) !== null) continue
      if (typeof value === 'string') {
        const swatch = copied
          .get(fieldId)
          ?.choices?.find((choice) => key(choice.name) === key(value))
        values[target] = addZoneChoice(candidate, target, value, swatch?.color)
      } else values[target] = value
    }
    zone.zoneFields = orderedZoneFields(documentFields(candidate), values)
  }
  // A pasted zone keeps its layer only when the target has it; else the Zones layer.
  for (const zone of zones)
    if (!candidate.layers.some((layer) => layer.id === zone.layerId))
      zone.layerId = ensureZonesLayer(candidate)
}
