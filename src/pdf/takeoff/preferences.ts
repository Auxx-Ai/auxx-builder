/**
 * The Conditions panel's per-browser preference: the quantity columns the panel hides for every
 * condition, in `localStorage` as `auxx-pdf-takeoff` v1. Quantity 1 always shows. Since preferences
 * the columns are the preference `pdfMarkup.takeoffHiddenQuantities`, synced with the account and
 * still edited only in the panel; the old key is read once by the move and no longer written. TO-4
 * added Conditions for new PDFs (`newPdfTemplateId`); since PDF templates the default for new PDFs
 * is a flag on a library template, and the id is read only once from the old key, by the move
 * (`src/pdf/template/move.ts`), which then takes it out. Following the selection is the preference
 * `pdfMarkup.takeoffFollowSelection`, on by default: its own registry row, so no version step, and
 * a value saved without the field reads as on.
 */
import { useSyncExternalStore } from 'react'
import { preferenceStore } from '../../shell/preferences'

export const PDF_TAKEOFF_PREFERENCE_KEY = 'auxx-pdf-takeoff'
export const PDF_TAKEOFF_PREFERENCE_VERSION = 1

const PREFERENCE_ID = 'pdfMarkup.takeoffHiddenQuantities'
const FOLLOW_SELECTION_ID = 'pdfMarkup.takeoffFollowSelection'

export interface PdfTakeoffPreference {
  version: typeof PDF_TAKEOFF_PREFERENCE_VERSION
  /** Quantity columns hidden in the panel. */
  hiddenQuantities: (2 | 3)[]
  /** Whether the panel scrolls to the selected object's or the active condition's row. */
  followSelection: boolean
}

const empty = (): PdfTakeoffPreference => ({
  version: PDF_TAKEOFF_PREFERENCE_VERSION,
  hiddenQuantities: [],
  followSelection: true,
})

/** The valid part of a stored value; anything else is dropped. */
export function restoreTakeoffPreference(value: unknown): PdfTakeoffPreference {
  const out = empty()
  if (!value || typeof value !== 'object') return out
  const stored = value as Partial<PdfTakeoffPreference>
  if (stored.version !== PDF_TAKEOFF_PREFERENCE_VERSION) return out
  if (Array.isArray(stored.hiddenQuantities))
    out.hiddenQuantities = [...new Set(stored.hiddenQuantities)].filter(
      (n): n is 2 | 3 => n === 2 || n === 3,
    )
  if (typeof stored.followSelection === 'boolean') out.followSelection = stored.followSelection
  return out
}

let cached: {
  from: readonly (2 | 3)[]
  follow: boolean
  value: PdfTakeoffPreference
} | null = null

/** The preference, the same object until it changes (for `useSyncExternalStore`). */
export function readTakeoffPreference(): PdfTakeoffPreference {
  const hidden = preferenceStore().get(PREFERENCE_ID, 'pdf')
  const follow = preferenceStore().get(FOLLOW_SELECTION_ID, 'pdf')
  if (cached?.from !== hidden || cached.follow !== follow)
    cached = {
      from: hidden,
      follow,
      value: { ...empty(), hiddenQuantities: [...hidden], followSelection: follow },
    }
  return cached.value
}

export function writeTakeoffPreference(next: PdfTakeoffPreference): void {
  const restored = restoreTakeoffPreference(next)
  preferenceStore().set(PREFERENCE_ID, restored.hiddenQuantities, 'pdf')
  preferenceStore().set(FOLLOW_SELECTION_ID, restored.followSelection, 'pdf')
}

/** The preference, re-rendering when it changes. */
export function useTakeoffPreference(): PdfTakeoffPreference {
  return useSyncExternalStore(
    (listener) => preferenceStore().subscribe(listener),
    readTakeoffPreference,
    readTakeoffPreference,
  )
}
