/**
 * The PDF Navigator's preference (PDF Navigator plan, N1, N4, N9 to N11; frame preference version
 * 7) in a store outside React state, as the sidebar sections' (panel state plan): every page tile's
 * overlay, the sidebar section, the View menu and the context menu read it, and a grip drag or a
 * switch renders only what reads the changed field, not the app. Written once per task after
 * changes, only the `navigator` field over the stored value as it is then (`writePdfFrameFields`),
 * so the app's and the sidebar's frame fields are never put back older.
 *
 * One store per browser (N11), made on first use; tests make their own with a storage.
 */
import { browserStorage } from '../../shell/preference-values'
import { clamp01 } from '../../units/numbers'
import { SectionStateStore, useSectionStore } from '../../ui/section-state'
import {
  createFramePreferenceStore,
  type FramePreferenceStorage,
  sharedOnFirstUse,
} from './frame-preference-store'
import {
  type PdfNavigatorCorner,
  type PdfNavigatorPreferences,
  readPdfFramePreferences,
  writePdfFrameFields,
} from './preferences'

export type PdfNavigatorStore = SectionStateStore<Readonly<PdfNavigatorPreferences>>

/** A navigator store over `storage`: read once from the frame preference, written per task. */
export function createPdfNavigatorStore(
  storage: FramePreferenceStorage = browserStorage(),
  schedule?: (flush: () => void) => void,
): PdfNavigatorStore {
  return createFramePreferenceStore(
    () => readPdfFramePreferences(storage).navigator,
    (navigator) => writePdfFrameFields(storage, { navigator }),
    schedule,
  )
}

/** The browser's navigator store, made on first use. */
export const pdfNavigatorStore = sharedOnFirstUse(() => createPdfNavigatorStore())

/**
 * `preferences` with `patch` applied; the same object when nothing changes (so the store neither
 * notifies nor writes). A corner clears the position; a position clears the corner.
 */
export function withPdfNavigatorPatch(
  preferences: Readonly<PdfNavigatorPreferences>,
  patch: Partial<PdfNavigatorPreferences>,
): Readonly<PdfNavigatorPreferences> {
  const next: PdfNavigatorPreferences = { ...preferences, ...patch }
  if (patch.corner) next.position = null
  else if (patch.position && patch.corner === undefined) next.corner = null
  const same =
    next.overlay === preferences.overlay &&
    next.corner === preferences.corner &&
    next.size === preferences.size &&
    next.markups === preferences.markups &&
    next.autoHide === preferences.autoHide &&
    (next.position === preferences.position ||
      (next.position !== null &&
        preferences.position !== null &&
        next.position.x === preferences.position.x &&
        next.position.y === preferences.position.y))
  return same ? preferences : next
}

/** Changes the navigator preference of `store` (default: the browser's). */
export function updatePdfNavigator(
  patch: Partial<PdfNavigatorPreferences>,
  store: PdfNavigatorStore = pdfNavigatorStore(),
): void {
  store.update((value) => withPdfNavigatorPatch(value, patch))
}

/** Snaps the overlay to `corner` (N9). */
export const setPdfNavigatorCorner = (corner: PdfNavigatorCorner, store?: PdfNavigatorStore) =>
  updatePdfNavigator({ corner }, store)

/** Leaves the overlay where it was dropped: its top-left as a fraction of the tile (N9). */
export const setPdfNavigatorPosition = (
  position: { x: number; y: number },
  store?: PdfNavigatorStore,
) =>
  updatePdfNavigator(
    {
      position: { x: clamp01(position.x), y: clamp01(position.y) },
    },
    store,
  )

/** The navigator preference, rendered again when it changes. */
export function usePdfNavigator(
  store: PdfNavigatorStore = pdfNavigatorStore(),
): Readonly<PdfNavigatorPreferences> {
  return usePdfNavigatorField((value) => value, store)
}

/**
 * `select` of the navigator preference, rendered again only when it changes (`Object.is`); select
 * a field or a primitive, as `useSectionStore` asks.
 */
export function usePdfNavigatorField<S>(
  select: (preferences: Readonly<PdfNavigatorPreferences>) => S,
  store: PdfNavigatorStore = pdfNavigatorStore(),
): S {
  return useSectionStore(store, (value) => select(value as Readonly<PdfNavigatorPreferences>))
}
