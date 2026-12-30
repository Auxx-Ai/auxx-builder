/**
 * The guide lines' view preferences, per browser and never saved in the PDF: View › Show guide
 * lines (`GV`) and the guide-line color (cyan by default). Saved under `auxx-pdf-guide-lines`
 * (version 1) in a small store outside React state, so a switch renders only what reads it. The
 * snap switch is a preference of the registry (`snapping.snapGuideLines`); the Select guide lines
 * filter of RG12 became the Guide lines pick group (`selection.pdfExcludedGroups`), whose registry
 * entry reads the old `selectable` field once.
 */
import { useSyncExternalStore } from 'react'
import { browserStorage } from '../../shell/preference-values'
import { isMarkupColor } from '../model/markup-validation'

export const PDF_GUIDE_LINE_PREFERENCE_KEY = 'auxx-pdf-guide-lines'
export const PDF_GUIDE_LINE_PREFERENCE_VERSION = 1

/** Cyan: apart from the selection blue and every markup default (RG14). */
export const DEFAULT_GUIDE_LINE_COLOR = '#00b8d4'

export interface PdfGuideLinePreferences {
  /** View › Show guide lines: drawn, picked and snapped to (off: none of them). */
  show: boolean
  /** The color of guide lines without their own (`#rrggbb`). */
  color: string
}

export const DEFAULT_GUIDE_LINE_PREFERENCES: Readonly<PdfGuideLinePreferences> = Object.freeze({
  show: true,
  color: DEFAULT_GUIDE_LINE_COLOR,
})

/** The stored preferences, the defaults for anything missing or unreadable. */
export function readGuideLinePreferences(
  storage: Pick<Storage, 'getItem'>,
): Readonly<PdfGuideLinePreferences> {
  try {
    const raw = storage.getItem(PDF_GUIDE_LINE_PREFERENCE_KEY)
    if (!raw) return DEFAULT_GUIDE_LINE_PREFERENCES
    const value = JSON.parse(raw) as Partial<PdfGuideLinePreferences> & { version?: number }
    if (value.version !== PDF_GUIDE_LINE_PREFERENCE_VERSION) return DEFAULT_GUIDE_LINE_PREFERENCES
    return {
      show: typeof value.show === 'boolean' ? value.show : true,
      color:
        typeof value.color === 'string' && isMarkupColor(value.color.toLowerCase())
          ? value.color.toLowerCase()
          : DEFAULT_GUIDE_LINE_COLOR,
    }
  } catch {
    return DEFAULT_GUIDE_LINE_PREFERENCES
  }
}

export function writeGuideLinePreferences(
  storage: Pick<Storage, 'setItem'>,
  preferences: PdfGuideLinePreferences,
): void {
  try {
    storage.setItem(
      PDF_GUIDE_LINE_PREFERENCE_KEY,
      JSON.stringify({ version: PDF_GUIDE_LINE_PREFERENCE_VERSION, ...preferences }),
    )
  } catch {
    // A full or blocked storage keeps the switch for this session only.
  }
}

export interface PdfGuideLinePreferenceStore {
  get(): Readonly<PdfGuideLinePreferences>
  set(patch: Partial<PdfGuideLinePreferences>): void
  subscribe(listener: () => void): () => void
}

/** A store over `storage`: read once, written on every change. */
export function createGuideLinePreferenceStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
): PdfGuideLinePreferenceStore {
  let state: Readonly<PdfGuideLinePreferences> | null = null
  const listeners = new Set<() => void>()
  const get = () => {
    state ??= readGuideLinePreferences(storage)
    return state
  }
  return {
    get,
    set(patch) {
      const current = get()
      const next = { ...current, ...patch }
      if (next.show === current.show && next.color === current.color) return
      state = next
      writeGuideLinePreferences(storage, next)
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let shared: PdfGuideLinePreferenceStore | null = null

/** The browser's guide-line preferences, made on first use. */
export function pdfGuideLinePreferences(): PdfGuideLinePreferenceStore {
  shared ??= createGuideLinePreferenceStore()
  return shared
}

/** The browser's guide-line preferences in a component. */
export function useGuideLinePreferences(
  store: PdfGuideLinePreferenceStore = pdfGuideLinePreferences(),
): Readonly<PdfGuideLinePreferences> {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
