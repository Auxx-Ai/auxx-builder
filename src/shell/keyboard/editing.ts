/**
 * Editing the user's keys: the pure functions the Keyboard page, Customize shortcut… and the files
 * build on, and the one writer to the preferences store.
 *
 * Every edit takes the apps' tables (`loadKeyTables`) and a `KeyboardState` (the saved value and
 * this device's override rows) and returns a new state; nothing is written until
 * `writeKeyboardState`. An edit of a row with a device override changes the override (KB12), as a
 * preference row's control does.
 *
 * Rules: one key or a two-letter chord (KB5), Shift with a letter alone refused (taken by typing),
 * reserved keys refused (KB6), Space, Tab, Enter and Escape are tool keys (KB1); a key another
 * command of a scope the row occupies already has is a clash (KB4: Replace or Cancel). A linked row
 * occupies the Builder and PDF scopes (and the Estimator's where it has the command); a global row
 * (`KY`) every scope.
 *
 * Mode bindings: a binding limited to a mode (`while: 'search'`) clashes only with bindings of the
 * same mode in the scope, never with the same key without a mode, while a reserved key stays
 * refused. Recording on a chip of a mode binding replaces its key and keeps its mode; **+** records
 * an ordinary binding.
 */
import {
  bindingMode,
  isChord,
  type KeyBinding,
  RESERVED_KEYS,
  reservedKey,
  keysCoexist,
  sameBinding,
} from '../actions/keys'
import type { PreferenceStore } from '../preferences/store'
import {
  type AppKeyScope,
  APP_KEY_SCOPES,
  appRowId,
  GLOBAL_COMMANDS,
  type KeyboardBindings,
  type KeyboardPresetId,
  type KeyboardRows,
  parseAppRowId,
  validateKeyboardBindings,
} from './bindings'
import { isShiftLetter } from './preset-rows'
import {
  baseBindingsOf,
  desiredBindingsOf,
  type KeymapLayers,
  keymapLayers,
  type NotAppliedBinding,
  resolveScope,
  rowSourceOf,
  sameBindings,
} from './resolve'
import type { KeyRowDefinition, KeyTables } from './tables'

const PREFERENCE = 'keyboard.bindings'

/** What the edits read and return: the saved value and this device's override rows. */
export interface KeyboardState {
  readonly value: KeyboardBindings
  readonly override: KeyboardRows
}

export const EMPTY_KEYBOARD_STATE: KeyboardState = { value: { rows: {} }, override: {} }

/** The state in the store: the saved value (account's or device's) and the override's rows. */
export function keyboardState(store: PreferenceStore): KeyboardState {
  const value = store.state(PREFERENCE).baseValue
  const entry = store.snapshot().overrides[PREFERENCE]
  const override =
    entry && 'value' in entry ? (validateKeyboardBindings(entry.value)?.rows ?? {}) : {}
  return { value, override }
}

/**
 * Writes a state in one go: the saved value (a reset when it is the default) and the override
 * (cleared when it has no rows). One preference write each, so Replace is one write (KB4).
 */
export function writeKeyboardState(store: PreferenceStore, next: KeyboardState): void {
  store.set(PREFERENCE, next.value)
  if (Object.keys(next.override).length === 0) store.clearOverride(PREFERENCE)
  else store.setOverride(PREFERENCE, { rows: next.override })
}

/** The override rows of this device: the Overrides page lists each as its own line (KB12). */
export function overriddenKeyboardRowIds(store: PreferenceStore): string[] {
  return Object.keys(keyboardState(store).override)
}

// ---- Rows ---------------------------------------------------------------------------------

/** An action of a scope. */
interface ScopedAction {
  readonly scope: AppKeyScope
  readonly definition: KeyRowDefinition
}

