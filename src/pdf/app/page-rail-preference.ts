/**
 * The Page rail's preference: whether it shows on the page tiles and where it sits, one for every
 * tile, in a store of its own as the navigator's (`navigator-preference.ts`), so View › Page rail
 * or a grip drag renders only what reads it. Only the `pageRail` field is written, over the stored
 * value as it is then (`writePdfFrameFields`), so no other writer's fields go back older.
 *
 * One store per browser, made on first use; tests make their own with a storage.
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
  type PdfPageRailPreferences,
  readPdfFramePreferences,
  writePdfFrameFields,
} from './preferences'

export type PdfPageRailStore = SectionStateStore<Readonly<PdfPageRailPreferences>>

export function createPdfPageRailStore(
  storage: FramePreferenceStorage = browserStorage(),
  schedule?: (flush: () => void) => void,
): PdfPageRailStore {
  return createFramePreferenceStore(
    () => readPdfFramePreferences(storage).pageRail,
    (pageRail) => writePdfFrameFields(storage, { pageRail }),
    schedule,
  )
}

/** The browser's store, made on first use. */
export const pdfPageRailStore = sharedOnFirstUse(() => createPdfPageRailStore())

/**
 * `preferences` with `patch` applied; the same object when nothing changes (so the store neither
 * notifies nor writes). A corner clears the position; a position clears the corner.
 */
export function withPdfPageRailPatch(
  preferences: Readonly<PdfPageRailPreferences>,
  patch: Partial<PdfPageRailPreferences>,
): Readonly<PdfPageRailPreferences> {
  const next: PdfPageRailPreferences = { ...preferences, ...patch }
  if (patch.corner) next.position = null
  else if (patch.position && patch.corner === undefined) next.corner = null
  const same =
    next.shown === preferences.shown &&
    next.corner === preferences.corner &&
    (next.position === preferences.position ||
      (next.position !== null &&
        preferences.position !== null &&
        next.position.x === preferences.position.x &&
        next.position.y === preferences.position.y))
  return same ? preferences : next
}

/** Changes the Page rail preference of `store` (default: the browser's). */
export function updatePdfPageRail(
  patch: Partial<PdfPageRailPreferences>,
  store: PdfPageRailStore = pdfPageRailStore(),
): void {
  store.update((value) => withPdfPageRailPatch(value, patch))
}

/** Shows or hides the rail. */
export function setPdfPageRail(
  shown: boolean | ((shown: boolean) => boolean),
  store: PdfPageRailStore = pdfPageRailStore(),
): void {
  store.update((value) =>
    withPdfPageRailPatch(value, {
      shown: typeof shown === 'function' ? shown(value.shown) : shown,
    }),
  )
}

/** Snaps the rail to `corner` (R21). */
export const setPdfPageRailCorner = (corner: PdfNavigatorCorner, store?: PdfPageRailStore) =>
  updatePdfPageRail({ corner }, store)

/** Leaves the rail where it was dropped: its top-left as a fraction of the room (R21). */
export const setPdfPageRailPosition = (
  position: { x: number; y: number },
  store?: PdfPageRailStore,
) =>
  updatePdfPageRail(
    {
      position: { x: clamp01(position.x), y: clamp01(position.y) },
    },
    store,
  )

/** The Page rail preference, rendered again when it changes. */
export function usePdfPageRail(
  store: PdfPageRailStore = pdfPageRailStore(),
): Readonly<PdfPageRailPreferences> {
  return useSectionStore(store, (value) => value as Readonly<PdfPageRailPreferences>)
}

/** Whether the rail shows, rendered again only when that changes (not on a move). */
export function usePdfPageRailShown(store: PdfPageRailStore = pdfPageRailStore()): boolean {
  return useSectionStore(store, (value) => (value as Readonly<PdfPageRailPreferences>).shown)
}
