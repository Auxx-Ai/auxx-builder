/**
 * Saved PDF documents read from the library without a tab, kept by revision: the Set's checklist
 * and its Markups List read the members that are not open, and switching between members of one Set
 * used to read and check every one of them again. Here a member is read once per stored revision:
 * the library's headers say which revisions are current (`documentRevisions`, no body read), and
 * only a member whose revision moved (saved here or in another tab) is read and checked again. The
 * reads run in parallel.
 *
 * One cache per library object, at module level, so it outlives the PDF app's sessions and is
 * shared by every reader in the page. The documents are shared: callers treat them as read only,
 * as every `PdfDocument` is (edits make new documents).
 */
import type { LibraryStore } from '../../platform/platform'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'

/** What the cache reads through. Without `documentRevisions` every call reads again. */
export type StoredDocumentsLibrary = Pick<LibraryStore, 'readPdf'> &
  Partial<Pick<LibraryStore, 'documentRevisions'>>

/** Documents kept per library, least recently used dropped first past it. */
export const KEPT_STORED_PDF_DOCUMENTS = 32

interface Kept {
  revisionId: string
  document: Promise<PdfDocument | null>
}

const caches = new WeakMap<object, Map<string, Kept>>()
const cacheOf = (library: object): Map<string, Kept> => {
  let cache = caches.get(library)
  if (!cache) {
    cache = new Map()
    caches.set(library, cache)
  }
  return cache
}

const readDocument = async (
  library: StoredDocumentsLibrary,
  id: string,
): Promise<{ revisionId: string; document: PdfDocument | null } | null> => {
  try {
    const stored = await library.readPdf(id)
    const read = readPdfDocument(stored)
    return { revisionId: stored.revisionId, document: read.status === 'ok' ? read.document : null }
  } catch {
    return null
  }
}

/**
 * The saved documents `ids` as the library holds them now, by id; a document missing, in Trash or
 * unreadable is left out.
 */
export async function storedPdfDocuments(
  library: StoredDocumentsLibrary,
  ids: readonly string[],
): Promise<Map<string, PdfDocument>> {
  const found = new Map<string, PdfDocument>()
  const revisions = library.documentRevisions
    ? await library.documentRevisions().catch(() => null)
    : null
  const cache = cacheOf(library)
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      let document: PdfDocument | null
      if (!revisions) {
        // The headers could not be read: read it, keep nothing.
        document = (await readDocument(library, id))?.document ?? null
      } else {
        const revisionId = revisions[id]
        if (!revisionId) {
          cache.delete(id)
          return
        }
        let kept = cache.get(id)
        if (kept?.revisionId !== revisionId) {
          const read = readDocument(library, id)
          const pending: Kept = {
            revisionId,
            document: read.then((value) => value?.document ?? null),
          }
          // A failed read, or one that found a newer revision (saved between the headers and the
          // body), is not kept: the next call reads again.
          void read.then((value) => {
            if ((!value?.document || value.revisionId !== revisionId) && cache.get(id) === pending)
              cache.delete(id)
          })
          kept = pending
        }
        // Most recently used last.
        cache.delete(id)
        cache.set(id, kept)
        document = await kept.document
      }
      if (document) found.set(id, document)
    }),
  )
  while (cache.size > KEPT_STORED_PDF_DOCUMENTS) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  return found
}

/** One saved document (`storedPdfDocuments`); null when missing, in Trash or unreadable. */
export async function storedPdfDocument(
  library: StoredDocumentsLibrary,
  id: string,
): Promise<PdfDocument | null> {
  return (await storedPdfDocuments(library, [id])).get(id) ?? null
}