/** One line of the Keyboard page. */
export interface KeyboardRow {
  /** `move` (linked or global), `builder:duplicate` (one app's, or a split side). */
  readonly id: string
  readonly label: string
  /** The scopes the row's keys apply in, and the action in each. */
  readonly apps: readonly AppKeyScope[]
  readonly actionIds: Readonly<Partial<Record<AppKeyScope, string>>>
  /** The shared command (KB2), when the action has one. */
  readonly command?: string
  /** One row for a command of several apps (captioned *Builder & PDF*). */
  readonly linked: boolean
  /** A side of a linked command set separately per app. */
  readonly split: boolean
  /** In the Global scope (`KY`). */
  readonly global: boolean
  /** The ribbon tab and group the action sits in (the page groups rows by them). */
  readonly tab?: string
  readonly group?: string
  /** The keys in effect (the first scope's for a linked row), the first shown. */
  readonly bindings: readonly KeyBinding[]
  /** The keys saved for the row (before the checks): what the chips edit. */
  readonly desired: readonly KeyBinding[]
  /** The keys before the person's rows: the preset's, else the defaults (↺). */
  readonly base: readonly KeyBinding[]
  /** A saved row differs from the base (the override dot). */
  readonly changed: boolean
  /** Has keys on this device only (💻, KB12). */
  readonly overridden: boolean
  /** Holds a reserved key (Undo, the clipboard, Save, Settings, Close): shown locked (KB6). */
  readonly reserved: boolean
  /** Its keys not in effect, with why. */
  readonly notApplied: readonly NotAppliedBinding[]
}

const actionsOf = (tables: KeyTables): ScopedAction[] =>
  APP_KEY_SCOPES.flatMap((scope) =>
    (tables[scope] ?? [])
      .filter((definition) => definition.keyRow !== false)
      .map((definition) => ({ scope, definition })),
  )

const labelOf = (definition: KeyRowDefinition): string => {
  if (typeof definition.label === 'string') return definition.label
  if (typeof definition.toolbar?.label === 'string') return definition.toolbar.label
  return definition.id
}

const isGlobal = (definition: KeyRowDefinition) =>
  !!definition.command && GLOBAL_COMMANDS.has(definition.command)

/** The scopes that have a command. */
const commandActions = (tables: KeyTables, command: string): ScopedAction[] =>
  actionsOf(tables).filter(({ definition }) => definition.command === command)

/** A command of several apps (KB2), or a global one. */
const isLinkedCommand = (tables: KeyTables, command: string | undefined) =>
  !!command && commandActions(tables, command).length > 1

const RESERVED_OWNERS = new Set(RESERVED_KEYS.flatMap((reserved) => reserved.owner ?? []))

const layersOf = (tables: KeyTables, state: KeyboardState): KeymapLayers =>
  keymapLayers(state.value, tables, state.override)

/** The actions a row id names (the command's in each scope, or one app's action). */
export function rowActions(tables: KeyTables, rowId: string): ScopedAction[] {
  const app = parseAppRowId(rowId)
  if (app) {
    const definition = tables[app.scope]?.find((candidate) => candidate.id === app.actionId)
    return definition ? [{ scope: app.scope, definition }] : []
  }
  return commandActions(tables, rowId)
}

/** Whether a linked command's sides resolve to app rows (set separately per app). */
const isSplit = (tables: KeyTables, layers: KeymapLayers, command: string) =>
  commandActions(tables, command).some(({ scope, definition }) => {
    const source = rowSourceOf(scope, definition, layers)
    return !!source && source.rowId !== command
  })

/** The row id that edits an action now. */
export function rowIdOf(
  tables: KeyTables,
  state: KeyboardState,
  scope: AppKeyScope,
  definition: KeyRowDefinition,
): string {
  const command = definition.command
  if (command && isGlobal(definition)) return command
  if (
    command &&
    isLinkedCommand(tables, command) &&
    !isSplit(tables, layersOf(tables, state), command)
  )
    return command
  return appRowId(scope, definition.id)
}

