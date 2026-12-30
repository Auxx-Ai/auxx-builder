/**
 * Headers and footers on Export: each enabled setup that applies to the page writes its slots into
 * the page content after the existing content (which pdf-lib wraps in `q … Q`, as the flattened
 * export), drawn as the text boxes the viewer shows (`headerFooterMarkups`) with the setup's family
 * embedded as rich text embeds it. Written in both markup modes, under the page's markups; the
 * stored PDF is never changed, so a removed setup is simply not written again.
 */
import type { PDFDocument, PDFPage } from 'pdf-lib'
import type { PdfDocument, PdfPage } from '../model/document'
import { headerFooterMarkups } from '../model/header-footer'
import type { ExportFontOf } from './appearance'
import { flattenMarkups } from './flatten'
import type { PageSpace } from './page-space'

/** Writes `page`'s headers and footers into `target`'s content; `now` is the export's instant. */
export async function writeHeaderFooters(
  doc: PDFDocument,
  target: PDFPage,
  document: PdfDocument,
  page: PdfPage,
  space: PageSpace,
  fontOf: ExportFontOf,
  now: Date,
  author?: string,
): Promise<number> {
  const boxes = headerFooterMarkups(document, page, now, author ? { author } : {})
  if (boxes.length) await flattenMarkups(doc, target, boxes, space, fontOf, document)
  return boxes.length
}
