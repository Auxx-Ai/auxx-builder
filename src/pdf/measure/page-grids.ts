/**
 * Each page's print grid as far as it has been read (`./coordinate-grid`), for the values written
 * on that page. Derived from the file, never saved; a page not read yet has no entry and its
 * dimensions round as their scale says. The version is part of the markup drawer's key.
 */
const grids = new Map<string, number | null>()
const listeners = new Set<() => void>()
let version = 0

export const pageCoordinateGridMm = (pageId: string): number | null => grids.get(pageId) ?? null
export const pageGridKnown = (pageId: string): boolean => grids.has(pageId)
export const pageGridsVersion = (): number => version

export function subscribePageGrids(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function recordPageCoordinateGrid(pageId: string, gridMm: number | null): void {
  const changed = (grids.get(pageId) ?? null) !== gridMm
  grids.set(pageId, gridMm)
  if (!changed) return
  version++
  for (const listener of [...listeners]) listener()
}

/** For tests. */
export function clearPageCoordinateGrids(): void {
  grids.clear()
  version++
}