/** Every row of the Keyboard page, in table order (builder, PDF, Estimator), each once. */
export function keyboardRows(tables: KeyTables, state: KeyboardState): KeyboardRow[] {
  const layers = layersOf(tables, state)
  const resolved = new Map(
    APP_KEY_SCOPES.flatMap((scope) => {
      const definitions = tables[scope]
      return definitions ? [[scope, resolveScope(scope, definitions, layers)] as const] : []
    }),
  )
  const rows: KeyboardRow[] = []
  const seen = new Set<string>()
  for (const { scope, definition } of actionsOf(tables)) {
    const id = rowIdOf(tables, state, scope, definition)
    if (seen.has(id)) continue
    seen.add(id)
    const actions = rowActions(tables, id)
    const first = actions[0] ?? { scope, definition }
    const command = definition.command
    const linked = id === command && actions.length > 1
    const desired = desiredBindingsOf(first.scope, first.definition, layers)
    const base = baseBindingsOf(first.scope, first.definition, layers)
    rows.push({
      id,
      label: labelOf(definition),
      apps: actions.map((action) => action.scope),
      actionIds: Object.fromEntries(actions.map((action) => [action.scope, action.definition.id])),
      ...(command ? { command } : {}),
      linked,
      split: !!command && id !== command && isLinkedCommand(tables, command),
      global: isGlobal(definition),
      ...(definition.toolbar?.tab || definition.ribbon?.tab || definition.home
        ? { tab: definition.toolbar?.tab ?? definition.ribbon?.tab ?? definition.home }
        : {}),
      ...(definition.toolbar?.group || definition.ribbon?.group
        ? { group: definition.toolbar?.group ?? definition.ribbon?.group }
        : {}),
      bindings: resolved.get(first.scope)?.bindings.get(first.definition.id) ?? desired,
      desired,
      base,
      changed: !sameBindings(desired, base),
      overridden: Object.hasOwn(state.override, id),
      reserved: !!command && RESERVED_OWNERS.has(command),
      notApplied: [...resolved.values()].flatMap((scoped) =>
        scoped.notApplied.filter((entry) =>
          actions.some(
            (action) => action.scope === entry.scope && action.definition.id === entry.actionId,
          ),
        ),
      ),
    })
  }
  return rows
}

/** The row with an id, or undefined. */
export const keyboardRow = (tables: KeyTables, state: KeyboardState, rowId: string) =>
  keyboardRows(tables, state).find((row) => row.id === rowId)

/** The row that has a binding in a scope now (the page's search by key), if any. */
export function rowWithBinding(
  tables: KeyTables,
  state: KeyboardState,
  binding: KeyBinding,
  scope?: AppKeyScope,
): KeyboardRow | undefined {
  return keyboardRows(tables, state).find(
    (row) =>
      (!scope || row.apps.includes(scope)) &&
      row.bindings.some((held) => sameBinding(held, binding)),
  )
}

// ---- Recording -----------------------------------------------------------------------------

/** Why a recorded key is refused. */
export type InvalidBindingReason =
  | 'three-letters'
  | 'shift-letter'
  | 'tool-key'
  | 'not-a-key'
  | 'unknown-row'

/** What recording a key answers (KB4, KB5, KB6). */
export type RecordResult =
  | { status: 'ok'; state: KeyboardState }
  | { status: 'invalid'; reason: InvalidBindingReason }
  | { status: 'reserved'; reservedFor: string }
  | { status: 'clash'; owner: string; ownerLabel: string; scope: AppKeyScope }

const TOOL_KEYS = new Set([' ', 'space', 'tab', 'enter', 'escape'])

/**
 * A recorded key as saved, or why it is refused: chords lowercased and of two letters or digits,
 * a lone letter lowercased, Shift with a letter alone and the tool keys refused. A mode it has is
 * kept (FN15).
 */
export function normalizeRecordedBinding(
  binding: KeyBinding,
): { binding: KeyBinding } | { reason: InvalidBindingReason } {
  if (isChord(binding)) {
    const chord = binding.chord.toLowerCase()
    if (chord.length > 2) return { reason: 'three-letters' }
    if (!/^[a-z0-9]{2}$/.test(chord)) return { reason: 'not-a-key' }
    return { binding: { chord } }
  }
  if (!binding.key) return { reason: 'not-a-key' }
  if (isShiftLetter(binding)) return { reason: 'shift-letter' }
  const plain = !binding.mod && !binding.alt && !binding.shift
  if (plain && TOOL_KEYS.has(binding.key.toLowerCase())) return { reason: 'tool-key' }
  const key = binding.key.length === 1 ? binding.key.toLowerCase() : binding.key
  return {
    binding: {
      ...(binding.mod ? { mod: true } : {}),
      ...(binding.shift ? { shift: true } : {}),
      ...(binding.alt ? { alt: true } : {}),
      key,
      ...(binding.code ? { code: binding.code } : {}),
      ...(binding.while ? { while: binding.while } : {}),
    },
  }
}

