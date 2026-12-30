/**
 * What a board tab lends the board Navigator: the tab's pane holds the board's store and reads its
 * clips' PDFs (`useBoardSources`); the Navigator section, mounted by the PDF app in the left
 * sidebar, paints the miniature from the same store and reads. The pane publishes them by
 * presentation id (`usePublishBoardNavigatorSource`), as it lends the Inspector its sources
 * (`board-inspector-sources.ts`); the section reads them (`useBoardNavigatorSource`) and renders
 * again when a source arrives. The canvas's size goes to `pdfPaneSizes`, as a PDF tab's page view's
 * does.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { BoardStore } from '../board-store'
import type { ClipSourceResolver } from '../clip-sources'
import type { ClipTileLayerOptions } from '../clip-tiles'

/** What the Navigator reads of a board tab. */
export interface BoardNavigatorSource {
  store: BoardStore
  sources: ClipSourceResolver
  /** The reader a clip's PDF draws from, for the Navigator's own tile layer (its own holds). */
  readerOf: ClipTileLayerOptions['readerOf']
  /** Changes when a source arrived or changed (draw again). */
  version: number
}

const published = new Map<string, BoardNavigatorSource>()
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Publishes tab `presentationId`'s board while the pane is mounted. */
export function usePublishBoardNavigatorSource(
  presentationId: string,
  store: BoardStore,
  sources: ClipSourceResolver,
  readerOf: BoardNavigatorSource['readerOf'],
  version: number,
): void {
  useEffect(() => {
    const entry = { store, sources, readerOf, version }
    published.set(presentationId, entry)
    notify()
    return () => {
      if (published.get(presentationId) === entry) published.delete(presentationId)
      notify()
    }
  }, [presentationId, store, sources, readerOf, version])
}

/** Tab `presentationId`'s board, or null while its pane is not mounted. */
export function useBoardNavigatorSource(
  presentationId: string | null,
): BoardNavigatorSource | null {
  return useSyncExternalStore(subscribe, () =>
    presentationId ? (published.get(presentationId) ?? null) : null,
  )
}
