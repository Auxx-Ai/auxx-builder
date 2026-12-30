import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import type { PdfPresentation } from '../workspace/contracts'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'
import type { PageContentOf, SheetStore } from '../store/types'
import { contentLinework } from './measure-wiring'
import { subscribePageLineworkNotice } from './page-linework-subscription'

/** The current page's snap-limit notice updates independently of the app shell. */
export function PageLineworkNotice({
  pageStore,
  presentationId,
  contentOf,
  store,
  enabled,
  visibility,
  snapHatching,
  children,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  contentOf: PageContentOf
  store: Pick<SheetStore, 'onContent'> | null
  enabled: boolean
  visibility: PdfPresentation['layerVisibility'] | undefined
  snapHatching: boolean
  children(notice: string | null, pageId: string | null): ReactNode
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId)
  const pageOf = useCallback(
    () => (enabled && pageId ? contentLinework(contentOf)(pageId) : null),
    [enabled, pageId, contentOf],
  )
  const read = useCallback(() => {
    const page = pageOf()
    if (!page) return null
    const state = page.cache.state(page.pageIndex, visibility, { hatch: snapHatching })
    return state.status === 'too-dense' ? state.message : null
  }, [pageOf, visibility, snapHatching])
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) return () => {}
      return subscribePageLineworkNotice({
        cacheOf: () => pageOf()?.cache ?? null,
        read,
        onContent: (listener) => store?.onContent(listener),
        notify,
      })
    },
    [enabled, pageOf, store, read],
  )
  const notice = useSyncExternalStore(subscribe, read, read)
  return children(notice, pageId)
}
