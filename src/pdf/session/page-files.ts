/**
 * Adding pages to a PDF document (Insert pages, paste and duplicate in the Pages section): the new
 * pages are appended to the end of a copy of the document's source file, written with pdf-lib,
 * which becomes the document's source (a new asset; the old one stays for undo). Appending leaves
 * every existing page at its source index, so the document's pages, bookmarks, PDF layers and page
 * labels keep pointing where they did; where a new page shows is the document's page order, not the
 * file's.
 */
import { PDFDocument } from 'pdf-lib'
import { MM_PER_POINT } from '../../units/paper'

/** One page to append: blank at a size, or a copy of a page of the source itself or another PDF. */
export type PdfPageAddition =
  | { kind: 'blank'; widthMm: number; heightMm: number }
  | { kind: 'copy'; from: 'self' | Uint8Array; sourceIndex: number }

export const PDF_ENCRYPTED_PAGES_MESSAGE = 'Pages cannot be added to an encrypted PDF.'

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message))
      throw new Error(PDF_ENCRYPTED_PAGES_MESSAGE)
    throw new Error('This PDF could not be read to add pages.')
  }
}

/**
 * The source file with `additions` appended in order. Returns the new bytes, the new page count
 * and the source index of the first appended page.
 */
export async function appendSourcePages(
  source: Uint8Array,
  additions: readonly PdfPageAddition[],
): Promise<{ bytes: Uint8Array; pageCount: number; first: number }> {
  if (!additions.length) throw new Error('No pages to add.')
  const pdf = await load(source)
  const first = pdf.getPageCount()
  const others = new Map<Uint8Array, PDFDocument>()
  for (const addition of additions) {
    if (addition.kind === 'blank') {
      pdf.addPage([addition.widthMm / MM_PER_POINT, addition.heightMm / MM_PER_POINT])
      continue
    }
    let from = pdf
    if (addition.from !== 'self') {
      const bytes = addition.from
      from = others.get(bytes) ?? (await load(bytes))
      others.set(bytes, from)
    }
    if (addition.sourceIndex < 0 || addition.sourceIndex >= from.getPageCount())
      throw new Error('A page to copy is not in its PDF.')
    const [copied] = await pdf.copyPages(from, [addition.sourceIndex])
    pdf.addPage(copied)
  }
  return { bytes: await pdf.save(), pageCount: pdf.getPageCount(), first }
}

/** The page count of a PDF's bytes (Insert pages from a file reads all its pages). */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  return (await load(bytes)).getPageCount()
}
