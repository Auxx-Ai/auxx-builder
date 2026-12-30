/**
 * Isolate by place: Isolate zone and Isolate window as place entries of the tab's hidden set
 * (`../view/hide-isolate.ts`: everything outside the place dims), the isolate bar's label, and Fade
 * drawing's browser setting (HI4, HI12). Pure, apart from the setting's storage, which is passed
 * in.
 *
 * One place at a time: a new Isolate zone or window replaces the tab's place entry (two places
 * would leave only what lies in both). The bar's ✕, Escape in the bar and `HR` end it.
 */
import type { Point2 } from '../../geometry/vec2'
import { readJson, writeJson } from '../../shell/preference-values'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { largestLoopIndex } from '../model/region'
import { flattenLoop } from '../takeoff/zone-split'
import {
  addHiddenEntries,
  type HiddenEntry,
  type HideIsolateState,
  type HideMode,
  hiddenEntryKey,
  removeHiddenEntries,
} from '../view/hide-isolate'
import { clamp } from '../../units/numbers'

/** A place entry of the hidden set. */
export type PlaceEntry = HiddenEntry & { kind: 'place' }

/** The place entry of Isolate zone: the zone's loops (outlines and holes, arcs flattened). */
export function zonePlaceEntry(zone: PdfZoneMarkup, mode: HideMode = 'dim'): PlaceEntry {
  const loops = zone.geometry.loops.map((loop): Point2[] => flattenLoop(loop))
  return {
    kind: 'place',
    placeId: `zone:${zone.id}`,
    pageId: zone.pageId,
    ring: loops[largestLoopIndex(zone.geometry.loops)] ?? [],
    ...(loops.length > 1 ? { loops } : {}),
    source: { kind: 'zone', zoneId: zone.id },
    mode,
  }
}

/** The place entry of Isolate window: the rectangle drawn (page mm, clipped to the page). */
export function windowPlaceEntry(
  region: { pageId: string; x: number; y: number; widthMm: number; heightMm: number },
  mode: HideMode = 'dim',
): PlaceEntry {
  const { x, y, widthMm: w, heightMm: h } = region
  return {
    kind: 'place',
    placeId: 'window',
    pageId: region.pageId,
    ring: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
    source: { kind: 'window' },
    mode,
  }
}

const isPlace = (entry: HiddenEntry): entry is PlaceEntry => entry.kind === 'place'

/** The tab's place isolate (the last place entry), or null. */
export function placeIsolateOf(state: HideIsolateState): PlaceEntry | null {
  for (let i = state.entries.length - 1; i >= 0; i -= 1) {
    const entry = state.entries[i]
    if (isPlace(entry)) return entry
  }
  return null
}

const loopsCache = new WeakMap<PlaceEntry, readonly (readonly Point2[])[]>()

/** Every loop of a place (`loops`, else its `ring`), the same array for the same entry. */
export function placeLoops(entry: PlaceEntry): readonly (readonly Point2[])[] {
  if (entry.loops) return entry.loops
  let loops = loopsCache.get(entry)
  if (!loops) {
    loops = [entry.ring]
    loopsCache.set(entry, loops)
  }
  return loops
}

/** The set without its place entries (the bar's ✕ and Escape). */
export const endPlaceIsolate = (state: HideIsolateState): HideIsolateState =>
  removeHiddenEntries(state, state.entries.filter(isPlace).map(hiddenEntryKey))

/** The set with `entry` as its only place entry (dimmed afresh); the other entries stay. */
export const isolatePlace = (state: HideIsolateState, entry: PlaceEntry): HideIsolateState =>
  addHiddenEntries(endPlaceIsolate(state), [entry])

export const ISOLATE_ZONE_LABEL = 'Isolate zone'
export const ISOLATE_WINDOW_LABEL = 'Isolate window'
export const ISOLATE_ZONE_NO_ZONE = 'Select one zone first'

/** The zone Isolate zone acts on: the selection is one zone. */
export const isolateZoneTarget = (selected: readonly PdfMarkup[]): PdfZoneMarkup | null =>
  selected.length === 1 && selected[0].kind === 'zone' ? selected[0] : null

/** The isolate bar's label: "Isolate zone · Level 1", "Isolate window". */
export function placeIsolateLabel(entry: PlaceEntry, zoneName?: string | null): string {
  if (entry.source.kind === 'window') return ISOLATE_WINDOW_LABEL
  return zoneName ? `${ISOLATE_ZONE_LABEL} · ${zoneName}` : ISOLATE_ZONE_LABEL
}

// ── Fade drawing (HI4, HI12): per browser ───────────────────────────────────────────────────

export const PDF_FADE_DRAWING_KEY = 'auxx-pdf-fade-drawing'

/** Fade drawing: on or off, and its strength in percent (how far the drawing goes to the paper). */
export interface FadeDrawingPreference {
  on: boolean
  strength: number
}

export const FADE_DRAWING_STRENGTH_MIN = 10
export const FADE_DRAWING_STRENGTH_MAX = 100
/** HI12: 70 % by default; off until the user turns it on (HI4: an option). */
export const FADE_DRAWING_DEFAULT: FadeDrawingPreference = Object.freeze({
  on: false,
  strength: 70,
})

/** A strength within the slider's range, in whole percent. */
export const clampFadeStrength = (value: number): number =>
  Number.isFinite(value)
    ? Math.round(clamp(value, FADE_DRAWING_STRENGTH_MIN, FADE_DRAWING_STRENGTH_MAX))
    : FADE_DRAWING_DEFAULT.strength

/** The stored setting; anything invalid falls back field by field. */
export function readFadeDrawing(storage: Pick<Storage, 'getItem'>): FadeDrawingPreference {
  return readJson(
    storage,
    PDF_FADE_DRAWING_KEY,
    (value) => {
      const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
      return {
        on: typeof saved.on === 'boolean' ? saved.on : FADE_DRAWING_DEFAULT.on,
        strength:
          typeof saved.strength === 'number'
            ? clampFadeStrength(saved.strength)
            : FADE_DRAWING_DEFAULT.strength,
      }
    },
    () => ({ ...FADE_DRAWING_DEFAULT }),
  )
}

export function writeFadeDrawing(
  storage: Pick<Storage, 'setItem'>,
  value: FadeDrawingPreference,
): void {
  writeJson(storage, PDF_FADE_DRAWING_KEY, {
    on: value.on,
    strength: clampFadeStrength(value.strength),
  })
}
