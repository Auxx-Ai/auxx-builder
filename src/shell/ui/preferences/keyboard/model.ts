/**
 * The Keyboard page's pure parts: the filters, search by name or by key, the rows grouped by ribbon
 * tab and group, captions, and the words for refusals, clashes and keys not applied. No React; the
 * rows come from `keyboardRows` (`src/shell/keyboard/editing.ts`).
 */
import {
  bindingMode,
  formatBinding,
  KEY_MODE_NOTES,
  type KeyBinding,
  type KeyPlatform,
  RESERVED_KEYS,
  sameKey,
} from '../../../actions/keys'
import { PDF_ONLY } from '../../../../config/app-edition'
import type { AppKeyScope, KeyboardPresetId } from '../../../keyboard/bindings'
import type { InvalidBindingReason, KeyboardRow, RecordResult } from '../../../keyboard/editing'
import type { NotAppliedBinding } from '../../../keyboard/resolve'
import type { KeyTables } from '../../../keyboard/tables'

/** The page's filter buttons: All, one app, or the changed rows. */
export type KeyboardFilter = 'all' | AppKeyScope | 'changed'

const ALL_FILTERS: readonly { id: KeyboardFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'builder', label: 'Builder' },
  { id: 'pdf', label: 'PDF' },
  { id: 'estimator', label: 'Estimator' },
  { id: 'changed', label: 'Changed' },
]

export const KEYBOARD_FILTERS = ALL_FILTERS.filter(
  ({ id }) => !PDF_ONLY || (id !== 'builder' && id !== 'estimator'),
)

export const APP_LABELS: Record<AppKeyScope, string> = {
  builder: 'Builder',
  pdf: 'PDF',
  estimator: 'Estimator',
}

export const PRESET_LABELS: Record<KeyboardPresetId, string> = {
  auxx: 'Auxx',
  revit: 'Revit',
  bluebeam: 'Bluebeam',
}

/** A row the Changed filter keeps: changed, set on this device, or with a key not applied. */
export const isRowChanged = (row: KeyboardRow) =>
  row.changed || row.overridden || row.notApplied.length > 0

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean)

/**
 * The rows the filter, the name search and the key search leave. `key`: a key pressed into the
 * search with ⌨ on, matched against the keys in effect (the command that owns it).
 */
export function filterKeyboardRows(
  rows: readonly KeyboardRow[],
  { filter, query = '', key }: { filter: KeyboardFilter; query?: string; key?: KeyBinding | null },
): KeyboardRow[] {
  const searched = words(query)
  return rows.filter((row) => {
    if (filter === 'changed' ? !isRowChanged(row) : filter !== 'all' && !row.apps.includes(filter))
      return false
    // By key, whatever the mode: ⌘G finds Group and Find next.
    if (key) return row.bindings.some((held) => sameKey(held, key))
    if (searched.length === 0) return true
    const label = row.label.toLowerCase()
    return searched.every((word) => label.includes(word))
  })
}

/** `modify-selection` → `Modify selection`. */
export const titleOfId = (id: string) => {
  const text = id.replace(/[-_.]+/g, ' ').trim()
  return text ? text[0]!.toUpperCase() + text.slice(1) : text
}

/** A card of the page: the rows of one ribbon tab and group (else of one menu). */
export interface KeyboardRowGroup {
  readonly id: string
  readonly title: string
  readonly rows: readonly KeyboardRow[]
}

/** The menu an action is in (rows with no ribbon place are grouped by it). */
function menuOf(tables: KeyTables, row: KeyboardRow): string | undefined {
  for (const [scope, actionId] of Object.entries(row.actionIds) as [AppKeyScope, string][]) {
    const menu = tables[scope]?.find((definition) => definition.id === actionId)?.menu
    if (menu) return menu
  }
  return undefined
}

/**
 * Rows grouped by the ribbon tab and group they sit in, so the page reads like the ribbon; rows
 * with no place by their menu; the rest under Other. Groups in the order their first row comes.
 */
