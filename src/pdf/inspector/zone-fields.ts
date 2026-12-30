/**
 * The fields of selected zones (zones set fields since takeoff-fields.md F12, schema 75), read by
 * the Inspector's Zone section and the selection bar, and their writes (one undo step each over
 * every selected zone):
 *
 * - **Choice rows**, one per choice field a zone's picker lists (`zoneValueSets`, U3: every field
 *   that applies to objects but those the drawing reads, F8), each with the zones' choice (at most
 *   one per field; a pick under a field's heading sets that field, D1). Emitted as
 *   `categoryChipValue(fieldId, name)` under `ZONE_VALUE_FIELD`; the bar's chip is the same data
 *   (`zoneCategoryStatusField`, drawn by stream E).
 * - **Number rows**, one per number, length or yes/no field a zone can set (Repeat among them,
 *   F18), each under `zone.value:<field id>`; empty clears it.
 * - **Name**, the typed name of zones that give no choice (F12: their label).
 * - **Color** (the zone's own as an override of its first choice's swatch, D3), with the tint in
 *   the Inspector's Color popover, and **Pattern**, a style edit under the bar's pattern parts.
 *
 * Mixed where the zones differ. A taken choice, an overlap in the field, a zone's last field value
 * cleared or a locked zone refuses the write with its message.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { DisplayPreferences } from '../../units/display'
import { addFieldMutation } from '../commands/field-list'
import { markupCommandId, updateMarkupsMutation } from '../commands/markups'
import {
  FIRST_ZONE_FIELD_NAME,
  renameZoneMutation,
  setZoneColorMutation,
  setZoneFieldMutation,
  setZoneTintMutation,
} from '../commands/zones'
import type { PdfDocument } from '../model/document'
import {
  fieldReadOnlyMessage,
  isFieldFormula,
  type PdfField,
  type PdfFieldValue,
} from '../model/field'
import type { PdfMeasureFormat } from '../model/calibration'
import { documentFormat, fieldValue, fieldValueText } from '../takeoff/field-values'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import {
  isZoneMarkup,
  zoneChoiceOf,
  zoneChoiceValuesOf,
  zoneFieldIdsOf,
  zoneFieldValueOf,
  zoneGives,
  zoneOwnColor,
} from '../model/zone'
import { zoneLengthPreferences } from '../takeoff/zone-values'
import {
  documentFields,
  type ZoneValueSet,
  zoneDrawColor,
  zoneFieldOf,
  zoneFieldsLabel,
  zoneValueFields,
  zoneValueSets,
  zoneReadOnlyFields,
} from '../takeoff/zones'
import { type PdfCategoryValueStatusField, readCategoryChipValue } from '../tools/common'
import { opacityOfPercent, type PdfFieldState } from './markup-fields'
import {
  fillPatternBarPatch,
  fillPatternFieldState,
  type PdfFillPatternFieldState,
} from '../model/fill-pattern-edit'

/**
 * The field names of the zone fields (the Draw zone bar uses the same). A choice is emitted as
 * `categoryChipValue(fieldId, name)` under `ZONE_VALUE_FIELD`.
 */
export const ZONE_VALUE_FIELD = 'zone.category'
export const ZONE_COLOR_FIELD = 'zone.color'
/** The typed name of zones that give no choice (F12). */
export const ZONE_NAME_FIELD = 'zone.name'
/** The tint as a whole percentage (the Color popover of the Inspector and both bars). */
export const ZONE_TINT_FIELD = 'zone.tintPct'
/** A number, length or yes/no field's value: `zone.value:<field id>` (F12). */
export const zoneValueField = (fieldId: string) => `zone.value:${fieldId}`
const ZONE_VALUE_PREFIX = 'zone.value:'
/**
 * The field id of a choice emitted while no choice field exists yet (the picker's Create): the
 * value goes into a new choice field, made in the same undo step.
 */
export const ZONE_NEW_SET_ID = '__new-set__'

/** Why a zone's picker cannot give it a value (`ZoneValueChoice.taken`). */
export const ZONE_VALUE_TAKEN_TEXT = 'On this page'
/** Why a zone's choice cannot be cleared: it is the zone's last value. */
export const ZONE_LAST_VALUE_TEXT = 'A zone needs a value of at least one field'

/**
 * The bar's choices of zones (F12): every choice field a zone's picker lists as a row with the
 * zones' choice of it (`sets`, as `zoneValueSets` lists them), a choice taken on their pages marked.
 * `chosen` is their choice per field (Mixed: `on: 'some'`); `clearable` per field: no zone would be
 * left without a value.
 */
