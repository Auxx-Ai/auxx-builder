/**
 * The live cameras of the PDF app's page views (PDF rendering performance plan): a page view
 * reports a camera on every wheel step, pan and eased zoom frame, and as workspace state each one
 * rendered the whole app. A moving camera is kept here instead, per presentation, read by the pane
 * that draws it and by the zoom readouts; the workspace (`usePdfWorkspace`) takes it when the view
 * rests, for the saved preference.
 *
 * Every camera change goes through `set`, so a presentation's entry is its camera as shown; a
 * presentation without one shows the workspace's.
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { PdfCamera } from './contracts'

export interface PdfLiveCameras {
  get(presentationId: string): PdfCamera | undefined
  set(presentationId: string, camera: PdfCamera): void
  /** Forgets a closed presentation's camera. */
  delete(presentationId: string): void
  /** Called after a change of `presentationId`'s camera. */
  subscribe(presentationId: string, listener: () => void): () => void
}

export function createPdfLiveCameras(): PdfLiveCameras {
  const cameras = new Map<string, PdfCamera>()
  const listeners = new Map<string, Set<() => void>>()
  const notify = (presentationId: string) => {
    for (const listener of [...(listeners.get(presentationId) ?? [])]) listener()
  }
  return {
    get: (presentationId) => cameras.get(presentationId),
    set(presentationId, camera) {
      const before = cameras.get(presentationId)
      if (
        before &&
        before.zoom === camera.zoom &&
        before.pan.x === camera.pan.x &&
        before.pan.y === camera.pan.y
      )
        return
      cameras.set(presentationId, camera)
      notify(presentationId)
    },
    delete(presentationId) {
      if (cameras.delete(presentationId)) notify(presentationId)
    },
    subscribe(presentationId, listener) {
      let set = listeners.get(presentationId)
      if (!set) {
        set = new Set()
        listeners.set(presentationId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(presentationId) === set)
          listeners.delete(presentationId)
      }
    },
  }
}

/** The app's live cameras (presentation ids are unique over the workspace's life). */
export const pdfLiveCameras = createPdfLiveCameras()

const NO_SUBSCRIPTION = () => () => {}

/** The camera `presentationId` shows now: its live one, else `saved` (the workspace's). */
export function usePdfLiveCamera(
  presentationId: string | null,
  saved: PdfCamera,
  cameras: PdfLiveCameras = pdfLiveCameras,
): PdfCamera {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId === null ? NO_SUBSCRIPTION() : cameras.subscribe(presentationId, listener),
    [cameras, presentationId],
  )
  const live = useSyncExternalStore(subscribe, () =>
    presentationId === null ? undefined : cameras.get(presentationId),
  )
  return live ?? saved
}

/**
 * The zoom `presentationId` shows now, for a readout: renders its caller when the zoom changes,
 * not while the view pans.
 */
export function usePdfLiveZoom(
  presentationId: string | null,
  saved: number,
  cameras: PdfLiveCameras = pdfLiveCameras,
): number {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId === null ? NO_SUBSCRIPTION() : cameras.subscribe(presentationId, listener),
    [cameras, presentationId],
  )
  const live = useSyncExternalStore(subscribe, () =>
    presentationId === null ? undefined : cameras.get(presentationId)?.zoom,
  )
  return live ?? saved
}
