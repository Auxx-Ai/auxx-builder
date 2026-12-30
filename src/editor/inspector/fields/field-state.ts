/**
 * One merge of a field over many records (multi-selection inspector, "Merged values"); it takes
 * over the sketch model's `fieldState` and the text model's `field`.
 */
import { NUMERIC_TOLERANCE_MM } from '../../../config/tolerances'
import type { AnyDesign } from '../../../model/design-slot'
import { isDriven, type StoredValue, sameStoredValue } from '../value-row-model'
import { absent, type FieldState, type InspectorField } from './types'

/** What a field shows when the edited records differ. */
export const MIXED_LABEL = 'Mixed'

/**
 * The equality the Mixed test uses: the field's `equals`, else lengths within
 * `NUMERIC_TOLERANCE_MM` (a geometry tolerance, not display rounding), a `value` control's stored
 * values by `sameStoredValue` (length literals and offsets within the same tolerance), else `===`.
 */
export function fieldEquals<R, V>(field: InspectorField<R, V>): (a: V, b: V) => boolean {
  if (field.equals) return (a, b) => field.equals!(a, b)
  if (field.control.kind === 'length') {
    return (a, b) =>
      typeof a === 'number' && typeof b === 'number'
        ? Math.abs(a - b) <= NUMERIC_TOLERANCE_MM
        : a === b
  }
  if (field.control.kind === 'value') {
    const tolerance = field.control.valueKind === 'length' ? NUMERIC_TOLERANCE_MM : undefined
    return (a, b) => sameStoredValue(a as StoredValue, b as StoredValue, tolerance)
  }
  return (a, b) => a === b
}

/**
 * The field over `records`: records where it is `absent` are left out; null when every record is
 * absent (the field is not shown). `visible` is the caller's test, not applied here. For a `value`
 * control `overridden` counts the records whose value follows a parameter, a formula or a
 * reference (the value row's dot), unless the field has its own `overridden`.
 */
export function mergeField<R, V>(
  doc: AnyDesign,
  field: InspectorField<R, V>,
  records: readonly R[],
): FieldState<V> | null {
  const present: { record: R; value: V }[] = []
  for (const record of records) {
    const value = field.read(doc, record)
    if (value !== absent) present.push({ record, value })
  }
  if (present.length === 0) return null
  const equal = fieldEquals(field)
  const first = present[0].value
  const mixed = present.some((entry) => !equal(entry.value, first))

  const inheritedValues = field.inherited
    ? present.map((entry) => field.inherited!(doc, entry.record))
    : []
  const inherited =
    inheritedValues.length > 0 &&
    inheritedValues.every((v) => v !== undefined && equal(v, inheritedValues[0] as V))
      ? inheritedValues[0]
      : undefined

  let overrides = 0
  present.forEach((entry, index) => {
    const own = field.overridden
      ? field.overridden(doc, entry.record)
      : field.control.kind === 'value'
        ? isDriven(entry.value as StoredValue)
        : field.inherited !== undefined &&
          inheritedValues[index] !== undefined &&
          !equal(entry.value, inheritedValues[index] as V)
    if (own) overrides += 1
  })

  return {
    value: mixed ? undefined : first,
    mixed,
    overridden: overrides === 0 ? 'none' : overrides === present.length ? 'all' : 'some',
    inherited,
  }
}

/**
 * What a reset of `field` returns the value of `records` to, for the override dot
 * (`InspectorField.inheritsFrom`); undefined: the dot's own default ("type").
 */
export function inheritsFromOf<R, V>(
  doc: AnyDesign,
  field: Pick<InspectorField<R, V>, 'inheritsFrom'>,
  records: readonly R[],
): string | undefined {
  const from = field.inheritsFrom
  return typeof from === 'function' ? from(doc, records) : from
}
