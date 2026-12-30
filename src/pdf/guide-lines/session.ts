/**
 * What a pane's guide lines share between the canvas and the HTML over it: the guide line being
 * dragged (out of a ruler or along its normal) and the page view's scene, written by the layer in
 * the canvas (`PdfGuideLineLayer`) and read by the location badges (`PdfGuideLineBadges`). Plus the
 * hand-off of a press on a ruler strip (`startGuideLineRulerDrag`), which the rulers give the app
 * and the app passes on to the layer of the presentation's pane. Session state only, never saved.
 */
import type { PdfGuideLine } from '../model/guide-line'
import type { PageStack, ViewportSize } from '../view/page-layout'
import type { PdfRulerEdge } from '../view/rulers'

/** A guide line being dragged: as it would land now. */
export interface GuideLineDrag {
  /** The lines as they would land (one when pulled out of a ruler). */
  lines: readonly PdfGuideLine[]
  /** Pulled out of a ruler: dropping it on a ruler or off the page makes nothing. */
  creating: boolean
  /** The drop would make nothing (over a ruler, off every page). */
  discard: boolean
}

export interface GuideLineSceneState {
  stack: PageStack
  size: ViewportSize
}

export interface GuideLineSessionState {
  drag: GuideLineDrag | null
  scene: GuideLineSceneState | null
}

export interface GuideLineSessionStore {
  get(): GuideLineSessionState
  set(patch: Partial<GuideLineSessionState>): void
  subscribe(listener: () => void): () => void
}

const EMPTY: GuideLineSessionState = Object.freeze({ drag: null, scene: null })

export function createGuideLineSessionStore(): GuideLineSessionStore {
  let state = EMPTY
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch) {
      const keys = Object.keys(patch) as (keyof GuideLineSessionState)[]
      if (keys.every((key) => patch[key] === state[key])) return
      state = { ...state, ...patch }
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const stores = new Map<string, GuideLineSessionStore>()

/** The guide-line session of a presentation (one per tab), made on first use. */
export function guideLineSessionStore(presentationId: string): GuideLineSessionStore {
  let store = stores.get(presentationId)
  if (!store) {
    store = createGuideLineSessionStore()
    stores.set(presentationId, store)
  }
  return store
}

/** What a pane's layer does with a press on a ruler strip. */
export type GuideLineRulerDragHandler = (edge: PdfRulerEdge, event: PointerEvent) => void

const rulerHandlers = new Map<string, GuideLineRulerDragHandler>()

/** The layer of `presentationId`'s pane takes ruler presses; returns the matching unregister. */
export function registerGuideLineRulerDrag(
  presentationId: string,
  handler: GuideLineRulerDragHandler,
): () => void {
  rulerHandlers.set(presentationId, handler)
  return () => {
    if (rulerHandlers.get(presentationId) === handler) rulerHandlers.delete(presentationId)
  }
}

/**
 * A primary press on a ruler strip of `presentationId`'s pane (`PdfRulersProps.onRulerDragStart`):
 * starts pulling out a guide line; false when no layer takes it (guide lines are off there).
 */
export function startGuideLineRulerDrag(
  presentationId: string,
  edge: PdfRulerEdge,
  event: PointerEvent,
): boolean {
  const handler = rulerHandlers.get(presentationId)
  if (!handler) return false
  handler(edge, event)
  return true
}
