/**
 * The bar's fields (mockup `takeoff-fields.html`, the bar): the one **Fields** chip over every
 * choice and yes/no field that applies, and a **number row** per number or length field the
 * condition marks for the bar. Pure builders shared by the measure tools (`measure-tool-common.ts`,
 * the run's sticky values) and the selection bar (`field-bar.ts`, values by hand on objects, a
 * count's items or an object's edges).
 *
 * Each builder takes the field's value on every "unit" the bar edits (an object, an item, an edge),
 * as the resolver gives it (`fieldValue`, stream A) and whether the unit holds it at the level the
 * bar edits (the dot), and merges them: one value, or Mixed.
 */
import { isFieldNames } from '../model/field'
import type { FieldChainViewProps } from '../../ui/field-value-chain'
import type { PdfFieldChainActions } from '../inspector/field-rows'
import type { PdfDocument } from '../model/document'
import {
  fieldReadOnlyMessage,
  isMeasureFieldId,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldContext,
  type PdfFieldMixedMark,
  type PdfFieldOrigin,
  type PdfFieldResolved,
  type PdfFieldValue,
  REPEAT_FIELD_ID,
} from '../model/field'
import { ZONE_COLORS } from '../model/zone'
import { fieldAllowsNegative } from '../../project-records/fixed-fields'
import { barFieldIdsOf } from '../takeoff/field-defaults'
import { choicesInContext } from '../takeoff/field-list'
import { fieldBarMeasured, fieldOwnShownUnit } from '../takeoff/field-units'
import { documentFormat, fieldOriginText, fieldValueText } from '../takeoff/field-values'
import type {
  PdfFieldChipRow,
  PdfFieldNumberStatusField,
  PdfFieldOwnState,
  PdfFieldsStatusField,
} from '../tools/common'
import type { DisplayPreferences } from '../../units/display'

/*
 * The source marks on the bar's fields. Declared here, with the builders that fill them, rather
 * than in `../tools/common`, which this delivery does not own; both are optional so the bars of the
 * measure tools, which have no chain, keep their dot.
 */
declare module '../tools/common' {
  interface PdfFieldChipRow {
    /** F23: the value comes from its defaults, so the chip does not change it. */
    readOnly?: boolean
    /** The mark of this field's value. */
    source?: PdfFieldMixedMark
    /** The value's chain the mark opens (F27); absent: only a mark, while a measure tool runs. */
    chain?: (actions: PdfFieldChainActions) => FieldChainViewProps
  }
  interface PdfFieldsStatusField {
    /** The chip's one mark while nothing is held here: a place, else a formula (F32). */
    source?: PdfFieldMixedMark
  }
  interface PdfFieldNumberStatusField {
    /** The mark in the dot's place; absent: the dot, as while a measure tool runs. */
    source?: PdfFieldMixedMark
    /** The value's chain the mark opens (F27). */
    chain?: (actions: PdfFieldChainActions) => FieldChainViewProps
  }
}

/** What the chip reads while no value is in force, and its accessible name. */
export const FIELDS_CHIP_LABEL = 'Fields'

/** What a field that differs between the items reads. */
export const FIELD_MIXED = 'Mixed'

/** The choices of a yes/no field in the chip. */
export const FIELD_YES = 'Yes'
export const FIELD_NO = 'No'

/** The swatch of a yes/no value. */
const PLAIN_SWATCH = '#888888'

/** A field of the Fields chip: a choice or a yes/no field (F19). */
export const isChipField = (field: Pick<PdfField, 'kind'>): boolean =>
  field.kind === 'choice' || field.kind === 'boolean'

/** A field of a number row: a number or a length (F19). Measures are read only (F3). */
export const isNumberRowField = (field: Pick<PdfField, 'id' | 'kind'>): boolean =>
  (field.kind === 'number' || field.kind === 'length') && !isMeasureFieldId(field.id)

/** One thing the bar edits (an object, a count's item, an edge) and its value of a field. */
export interface PdfFieldUnitValue {
  resolved: PdfFieldResolved
  /** The unit holds the value at the level the bar edits (by hand, the item's, the edge's, sticky). */
  own: boolean
}

/** A value as the names the chip shows: a choice's name, Yes or No, several names; none for null. */
export function chipNames(value: PdfFieldValue | null | undefined): string[] {
  if (value === null || value === undefined) return []
  if (isFieldNames(value)) return [...value]
  if (Array.isArray(value)) return []
  if (typeof value === 'boolean') return [value ? FIELD_YES : FIELD_NO]
  return [String(value)]
}

/** The value a name picked in the chip writes for `field` (yes/no as a boolean). */
export const chipNameValue = (field: Pick<PdfField, 'kind'>, name: string): PdfFieldValue =>
  field.kind === 'boolean' ? name === FIELD_YES : name

