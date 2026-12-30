/**
 * What a board tab lends its sidebar sections. The sections are mounted by the PDF app in its left
 * panel, the board's store, selection, References list and source reads live in the tab's pane: the
 * pane publishes them by presentation id on every render (`usePublishBoardSidebar`), as it lends
 * the Inspector its sources (`usePublishBoardInspectorSources`), and the sections read them
 * (`useBoardSidebarContext`).
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { BoardClip } from '../../../board/model'
import type { PdfSelectionStore } from '../../interaction/selection'
import type { BoardDropSource } from '../board-drop'
import type { BoardStore } from '../board-store'
import type { ClipSourceResolver } from '../clip-sources'
import type { BoardReferenceList } from '../use-board-reference-list'

export interface BoardSidebarContext {
  boardId: string
  store: BoardStore
  selection: PdfSelectionStore
  /** The References list (BA16), live on the selection; read in the References section. */
  references: BoardReferenceList
  /** The clips' PDFs as read (names, pages, versions) and their thumbnails. */
  sources: ClipSourceResolver
  /** Changes when a source arrived (draw again). */
  drawVersion: number
  /** Brings items into view: panned to, the zoom kept unless they do not fit (BW9). */
  reveal(itemIds: readonly string[]): void
  /** Places sources at the centre of the view, as a drop there (BW8's Add to board). */
  addToBoard(sources: readonly BoardDropSource[]): void
  /** A clip's source page in its PDF's tab (DB5). */
  openSource(clip: BoardClip): void
  /** The selection bar's commands on given items, each one undo step (BW9's row menu). */
  rename(itemId: string, name: string): void
  lock(itemIds: readonly string[], locked: boolean): void
  remove(itemIds: readonly string[]): void
}

const published = new Map<string, BoardSidebarContext>()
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

/** Publishes tab `presentationId`'s context after each render of its pane, while mounted. */
export function usePublishBoardSidebar(presentationId: string, context: BoardSidebarContext): void {
  useEffect(() => {
    published.set(presentationId, context)
    notify()
  })
  useEffect(
    () => () => {
      published.delete(presentationId)
      notify()
    },
    [presentationId],
  )
}

/** Tab `presentationId`'s context, or null while its pane is not mounted (the board is read). */
export function useBoardSidebarContext(presentationId: string | null): BoardSidebarContext | null {
  return useSyncExternalStore(subscribe, () =>
    presentationId ? (published.get(presentationId) ?? null) : null,
  )
}
