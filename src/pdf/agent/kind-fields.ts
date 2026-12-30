/**
 * Inputs that do not apply, refused in tool terms: a tool takes one wide input for every kind or
 * action, so each plan asks here first whether a field given applies to the condition's kind, the
 * measurement's kind or the `manage_*` action, and refuses the field by its input name, the kind by
 * its panel name (Linear, Area…) and the condition by its name, never ignoring it. What a field
 * applies to is read from the model's own tables (`MEASUREMENT_QUANTITY_KINDS`, `BAND_KINDS`), so
 * the check and the validation cannot drift. Thickness, Height, Deduct and Waste keep their input
 * names here and write the condition's inputs (`writeConditionSize`). `inToolTerms` rewrites the
 * validation's own messages ("Measurement type 12 of kind measure-polylength saves no depthMm.")
 * for the refusals the check does not catch.
 */
import { PDF_MEASUREMENT_KINDS, type PdfMeasurementKind } from '../model/measurement'
import { BAND_KINDS, MEASUREMENT_QUANTITY_KINDS } from '../model/measurement-type'

/** The panel name of each measurement kind (the Conditions panel's for takeoff kinds). */
export const KIND_NAMES: Readonly<Record<PdfMeasurementKind, string>> = Object.freeze({
  'measure-length': 'Length',
  'measure-polylength': 'Linear',
  'measure-area': 'Area',
  'measure-perimeter': 'Perimeter',
  'measure-count': 'Count',
  'measure-angle': 'Angle',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc length',
})

const SIZED_COUNT_FIELDS = ['countShape', 'countDiameterMm', 'countWidthMm', 'countLengthMm']

/**
 * The kinds each kind-dependent field of `create_condition` and `edit_condition` applies to, by its
 * input name. A field not listed applies to every kind (appearance, label, pricing, categories).
 */
export const CONDITION_FIELD_KINDS: Readonly<Record<string, readonly PdfMeasurementKind[]>> =
  Object.freeze({
    depthMm: MEASUREMENT_QUANTITY_KINDS.depthMm,
    heightMm: MEASUREMENT_QUANTITY_KINDS.heightMm,
    deductMm: MEASUREMENT_QUANTITY_KINDS.deductMm,
    slopeDeg: MEASUREMENT_QUANTITY_KINDS.slopeRad,
    wastePercent: MEASUREMENT_QUANTITY_KINDS.wastePercent,
    drawAs: BAND_KINDS,
    thicknessMm: BAND_KINDS,
    justification: BAND_KINDS,
    ...Object.fromEntries(SIZED_COUNT_FIELDS.map((field) => [field, ['measure-count'] as const])),
  })

/**
 * The kinds each kind-dependent field of a measurement (`create_measurement`) applies to, where
 * the tool did not refuse it already (`rotations`, `rotate`, `snapToFill`, `subtractFrom` have
 * their own refusals).
 */
export const MEASUREMENT_FIELD_KINDS: Readonly<Record<string, readonly PdfMeasurementKind[]>> =
  Object.freeze({
    holes: ['measure-area', 'measure-perimeter'],
    heightMm: MEASUREMENT_QUANTITY_KINDS.heightMm,
  })

