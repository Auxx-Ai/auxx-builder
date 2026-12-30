/**
 * The live overlays' state in the PDF app: the preset and look (`LiveOverlaySettings`) and the
 * sources chosen for one view (`overlay_view { sources }`), per app session and never saved (an
 * overlay is not a markup). One store for the app: the Overlay menu, View › Overlay and the agent's
 * `overlay_view` write it, the pages read it. `wanted` turns on once the Overlay menu was opened,
 * so the drawing index is read for its choices from then on.
 *
 * The preview: a row pointed at in Other view… is drawn through `shown()` without being chosen.
 * `get()` never holds it, so View › Overlay, the agent, the exclusive revision overlay
 * (`exclusiveOverlays`) and the menu's values know only what is chosen; dropping the preview shows
 * that again, and choosing replaces it in one step.
 */
import { useSyncExternalStore } from 'react'
import {
  DEFAULT_LIVE_OVERLAY,
  LIVE_OVERLAY,
  type LiveOverlayCustom,
  type LiveOverlaySettings,
  type LiveOverlayState,
} from './live-overlay'
import type { ViewRef } from '../drawing-index/view-fits'

const sameRef = (a: ViewRef, b: ViewRef) => a.documentId === b.documentId && a.viewId === b.viewId

const sameCustom = (a: LiveOverlayCustom | null, b: LiveOverlayCustom | null) =>
  a === b ||
  (!!a &&
    !!b &&
    sameRef(a.target, b.target) &&
    a.sources.length === b.sources.length &&
    a.sources.every((source, index) => sameRef(source, b.sources[index]!)))

export interface LiveOverlayStore {
  /** What is chosen. */
  get(): LiveOverlayState
  /** What the pages draw: what is chosen, with the preview's sources over it. */
  shown(): LiveOverlayState
  /** The Overlay menu was opened (the index is read from then on). */
  wanted(): boolean
  /** Changes the look or preset; a preset chosen drops chosen sources. */
  set(change: Partial<LiveOverlaySettings>): void
  /** Chooses sources for one view (null: back to the preset). */
  choose(custom: LiveOverlayCustom | null, change?: Partial<LiveOverlaySettings>): void
  /** Draws these sources for now, nothing chosen (null: what is chosen again). */
  preview(custom: LiveOverlayCustom | null): void
  want(): void
  reset(): void
  subscribe(listener: () => void): () => void
}

export function createLiveOverlayStore(): LiveOverlayStore {
  let state: LiveOverlayState = DEFAULT_LIVE_OVERLAY
  let preview: LiveOverlayCustom | null = null
  let shown = state
  let wanted = false
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  const settle = () => {
    shown = preview ? { settings: state.settings, custom: preview } : state
    emit()
  }
  return {
    get: () => state,
    shown: () => shown,
    wanted: () => wanted,
    set(change) {
      const custom = change.preset !== undefined ? null : state.custom
      if (change.preset !== undefined) preview = null
      state = { settings: { ...state.settings, ...change }, custom }
      settle()
    },
    choose(custom, change = {}) {
      preview = null
      state = { settings: { ...state.settings, ...change }, custom }
      settle()
    },
    preview(custom) {
      if (sameCustom(preview, custom)) return
      preview = custom
      settle()
    },
    want() {
      if (wanted) return
      wanted = true
      emit()
    },
    reset() {
      state = DEFAULT_LIVE_OVERLAY
      preview = null
      wanted = false
      settle()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** A row's preview as Other view… points at rows: at most one waiting, the last row's. */
export interface OverlayPreviewer {
  /** Draws `custom` once it has held `LIVE_OVERLAY.previewDelayMs`; null: what is chosen, at once. */
  point(custom: LiveOverlayCustom | null): void
  /** Forgets a row waiting and keeps what is drawn (a row that is no overlay itself: a sheet's). */
  keep(): void
}

export function createOverlayPreviewer(
  store: Pick<LiveOverlayStore, 'preview'>,
  delayMs: number = LIVE_OVERLAY.previewDelayMs,
): OverlayPreviewer {
  let waiting: ReturnType<typeof setTimeout> | undefined
  const keep = () => {
    clearTimeout(waiting)
    waiting = undefined
  }
  return {
    keep,
    point(custom) {
      keep()
      if (!custom) store.preview(null)
      else waiting = setTimeout(() => store.preview(custom), delayMs)
    },
  }
}

let shared: LiveOverlayStore | null = null

/** The app's one store. */
export function liveOverlayStore(): LiveOverlayStore {
  shared ??= createLiveOverlayStore()
  return shared
}

/** The state of `store` (the app's by default), rendering on every change. */
export function useLiveOverlayState(store: LiveOverlayStore = liveOverlayStore()): {
  state: LiveOverlayState
  /** What the pages draw (`shown()`): `state` unless a row is being previewed. */
  shown: LiveOverlayState
  wanted: boolean
} {
  const state = useSyncExternalStore(store.subscribe, store.get)
  const shown = useSyncExternalStore(store.subscribe, store.shown)
  const wanted = useSyncExternalStore(store.subscribe, store.wanted)
  return { state, shown, wanted }
}
