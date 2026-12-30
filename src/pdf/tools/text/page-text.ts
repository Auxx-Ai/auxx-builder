/**
 * The text runs the text highlight tool reads (PDF-2 brief, P2-i). The tools are pure and answer
 * synchronously, while the reader's `pageText` is a promise, so the host gives them a port over a
 * cache: a page's runs are null until they have loaded (the first ask starts the load and the
 * host redraws on `onLoad`).
 */
import type { PdfReader, PdfTextRun } from '../../../integrations/pdf'

/** Where the text tools read a page's runs (page mm, reading order). */
export interface PdfPageTextPort {
  /** The page's runs, or null while they load (asking starts the load). */
  runs(pageId: string): readonly PdfTextRun[] | null
  /** The page's runs once loaded (Detect scales reads many pages); absent: `runs` only. */
  loaded?(pageId: string): Promise<readonly PdfTextRun[]>
}

/** A port over fixed runs (tests; pages not listed have no text). */
export const fixedPageText = (
  byPage: Readonly<Record<string, readonly PdfTextRun[]>>,
): PdfPageTextPort => ({
  runs: (pageId) => byPage[pageId] ?? [],
  loaded: async (pageId) => byPage[pageId] ?? [],
})

/**
 * What a page's text is read from (Seam 2; `PageContent`): the reader of the file the page is in,
 * the page there and the file's key.
 */
export interface PageTextContent {
  reader: Pick<PdfReader, 'pageText'>
  sourceIndex: number
  fileKey: string
}

export interface PageTextCacheOptions {
  /** What page `pageId` is read from, or null for an unknown page (or no reader yet). */
  contentOf(pageId: string): PageTextContent | null
  /** A page's runs arrived (the host redraws or retries). */
  onLoad?(pageId: string): void
}

/**
 * A port that loads each file page's text once through its reader, keyed by the file and the page
 * in it (`fileKey`, `sourceIndex`). A page whose text cannot be read counts as a page without text.
 */
export function pageTextCache(options: PageTextCacheOptions): PdfPageTextPort {
  const loaded = new Map<string, readonly PdfTextRun[]>()
  const loading = new Map<string, Promise<readonly PdfTextRun[]>>()
  const keyOf = (content: PageTextContent) => `${content.fileKey}:${content.sourceIndex}`
  const load = (pageId: string, content: PageTextContent): Promise<readonly PdfTextRun[]> => {
    const key = keyOf(content)
    const kept = loading.get(key)
    if (kept) return kept
    const promise = content.reader
      .pageText(content.sourceIndex)
      .then(
        (text) => text.runs,
        () => [] as readonly PdfTextRun[],
      )
      .then((value) => {
        loaded.set(key, value)
        loading.delete(key)
        options.onLoad?.(pageId)
        return value
      })
    loading.set(key, promise)
    return promise
  }
  return {
    runs(pageId) {
      const content = options.contentOf(pageId)
      if (!content) return []
      const runs = loaded.get(keyOf(content))
      if (runs) return runs
      void load(pageId, content)
      return null
    },
    loaded(pageId) {
      const content = options.contentOf(pageId)
      if (!content) return Promise.resolve([])
      const runs = loaded.get(keyOf(content))
      return runs ? Promise.resolve(runs) : load(pageId, content)
    },
  }
}