/** `name` with its indefinite article (an Area, a Linear). */
const withArticle = (name: string) => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`

const kindList = (kinds: readonly PdfMeasurementKind[]) => {
  const names = kinds.map((kind) => KIND_NAMES[kind])
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]
}

const given = (input: object, field: string) => {
  const value = (input as Record<string, unknown>)[field]
  return value !== undefined && value !== null
}

/**
 * The refusal of the first field of `input` that `table` says does not apply to `kind`, or null.
 * `what` names the record ("a Linear condition", "the Linear condition “Walls”"). A field given
 * as null (a reset) is never refused.
 */
export function kindFieldRefusal(
  table: Readonly<Record<string, readonly PdfMeasurementKind[]>>,
  kind: PdfMeasurementKind,
  input: object,
  what: string,
): string | null {
  for (const [field, kinds] of Object.entries(table))
    if (given(input, field) && !kinds.includes(kind))
      return `${field} does not apply to ${what}; it is for ${kindList(kinds)} only. Leave it out.`
  return null
}

/** `kindFieldRefusal` of a condition's fields: new (`name` absent) or the named one. */
export const conditionFieldRefusal = (
  kind: PdfMeasurementKind,
  input: object,
  name?: string,
): string | null =>
  kindFieldRefusal(
    CONDITION_FIELD_KINDS,
    kind,
    input,
    name === undefined
      ? `${withArticle(KIND_NAMES[kind])} condition`
      : `the ${KIND_NAMES[kind]} condition “${name}”`,
  )

/** `kindFieldRefusal` of a measurement's fields (`create_measurement` and its `items`). */
export const measurementFieldRefusal = (kind: PdfMeasurementKind, input: object): string | null =>
  kindFieldRefusal(
    MEASUREMENT_FIELD_KINDS,
    kind,
    input,
    `${withArticle(KIND_NAMES[kind])} measurement`,
  )

/**
 * The refusal of the first field of `input` that `action` does not take, or null. `fields` lists,
 * per action, the fields it takes besides `action`; a field no action lists is not checked (an
 * alias, a field of the tool as a whole such as `dryRun`).
 */
export function actionFieldRefusal(
  input: { action: string },
  fields: Readonly<Record<string, readonly string[]>>,
): string | null {
  const known = new Set(Object.values(fields).flat())
  const takes = fields[input.action] ?? []
  for (const field of Object.keys(input))
    if (known.has(field) && !takes.includes(field) && given(input, field)) {
      const users = Object.keys(fields).filter((action) => fields[action].includes(field))
      return `The action "${input.action}" takes no ${field} (${users.map((action) => `"${action}"`).join(', ')} ${users.length === 1 ? 'does' : 'do'}). Leave it out.`
    }
  return null
}

// ── The validation's messages in tool terms ────────────────────────────────────────────────────

/** Saved names the validation uses for a field, by the input name the tools take. */
const FIELD_NAMES: Readonly<Record<string, string>> = Object.freeze({
  slopeRad: 'slopeDeg',
  'field defaults': 'fieldDefaults',
  'field opt-outs': 'fieldZoneOptOut',
  'Measure to': 'measureTo',
})

/** The input name the tools take for a field the validation names by its saved name (C8). */
export const toolFieldName = (field: string): string => FIELD_NAMES[field] ?? field

const KIND_PATTERN = PDF_MEASUREMENT_KINDS.join('|')
const SAVES_NO = new RegExp(
  `\\b(Measurement type|Markup) \\d+ of kind (${KIND_PATTERN}|[a-z-]+) saves no (?:style field )?"?([^".]+)"?\\.`,
  'g',
)
const RECORD = /\b(Measurement type|Markup) \d+\b/g

const kindName = (kind: string) => KIND_NAMES[kind as PdfMeasurementKind] ?? kind

/**
 * `message` (a validation refusal) in the tools' terms: a measurement type is a condition, a kind
 * its panel name, a saved field its input name (`slopeRad` is `slopeDeg`), and no record numbers
 * of the saved lists. Anything else is left as it is.
 */
export function inToolTerms(message: string): string {
  return message
    .replace(SAVES_NO, (_all, record: string, kind: string, field: string) => {
      const name = FIELD_NAMES[field] ?? field
      const noun =
        record === 'Measurement type'
          ? 'condition'
          : kind.startsWith('measure-')
            ? 'measurement'
            : 'markup'
      const what = withArticle(kindName(kind))
      return `${what[0].toUpperCase()}${what.slice(1)} ${noun} takes no ${name}; leave it out.`
    })
    .replace(RECORD, (_all, record: string) => (record === 'Markup' ? 'A markup' : 'A condition'))
}
