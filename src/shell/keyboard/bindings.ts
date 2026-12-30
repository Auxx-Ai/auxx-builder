/**
 * The saved shape of the user's keys: the preference `keyboard.bindings`, only what differs from
 * the base keymap, by row.
 *
 * - A **row id** is the shared `command` for a linked row (`move`, KB2) and `app:actionId` for an
 *   app's own command or one side of a split row (`pdf:markup.cloud`, `builder:move`).
 * - A row holds its full list (`[]` removes every key).
 * - Device overrides (KB12) are the same shape with only the overridden rows, merged over the
 *   account's rows row by row (`mergeKeyboardOverride`).
 *
 * Validation keeps unknown row ids (a later release may bring the action back) and drops only what
 * is not a binding at all. Pure; no React.
 */
import { isKeyMode, type KeyBinding, type KeyScope } from '../actions/keys'

/** The keymap a person starts from (KB8): Auxx is the defaults. */
export type KeyboardPresetId = 'auxx' | 'revit' | 'bluebeam'

export const KEYBOARD_PRESET_IDS: readonly KeyboardPresetId[] = ['auxx', 'revit', 'bluebeam']

/** Rows by row id, each the row's full list of bindings. */
export type KeyboardRows = Readonly<Record<string, readonly KeyBinding[]>>

/** `keyboard.bindings`: the preset the rows are compared with, and the rows changed against it. */
export interface KeyboardBindings {
  /** Absent: Auxx (the defaults); `'auxx'` is never saved. */
  readonly preset?: Exclude<KeyboardPresetId, 'auxx'>
  readonly rows: KeyboardRows
}

export const DEFAULT_KEYBOARD_BINDINGS: KeyboardBindings = { rows: {} }

/** The scopes of the three apps (a row of one app is `app:actionId`). */
export type AppKeyScope = Exclude<KeyScope, 'global'>

export const APP_KEY_SCOPES: readonly AppKeyScope[] = ['builder', 'pdf', 'estimator']

/**
 * The shared commands in the Global scope: unique against every scope, never split and never
 * remapped by a preset.
 */
export const GLOBAL_COMMANDS: ReadonlySet<string> = new Set(['settings.keyboard'])

/** The row id of one app's action: `pdf:markup.cloud`. */
export const appRowId = (scope: AppKeyScope, actionId: string) => `${scope}:${actionId}`

/** The app and action of an `app:actionId` row id, or null for a command row. */
export function parseAppRowId(rowId: string): { scope: AppKeyScope; actionId: string } | null {
  const colon = rowId.indexOf(':')
  if (colon < 0) return null
  const scope = rowId.slice(0, colon) as AppKeyScope
  if (!APP_KEY_SCOPES.includes(scope)) return null
  return { scope, actionId: rowId.slice(colon + 1) }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * One binding as saved, or undefined when it is none (only the known fields are kept). A mode
 * binding keeps its `while`; an unknown mode makes the binding invalid.
 */
export function validateKeyBinding(value: unknown): KeyBinding | undefined {
  if (!isPlainObject(value)) return undefined
  if ('chord' in value) {
    return typeof value.chord === 'string' && /^[a-z0-9]{2}$/.test(value.chord)
      ? { chord: value.chord }
      : undefined
  }
  if (typeof value.key !== 'string' || value.key.length === 0 || value.key.length > 20)
    return undefined
  if (value.code !== undefined && (typeof value.code !== 'string' || value.code.length > 20))
    return undefined
  for (const flag of ['mod', 'shift', 'alt'] as const)
    if (value[flag] !== undefined && typeof value[flag] !== 'boolean') return undefined
  if (value.while !== undefined && !isKeyMode(value.while)) return undefined
  return {
    ...(value.mod ? { mod: true } : {}),
    ...(value.shift ? { shift: true } : {}),
    ...(value.alt ? { alt: true } : {}),
    key: value.key,
    ...(typeof value.code === 'string' ? { code: value.code } : {}),
    ...(isKeyMode(value.while) ? { while: value.while } : {}),
  }
}

/** Rows as saved: each id with a list; bindings that are not bindings dropped, unknown ids kept. */
export function validateKeyboardRows(value: unknown): KeyboardRows | undefined {
  if (!isPlainObject(value)) return undefined
  const rows: Record<string, readonly KeyBinding[]> = {}
  for (const [id, list] of Object.entries(value)) {
    if (!Array.isArray(list) || id.length === 0 || id.length > 200) continue
    rows[id] = list.flatMap((entry) => validateKeyBinding(entry) ?? [])
  }
  return rows
}

/** The preference's validator: `{ preset?, rows }`; `preset: 'auxx'` is dropped (the defaults). */
export function validateKeyboardBindings(value: unknown): KeyboardBindings | undefined {
  if (!isPlainObject(value)) return undefined
  const rows = validateKeyboardRows(value.rows ?? {})
  if (!rows) return undefined
  const preset = value.preset === 'revit' || value.preset === 'bluebeam' ? value.preset : undefined
  return preset ? { preset, rows } : { rows }
}

/**
 * The account's (or device's) value with this device's override rows over it, row by row (KB12).
 * The override's preset is not read: the preset is the account's.
 */
export function mergeKeyboardOverride(
  base: KeyboardBindings,
  override: KeyboardBindings,
): KeyboardBindings {
  const rows = { ...base.rows, ...override.rows }
  return base.preset ? { preset: base.preset, rows } : { rows }
}