/** The swatch of a choice: its own color, else the field's palette in turn (`PdfFieldChoice.color`). */
export function choiceSwatch(field: Pick<PdfField, 'choices'>, choice: PdfFieldChoice): string {
  if (choice.color) return choice.color
  const at = Math.max(
    0,
    (field.choices ?? []).findIndex((each) => each.id === choice.id),
  )
  return ZONE_COLORS[at % ZONE_COLORS.length] ?? PLAIN_SWATCH
}

/** The values a field offers in `context` (U2: a choice's Used by), Yes and No for a yes/no field. */
export function fieldChipOptions(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  context: PdfFieldContext,
): PdfFieldChipRow['options'] {
  if (field.kind === 'boolean')
    return [FIELD_YES, FIELD_NO].map((name) => ({ value: name, label: name, color: PLAIN_SWATCH }))
  return choicesInContext(document, field, context).map((choice) => ({
    value: choice.name,
    label: choice.name,
    color: choiceSwatch(field, choice),
  }))
}

/** How many units hold their own value: none, some or all. */
export function ownStateOf(units: readonly Pick<PdfFieldUnitValue, 'own'>[]): PdfFieldOwnState {
  const own = units.filter((unit) => unit.own).length
  return own === 0 ? 'none' : own === units.length ? 'all' : 'some'
}

/** How a level reads in "… says 3.20 m" (F5: "every value shows its origin and the value below it"). */
const LEVEL_NAMES: Readonly<Record<PdfFieldOrigin, string>> = {
  item: 'item',
  hand: 'object',
  zone: 'zone',
  view: 'view',
  condition: 'condition',
  family: 'family',
  default: 'field default',
  drawing: 'drawing',
}

/**
 * Where a value comes from and what Reset would show (F5), as the row's tooltip: "From zone Podium ·
 * condition says Tower"; the origin alone with nothing below.
 */
export function fieldOriginLine(
  document: Pick<PdfDocument, 'records'>,
  resolved: PdfFieldResolved,
): string {
  if (resolved.error) return resolved.error
  const origin = fieldOriginText(document, resolved)
  const below = resolved.below
  if (!below?.origin) return origin
  const text = fieldValueText(document, resolved.fieldId, below.value)
  return `${origin} · ${LEVEL_NAMES[below.origin]} says ${text}`
}

/** The origin a picker row shows beside a value in force ("by hand", "zone Podium", "condition"). */
export function shortOrigin(
  document: Pick<PdfDocument, 'records'>,
  resolved: PdfFieldResolved,
  own: boolean,
): string {
  if (own) return resolved.origin === 'item' ? 'this item' : 'by hand'
  const text = fieldOriginText(document, resolved).replace(/^From\s+/i, '')
  return text ? text[0]!.toLowerCase() + text.slice(1) : ''
}

/** One text when every unit agrees on it, else undefined. */
const agreed = (texts: readonly string[]): string | undefined =>
  texts.length && texts.every((text) => text === texts[0]) ? texts[0] : undefined

/**
 * One choice or yes/no field of the Fields chip over `units` (one per edited object, item or
 * edge): its values in force (a single-valued field that differs lists each value on some), the
 * origin of each when the units agree, and the dot while a unit holds the value at this level.
 */
export function fieldChipRow(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  context: PdfFieldContext,
  units: readonly PdfFieldUnitValue[],
): PdfFieldChipRow {
  const names = units.map((unit) => chipNames(unit.resolved.value))
  const all = [...new Set(names.flat())]
  const from = agreed(units.map((unit) => shortOrigin(document, unit.resolved, unit.own)))
  const chosen = all.map((name) => {
    const on = names.every((each) => each.includes(name)) ? ('all' as const) : ('some' as const)
    return { name, ...(on === 'some' ? { on } : {}), ...(on === 'all' && from ? { from } : {}) }
  })
  const origin = agreed(units.map((unit) => fieldOriginLine(document, unit.resolved)))
  return {
    id: field.id,
    name: field.name,
    ...(field.several ? { several: field.several } : {}),
    chosen,
    own: ownStateOf(units),
    ...(origin ? { origin } : {}),
    options: field.readOnly
      ? readOnlyChipOptions(fieldChipOptions(document, field, context), chosen)
      : fieldChipOptions(document, field, context),
    ...(field.readOnly ? { readOnly: true, source: 'lock' as const } : {}),
    ...(field.kind === 'boolean' || field.readOnly ? { fixed: true } : {}),
  }
}

/** F23: a read-only field offers only the values it holds, so the list shows them and changes none. */
export const readOnlyChipOptions = (
  options: PdfFieldChipRow['options'],
  chosen: PdfFieldChipRow['chosen'],
): PdfFieldChipRow['options'] => {
  const held = new Set(chosen.map((value) => value.name))
  return options.filter((option) => held.has(option.value))
}

