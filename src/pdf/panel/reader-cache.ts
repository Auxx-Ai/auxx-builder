/**
 * The left panel's cache per reader (`./reader-data.ts`): bookmarks, layers, page text and
 * thumbnails, kept as long as the reader. No React here, so the sheet store's text search
 * (`src/pdf/store/file-query.ts`) reads page text through the same cache headless.
 */
import type { PdfBookmark, PdfLayer, PdfPageText, PdfReader } from '../../integrations/pdf'

export interface ReaderCache {
  bookmarks?: Promise<PdfBookmark[]>
  layers?: Promise<PdfLayer[]>
  text: Map<number, Promise<PdfPageText>>
  thumbnails: Map<string, string>
}

const caches = new WeakMap<PdfReader, ReaderCache>()

/** The cache of `reader`, made on first use. */
export function cacheOf(reader: PdfReader): ReaderCache {
  let cache = caches.get(reader)
  if (!cache) {
    cache = { text: new Map(), thumbnails: new Map() }
    caches.set(reader, cache)
  }
  return cache
}

/**
 * The text of the reader's source pages `indexes`, each page read once per reader (shared with the
 * panel's search; the set-wide search reads open members through it). A page that fails is empty.
 */
export function readerPageTexts(
  reader: PdfReader,
  indexes: readonly number[],
): Promise<PdfPageText[]> {
  const cache = cacheOf(reader)
  return Promise.all(
    [...new Set(indexes)].map((index) => {
      let text = cache.text.get(index)
      if (!text) {
        text = reader.pageText(index).catch(() => ({ pageIndex: index, runs: [] }))
        cache.text.set(index, text)
      }
      return text
    }),
  )
}
