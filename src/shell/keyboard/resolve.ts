/**
 * The keymap in effect: the default bindings → the preset's rows → the account's (or, signed out,
 * the device's) rows → this device's override rows, resolved per scope into the `Keymap` the
 * matchers and printers read through `setKeymap` (`src/shell/actions/keys.ts`).
 *
 * - A layer's row for an action is its app row (`builder:move`) else its command row (`move`); the
 *   first layer from the top that has either wins (so a joined command row over a preset's split
 *   rows wins, and a device override wins over everything).
 * - A row id of no action is ignored (and kept in the saved rows).
 * - A binding that is invalid, reserved (KB6) or another command's in the scope (two actions may
 *   share one, `keysCoexist`) is **not applied**:
 *   the actions left at their defaults claim their keys first, so a key that became a new default's
 *   after an update stays the default's. A row left with no key that way takes back its free
 *   defaults. Each not-applied binding is reported with its reason for the Keyboard page.
 * - A mode binding (`while: 'search'`) is a binding of its own (`bindingId`): it clashes only with
 *   bindings of the same mode in the scope, never with the same key without a mode; a reserved key
 *   is refused with or without a mode.
 *
 * Pure but for `startKeyboardBindings`, which keeps the keymaps in step with the preference.
 */
import {
  bindingId,
  isChord,
  type KeyBinding,
  type Keymap,
  keysCoexist,
  reservedKey,
  sameBinding,
  setKeymap,
} from '../actions/keys'
import { type PreferenceStore, preferenceStore } from '../preferences/store'
import {
  type AppKeyScope,
  appRowId,
  GLOBAL_COMMANDS,
  type KeyboardBindings,
  type KeyboardRows,
} from './bindings'
import { presetRowsFor } from './preset-rows'
import { type KeyRowDefinition, type KeyTables, keyTables, subscribeKeyTables } from './tables'

/** The rows of every layer, from the top. */
export interface KeymapLayers {
  /** This device's override rows (KB12). */
  readonly override: KeyboardRows
  /** The account's rows signed in, this device's signed out. */
  readonly value: KeyboardRows
  /** The preset's rows (`presetRowsFor`). */
  readonly preset: KeyboardRows
}

export type KeymapLayer = keyof KeymapLayers

const LAYER_ORDER: readonly KeymapLayer[] = ['override', 'value', 'preset']

export const EMPTY_LAYERS: KeymapLayers = { override: {}, value: {}, preset: {} }

/** The defaults of an action: its own `bindings`. */
export const defaultBindingsOf = (definition: KeyRowDefinition): readonly KeyBinding[] =>
  definition.bindings ?? []

/** Where an action's list comes from: a row of a layer, or nothing (its defaults). */
export interface RowSource {
  readonly rowId: string
  readonly layer: KeymapLayer
  readonly bindings: readonly KeyBinding[]
}

/** The row ids that name an action, the app row first. Global commands have no app row. */
export function rowIdsOf(scope: AppKeyScope, definition: KeyRowDefinition): string[] {
  if (definition.command && GLOBAL_COMMANDS.has(definition.command)) return [definition.command]
  return [appRowId(scope, definition.id), ...(definition.command ? [definition.command] : [])]
}

/** The row that gives an action its list, from the top layer down (`layers` limits the walk). */
export function rowSourceOf(
  scope: AppKeyScope,
  definition: KeyRowDefinition,
  layers: KeymapLayers,
  order: readonly KeymapLayer[] = LAYER_ORDER,
): RowSource | undefined {
  const ids = rowIdsOf(scope, definition)
  for (const layer of order) {
    const rows = layers[layer]
    for (const rowId of ids)
      if (Object.hasOwn(rows, rowId)) return { rowId, layer, bindings: rows[rowId] ?? [] }
  }
  return undefined
}

