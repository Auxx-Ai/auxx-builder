/**
 * Presets: named sets of preference values for people coming from another program, shown as tiles
 * at the top of Selection & mouse. Choosing one writes its values in every app (a split row is
 * joined first); `presetMatch` tells which preset the current values are, or which one they are
 * closest to (*Custom · based on Revit*). Once there is a Keyboard page the presets set its
 * shortcuts too (UP10).
 *
 * A preset names only the rows it decides; the page's other rows (Select locked items, Select by
 * face, Select through) are neither written nor compared, so choosing a preset never undoes them.
 * No preset decides the Double-click rows: the first-run question applies a preset, and the chooser
 * must still ask everyone once.
 *
 * The keymap: each preset names a keyboard preset too, written as `keyboard.bindings` `{ preset,
 * rows: {} }` (the changed rows cleared; confirm with `presetReplaceCount` first). Auxx is today's
 * keys and the defaults, so it is the first tile and the defaults match it exactly. The match
 * counts the keyboard as one value plus one per changed row: any changed row makes the tile *Custom
 * · based on X*. No React here; the tiles are `src/shell/ui/preferences/preset-tiles.tsx`.
 */
import { PREFERENCE_DEFINITIONS, type PreferenceId, type PreferenceValues } from './registry'
import { type PreferenceStore, preferenceStore } from './store'
import type { KeyboardPresetId } from '../keyboard/bindings'
import type { PreferenceApp, PreferencePageId } from './types'

export type PreferencePresetId = KeyboardPresetId

/** One key and what it does, as the tile's keycaps show it. `meta` is ⌘ on a Mac, else Ctrl. */
export interface PresetKey {
  key: 'meta' | 'shift'
  text: string
}

export interface PreferencePreset {
  id: PreferencePresetId
  label: string
  page: PreferencePageId
  /** The rows the preset decides, with their value in every app. */
  values: { readonly [K in PreferenceId]?: PreferenceValues[K] }
  /** The keymap it sets (KB8): its rows are derived in `src/shell/keyboard/preset-rows.ts`. */
  keyboard: KeyboardPresetId
  /** The tile's lines, in order. */
  keys: readonly PresetKey[]
}

/**
 * Auxx first: it is the defaults (the Revit selection keys of UP1 and today's shortcuts, KB8), and
 * the closest-match ties go to it; then Revit. AutoCAD later.
 */
export const PREFERENCE_PRESETS: readonly PreferencePreset[] = [
  {
    id: 'auxx',
    label: 'Auxx',
    page: 'selection',
    values: { 'selection.modifiers': 'revit' },
    keyboard: 'auxx',
    keys: [
      { key: 'meta', text: 'adds' },
      { key: 'shift', text: 'removes' },
    ],
  },
  {
    id: 'revit',
    label: 'Revit',
    page: 'selection',
    values: { 'selection.modifiers': 'revit' },
    keyboard: 'revit',
    keys: [
      { key: 'meta', text: 'adds' },
      { key: 'shift', text: 'removes' },
    ],
  },
  {
    // UP19: the earlier `'toggle'` scheme, as the PDF app worked before October 26. To be checked
    // against Revu before the preset ships (the owner's); adjust the scheme, not the tile.
    id: 'bluebeam',
    label: 'Bluebeam',
    page: 'selection',
    values: { 'selection.modifiers': 'toggle' },
    keyboard: 'bluebeam',
    keys: [
      { key: 'shift', text: 'adds' },
      { key: 'meta', text: 'toggles' },
    ],
  },
]

export function preferencePreset(id: PreferencePresetId): PreferencePreset {
  const preset = PREFERENCE_PRESETS.find((candidate) => candidate.id === id)
  if (!preset) throw new Error(`Unknown preset ${id}`)
  return preset
}

/** The apps a value is read for: each app of a builder-and-PDF row, else the one read. */
const appsOf = (id: PreferenceId): readonly (PreferenceApp | undefined)[] => {
  const apps = PREFERENCE_DEFINITIONS[id].apps
  return apps === 'all' ? [undefined] : apps
}

const entriesOf = (preset: PreferencePreset) =>
  Object.entries(preset.values) as [PreferenceId, unknown][]

/** How many of the preset's values (one per row and app) the current ones equal, of how many. */
function score(
  preset: PreferencePreset,
  store: Pick<PreferenceStore, 'get'>,
): { equal: number; total: number } {
  let equal = 0
  let total = 0
  for (const [id, value] of entriesOf(preset)) {
    for (const app of appsOf(id)) {
      total += 1
      if (Object.is(store.get(id, app), value)) equal += 1
    }
  }
  // The keymap: its preset, and each changed row against it.
  const keyboard = store.get('keyboard.bindings')
  total += 1 + Object.keys(keyboard.rows).length
  if ((keyboard.preset ?? 'auxx') === preset.keyboard) equal += 1
  return { equal, total }
}

/**
 * The preset the values are (`custom` false), or the one they are closest to (`custom` true, the
 * tile's *Custom · based on X* with Back to X, UP10). Closest: most equal values; a tie goes to the
 * earlier preset (Revit). Which preset was chosen last is not remembered.
 */
export interface PresetMatch {
  preset: PreferencePreset
  custom: boolean
}

export function presetMatch(
  store: Pick<PreferenceStore, 'get'> = preferenceStore(),
  presets: readonly PreferencePreset[] = PREFERENCE_PRESETS,
): PresetMatch {
  let best: { preset: PreferencePreset; equal: number } | null = null
  for (const preset of presets) {
    const { equal, total } = score(preset, store)
    if (equal === total) return { preset, custom: false }
    if (!best || equal > best.equal) best = { preset, equal }
  }
  if (!best) throw new Error('No presets')
  return { preset: best.preset, custom: true }
}

/**
 * Writes the preset's values in every app: a split row is joined and then written, so both apps
 * take the preset's value (a value equal to the default is a reset, as every write of one).
 */
export function applyPreset(
  preset: PreferencePreset,
  store: PreferenceStore = preferenceStore(),
): void {
  for (const [id, value] of entriesOf(preset)) {
    if (store.state(id).split) store.join(id)
    store.set(id, value as PreferenceValues[typeof id])
  }
  // The keymap: the preset, the changed rows cleared (KB8); this device's overrides stay.
  store.set(
    'keyboard.bindings',
    preset.keyboard === 'auxx' ? { rows: {} } : { preset: preset.keyboard, rows: {} },
  )
}

/** The answers to the first-run question "Which software do you use most?" (UP13). */
export type SoftwareAnswer = 'revit' | 'bluebeam' | 'other'

/** The preset an answer picks; Other picks none (the defaults stay, Auxx's). */
export const presetForSoftware = (answer: SoftwareAnswer): PreferencePreset | undefined =>
  answer === 'other' ? undefined : preferencePreset(answer)
