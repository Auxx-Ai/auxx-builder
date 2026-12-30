/**
 * Labels resolved for a markup: a label's text (`label-text.ts`) turned into the lines it draws,
 * every reference written from the markup, its type and the document, and the badge catalogue the
 * Label field offers per kind (LB12). Computed on every draw, never saved.
 *
 * Lengths, areas and volumes are written in the measurement's format (its scale's with the type's
 * and its own length format, LB13). Takeoff fields are badges like any other: `[field:<id>]` writes
 * the part's value by the one order (`fieldValue`), a zone's the value the zone gives
 * (`zoneFields`), and Repeat as ×N.
 */
import type { PdfField, PdfRowsVariable } from '../model/field'
import { rowsTotalFieldId, rowsTotalNamed, rowsTotalsOfField } from '../model/rows-field'
import {
  FIXED_INPUT_NAMES,
  fixedFieldOfName,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  thicknessAlias,
} from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import {
  isFieldFormula,
  isMeasureFieldId,
  MEASURE_FIELD_IDS,
  MEASURE_FIELD_NAMES,
  MEASURE_KEYS_OF_KIND,
  type PdfFieldValue,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
  varyingRangeFieldId,
} from '../model/field'
import { resolveMarkedLabelText } from '../../model/annotation-label'
import {
  LABEL_KEYS,
  type PdfLabelRef,
  parseLabelKey,
  PDF_LABELED_PLAIN_KINDS,
} from '../model/label-text'
import type { PdfMarkup, PdfMarkupKind, PdfZoneMarkup } from '../model/markup'
import { isMeasurementKind, PDF_DIMENSION_MEASUREMENT_KINDS } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { fieldResolvedText, fieldValue } from '../takeoff/field-values'
import { fieldOf, fieldsInContext } from '../takeoff/field-list'
import { repeatText } from '../takeoff/repeat'
import { zoneFieldsLabel } from '../takeoff/zones'
import { conditionQuantityDefs } from './condition-quantities'

/** A label as drawn: its lines with every reference written. */
export interface PdfResolvedLabel {
  /** The lines as shown, ends trimmed; none for an empty label (or one whose every line is empty). */
  lines: string[]
  /** The line holding the value (`[value]`); -1 without one. */
  valueLine: number
  /**
   * Where the references that write a length (`PdfLabelLength`) are written: a line of `lines` and
   * its characters from `start` to `end` (stacked fractions are looked for there only); absent
   * without one.
   */
  lengths?: PdfLabelSpan[]
  /**
   * How many of `lines` stand above a dimension's dimension line (LB11; `dimensionLinesAbove`);
   * every line for the other kinds, which stack them centred at the label's place.
   */
  above: number
}

/** Characters `start` to `end` of line `line` of a resolved label. */
export interface PdfLabelSpan {
  line: number
  start: number
  end: number
}

/** A reference's text that is a length in the markup's own format (its fraction may stack). */
export interface PdfLabelLength {
  length: string
}

/**
 * What a reference writes: its text (a length marked so), or null where it writes nothing (an
 * unknown source).
 */
export type PdfLabelRefResolver = (ref: PdfLabelRef) => string | PdfLabelLength | null

/** `text` resolved line by line; `dimension` splits the lines above and below (LB11). */
export function resolveLabel(
  text: string,
  resolveRef: PdfLabelRefResolver,
  dimension = false,
): PdfResolvedLabel {
  // The shared resolver, lengths marked to find them again.
  const resolved = resolveMarkedLabelText(text, (key) => {
    const written = resolveRef(parseLabelKey(key))
    if (written === null) return undefined
    return typeof written === 'string' ? written : { marked: written.length }
  })
  const { lines, valueLine, marked } = resolved
  if (!lines.length) return { lines, valueLine, above: 0 }
  return {
    lines,
    valueLine,
    ...(marked.length ? { lengths: marked } : {}),
    above: dimension ? resolved.above : lines.length,
  }
}

/** The lines of a resolved label as one text (`\n` between lines), as text layout takes it. */
export const labelLinesText = (lines: readonly string[]): string => lines.join('\n')

/** The lines as one line (`TYP · 12′-6″ · U.N.O.`): the Markups List's, Properties', `/Contents`. */
export const labelOneLine = (lines: readonly string[]): string => lines.join(' ')

// ── References every labelled markup knows ──────────────────────────────────────────────────

