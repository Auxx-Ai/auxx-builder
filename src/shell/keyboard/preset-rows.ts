/**
 * The rows each keyboard preset changes against Auxx's defaults, derived from the apps' tables so
 * they follow the defaults:
 *
 * - **Auxx**: none (the defaults).
 * - **Revit** (`REVIT_COMMANDS`): on the builder's rows (`builder:actionId`), each Revit default that
 *   differs from ours goes first, ours after it; a Revit key that is reserved (KB6), Shift with a
 *   letter, three letters long, or another builder command's is skipped. Global commands (`KY`)
 *   are left alone.
 * - **Bluebeam** (`BLUEBEAM_COMMANDS`): on the PDF app's rows (`pdf:actionId`), Revu's key first;
 *   a key another PDF command has by default moves (that command keeps its others).
 *
 * Pure; cached per preset and table.
 */
import { bindingId, isChord, type KeyBinding, reservedKey, sameBinding } from '../actions/keys'
import {
  type AppKeyScope,
  appRowId,
  GLOBAL_COMMANDS,
  type KeyboardPresetId,
  type KeyboardRows,
} from './bindings'
import { BLUEBEAM_COMMANDS } from './bluebeam-commands'
import { parseRevitShortcut, REVIT_COMMANDS } from './preset-commands'
import type { KeyRowDefinition, KeyTables } from './tables'

/** Shift with a letter and nothing else: taken by typing (the Record field refuses it too). */
export const isShiftLetter = (binding: KeyBinding) =>
  !isChord(binding) &&
  !!binding.shift &&
  !binding.mod &&
  !binding.alt &&
  /^[a-z]$/i.test(binding.key)

const defaultsOf = (definition: KeyRowDefinition): readonly KeyBinding[] =>
  definition.bindings ?? []

/** The Revit preset's builder rows. */
export function revitPresetRows(definitions: readonly KeyRowDefinition[]): KeyboardRows {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]))
  const taken = new Map<string, string>()
  for (const definition of definitions)
    for (const binding of defaultsOf(definition)) taken.set(bindingId(binding), definition.id)
  const added = new Map<string, KeyBinding[]>()
  for (const command of REVIT_COMMANDS) {
    const definition = byId.get(command.action)
    if (!definition || (definition.command && GLOBAL_COMMANDS.has(definition.command))) continue
    for (const text of command.shortcuts) {
      const parsed = parseRevitShortcut(text)
      if (!('binding' in parsed)) continue
      const binding = parsed.binding
      if (reservedKey(binding) || isShiftLetter(binding)) continue
      const holder = taken.get(bindingId(binding))
      if (holder) continue // ours already (the same key), or another command's
      taken.set(bindingId(binding), definition.id)
      added.set(definition.id, [...(added.get(definition.id) ?? []), binding])
    }
  }
  const rows: Record<string, readonly KeyBinding[]> = {}
  for (const [id, keys] of added)
    rows[appRowId('builder', id)] = [...keys, ...defaultsOf(byId.get(id)!)]
  return rows
}

/** The Bluebeam preset's PDF rows. */
export function bluebeamPresetRows(definitions: readonly KeyRowDefinition[]): KeyboardRows {
  const lists = new Map<string, KeyBinding[]>()
  const listOf = (definition: KeyRowDefinition) => {
    let list = lists.get(definition.id)
    if (!list) {
      list = [...defaultsOf(definition)]
      lists.set(definition.id, list)
    }
    return list
  }
  const byId = new Map(definitions.map((definition) => [definition.id, definition]))
  for (const command of BLUEBEAM_COMMANDS) {
    const definition = byId.get(command.action)
    if (!definition) continue
    const keys = command.keys.filter((binding) => !reservedKey(binding) && !isShiftLetter(binding))
    if (keys.length === 0) continue
    for (const binding of keys)
      for (const other of definitions) {
        if (other === definition) continue
        const current = lists.get(other.id) ?? defaultsOf(other)
        if (current.some((held) => sameBinding(held, binding)))
          lists.set(
            other.id,
            current.filter((held) => !sameBinding(held, binding)),
          )
      }
    const own = listOf(definition).filter((held) => !keys.some((key) => sameBinding(key, held)))
    lists.set(definition.id, [...keys, ...own])
  }
  const rows: Record<string, readonly KeyBinding[]> = {}
  for (const [id, list] of lists) rows[appRowId('pdf', id)] = list
  return rows
}

const cache = new Map<string, { tables: readonly unknown[]; rows: KeyboardRows }>()

/** The rows a preset changes, for the tables given (only the scopes it remaps need be there). */
export function presetRowsFor(preset: KeyboardPresetId, tables: KeyTables): KeyboardRows {
  if (preset === 'auxx') return {}
  const scope: AppKeyScope = preset === 'revit' ? 'builder' : 'pdf'
  const definitions = tables[scope]
  if (!definitions) return {}
  const cached = cache.get(preset)
  if (cached && cached.tables[0] === definitions) return cached.rows
  const rows = preset === 'revit' ? revitPresetRows(definitions) : bluebeamPresetRows(definitions)
  cache.set(preset, { tables: [definitions], rows })
  return rows
}
