/**
 * The color popover's per-user state: `localStorage` `auxx-color-palettes` version 1, like the Tool
 * Chest, shared by the PDF app and the builder (same origin): the Recent list, the last palette
 * chosen, the palette **+** added to last, and the personal palettes (`ColorPalette`, edited by
 * `applyPaletteCommand`). Changes are saved at once and are not undoable. With storage missing or
 * full the state lives in this tab only; a stored value this build cannot read (corrupt, another
 * version) is treated as empty and is not overwritten until the next change. Other tabs' writes
 * arrive through the `storage` event.
 */
import { useSyncExternalStore } from 'react'
import { COLOR_PICKER } from '../../config/color-picker-policy'
import {
  applyPaletteCommand,
  type ColorPalette,
  type PaletteCommand,
  paletteListErrors,
} from '../../config/color-palette'
import { isHexColor } from './color'
import { pushRecentColor, RECENT_COLOR_LIMIT } from './recent'

export const COLOR_PALETTES_KEY = 'auxx-color-palettes'
export const COLOR_PALETTES_VERSION = 1

export interface PersonalColorState {
  /** Most recent first, at most `RECENT_COLOR_LIMIT`, lowercase `#rrggbb`. */
  recent: readonly string[]
  /** The palette chosen last in the dropdown (`default`, `recent`, `theme` or a palette id). */
  lastPalette?: string
  /** The saved palette **+** added a color to last (the default of its "Add to" choice). */
  lastTarget?: string
  /** The user's palettes ("Global"), at most `COLOR_PICKER.maxPalettes`. */
  palettes: readonly ColorPalette[]
}

export const EMPTY_PERSONAL_COLORS: PersonalColorState = { recent: [], palettes: [] }

/** Storage the state is written to (tests pass a map). */
export interface ColorStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const browserStorage = (): ColorStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** A stored value → state; null when it is not a readable version 1 value. */
export function parsePersonalColors(raw: unknown): PersonalColorState | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (value.version !== COLOR_PALETTES_VERSION) return null
  const recent = Array.isArray(value.recent)
    ? value.recent
        .filter((entry): entry is string => typeof entry === 'string' && isHexColor(entry))
        .slice(0, RECENT_COLOR_LIMIT)
    : []
  // Each palette is kept only when it is valid on its own (ids unique); the rest is ignored.
  const palettes: ColorPalette[] = []
  if (Array.isArray(value.palettes))
    for (const palette of value.palettes as unknown[])
      if (
        palettes.length < COLOR_PICKER.maxPalettes &&
        paletteListErrors([...palettes, palette]).length === 0
      )
        palettes.push(palette as ColorPalette)
  const state: PersonalColorState = { recent: [...new Set(recent)], palettes }
  if (typeof value.lastPalette === 'string') state.lastPalette = value.lastPalette
  if (typeof value.lastTarget === 'string') state.lastTarget = value.lastTarget
  return state
}

export function readPersonalColors(
  storage: ColorStorage | null = browserStorage(),
): PersonalColorState {
  try {
    const text = storage?.getItem(COLOR_PALETTES_KEY)
    if (text) return parsePersonalColors(JSON.parse(text)) ?? EMPTY_PERSONAL_COLORS
  } catch {
    // Unreadable: empty.
  }
  return EMPTY_PERSONAL_COLORS
}

/** Writes the state, keeping fields a later version of this store added; false when refused. */
export function writePersonalColors(
  state: PersonalColorState,
  storage: ColorStorage | null = browserStorage(),
): boolean {
  try {
    if (!storage) return false
    let kept: Record<string, unknown> = {}
    try {
      const previous = JSON.parse(storage.getItem(COLOR_PALETTES_KEY) ?? 'null')
      if (previous && typeof previous === 'object' && previous.version === COLOR_PALETTES_VERSION)
        kept = previous
    } catch {
      // Unreadable: replaced.
    }
    storage.setItem(
      COLOR_PALETTES_KEY,
      JSON.stringify({ ...kept, ...state, version: COLOR_PALETTES_VERSION }),
    )
    return true
  } catch {
    return false
  }
}

export interface PersonalColorStore {
  get(): PersonalColorState
  /** Moves `color` to the front of Recent (tokens and None are ignored). */
  addRecent(color: string | null): void
  setLastPalette(id: string): void
  setLastTarget(id: string): void
  /** One palette edit, saved at once (not undoable); returns the refusal or null. */
  runPalette(command: PaletteCommand): string | null
  /** Reads storage again (another tab wrote it). */
  reload(): void
  subscribe(listener: () => void): () => void
}

export function createPersonalColorStore(
  storage: ColorStorage | null = browserStorage(),
): PersonalColorStore {
  let current: PersonalColorState | null = null
  const listeners = new Set<() => void>()
  const get = () => {
    current ??= readPersonalColors(storage)
    return current
  }
  const set = (next: PersonalColorState) => {
    current = next
    writePersonalColors(next, storage)
    for (const listener of listeners) listener()
  }
  return {
    get,
    addRecent(color) {
      const state = get()
      const recent = pushRecentColor(state.recent, color)
      if (recent.join() !== state.recent.join()) set({ ...state, recent })
    },
    setLastPalette(id) {
      const state = get()
      if (state.lastPalette !== id) set({ ...state, lastPalette: id })
    },
    setLastTarget(id) {
      const state = get()
      if (state.lastTarget !== id) set({ ...state, lastTarget: id })
    },
    runPalette(command) {
      const state = get()
      try {
        set({ ...state, palettes: applyPaletteCommand(state.palettes, command) })
        return null
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
    reload() {
      current = readPersonalColors(storage)
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let appStore: PersonalColorStore | null = null

/** The app's store (browser storage), with other tabs' writes followed. */
export function personalColorStore(): PersonalColorStore {
  if (appStore) return appStore
  const store = createPersonalColorStore()
  appStore = store
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (event) => {
      if (event.key === COLOR_PALETTES_KEY) store.reload()
    })
  return store
}

export function usePersonalColors(
  store: PersonalColorStore = personalColorStore(),
): PersonalColorState {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
