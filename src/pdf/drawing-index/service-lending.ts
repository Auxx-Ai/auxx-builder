/**
 * The drawing index service the PDF app lends app-wide (`./service.ts` re-exports these), in a
 * module of its own: reading the lent service needs none of the service's code, so the set tools
 * and the headless quantity sources that reach them load no view motion, camera store or React
 * (`scripts/headless-imports.mjs`).
 */
import type { DrawingIndexService } from './service'

let lent: DrawingIndexService | null = null
const lentListeners = new Set<() => void>()
const lentChanged = () => {
  for (const listener of [...lentListeners]) listener()
}

/** Lends `service` app-wide; returns the release, which clears it only while it is current. */
export function lendDrawingIndexService(service: DrawingIndexService): () => void {
  lent = service
  lentChanged()
  return () => {
    if (lent !== service) return
    lent = null
    lentChanged()
  }
}

/** The app's drawing index service, or null while the drawing index is not registered. */
export const drawingIndexService = (): DrawingIndexService | null => lent

/**
 * Calls `listener` when the lent service changes (it is registered after the PDF app renders);
 * returns the unsubscribe. For `useSyncExternalStore` with `drawingIndexService`.
 */
export function subscribeDrawingIndexService(listener: () => void): () => void {
  lentListeners.add(listener)
  return () => void lentListeners.delete(listener)
}
