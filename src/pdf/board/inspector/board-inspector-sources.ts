/**
 * The source PDFs a board tab reads, lent to the Inspector. The tab's pane reads its clips' PDFs
 * (`useBoardSources`); the Inspector, mounted by the PDF app beside it, shows a clip's PDF name,
 * page, version and a strip's calibrated lengths from the same reads. The pane publishes its
 * resolver by presentation id (`usePublishBoardInspectorSources`), the Inspector reads it
 * (`useBoardInspectorSources`) and renders again when a source arrives.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { ClipSourceResolver } from '../clip-sources'

/** What the Inspector reads of a tab's sources. */
export interface BoardInspectorSources {
  resolver: Pick<ClipSourceResolver, 'get' | 'document'> &
    Partial<Pick<ClipSourceResolver, 'registerOf'>>
  /** Changes when a source arrived or changed. */
  version: number
}

const published = new Map<string, BoardInspectorSources>()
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

/** Publishes tab `presentationId`'s sources while the pane is mounted. */
export function usePublishBoardInspectorSources(
  presentationId: string,
  resolver: BoardInspectorSources['resolver'],
  version: number,
): void {
  useEffect(() => {
    const entry = { resolver, version }
    published.set(presentationId, entry)
    notify()
    return () => {
      if (published.get(presentationId) === entry) published.delete(presentationId)
      notify()
    }
  }, [presentationId, resolver, version])
}

/** Tab `presentationId`'s sources, or null while its pane is not mounted. */
export function useBoardInspectorSources(
  presentationId: string | null,
): BoardInspectorSources | null {
  return useSyncExternalStore(subscribe, () =>
    presentationId ? (published.get(presentationId) ?? null) : null,
  )
}
