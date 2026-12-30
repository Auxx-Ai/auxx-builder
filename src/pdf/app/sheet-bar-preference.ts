/**
 * The sheet bar's preference: whether it shows on the pages tiles, at which edge, its height in
 * whole lines and its own view, one for every tile, in a store of its own as the Page rail's
 * (`page-rail-preference.ts`), so a drag of its edge or a change of its view renders only what
 * reads it, never `PdfApp`. Only the `sheetBar` field is written, over the stored value as it is
 * then (`writePdfFrameFields`), so no other writer's fields go back older; it is read when present,
 * so no version step.
 *
 * One store per browser, made on first use; tests make their own with a storage.
 */
import { useMemo } from 'react'
import { browserStorage } from '../../shell/preference-values'
import { SectionStateStore, useSectionStore } from '../../ui/section-state'
import {
  createFramePreferenceStore,
  type FramePreferenceStorage,
  sharedOnFirstUse,
} from './frame-preference-store'
import {
  type PdfSheetBarPreferences,
  readPdfFramePreferences,
  restoreSheetBar,
  writePdfFrameFields,
} from './preferences'

export type PdfSheetBarStore = SectionStateStore<Readonly<PdfSheetBarPreferences>>

export function createPdfSheetBarStore(
  storage: FramePreferenceStorage = browserStorage(),
  schedule?: (flush: () => void) => void,
): PdfSheetBarStore {
  return createFramePreferenceStore(
    () => readPdfFramePreferences(storage).sheetBar,
    (sheetBar) => writePdfFrameFields(storage, { sheetBar }),
    schedule,
  )
}

/** The browser's store, made on first use. */
export const pdfSheetBarStore = sharedOnFirstUse(() => createPdfSheetBarStore())

/**
 * `preferences` with `patch` applied, read as a saved value (an unknown value falls back to the
 * default, `lines` is clamped); the same object when nothing changes, so the store neither notifies
 * nor writes.
 */
export function withPdfSheetBarPatch(
  preferences: Readonly<PdfSheetBarPreferences>,
  patch: Partial<PdfSheetBarPreferences>,
): Readonly<PdfSheetBarPreferences> {
  const next = restoreSheetBar({ ...preferences, ...patch })
  const same =
    next.shown === preferences.shown &&
    next.position === preferences.position &&
    next.lines === preferences.lines &&
    next.view.mode === preferences.view.mode &&
    next.view.size === preferences.view.size
  return same ? preferences : next
}

/** Changes the sheet bar preference of `store` (default: the browser's). */
export function updatePdfSheetBar(
  patch: Partial<PdfSheetBarPreferences>,
  store: PdfSheetBarStore = pdfSheetBarStore(),
): void {
  store.update((value) => withPdfSheetBarPatch(value, patch))
}

/** View › Sheet bar: shows or hides the bar in every pages tile. */
export function togglePdfSheetBar(store: PdfSheetBarStore = pdfSheetBarStore()): void {
  store.update((value) => withPdfSheetBarPatch(value, { shown: !value.shown }))
}

/** The sheet bar preference as of now, for event handlers (not a subscription). */
export const pdfSheetBarNow = (
  store: PdfSheetBarStore = pdfSheetBarStore(),
): Readonly<PdfSheetBarPreferences> => store.getValue()

export interface SheetBarPreference extends Readonly<PdfSheetBarPreferences> {
  set: (patch: Partial<PdfSheetBarPreferences>) => void
}

/** The sheet bar preference and its setter, rendered again when it changes. */
export function useSheetBarPreference(
  store: PdfSheetBarStore = pdfSheetBarStore(),
): SheetBarPreference {
  const value = useSectionStore(store, (current) => current as Readonly<PdfSheetBarPreferences>)
  return useMemo(
    () => ({ ...value, set: (patch) => updatePdfSheetBar(patch, store) }),
    [value, store],
  )
}

/** Whether the bar shows, rendered again only when that changes (not on its height or view). */
export function useSheetBarShown(store: PdfSheetBarStore = pdfSheetBarStore()): boolean {
  return useSectionStore(store, (value) => (value as Readonly<PdfSheetBarPreferences>).shown)
}

/** The tile's edge the bar shows on, null while it is off (not on its height or view either). */
export function useSheetBarEdge(
  store: PdfSheetBarStore = pdfSheetBarStore(),
): PdfSheetBarPreferences['position'] | null {
  return useSectionStore(store, (current) => {
    const { shown, position } = current as Readonly<PdfSheetBarPreferences>
    return shown ? position : null
  })
}
