/** The page-local text work which follows a continuously scrolling presentation. */
export interface PageTextPrefetchOptions {
  getPage(): string | null
  subscribePage(listener: () => void): () => void
  subscribeCamera(listener: () => void): () => void
  pageIds: readonly string[]
  read(pageId: string): void
  needsScale(pageId: string): boolean
  textTool: boolean
  calibrating: boolean
  restMs: number
}

/**
 * Starts current-page prefetch independently of PdfApp. The page source is the workspace's live
 * canonical page. Page changes cancel deferred reads; camera motion postpones passive work.
 */
export function startPageTextPrefetch(options: PageTextPrefetchOptions): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pageId: string | null = null
  const clear = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const passive = () => {
    clear()
    if (!pageId || options.calibrating || !options.needsScale(pageId)) return
    const scheduled = pageId
    timer = setTimeout(() => {
      timer = null
      if (pageId === scheduled) options.read(scheduled)
    }, options.restMs)
  }
  const pageChanged = () => {
    clear()
    pageId = options.getPage()
    if (!pageId) return
    if (options.textTool) {
      const index = options.pageIds.indexOf(pageId)
      if (index >= 0)
        for (const id of options.pageIds.slice(Math.max(0, index - 1), index + 2)) options.read(id)
    }
    if (options.calibrating) options.read(pageId)
    else passive()
  }
  const offPage = options.subscribePage(pageChanged)
  const offCamera = options.subscribeCamera(passive)
  pageChanged()
  return () => {
    clear()
    offPage()
    offCamera()
  }
}