/** The scopes a row's keys must be unique in: its apps; every scope for a global row. */
const scopesOfRow = (tables: KeyTables, rowId: string): AppKeyScope[] => {
  const actions = rowActions(tables, rowId)
  if (actions.some(({ definition }) => isGlobal(definition)))
    return APP_KEY_SCOPES.filter((scope) => tables[scope])
  return actions.map((action) => action.scope)
}

/** The first other row that has the binding in a scope the row occupies and may not share it. */
function clashOf(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  binding: KeyBinding,
): { owner: string; ownerLabel: string; scope: AppKeyScope } | undefined {
  const layers = layersOf(tables, state)
  const actions = rowActions(tables, rowId)
  const own = new Set(actions.map((a) => `${a.scope}:${a.definition.id}`))
  for (const scope of scopesOfRow(tables, rowId))
    for (const definition of tables[scope] ?? []) {
      if (own.has(`${scope}:${definition.id}`)) continue
      const mine = actions.find((action) => action.scope === scope)?.definition
      if (mine && keysCoexist(mine, definition)) continue
      if (desiredBindingsOf(scope, definition, layers).some((held) => sameBinding(held, binding)))
        return {
          owner: rowIdOf(tables, state, scope, definition),
          ownerLabel: labelOf(definition),
          scope,
        }
    }
  return undefined
}

/** Which layer a row's edits go to: the override while it has one (KB12). */
const layerOfRow = (state: KeyboardState, rowId: string): 'override' | 'value' =>
  Object.hasOwn(state.override, rowId) ? 'override' : 'value'

/** The list the row edits (its saved one, else its base). */
function rowList(tables: KeyTables, state: KeyboardState, rowId: string): readonly KeyBinding[] {
  const [first] = rowActions(tables, rowId)
  if (!first) return state.value.rows[rowId] ?? []
  const layers = layersOf(tables, state)
  if (Object.hasOwn(state.override, rowId)) return state.override[rowId] ?? []
  if (Object.hasOwn(state.value.rows, rowId)) return state.value.rows[rowId] ?? []
  return desiredBindingsOf(first.scope, first.definition, layers)
}

const withRows = (state: KeyboardState, layer: 'override' | 'value', rows: KeyboardRows) =>
  layer === 'override'
    ? { ...state, override: rows }
    : { ...state, value: { ...state.value, rows } }

/**
 * Writes a row's full list into its layer. A saved row that gives every action of it the list it
 * would have without the row is dropped (only what differs is saved), except the app rows of a
 * linked command, which mark it as split.
 */
export function writeRow(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  list: readonly KeyBinding[],
): KeyboardState {
  const layer = layerOfRow(state, rowId)
  const rows = { ...(layer === 'override' ? state.override : state.value.rows), [rowId]: list }
  const next = withRows(state, layer, rows)
  if (layer === 'override') return next
  const actions = rowActions(tables, rowId)
  const app = parseAppRowId(rowId)
  const splitSide =
    app && actions[0]?.definition.command && isLinkedCommand(tables, actions[0].definition.command)
  if (splitSide || actions.length === 0) return next
  const without = { ...rows }
  delete without[rowId]
  const dropped = withRows(state, layer, without)
  const nextLayers = layersOf(tables, next)
  const droppedLayers = layersOf(tables, dropped)
  const same = actions.every(({ scope, definition }) =>
    sameBindings(
      desiredBindingsOf(scope, definition, nextLayers),
      desiredBindingsOf(scope, definition, droppedLayers),
    ),
  )
  return same ? dropped : next
}

const reservedRow = (tables: KeyTables, rowId: string) =>
  rowActions(tables, rowId).some(
    ({ definition }) => !!definition.command && RESERVED_OWNERS.has(definition.command),
  )

