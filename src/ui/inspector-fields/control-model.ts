/**
 * Pure rules of the mixed-capable controls (multi-selection inspector, "Mixed-capable controls"):
 * when a typed or chosen value commits, and what a select lists. A Mixed field left untouched never
 * commits; any value typed or chosen on it does, even one equal to an item's value.
 */
import type { ReactNode } from 'react'
import type { ActionBarFieldWidth } from '../../shell/ui/action-bar-field'
import { degToRad, formatDegrees, parseDegrees, radToNormalizedDeg } from '../../units/angle'
import type { FieldControl, FieldOption } from './types'

import { MIXED_LABEL } from '../../editor/inspector/fields/field-state'

export { MIXED_LABEL }

/** What a control does with an edit: nothing, show an error, or commit the value. */
export type ControlCommit<V> =
  | { kind: 'none' }
  | { kind: 'error'; error: string }
  | { kind: 'commit'; value: V }

/** The value all `values` share, 'mixed' when they differ, undefined for none. */
export function commonValue<T>(
  values: readonly T[],
  same: (a: T, b: T) => boolean,
): T | 'mixed' | undefined {
  if (!values.length) return undefined
  return values.every((value) => same(value, values[0])) ? values[0] : 'mixed'
}

const none = { kind: 'none' } as const

/** Display text of an angle (radians) in degrees, [0°, 360°); empty when Mixed or unknown. */
export const angleText = (rad: number | undefined): string =>
  rad === undefined ? '' : formatDegrees(radToNormalizedDeg(rad))

/**
 * A typed angle: unchanged text (an untouched field, Mixed or not) and an emptied Mixed field
 * commit nothing; otherwise the degrees are parsed and returned in radians.
 */
export function angleCommit(
  text: string,
  shownText: string,
  mixed: boolean,
): ControlCommit<number> {
  const typed = text.trim()
  if (typed === shownText.trim() || (mixed && typed === '')) return none
  const parsed = parseDegrees(typed)
  if (!parsed.ok) return { kind: 'error', error: parsed.error }
  return { kind: 'commit', value: degToRad(parsed.degrees) }
}

/**
 * A number from the number input (called on Enter, blur and the arrows): an empty field (an
 * untouched Mixed one) and an unchanged value commit nothing.
 */
export function numberCommit(
  next: number | undefined,
  current: number | undefined,
  mixed: boolean,
): ControlCommit<number> {
  if (next === undefined || (!mixed && next === current)) return none
  return { kind: 'commit', value: next }
}

/**
 * The DOM value of an option (`data-option-value`): its `key`, else its string value (what the
 * browser specs' `selectField` and the old inspectors addressed), else its index.
 */
export const optionKey = <V>(option: FieldOption<V>, index: number) =>
  option.key ?? (typeof option.value === 'string' && option.value ? option.value : String(index))

/** One rendered entry of a select: `key` is its DOM value. */
export interface SelectEntry {
  key: string
  label: string
  disabled?: boolean
  /** The option's `icon`, before the label. */
  icon?: ReactNode
}

export const MIXED_KEY = '__mixed'
const CURRENT_KEY = '__current'

/**
 * The entries of a select over `options` (keys are option indexes, so any value type works) and the
 * selected key. Mixed: a disabled "Mixed" entry first, selected. A current value missing from the
 * options is listed as a disabled entry labelled by `format` so the trigger still shows it.
 */
export function selectEntries<V>(
  options: readonly FieldOption<V>[],
  value: V | undefined,
  mixed: boolean,
  format: (value: V) => string = String,
): { entries: SelectEntry[]; selected: string } {
  const entries: SelectEntry[] = options.map((option, index) => ({
    key: optionKey(option, index),
    label: option.label,
    ...(option.disabled ? { disabled: true } : {}),
    ...(option.icon ? { icon: option.icon } : {}),
  }))
  if (mixed)
    return {
      entries: [{ key: MIXED_KEY, label: MIXED_LABEL, disabled: true }, ...entries],
      selected: MIXED_KEY,
    }
  const index = options.findIndex((option) => option.value === value)
  if (index >= 0) return { entries, selected: entries[index].key }
  entries.push({
    key: CURRENT_KEY,
    label: value === undefined ? '' : format(value),
    disabled: true,
  })
  return { entries, selected: CURRENT_KEY }
}

/** The chosen entry `key` of a select built by `selectEntries`. */
export function selectCommit<V>(
  options: readonly FieldOption<V>[],
  key: string,
  value: V | undefined,
  mixed: boolean,
): ControlCommit<V> {
  const option = options.find((entry, index) => optionKey(entry, index) === key)
  if (!option || option.disabled || (!mixed && option.value === value)) return none
  return { kind: 'commit', value: option.value }
}

/** The action bar width of a control in its compact size (`ActionBarField` `width`). */
export function barFieldWidth(control: FieldControl): ActionBarFieldWidth {
  switch (control.kind) {
    case 'number':
      return control.suffix ? 'length' : 'number'
    case 'boolean':
      return 'count'
    case 'length':
    case 'angle':
    case 'value':
      return 'length'
    case 'text':
      return 'select'
    default:
      return 'select'
  }
}