type LabelDocument = Pick<PdfDocument, 'records' | 'pages' | 'markupStatuses' | 'layers'>

/** A custom column's value on `markup` as text ('' for none; formula and rule columns: none yet). */
function columnText(document: LabelDocument, markup: PdfMarkup, columnId: string): string | null {
  const column = document.records.markupsList.customColumns.find((c) => c.id === columnId)
  if (!column) return null
  const value = markup.customValues?.[columnId]
  if (value === undefined) return ''
  if (typeof value === 'number')
    return column.decimals === undefined ? String(value) : value.toFixed(column.decimals)
  return value
}

const nameKey = (name: string) => name.trim().toLowerCase()

/**
 * The field a name reads (`[list:Name]`, a label written before takeoff fields): the project's field
 * so named, Repeat, or a measure (`Area`); undefined when none.
 */
export function fieldIdNamed(
  document: Pick<PdfDocument, 'records'>,
  name: string,
): string | undefined {
  const key = nameKey(name)
  const own = (document.records.fields ?? []).find((field) => nameKey(field.name) === key)
  if (own) return own.id
  // OP19: `[list:Field · Variable]`, a total; a label reads the object's whole. A filter has no id to
  // read it by, so it names nothing, and draws nothing rather than the unfiltered number.
  const total = rowsTotalNamed<PdfRowsVariable, PdfField>(document.records.fields, name)
  if (total && !('problem' in total))
    return total.filters.length ? undefined : rowsTotalFieldId(total.field.id, total.variableId)
  // A label saved with `[list:Depth]`, Thickness's old name (and the reverse) reads the fixed field.
  const fixed = thicknessAlias(name) && fixedFieldOfName(document.records.fields, name)
  if (fixed) return fixed.id
  // TP6: Placement and Offset always exist, listed or not; a book's copy stands for them.
  if (key === nameKey(FIXED_INPUT_NAMES.offset))
    return fixedFieldOfName(document.records.fields, name)?.id ?? OFFSET_FIELD_ID
  if (key === nameKey(FIXED_INPUT_NAMES.placement))
    return fixedFieldOfName(document.records.fields, name)?.id ?? PLACEMENT_FIELD_ID
  if (nameKey(REPEAT_FIELD.name) === key) return REPEAT_FIELD_ID
  const measure = (Object.keys(MEASURE_FIELD_NAMES) as (keyof typeof MEASURE_FIELD_NAMES)[]).find(
    (entry) => nameKey(MEASURE_FIELD_NAMES[entry]) === key,
  )
  if (measure) return MEASURE_FIELD_IDS[measure]
  // VF12: `[Depth min]`, a length field's name and an end.
  const range = /^(.+) (min|max)$/.exec(key)
  const base = range
    ? ((document.records.fields ?? []).find(
        (field) => field.kind === 'length' && nameKey(field.name) === range[1],
      ) ?? fixedFieldOfName(document.records.fields, range[1]))
    : undefined
  return base && range ? varyingRangeFieldId(base.id, range[2] as 'min' | 'max') : undefined
}

/**
 * The field a reference reads, or undefined for a reference that reads none: `[field:<id>]`; a
 * label written before takeoff fields, `[zone:<setId>]` and `[zone:<setId>:<propertyId>]` as the
 * field of that id, and `[list:Name]` by name.
 */
export function labelRefFieldId(
  document: Pick<PdfDocument, 'records'>,
  ref: PdfLabelRef,
): string | undefined {
  switch (ref.kind) {
    case 'field':
      return ref.fieldId
    case 'zone':
      // The upgrade (`fields-upgrade.ts`) rewrites these keys to `field:<fieldId>`; one it could not
      // place (a set or property that is gone) reads the id as is, and so names nothing.
      return ref.propertyId ?? ref.setId
    case 'list':
      return fieldIdNamed(document, ref.name)
    default:
      return undefined
  }
}

/**
 * What a field's badge writes on `markup`: a zone's the value it gives (`zoneFields`, '' for a
 * field it does not set); a takeoff object's its whole value by the one order ('' for "(No value)"
 * and for a field that does not reach its family, U5); Repeat as ×N ('' for 1); a length through
 * `writeLength` where given (the measurement's own format, so its fraction may stack). Null for a
 * field that is gone: the badge draws nothing.
 */
