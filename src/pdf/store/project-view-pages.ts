import type { PdfPage } from '../model/document'

/**
 * A loaded sheet changes its records, not the page descriptors of all the other sheets. Keep
 * those descriptors (and the array when unchanged), so memoized rows and page-layout readers
 * are invalidated only by actual page data. Compare the complete saved descriptor, including
 * scale regions, issue, previous version and session ruler settings.
 *
 * Keep pages only, never the view's loaded records. Bound the cache of filters/named scopes.
 */
export function createProjectViewPagesCache(limit = 16) {
  const scopes = new Map<string, { pages: PdfPage[]; versions: PdfPage[] }>()
  const share = (before: PdfPage[], next: PdfPage[]): PdfPage[] => {
    const byId = new Map(before.map((page) => [page.id, page]))
    const pages = next.map((page) => {
      const held = byId.get(page.id)
      return held && JSON.stringify(held) === JSON.stringify(page) ? held : page
    })
    return pages.length === before.length && pages.every((page, i) => page === before[i])
      ? before
      : pages
  }
  return (key: string, pages: PdfPage[], versions: PdfPage[]) => {
    const before = scopes.get(key)
    const next = before
      ? { pages: share(before.pages, pages), versions: share(before.versions, versions) }
      : { pages, versions }
    scopes.delete(key)
    scopes.set(key, next)
    if (scopes.size > limit) scopes.delete(scopes.keys().next().value!)
    return next
  }
}