export function zoneCategoryStatusField(field: {
  sets: readonly ZoneValueSet[]
  /** The read-only fields a zone could otherwise hold, greyed with the reason (F23). */
  readOnly?: readonly PdfField[]
  chosen: Readonly<Record<string, { name: string; on?: 'all' | 'some' }>>
  clearable?: (fieldId: string) => boolean
  summary: string
  /** The swatch of a value that is no option yet. */
  color?: string
  disabled?: boolean
}): PdfCategoryValueStatusField {
  return {
    kind: 'category-value',
    field: ZONE_VALUE_FIELD,
    label: 'Fields',
    summary: field.summary,
    ...(field.color ? { color: field.color } : {}),
    ...(field.disabled ? { disabled: field.disabled } : {}),
    sets: [
      ...field.sets.map((set) => ({
        id: set.id,
        name: set.name,
        chosen: field.chosen[set.id] ? [field.chosen[set.id]] : [],
        clearable: field.clearable?.(set.id) ?? true,
        options: set.options.map(({ taken, fillPattern: _pattern, ...option }) =>
          taken ? { ...option, unavailable: ZONE_VALUE_TAKEN_TEXT } : option,
        ),
      })),
      // F23: greyed with the reason; nothing to pick.
      ...(field.readOnly ?? [])
        .filter((each) => each.kind === 'choice')
        .map((each) => ({
          id: each.id,
          name: each.name,
          chosen: [],
          clearable: false,
          options: [],
          readOnlyReason: fieldReadOnlyMessage(each.name),
        })),
    ],
  }
}

/** The bar's choices of zones read from their field states. */
export function zoneCategoryStatusFieldOf(
  states: PdfZoneFieldStates,
  disabled?: boolean,
): PdfCategoryValueStatusField {
  const chosen: Record<string, { name: string; on?: 'all' | 'some' }> = {}
  for (const row of states.categories) {
    if (row.carried === 'none') continue
    if (!row.state.mixed && row.state.value) chosen[row.set.id] = { name: row.state.value }
    // A formula that needs an object's measures gives the zone no value by itself (F24).
    else if (row.state.mixed || !row.formula)
      chosen[row.set.id] = { name: row.state.value ?? '', on: 'some' }
  }
  const named = Object.values(chosen).flatMap((value) => (value.on ? [] : [value.name]))
  return zoneCategoryStatusField({
    sets: states.categories.map((row) => ({ ...row.set, options: row.options })),
    chosen,
    clearable: (fieldId) =>
      states.categories.find((row) => row.set.id === fieldId)?.clearable ?? true,
    // A zone named only by a formula has no label of its own: its results read in its place.
    summary: states.label.mixed ? 'Mixed' : states.label.value || named.join(' · '),
    readOnly: states.readOnly,
    ...(disabled ? { disabled } : {}),
  })
}

/** A number, length or yes/no field with the selected zones' values (`undefined`: none). */
export interface PdfZoneValueState {
  /** The field's definition (Repeat's built-in one included). */
  definition: PdfField
  /** The bar and Inspector field name, `zoneValueField(id)`. */
  field: string
  state: PdfFieldState<PdfFieldValue | undefined>
  /** How many of them give a value of the field (the row's override dot). */
  carried: 'none' | 'some' | 'all'
  /** The value can be cleared: no zone would be left without a value. */
  clearable: boolean
}

/** One choice field as the zones' choice rows and chip read it (F12). */
export interface PdfZoneCategoryRow {
  /** The field's id and name. */
  set: { id: string; name: string }
  /** Their choice of the field as written ('' for none); Mixed where they differ. */
  state: PdfFieldState<string>
  /** The choices they can be given, each marked when taken on their pages. */
  options: ZoneValueSet['options']
  /** How many of them give a value of the field. */
  carried: 'none' | 'some' | 'all'
  /** The choice can be cleared: no zone would be left without a value. */
  clearable: boolean
  /** Some of them give it by a formula; `state` then reads the formula's result (F24). */
  formula?: boolean
}

export interface PdfZoneFieldStates {
  ids: string[]
  /** Every choice field a zone can set (U3) with their choice of it, in field order. */
  categories: PdfZoneCategoryRow[]
  /** Every number, length and yes/no field a zone can set, with their values, in field order. */
  values: PdfZoneValueState[]
  /** The fields they could hold but for being read-only, greyed with the reason (F23). */
  readOnly: PdfField[]
  /**
   * Their typed name (`subject`) when none of them gives a choice (F12: then it is their label);
   * absent when one does (their choices name them).
   */
  name?: PdfFieldState<string>
  /** Their label ("Podium · Pour 3"); Mixed where they differ. */
  label: PdfFieldState<string>
  /** The color they draw in: their own, else their first choice's swatch (D3). */
  color: PdfFieldState<string>
  /** How many of them have a color of their own (the Color row's override dot). */
  ownColor: 'none' | 'some' | 'all'
  /** Their tint, `style.fillOpacity`, 0 to 1: the outline and hatch stay as they are. */
  tint: PdfFieldState<number>
  /** The zones' hatch over their tint. */
  fillPattern: PdfFillPatternFieldState
  locked: boolean
  /** The length format of the values (the first zone's page scale's). */
  length: DisplayPreferences
  /** The project's units of an area or a volume. */
  format: PdfMeasureFormat
}