/**
 * The recorded key as the chip at `index` takes it: with the mode of the binding it replaces when
 * the key has none (FN15: recording replaces the key, not the mode).
 */
function recordedForSlot(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  index: number | 'append',
  recorded: KeyBinding,
): KeyBinding {
  if (index === 'append' || isChord(recorded) || recorded.while) return recorded
  const slot = rowList(tables, state, rowId)[index]
  const mode = slot && bindingMode(slot)
  return mode ? { ...recorded, while: mode } : recorded
}

/**
 * Records a key on a row: at `index` it replaces that chip, `'append'` adds it (KB3). Answers the
 * new state, or why not: invalid (KB5), reserved (KB6) or a clash with its owner (KB4). The chip
 * of a mode binding keeps its mode (FN15), and a mode binding clashes only with its mode's.
 */
export function recordBinding(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  index: number | 'append',
  recorded: KeyBinding,
): RecordResult {
  if (rowActions(tables, rowId).length === 0) return { status: 'invalid', reason: 'unknown-row' }
  const normalized = normalizeRecordedBinding(
    recordedForSlot(tables, state, rowId, index, recorded),
  )
  if ('reason' in normalized) return { status: 'invalid', reason: normalized.reason }
  const binding = normalized.binding
  const reserved = reservedKey(binding)
  if (reserved) return { status: 'reserved', reservedFor: reserved.why }
  if (reservedRow(tables, rowId)) {
    const why = rowActions(tables, rowId)[0]?.definition.command ?? rowId
    return { status: 'reserved', reservedFor: why }
  }
  const clash = clashOf(tables, state, rowId, binding)
  if (clash) return { status: 'clash', ...clash }
  return { status: 'ok', state: placeBinding(tables, state, rowId, index, binding) }
}

function placeBinding(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  index: number | 'append',
  binding: KeyBinding,
): KeyboardState {
  const current = rowList(tables, state, rowId)
  const list =
    index === 'append' || index >= current.length
      ? [...current, binding]
      : current.map((held, at) => (at === index ? binding : held))
  const unique = list.filter(
    (held, at) => list.findIndex((other) => sameBinding(other, held)) === at,
  )
  return writeRow(tables, state, rowId, unique)
}

/**
 * Replace (KB4): the other command loses the key (keeping its others, possibly none) and the row
 * takes it, in one state (one write).
 */
export function replaceClash(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  index: number | 'append',
  recorded: KeyBinding,
): RecordResult {
  let current = state
  for (let attempt = 0; attempt < APP_KEY_SCOPES.length + 1; attempt += 1) {
    const result = recordBinding(tables, current, rowId, index, recorded)
    if (result.status !== 'clash') return result
    const normalized = normalizeRecordedBinding(
      recordedForSlot(tables, current, rowId, index, recorded),
    )
    if ('reason' in normalized) return { status: 'invalid', reason: normalized.reason }
    const owner = result.owner
    current = writeRow(
      tables,
      current,
      owner,
      rowList(tables, current, owner).filter((held) => !sameBinding(held, normalized.binding)),
    )
  }
  return recordBinding(tables, current, rowId, index, recorded)
}

/** Removes the chip at `index` (its ×). */
export function removeBinding(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  index: number,
): KeyboardState {
  const current = rowList(tables, state, rowId)
  if (index < 0 || index >= current.length || reservedRow(tables, rowId)) return state
  return writeRow(
    tables,
    state,
    rowId,
    current.filter((_, at) => at !== index),
  )
}

/** Moves a chip (the first is the shown one, KB3). */
export function reorderBindings(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
  from: number,
  to: number,
): KeyboardState {
  const current = [...rowList(tables, state, rowId)]
  if (from < 0 || from >= current.length || to < 0 || to >= current.length || from === to)
    return state
  const [moved] = current.splice(from, 1)
  current.splice(to, 0, moved!)
  return writeRow(tables, state, rowId, current)
}

/**
 * ↺: the row back to its base (the preset's keys, else the defaults). Resets the layer it writes
 * to: its device override while it has one (Use account keys), else the saved row. A linked row's
 * split sides go too.
 */