/** The list an action asks for (before the checks): its row's, else its defaults. */
export const desiredBindingsOf = (
  scope: AppKeyScope,
  definition: KeyRowDefinition,
  layers: KeymapLayers,
): readonly KeyBinding[] =>
  rowSourceOf(scope, definition, layers)?.bindings ?? defaultBindingsOf(definition)

/** The list an action has before the person's rows: the preset's row, else its defaults. */
export const baseBindingsOf = (
  scope: AppKeyScope,
  definition: KeyRowDefinition,
  layers: KeymapLayers,
): readonly KeyBinding[] =>
  rowSourceOf(scope, definition, layers, ['preset'])?.bindings ?? defaultBindingsOf(definition)

/** Why a binding of a row is not in effect. */
export type NotAppliedReason = 'invalid' | 'reserved' | 'clash'

export interface NotAppliedBinding {
  readonly rowId: string
  readonly scope: AppKeyScope
  readonly actionId: string
  readonly binding: KeyBinding
  readonly reason: NotAppliedReason
  /** `clash`: the action that has the key in the scope. */
  readonly owner?: string
  /** `reserved`: what the key is kept for (`RESERVED_KEYS[].why`). */
  readonly reservedFor?: string
}

/** One scope resolved. */
export interface ResolvedScope {
  /** Every action's list in effect, by action id. */
  readonly bindings: ReadonlyMap<string, readonly KeyBinding[]>
  /** Only the actions whose list differs from their defaults (what `setKeymap` takes). */
  readonly keymap: Keymap
  readonly notApplied: readonly NotAppliedBinding[]
}

export const sameBindings = (a: readonly KeyBinding[], b: readonly KeyBinding[]) =>
  a.length === b.length && a.every((binding, index) => sameBinding(binding, b[index]!))

/** A binding a saved row may hold: a chord of two letters or digits, or a key. */
export const isStorableBinding = (binding: KeyBinding) =>
  isChord(binding) ? /^[a-z0-9]{2}$/.test(binding.chord) : binding.key.length > 0

/** One scope's actions with the layers applied and checked (see the module comment). */
export function resolveScope(
  scope: AppKeyScope,
  definitions: readonly KeyRowDefinition[],
  layers: KeymapLayers,
): ResolvedScope {
  const claims = new Map<string, KeyRowDefinition[]>()
  const claimedBy = (binding: KeyBinding, definition: KeyRowDefinition) =>
    (claims.get(bindingId(binding)) ?? []).find(
      (holder) => holder.id !== definition.id && !keysCoexist(holder, definition),
    )
  const claim = (binding: KeyBinding, definition: KeyRowDefinition) => {
    const id = bindingId(binding)
    claims.set(id, [...(claims.get(id) ?? []), definition])
  }
  const bindings = new Map<string, readonly KeyBinding[]>()
  const changed: { definition: KeyRowDefinition; source: RowSource }[] = []
  for (const definition of definitions) {
    const source = rowSourceOf(scope, definition, layers)
    if (source && !sameBindings(source.bindings, defaultBindingsOf(definition)))
      changed.push({ definition, source })
    else {
      const list = defaultBindingsOf(definition)
      bindings.set(definition.id, list)
      for (const binding of list) claim(binding, definition)
    }
  }
  const notApplied: NotAppliedBinding[] = []
  for (const { definition, source } of changed) {
    const kept: KeyBinding[] = []
    const refuse = (binding: KeyBinding, reason: NotAppliedReason, extra = {}) =>
      notApplied.push({
        rowId: source.rowId,
        scope,
        actionId: definition.id,
        binding,
        reason,
        ...extra,
      })
    for (const binding of source.bindings) {
      if (kept.some((other) => sameBinding(other, binding))) continue
      if (!isStorableBinding(binding)) {
        refuse(binding, 'invalid')
        continue
      }
      const reserved = reservedKey(binding)
      if (reserved && (!reserved.owner || reserved.owner !== definition.command)) {
        refuse(binding, 'reserved', { reservedFor: reserved.why })
        continue
      }
      const holder = claimedBy(binding, definition)
      if (holder) {
        refuse(binding, 'clash', { owner: holder.id })
        continue
      }
      kept.push(binding)
      claim(binding, definition)
    }
    if (kept.length === 0 && source.bindings.length > 0)
      for (const binding of defaultBindingsOf(definition))
        if (!claimedBy(binding, definition)) {
          kept.push(binding)
          claim(binding, definition)
        }
    bindings.set(definition.id, kept)
  }
  const keymap: Record<string, readonly KeyBinding[]> = {}
  for (const definition of definitions) {
    const list = bindings.get(definition.id) ?? []
    if (!sameBindings(list, defaultBindingsOf(definition))) keymap[definition.id] = list
  }
  return { bindings, keymap, notApplied }
}