export function fieldRefText(
  document: LabelDocument,
  markup: PdfMarkup,
  fieldId: string,
  writeLength?: (mm: number) => string,
): string | PdfLabelLength | null {
  const field = fieldOf(document, fieldId)
  if (!field) return null
  let value: PdfFieldValue | null = null
  let formula: string | undefined
  if (markup.kind === 'zone') {
    // F24: a zone's formula has no one value: it runs per part of what lies in the zone.
    const held = markup.zoneFields?.[fieldId]
    value = isFieldFormula(held) ? null : (held ?? null)
  } else if (isTakeoffKind(markup.kind)) {
    const resolved = fieldValue(document, markup, fieldId)
    value = resolved.notUsed || resolved.error ? null : resolved.value
    formula = resolved.formula
  }
  if (value === null) return ''
  if (fieldId === REPEAT_FIELD_ID) return typeof value === 'number' ? repeatText(value) : ''
  if (field.kind === 'length' && typeof value === 'number' && writeLength)
    return { length: writeLength(value) }
  return fieldResolvedText(document, markup, fieldId, { value, formula })
}

/**
 * The references every labelled markup resolves the same way (LB12, Plain markups and All):
 * subject, author, status, layer, page label, custom columns, and takeoff fields (`fieldRefText`);
 * null for the others (the caller's).
 */
export function markupRefText(
  document: LabelDocument,
  markup: PdfMarkup,
  ref: PdfLabelRef,
): string | null {
  switch (ref.kind) {
    case 'subject':
      return markup.subject
    case 'author':
      return markup.author
    case 'status':
      return document.markupStatuses.find((s) => s.id === markup.statusId)?.name ?? ''
    case 'layer':
      return document.layers.find((layer) => layer.id === markup.layerId)?.name ?? ''
    case 'page':
      return document.pages.find((page) => page.id === markup.pageId)?.label ?? ''
    case 'column':
      return columnText(document, markup, ref.columnId)
    case 'field':
    case 'zone':
    case 'list': {
      const fieldId = labelRefFieldId(document, ref)
      const text = fieldId === undefined ? null : fieldRefText(document, markup, fieldId)
      return text !== null && typeof text === 'object' ? text.length : text
    }
    default:
      return null
  }
}

/** A zone's label (LB15): its own `labelText`, else its name (its values, "Podium · Pour 3"). */
export const zoneLabelTextOf = (zone: Pick<PdfZoneMarkup, 'labelText'>): string =>
  zone.labelText ?? `[${LABEL_KEYS.name}]`

/**
 * A zone's label resolved: its name (`[name]`: its choice values in field order, else its typed
 * name, `zoneFieldsLabel`) and the values it gives (`[field:…]`).
 */
export function resolveZoneLabel(document: LabelDocument, zone: PdfZoneMarkup): PdfResolvedLabel {
  return resolveLabel(zoneLabelTextOf(zone), (ref) =>
    ref.kind === 'name' ? zoneFieldsLabel(document, zone) : markupRefText(document, zone, ref),
  )
}

/**
 * A plain markup's label resolved (drawn from `LB-5`): its `labelText` (the value in force) with
 * Subject, Author, Status, Layer, columns and the page label; empty for other kinds.
 */