export function resetRow(tables: KeyTables, state: KeyboardState, rowId: string): KeyboardState {
  const layer = layerOfRow(state, rowId)
  const rows = { ...(layer === 'override' ? state.override : state.value.rows) }
  delete rows[rowId]
  if (layer === 'value' && !parseAppRowId(rowId))
    for (const { scope, definition } of rowActions(tables, rowId))
      delete rows[appRowId(scope, definition.id)]
  return withRows(state, layer, rows)
}

/**
 * Set separately per app (KB2): each app's side gets the keys the linked row has now; the command
 * row goes. Global and one-app rows are not split.
 */
export function splitRow(tables: KeyTables, state: KeyboardState, command: string): KeyboardState {
  const actions = commandActions(tables, command)
  if (actions.length < 2 || GLOBAL_COMMANDS.has(command)) return state
  const layers = layersOf(tables, state)
  const layer = layerOfRow(state, command)
  const rows = { ...(layer === 'override' ? state.override : state.value.rows) }
  for (const { scope, definition } of actions)
    rows[appRowId(scope, definition.id)] = desiredBindingsOf(scope, definition, layers)
  delete rows[command]
  return withRows(state, layer, rows)
}

/** 🔗 Joined again (KB2): the linked row takes the builder's keys (else the first app's). */
export function joinRow(tables: KeyTables, state: KeyboardState, command: string): KeyboardState {
  const actions = commandActions(tables, command)
  if (actions.length < 2) return state
  const layers = layersOf(tables, state)
  const lead = actions.find((action) => action.scope === 'builder') ?? actions[0]!
  const list = desiredBindingsOf(lead.scope, lead.definition, layers)
  const sides = actions.map(({ scope, definition }) => appRowId(scope, definition.id))
  const layer = sides.some((side) => Object.hasOwn(state.override, side)) ? 'override' : 'value'
  const rows = { ...(layer === 'override' ? state.override : state.value.rows) }
  for (const side of sides) delete rows[side]
  rows[command] = list
  const joined = withRows(state, layer, rows)
  // Keep the command row only when it is needed (it differs, or covers a preset's split).
  const without = { ...rows }
  delete without[command]
  const dropped = withRows(state, layer, without)
  const droppedLayers = layersOf(tables, dropped)
  const needed =
    isSplit(tables, droppedLayers, command) ||
    actions.some(
      ({ scope, definition }) =>
        !sameBindings(desiredBindingsOf(scope, definition, droppedLayers), list),
    )
  return needed ? joined : dropped
}

/** Use different keys on this device (KB12): the override starts from the row's keys now. */
export function setDeviceOverride(
  tables: KeyTables,
  state: KeyboardState,
  rowId: string,
): KeyboardState {
  if (Object.hasOwn(state.override, rowId)) return state
  return { ...state, override: { ...state.override, [rowId]: rowList(tables, state, rowId) } }
}

/** Use account keys: the row's device override goes. */
export function clearDeviceOverride(state: KeyboardState, rowId: string): KeyboardState {
  if (!Object.hasOwn(state.override, rowId)) return state
  const override = { ...state.override }
  delete override[rowId]
  return { ...state, override }
}

/** How many changed rows choosing a preset would replace (*Replace your 6 changed shortcuts…?*). */
export const presetReplaceCount = (state: KeyboardState) => Object.keys(state.value.rows).length

/**
 * A preset tile (KB8): writes the preset and clears the rows (device overrides stay). `replaced`
 * is the count to confirm first when above zero.
 */
export function choosePreset(
  state: KeyboardState,
  preset: KeyboardPresetId,
): { state: KeyboardState; replaced: number } {
  const value: KeyboardBindings = preset === 'auxx' ? { rows: {} } : { preset, rows: {} }
  return { state: { ...state, value }, replaced: presetReplaceCount(state) }
}

/** Reset page: every saved row goes, the preset stays. */
export const resetAllRows = (state: KeyboardState): KeyboardState => ({
  ...state,
  value: { ...state.value, rows: {} },
})