/** The layers of a saved value (the device override merged in already, or given apart). */
export function keymapLayers(
  value: KeyboardBindings,
  tables: KeyTables,
  override: KeyboardRows = {},
): KeymapLayers {
  return { override, value: value.rows, preset: presetRowsFor(value.preset ?? 'auxx', tables) }
}

// ---- Keeping the keymaps in step ------------------------------------------------------------

const KEYBOARD_PREFERENCE = 'keyboard.bindings'

let started: { store: PreferenceStore; stop: () => void } | null = null
const lastKeymaps = new Map<AppKeyScope, string>()
let notAppliedNow: readonly NotAppliedBinding[] = []
const notAppliedListeners = new Set<() => void>()

/** Resolves every registered table from the store's value (override merged) and sets the keymaps. */
export function applyKeyboardPreference(store: PreferenceStore = preferenceStore()): void {
  const value = store.get(KEYBOARD_PREFERENCE)
  const tables = keyTables()
  const layers = keymapLayers(value, tables)
  const notApplied: NotAppliedBinding[] = []
  for (const [scope, definitions] of Object.entries(tables) as [
    AppKeyScope,
    readonly KeyRowDefinition[],
  ][]) {
    const resolved = resolveScope(scope, definitions, layers)
    notApplied.push(...resolved.notApplied)
    const empty = Object.keys(resolved.keymap).length === 0
    const text = empty ? '' : JSON.stringify(resolved.keymap)
    if ((lastKeymaps.get(scope) ?? '') === text) continue
    lastKeymaps.set(scope, text)
    setKeymap(scope, empty ? null : resolved.keymap)
  }
  if (JSON.stringify(notApplied) !== JSON.stringify(notAppliedNow)) {
    notAppliedNow = notApplied
    for (const listener of [...notAppliedListeners]) listener()
  }
}

/**
 * Keeps the keymaps in step with `keyboard.bindings` and the registered tables (once per store;
 * each app's `useAppKeymap` calls it at startup). Returns the stop.
 */
export function startKeyboardBindings(store: PreferenceStore = preferenceStore()): () => void {
  if (started?.store === store) return started.stop
  started?.stop()
  const update = () => applyKeyboardPreference(store)
  const stopStore = store.subscribe(update)
  const stopTables = subscribeKeyTables(update)
  update()
  const stop = () => {
    stopStore()
    stopTables()
    if (started?.store === store) started = null
  }
  started = { store, stop }
  return stop
}

/** The bindings not applied in the keymaps in effect now (the Keyboard page's *Not applied*). */
export const currentNotApplied = (): readonly NotAppliedBinding[] => notAppliedNow

export function subscribeNotApplied(listener: () => void): () => void {
  notAppliedListeners.add(listener)
  return () => notAppliedListeners.delete(listener)
}

/** Tests only: forget what was set. */
export function resetKeyboardBindingsForTests(): void {
  started?.stop()
  started = null
  for (const scope of lastKeymaps.keys()) setKeymap(scope, null)
  lastKeymaps.clear()
  notAppliedNow = []
}