function stateOf<V>(values: readonly V[]): PdfFieldState<V> {
  const [first] = values
  return values.every((value) => value === first)
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

const key = (name: string) => name.trim().toLowerCase()

const carriedOf = (count: number, of: number): 'none' | 'some' | 'all' =>
  count === 0 ? 'none' : count === of ? 'all' : 'some'

/** Whether field `fieldId` can be cleared on every zone: none is left without a value. */
const clearableOn = (zones: readonly PdfZoneMarkup[], fieldId: string): boolean =>
  zones.every((zone) => !zoneGives(zone, fieldId) || zoneFieldIdsOf(zone).length > 1)

/**
 * What a zone's formula of `fieldId` works out to with the zone taken as the part (F6, F24), as text;
 * undefined when it has no result on the zone alone (it reads an object's measures).
 */
export function zoneFormulaResult(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  zone: PdfZoneMarkup,
  fieldId: string,
): string | undefined {
  const resolved = fieldValue(document, zone, fieldId, { zoneIds: [zone.id] })
  return resolved.zoneId === zone.id && resolved.value !== null && !resolved.error
    ? fieldValueText(document, fieldId, resolved.value)
    : undefined
}

/** The zone fields of the zones among `markups`, or null when there is none. */
export function zoneFieldStates(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
): PdfZoneFieldStates | null {
  const zones = markups.filter(isZoneMarkup)
  if (!zones.length) return null
  const ids = zones.map((zone) => zone.id)
  const own = zones.filter((zone) => zoneOwnColor(zone) !== null).length
  const sets = zoneValueSets(
    document,
    zones.map((zone) => zone.pageId),
    ids,
  )
  const categories = sets.map((set): PdfZoneCategoryRow => {
    // A choice by its name as the field writes it, so "l3" and "L3" are one value.
    const written = (zone: PdfZoneMarkup) => {
      const name = isFieldFormula(zoneFieldValueOf(zone, set.id))
        ? zoneFormulaResult(document, zone, set.id)
        : zoneChoiceOf(zone, set.id)
      if (name === undefined) return ''
      return set.options.find((option) => key(option.value) === key(name))?.value ?? name.trim()
    }
    return {
      set: { id: set.id, name: set.name },
      state: stateOf(zones.map(written)),
      options: set.options,
      carried: carriedOf(zones.filter((zone) => zoneGives(zone, set.id)).length, zones.length),
      clearable: clearableOn(zones, set.id),
      ...(zones.some((zone) => isFieldFormula(zoneFieldValueOf(zone, set.id)))
        ? { formula: true }
        : {}),
    }
  })
  const values = zoneValueFields(document).map(
    (definition): PdfZoneValueState => ({
      definition,
      field: zoneValueField(definition.id),
      // F24: a zone's formula has no one value to show here.
      state: stateOf(
        zones.map((zone) => {
          const held = zoneFieldValueOf(zone, definition.id)
          return isFieldFormula(held) ? undefined : held
        }),
      ),
      carried: carriedOf(
        zones.filter((zone) => zoneGives(zone, definition.id)).length,
        zones.length,
      ),
      clearable: clearableOn(zones, definition.id),
    }),
  )
  const unnamed = zones.every((zone) => !zoneChoiceValuesOf(zone).length)
  return {
    ids,
    categories,
    values,
    readOnly: zoneReadOnlyFields(document),
    ...(unnamed ? { name: stateOf(zones.map((zone) => zone.subject.trim())) } : {}),
    label: stateOf(zones.map((zone) => zoneFieldsLabel(document, zone))),
    color: stateOf(zones.map((zone) => zoneDrawColor(document, zone))),
    ownColor: carriedOf(own, zones.length),
    tint: stateOf(zones.map((zone) => zone.style.fillOpacity)),
    fillPattern: fillPatternFieldState(zones.map((zone) => zone.style.fillPattern))!,
    locked: zones.some((zone: PdfZoneMarkup) => zone.locked),
    length: zoneLengthPreferences(document, zones[0].pageId),
    format: documentFormat(document),
  }
}

/** A new choice field's name: "Zones", else "Zones 2" and so on, the first no field has. */
export function newZoneFieldName(document: Pick<PdfDocument, 'records'>): string {
  const taken = new Set(documentFields(document).map((field) => key(field.name)))
  let name = FIRST_ZONE_FIELD_NAME
  for (let n = 2; taken.has(key(name)); n++) name = `${FIRST_ZONE_FIELD_NAME} ${n}`
  return name
}

/**
 * The choice write over `ids`: the zones' choice of a field from a `categoryChipValue` (`''`
 * clears it, refused for a zone's last value); for `ZONE_NEW_SET_ID`, in a new choice field made in
 * the same undo step (F16: no Used by, so every family); null for another value.
 */
export function zoneCategoryWrite(
  ids: readonly string[],
  value: unknown,
): HistoryMutation<PdfDocument> | null {
  const chosen = readCategoryChipValue(value)
  if (!chosen) return null
  const name = chosen.name.trim()
  if (chosen.setId !== ZONE_NEW_SET_ID) return setZoneFieldMutation(ids, chosen.setId, name || null)
  if (!name) return null
  return (candidate, base) => {
    const fieldId = markupCommandId()
    addFieldMutation({
      id: fieldId,
      name: newZoneFieldName(candidate),
      kind: 'choice',
      choices: [],
      splitRows: true,
    })(candidate, base)
    setZoneFieldMutation(ids, fieldId, name)(candidate, base)
  }
}

/**
 * A number, length or yes/no row's typed value as the field holds it: null (clear) for blank, a
 * number from a number or its text (a comma decimal too), yes/no from a boolean or its words;
 * undefined when it cannot be one.
 */
export function zoneValueOfInput(
  definition: Pick<PdfField, 'kind'>,
  value: unknown,
): PdfFieldValue | null | undefined {
  if (value === null || value === undefined) return null
  const text = typeof value === 'string' ? value.trim() : null
  if (text === '') return null
  switch (definition.kind) {
    case 'number':
    case 'length': {
      const number = typeof value === 'number' ? value : Number((text ?? '').replace(',', '.'))
      return Number.isFinite(number) ? number : undefined
    }
    case 'boolean':
      if (typeof value === 'boolean') return value
      if (text !== null && ['yes', 'true', 'on'].includes(text.toLowerCase())) return true
      if (text !== null && ['no', 'false', 'off'].includes(text.toLowerCase())) return false
      return undefined
    case 'choice':
      return text ?? undefined
  }
}

const HEX = /^#[0-9a-f]{6}$/

/**
 * The write of a zone field over `ids`, or null when `field` is not one or the value is not valid.
 * A Color of `none` resets the zones to their first choice's swatch (D3). A number row's value is
 * read against its field in `document` (absent: as a number, or yes/no for a boolean).
 */
export function zoneFieldWrite(
  ids: readonly string[],
  field: string | null,
  value: unknown,
  document?: Pick<PdfDocument, 'records'>,
): HistoryMutation<PdfDocument> | null {
  if (!ids.length) return null
  if (field?.startsWith('style.fillPattern.')) {
    const fillPattern = fillPatternBarPatch(field, value)
    return fillPattern ? updateMarkupsMutation(ids, { style: { fillPattern } }) : null
  }
  switch (field) {
    case ZONE_VALUE_FIELD:
      return zoneCategoryWrite(ids, value)
    case ZONE_NAME_FIELD:
      return typeof value === 'string' && value.trim() ? renameZoneMutation(ids, value) : null
    case ZONE_COLOR_FIELD: {
      if (value === null || value === 'none') return setZoneColorMutation(ids, null)
      const color = String(value).toLowerCase()
      return HEX.test(color) ? setZoneColorMutation(ids, color) : null
    }
    case ZONE_TINT_FIELD: {
      const percent = Number(value)
      return Number.isFinite(percent) ? setZoneTintMutation(ids, opacityOfPercent(percent)) : null
    }
    default: {
      if (!field?.startsWith(ZONE_VALUE_PREFIX)) return null
      const fieldId = field.slice(ZONE_VALUE_PREFIX.length)
      const kind =
        (document && zoneFieldOf(document, fieldId)?.kind) ||
        (typeof value === 'boolean' ? 'boolean' : 'number')
      return zoneValueWrite(ids, { id: fieldId, kind }, value)
    }
  }
}

/**
 * The write of a number, length or yes/no field's row over `ids` (`zoneValueOfInput`; blank
 * clears it), or null when the value cannot be one of `definition`'s kind.
 */
export function zoneValueWrite(
  ids: readonly string[],
  definition: Pick<PdfField, 'id' | 'kind'>,
  value: unknown,
): HistoryMutation<PdfDocument> | null {
  if (!ids.length) return null
  const next = zoneValueOfInput(definition, value)
  return next === undefined ? null : setZoneFieldMutation(ids, definition.id, next)
}