export function resolvePlainMarkupLabel(
  document: LabelDocument,
  markup: PdfMarkup,
): PdfResolvedLabel {
  if (!(PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(markup.kind) || !markup.labelText)
    return { lines: [], valueLine: -1, above: 0 }
  return resolveLabel(markup.labelText, (ref) => markupRefText(document, markup, ref))
}

// ── The badge catalogue (LB12) ──────────────────────────────────────────────────────────────

/** The groups of the Label field's picker, in order. */
export type PdfLabelBadgeGroup =
  | 'Dimension'
  | 'Takeoff'
  | 'Fields'
  | 'Measures'
  | 'Zones'
  | 'Markup'
  | 'All'

/** One badge the Label field offers: its key (what is saved), its name and group. */
export interface PdfLabelBadge {
  key: string
  name: string
  group: PdfLabelBadgeGroup
}

const DIMENSION_KINDS: ReadonlySet<string> = new Set(PDF_DIMENSION_MEASUREMENT_KINDS)

/** The measures the Insert list offers by name (VF12); the others are the quantities. */
const LISTED_MEASURES = [
  'solidArea',
  'footprintArea',
  'footprintPerimeter',
  'bottomArea',
  'sideArea',
] as const

/**
 * The badges the Label field offers for markups of `kind` (LB12): dimensions Value and Type name;
 * takeoff kinds Name, the condition's quantities by name (`type`'s; Quantity 1 to 3 without it)
 * and, under Fields, Repeat and every field that reaches the condition's family and kind
 * (`fieldsInContext`); zones Name and the fields they give (`zoneFieldIds`); plain markups Subject,
 * Author, Status and Layer; every kind the custom columns and Page label.
 */
export function labelBadgeCatalogue(
  document: LabelDocument,
  kind: PdfMarkupKind,
  options: {
    type?: PdfMeasurementType
    zoneFieldIds?: readonly string[]
    /** The fields that vary on the markup asked about (VF12). */
    varyingFieldIds?: readonly string[]
  } = {},
): PdfLabelBadge[] {
  const badges: PdfLabelBadge[] = []
  const add = (key: string, name: string, group: PdfLabelBadgeGroup) =>
    badges.push({ key, name, group })
  if (DIMENSION_KINDS.has(kind)) {
    add(LABEL_KEYS.value, 'Value', 'Dimension')
    add(LABEL_KEYS.type, 'Type name', 'Dimension')
  } else if (isMeasurementKind(kind)) {
    add(LABEL_KEYS.name, 'Name', 'Takeoff')
    const defs = options.type ? conditionQuantityDefs(options.type) : []
    for (const number of [1, 2, 3] as const) {
      const def = defs.find((entry) => entry.number === number)
      if (defs.length && !def) continue
      add(LABEL_KEYS.quantity(number), def?.label ?? `Quantity ${number}`, 'Takeoff')
    }
    if (isTakeoffKind(kind)) {
      const folderId = options.type?.folderId
      const fields = fieldsInContext(document, {
        familyIds: folderId ? [folderId] : [],
        kinds: [kind],
        target: 'objects',
      })
      // Repeat first (×N, F18), then the list's fields in order; the measures are the quantities.
      add(LABEL_KEYS.field(REPEAT_FIELD_ID), REPEAT_FIELD.name, 'Fields')
      for (const field of fields) {
        if (isMeasureFieldId(field.id) || field.id === REPEAT_FIELD_ID) continue
        // OP19: a Rows field shows on a label through its totals.
        if (field.kind === 'rows')
          for (const total of rowsTotalsOfField(field))
            add(
              LABEL_KEYS.field(rowsTotalFieldId(field.id, total.variableId)),
              total.name,
              'Fields',
            )
        else add(LABEL_KEYS.field(field.id), field.name, 'Fields')
      }
      // VF12: what the quantities don't name, then a varying field's least and greatest, once it varies.
      for (const key of LISTED_MEASURES)
        if (MEASURE_KEYS_OF_KIND[kind as keyof typeof MEASURE_KEYS_OF_KIND]?.includes(key))
          add(LABEL_KEYS.field(MEASURE_FIELD_IDS[key]), MEASURE_FIELD_NAMES[key], 'Measures')
      const varying = new Set([
        ...(options.varyingFieldIds ?? []),
        ...(options.type?.fieldVaryingDefaults ?? []),
      ])
      for (const fieldId of varying) {
        const field = fieldOf(document, fieldId)
        if (!field) continue
        for (const end of ['min', 'max'] as const)
          add(
            LABEL_KEYS.field(varyingRangeFieldId(fieldId, end)),
            `${field.name} ${end}`,
            'Measures',
          )
      }
    }
  } else if (kind === 'zone') {
    add(LABEL_KEYS.name, 'Name', 'Zones')
    for (const fieldId of options.zoneFieldIds ?? []) {
      const field = fieldOf(document, fieldId)
      if (field) add(LABEL_KEYS.field(field.id), field.name, 'Zones')
    }
  } else if ((PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(kind)) {
    add(LABEL_KEYS.subject, 'Subject', 'Markup')
    add(LABEL_KEYS.author, 'Author', 'Markup')
    add(LABEL_KEYS.status, 'Status', 'Markup')
    add(LABEL_KEYS.layer, 'Layer', 'Markup')
  } else return []
  for (const column of document.records.markupsList.customColumns)
    add(LABEL_KEYS.column(column.id), column.name, 'All')
  add(LABEL_KEYS.page, 'Page label', 'All')
  return badges
}
