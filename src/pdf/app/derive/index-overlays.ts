/**
 * The four mergers of `pageIndexOverlays` (out of `pdf-app.tsx`): each adds a review's or a tool's
 * items to the active tab's pages of the drawing index overlay. Each returns `overlays` itself when
 * it has nothing to add, else a new map with a new entry for `activeId`.
 */
import type { OverlayItem } from '../../drawing-index/panel-model'

/** Overlay items by document (tab) id, then by page id. */
export type DocumentOverlays = ReadonlyMap<string, ReadonlyMap<string, readonly OverlayItem[]>>
/** One review's or tool's items by page id. */
export type PageOverlayItems = Iterable<readonly [string, readonly OverlayItem[]]>

const appended = (
  overlays: DocumentOverlays,
  activeId: string,
  pages: PageOverlayItems,
  under: boolean,
): DocumentOverlays => {
  const merged = new Map(overlays.get(activeId) ?? [])
  for (const [pageId, items] of pages)
    merged.set(
      pageId,
      under ? [...items, ...(merged.get(pageId) ?? [])] : [...(merged.get(pageId) ?? []), ...items],
    )
  return new Map(overlays).set(activeId, merged)
}

/** Detect rooms and walls' open proposals, after the page's items; none when empty. */
export function withRoomsOverlay(
  overlays: DocumentOverlays,
  activeId: string | null,
  roomOverlay: ReadonlyMap<string, readonly OverlayItem[]> | null,
): DocumentOverlays {
  if (!roomOverlay?.size || !activeId) return overlays
  return appended(overlays, activeId, roomOverlay, false)
}

/**
 * Copy takeoff's review items, after the page's items. `copyReviewItems`: null while the review is
 * closed, else `copyReviewOverlayItems(copyReview.state)`.
 */
export function withCopyReviewOverlay(
  overlays: DocumentOverlays,
  activeId: string | null,
  copyReviewItems: PageOverlayItems | null,
): DocumentOverlays {
  if (!copyReviewItems || !activeId) return overlays
  return appended(overlays, activeId, copyReviewItems, false)
}

/** The Edges overlay (S10), under the page's items; none when empty. */
export function withEdgesOverlay(
  overlays: DocumentOverlays,
  activeId: string | null,
  edgeOverlay: ReadonlyMap<string, readonly OverlayItem[]>,
): DocumentOverlays {
  if (!edgeOverlay.size || !activeId) return overlays
  return appended(overlays, activeId, edgeOverlay, true)
}

/** The schedule takeoff review's items, after the page's items (an empty map still merges). */
export function withTakeoffReviewOverlay(
  overlays: DocumentOverlays,
  activeId: string | null,
  takeoffOverlay: ReadonlyMap<string, readonly OverlayItem[]> | null | undefined,
): DocumentOverlays {
  if (!takeoffOverlay || !activeId) return overlays
  return appended(overlays, activeId, takeoffOverlay, false)
}
