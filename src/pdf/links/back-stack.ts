/**
 * The Back stack of followed links (PDF-5 plan; P5-d): following a link pushes where the reader was
 * (document, page and view); Alt ← and the status bar's Back return to the last one. One stack for
 * the app, across documents; at most `PDF_LINKS.backStackLimit` places, the oldest dropped first.
 * Pure: the app keeps the stack in its state.
 */
import { PDF_LINKS } from '../../config/pdf-policy'
import type { PdfLinkView } from '../model/link'
import { pageDocumentOf } from '../store/store-index'
import type { SheetStore } from '../store/types'

/** A place to return to. */
export interface PdfLinkBackEntry {
  documentId: string
  pageId: string
  /** The pane's centre and zoom when the link was followed; null: the page from its top. */
  view: PdfLinkView | null
}

const samePlace = (a: PdfLinkBackEntry, b: PdfLinkBackEntry): boolean =>
  a.documentId === b.documentId &&
  a.pageId === b.pageId &&
  (a.view === b.view ||
    (!!a.view &&
      !!b.view &&
      a.view.zoom === b.view.zoom &&
      a.view.centerMm.x === b.view.centerMm.x &&
      a.view.centerMm.y === b.view.centerMm.y))

/** The stack with `entry` on top; the same place twice in a row is kept once. */
export function pushLinkBack(
  stack: readonly PdfLinkBackEntry[],
  entry: PdfLinkBackEntry,
  limit: number = PDF_LINKS.backStackLimit,
): PdfLinkBackEntry[] {
  const top = stack.at(-1)
  if (top && samePlace(top, entry)) return [...stack]
  const next = [...stack, structuredClone(entry)]
  return next.length > limit ? next.slice(next.length - limit) : next
}

/**
 * The place Back returns to and the stack without it. Places whose document `exists` no longer
 * knows (deleted, moved to Trash) are skipped. Null when nothing is left.
 */
export function popLinkBack(
  stack: readonly PdfLinkBackEntry[],
  exists: (entry: PdfLinkBackEntry) => boolean = () => true,
): { entry: PdfLinkBackEntry; rest: PdfLinkBackEntry[] } | null {
  for (let index = stack.length - 1; index >= 0; index--)
    if (exists(stack[index])) return { entry: stack[index], rest: stack.slice(0, index) }
  return null
}

/**
 * `place` as the Back stack keeps it: named by its page's real document (`pageDocumentOf`: a
 * project's sheet file `sf-…`, never the Sheets tab), which `show` frames on the tab that holds it.
 * Without a store, or for a PDF's own page, `place` itself.
 */
export function linkBackEntry(
  place: PdfLinkBackEntry,
  store: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null | undefined,
): PdfLinkBackEntry {
  const documentId = pageDocumentOf(store, place.pageId)
  return documentId && documentId !== place.documentId ? { ...place, documentId } : place
}
