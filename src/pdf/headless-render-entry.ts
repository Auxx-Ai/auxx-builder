/**
 * The PDF part of the headless render entry (`src/app/headless-render.ts`), loaded lazily from it
 * as the router loads the PDF app: a page picture of a stored PDF document drawn by
 * `renderPagePicture` over the background reader, its files fetched by asset id, exactly as
 * `render_page` draws a library PDF in a window.
 */
import type { PdfAgentPagePicture, PdfAgentPageRequest } from './agent/host'
import { readPdfDocument } from './model/serialization'

export async function renderStoredPdfPage(input: {
  body: unknown
  pageId: string
  request: PdfAgentPageRequest
  author: string
  bytes: (assetId: string) => Promise<Uint8Array | null>
}): Promise<PdfAgentPagePicture> {
  const read = readPdfDocument(input.body)
  if (read.status === 'refused') throw new Error(read.errors.join('; '))
  const document = read.document
  const { createPdfDocumentReader } = await import('./agent/document-reader')
  const reader = createPdfDocumentReader({
    library: {
      entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
      readPdf: async () => input.body,
      bytes: input.bytes,
    },
    openPdfs: () => null,
    author: () => input.author,
  })
  try {
    const target = await reader.target(null, document.documentId)
    if ('refusal' in target) throw new Error(target.refusal)
    return await target.renderPage(input.pageId, input.request)
  } finally {
    reader.dispose()
  }
}
