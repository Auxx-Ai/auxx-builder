import type { PdfPageStore } from '../workspace/page-store'
import type { ProjectIndexScope } from './project-source'

/** Page changes matter to the index only for a project's On page scope. */
export function scopedIndexPage(
  store: PdfPageStore | null,
  presentationId: string | null,
  enabled: boolean,
  scope: ProjectIndexScope,
  fallback: string | null,
  /** The panel projects On page itself: page changes render nothing at the root. */
  projectedInPanel = false,
) {
  const active = enabled && scope === 'on-page'
  return {
    get: () => {
      if (!active || projectedInPanel) return null
      return store && presentationId ? store.getPage(presentationId) : fallback
    },
    subscribe: (listener: () => void) =>
      active && !projectedInPanel && store && presentationId
        ? store.subscribe(presentationId, listener)
        : () => {},
  }
}
