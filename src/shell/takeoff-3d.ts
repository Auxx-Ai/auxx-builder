/**
 * Takeoff in 3D: the PDF app may not import the builder's scene (`pdf-not-building-model`), so the
 * router lends a loader of the viewer (`src/scene/takeoff-3d/takeoff-3d-entry.tsx`), loaded on the
 * first tile drawn, never before. As `sheet-beside.ts` lends the page renderer the other way.
 */
import type { ComponentType } from 'react'
import type { Takeoff3dViewerProps } from '../takeoff/contract/takeoff-3d'

export type Takeoff3dViewer = ComponentType<Takeoff3dViewerProps>

let loader: (() => Promise<Takeoff3dViewer>) | null = null
let loaded: Promise<Takeoff3dViewer> | null = null

/** Lends the viewer's loader; returns the unregistration. */
export function registerTakeoff3dViewer(load: () => Promise<Takeoff3dViewer>): () => void {
  loader = load
  loaded = null
  return () => {
    if (loader !== load) return
    loader = null
    loaded = null
  }
}

/** The viewer, loaded on first use; null when none is lent. */
export function takeoff3dViewer(): Promise<Takeoff3dViewer> | null {
  if (!loader) return null
  const load = loader
  loaded ??= load().catch((error: unknown) => {
    loaded = null
    throw error
  })
  return loaded
}

/** Whether a viewer is lent (the PDF app offers the tile only then). */
export const hasTakeoff3dViewer = (): boolean => loader !== null