export function groupKeyboardRows(
  rows: readonly KeyboardRow[],
  tables: KeyTables,
): KeyboardRowGroup[] {
  const groups = new Map<string, { title: string; rows: KeyboardRow[] }>()
  for (const row of rows) {
    let id: string
    let title: string
    if (row.tab) {
      id = `tab:${row.tab}/${row.group ?? ''}`
      title = row.group ? `${titleOfId(row.tab)} › ${titleOfId(row.group)}` : titleOfId(row.tab)
    } else {
      const menu = menuOf(tables, row)
      id = menu ? `menu:${menu}` : 'other'
      title = menu ? titleOfId(menu) : 'Other'
    }
    const group = groups.get(id)
    if (group) group.rows.push(row)
    else groups.set(id, { title, rows: [row] })
  }
  return [...groups].map(([id, group]) => ({ id, ...group }))
}

/** The row's caption: *Builder & PDF* on a linked row, *All* on a global one, else its app. */
export function rowCaption(row: KeyboardRow): string {
  if (row.global) return 'All'
  const apps = row.apps.map((app) => APP_LABELS[app]).join(' & ')
  return row.split ? `${apps} · set separately` : apps
}

const INVALID_TEXT: Record<InvalidBindingReason, string> = {
  'three-letters': 'Use one key or two letters.',
  'shift-letter': 'Shift with a letter alone is taken by typing.',
  'tool-key': 'Space, Tab, Enter and Escape belong to the running tool.',
  'not-a-key': 'That key cannot be used.',
  'unknown-row': 'This command is not available.',
}

/** A key in words, with its mode for a mode binding: `⌘G in search mode` (FN15). */
export function keyText(binding: KeyBinding, platform?: KeyPlatform): string {
  const mode = bindingMode(binding)
  const key = formatBinding(binding, platform)
  return mode ? `${key} ${KEY_MODE_NOTES[mode]}` : key
}

/** Why a recorded key was refused, as the row's inline line. */
export function refusalText(
  result: Exclude<RecordResult, { status: 'ok' } | { status: 'clash' }>,
  binding: KeyBinding,
  platform?: KeyPlatform,
): string {
  if (result.status === 'invalid') return INVALID_TEXT[result.reason]
  return `${keyText(binding, platform)} is kept for ${result.reservedFor}.`
}

/** A clash's line (KB4): *MV is Move's*. */
export const clashText = (binding: KeyBinding, ownerLabel: string, platform?: KeyPlatform) =>
  `${keyText(binding, platform)} is ${ownerLabel}’s`

/** The label of an action of a scope. */
export function actionLabel(tables: KeyTables, scope: AppKeyScope, actionId: string): string {
  const definition = tables[scope]?.find((candidate) => candidate.id === actionId)
  if (!definition) return actionId
  if (typeof definition.label === 'string') return definition.label
  if (typeof definition.toolbar?.label === 'string') return definition.toolbar.label
  return actionId
}

/** A key not in effect, in words: *Not applied: ⌘⇧E is now Projects’*. */
export function notAppliedText(
  entry: NotAppliedBinding,
  tables: KeyTables,
  platform?: KeyPlatform,
): string {
  const key = keyText(entry.binding, platform)
  if (entry.reason === 'clash' && entry.owner)
    return `${key} is now ${actionLabel(tables, entry.scope, entry.owner)}’s`
  if (entry.reason === 'reserved') return `${key} is kept for ${entry.reservedFor ?? 'the app'}`
  return `${key} is not a key that can be used`
}

/** *Based on Revit · 2 changed* (Auxx's: *Auxx shortcuts*). */
export function basedOnText(preset: KeyboardPresetId, changed: number): string {
  const base = `Based on ${PRESET_LABELS[preset]}`
  return changed > 0 ? `${base} · ${changed} changed` : base
}

/** The reserved keys that belong to no command (⌘K, `/`, Escape, the browser's), for the foot. */
export const UNOWNED_RESERVED_KEYS = RESERVED_KEYS.filter((reserved) => !reserved.owner)
