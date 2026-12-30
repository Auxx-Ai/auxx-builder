/**
 * The fields of a visible action bar that the bar keys click, shared by the building editor and
 * the PDF app: the switches a switch key toggles (`BAR_SWITCH_KEYS`: Repeat, Single, Multi) and the
 * switches and choice options a mode key clicks (`BAR_MODE_KEYS`). A key runs what a click on its
 * field does, through the bar's own `emit`.
 */
import type { BarMode } from '../actions/bar-mode-keys'
import type { BarSwitch } from '../actions/bar-switch-keys'
import type { AppStatusField, StatusField } from './tool-status-bar'

type SwitchField = Extract<StatusField, { kind: 'switch' }>

/**
 * `field` as a generic field: an app's own kinds (`X`) are none of the kinds read here (switch,
 * choice, group), so the narrowing below never meets them.
 */
const generic = <X extends AppStatusField>(field: StatusField<X>) => field as StatusField

/** The switches with a key among `fields`, groups included, in bar order. */
const switchFields = <X extends AppStatusField>(fields: readonly StatusField<X>[]): SwitchField[] =>
  fields.flatMap((entry) => {
    const field = generic(entry)
    return field.kind === 'group'
      ? switchFields(field.fields)
      : field.kind === 'switch' && field.barSwitch
        ? [field]
        : []
  })

/** The switch keys of `fields` (Align's and Trim/Extend's bar), in bar order. */
export const fieldBarSwitches = <X extends AppStatusField>(
  fields: readonly StatusField<X>[] | null | undefined,
): BarSwitch[] => switchFields(fields ?? []).map((field) => field.barSwitch!)

/** A switch key: toggles the switch of `fields` that names `name` through `emit`; else nothing. */
export function toggleFieldBarSwitch<X extends AppStatusField>(
  name: BarSwitch,
  fields: readonly StatusField<X>[] | null | undefined,
  emit: ((field: StatusField<X>, value: boolean) => void) | null | undefined,
): void {
  const field = switchFields(fields ?? []).find((entry) => entry.barSwitch === name)
  if (field) emit?.(field, !field.on)
}

interface ModeTarget {
  field: StatusField
  value: string | boolean
  mode: BarMode
}

/** The fields among `fields` (groups included) a mode key clicks, with the value the click sets. */
const modeTargets = <X extends AppStatusField>(fields: readonly StatusField<X>[]): ModeTarget[] =>
  fields.flatMap((entry): ModeTarget[] => {
    const field = generic(entry)
    if (field.kind === 'group') return modeTargets(field.fields)
    if (field.kind === 'switch' && field.barMode && !field.disabledReason)
      return [{ field, value: !field.on, mode: field.barMode }]
    if (field.kind === 'choice' && field.as !== 'select' && !field.disabledReason)
      return field.options.flatMap((option) =>
        option.barMode ? [{ field, value: option.value, mode: option.barMode }] : [],
      )
    return []
  })

/**
 * The mode keys of the visible bar (`BAR_MODE_KEYS`): the switches and choice options of `fields`
 * that name a mode (Mirror's Pick/Draw and Copy, Copy's From and Multiple, Array's Spacing/Fit,
 * Offset's Numerical/Graphical and Copy, the PDF's Fillet/Chamfer and Combine), in bar order.
 */
export const barModes = <X extends AppStatusField>(
  fields: readonly StatusField<X>[] | null | undefined,
): BarMode[] => modeTargets(fields ?? []).map((target) => target.mode)

/**
 * A mode key: clicks the field of `fields` that names `mode` through the bar's `emit` (a switch
 * toggles, an option is picked); nothing while no field names it.
 */
export function runBarMode<X extends AppStatusField>(
  mode: BarMode,
  fields: readonly StatusField<X>[] | null | undefined,
  emit: ((field: StatusField<X>, value: string | boolean) => void) | null | undefined,
): void {
  const target = modeTargets(fields ?? []).find((entry) => entry.mode === mode)
  if (target) emit?.(target.field, target.value)
}
