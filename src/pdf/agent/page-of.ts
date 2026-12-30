/** A page of a PDF document by id, apart from the page renderer so readers load without it. */
import type { PdfDocument } from '../model/document'

/** The page `pageId` of `document`; throws the refusal when there is none. */
export function pageIn(document: PdfDocument | null, pageId: string) {
  const page = document?.pages.find((item) => item.id === pageId)
  if (!page) throw new Error(`There is no page "${pageId}".`)
  return page
}
