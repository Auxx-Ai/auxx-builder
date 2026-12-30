import { useSyncExternalStore, type ReactNode } from 'react'
import type { PageContentOf } from '../store/types'
import { hiddenDrawnWhole, subscribeHiddenDrawn } from '../view/hidden-draw-state'

/** Read the drawing guard for the page displayed by the subscribed status bar. */
export function HiddenDrawnNotice({
  pageId,
  contentOf,
  children,
}: {
  pageId: string | null
  contentOf: PageContentOf
  children: (drawnWhole: boolean) => ReactNode
}) {
  const content = pageId ? contentOf(pageId) : null
  const drawnWhole = useSyncExternalStore(subscribeHiddenDrawn, () =>
    content ? hiddenDrawnWhole(content.fileKey, content.sourceIndex) : false,
  )
  return children(drawnWhole)
}