/**
 * The Fields chip's one mark while nothing is held here (F32): a place, else a formula; held values
 * show the chip's dot. Null: only plain defaults, or read-only fields, which the rows mark.
 */
export function fieldsChipSource(rows: readonly PdfFieldChipRow[]): PdfFieldMixedMark {
  const marks = rows.map((row) => row.source)
  return marks.includes('place') ? 'place' : marks.includes('formula') ? 'formula' : null
}

/**
 * What the chip reads: each field's values in list order ("Podium · Pour 3 · L2, L3"), Mixed for a
 * single-valued field that differs; "Fields" with none.
 */
export function fieldsChipSummary(rows: readonly PdfFieldChipRow[]): string {
  const parts = rows.flatMap((row) => {
    if (!row.chosen.length) return []
    if (!row.several && row.chosen.some((value) => value.on === 'some')) return [FIELD_MIXED]
    return [row.chosen.map((value) => value.name).join(', ')]
  })
  return parts.length ? parts.join(' · ') : FIELDS_CHIP_LABEL
}

/** The Fields chip of `rows` (none: still there, its list says so and Edit fields… makes one). */
export function fieldsStatusField(
  field: string,
  rows: readonly PdfFieldChipRow[],
  options: { familyIds: readonly string[]; scope?: string; disabled?: boolean },
): PdfFieldsStatusField {
  return {
    kind: 'fields',
    field,
    label: FIELDS_CHIP_LABEL,
    summary: fieldsChipSummary(rows),
    // The dot is filled while some field is held by every unit, hollow while only by some.
    own: rows.some((row) => row.own === 'all')
      ? 'all'
      : rows.some((row) => row.own === 'some')
        ? 'some'
        : 'none',
    rows,
    familyIds: options.familyIds,
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  }
}

/**
 * A number or length row of the bar over `units`: the value when every unit agrees, else Mixed;
 * the dot while a unit holds it at this level; the origin and the value below as the tooltip.
 */
export function fieldNumberStatusField(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  units: readonly PdfFieldUnitValue[],
  options: {
    field: string
    preferences?: DisplayPreferences
    scope?: string
    disabled?: boolean
    disabledReason?: string
  },
): PdfFieldNumberStatusField {
  const values = units.map((unit) =>
    typeof unit.resolved.value === 'number' ? unit.resolved.value : null,
  )
  const same = values.every((value) => value === values[0])
  const origin = agreed(units.map((unit) => fieldOriginLine(document, unit.resolved)))
  const shown = fieldOwnShownUnit(field)
  const measured = fieldBarMeasured(shown, documentFormat(document))
  const length = shown?.kind === 'length'
  return {
    kind: 'field-number',
    field: options.field,
    fieldId: field.id,
    label: field.name,
    numberKind: length ? 'length' : 'number',
    value: same ? (values[0] ?? null) : null,
    ...(same ? {} : { mixed: true }),
    ...(length && options.preferences ? { preferences: options.preferences } : {}),
    ...(field.unit ? { unit: field.unit } : {}),
    ...(measured ? { measured } : {}),
    ...(field.id === REPEAT_FIELD_ID ? { repeat: true } : {}),
    ...(fieldAllowsNegative(field) ? { allowNegative: true } : {}),
    own: ownStateOf(units),
    ...(origin ? { origin } : same ? {} : { origin: 'Differs between the items' }),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.disabledReason
      ? { disabledReason: options.disabledReason }
      : field.readOnly
        ? { disabledReason: fieldReadOnlyMessage(field.name) }
        : {}),
    ...(field.readOnly ? { source: 'lock' as const } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  }
}

/**
 * Why `value` cannot be the value of number or length field `field` (null when it can): not a
 * number, a length of 0 or less (any length on Offset, TP5), a Repeat that is no whole number of 1 or more (F18).
 */
export function fieldNumberRefusal(
  field: Pick<PdfFieldNumberStatusField, 'label' | 'numberKind' | 'repeat' | 'allowNegative'>,
  value: number,
): string | null {
  if (!Number.isFinite(value)) return `Type a number for ${field.label}`
  if (field.repeat && (!Number.isInteger(value) || value < 1))
    return `${field.label} takes a whole number of 1 or more`
  if (field.numberKind === 'length' && value <= 0 && !field.allowNegative)
    return `${field.label} must be more than 0`
  return null
}

/**
 * The fields condition `typeId` marks for the bar (F19, as its number and length Inputs showed
 * there): its "Show in the bar" list, else its family's, else the number and length fields it or a
 * family above gives a constant default (`barFieldIdsOf`).
 */
export function conditionBarFieldIds(
  document: Pick<PdfDocument, 'records'>,
  typeId: string | undefined,
): string[] {
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  if (!type) return []
  return barFieldIdsOf(document.records.takeoffFolders, type, type.folderId)
}
