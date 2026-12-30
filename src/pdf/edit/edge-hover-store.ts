/**
 * The edge under the pointer, held out of the app's state so that a hover renders the pane showing
 * it and not the whole app. A handler reads `get`; a component that shows it subscribes with
 * `usePdfEdgeHover`. Nothing here is saved.
 */
import { useSyncExternalStore } from 'react'
import type { PdfEdgeRef } from '../model/edge-tags'

/** The edge under the pointer. */
export interface PdfEdgeHover {
  markupId: string
  edge: PdfEdgeRef
}

export interface PdfEdgeHoverStore {
  get(): PdfEdgeHover | null
  /** Tells the readers only when it is another edge. */
  set(hover: PdfEdgeHover | null): void
  subscribe(listener: () => void): () => void
}

const sameHover = (a: PdfEdgeHover | null, b: PdfEdgeHover | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.markupId === b.markupId &&
    a.edge.loop === b.edge.loop &&
    a.edge.index === b.edge.index)

export function createPdfEdgeHoverStore(): PdfEdgeHoverStore {
  let current: PdfEdgeHover | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set(hover) {
      if (sameHover(current, hover)) return
      current = hover
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const NO_SUBSCRIPTION = () => () => {}
const NO_HOVER = () => null

/** The hovered edge as it changes; null with no store (a pane that is not active). */
export function usePdfEdgeHover(store: PdfEdgeHoverStore | null): PdfEdgeHover | null {
  const get = store?.get ?? NO_HOVER
  return useSyncExternalStore(store?.subscribe ?? NO_SUBSCRIPTION, get, get)
}
