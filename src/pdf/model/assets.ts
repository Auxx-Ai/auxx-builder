/**
 * The asset store files a PDF document names: what `.auxx` carries with the document and what
 * releasing unused assets must keep. Asset ids are SHA-256 hex of the bytes.
 */
import type { PdfDocument } from './document'
import { stampAssetId } from './stamp'

/**
 * Unique asset ids, the source first: the source PDF, the derived drawing copy, then per markup in
 * record order its original appearance and its stamp or image file.
 */
export function pdfDocumentAssetIds(document: Pick<PdfDocument, 'source' | 'records'>): string[] {
  const ids = new Set<string>([document.source.assetId])
  if (document.source.drawingAssetId) ids.add(document.source.drawingAssetId)
  for (const markup of document.records.markups) {
    if (markup.imported?.appearanceAssetId) ids.add(markup.imported.appearanceAssetId)
    if (markup.kind === 'image') ids.add(markup.geometry.assetId)
    else if (markup.kind === 'stamp') {
      const id = stampAssetId(markup.geometry.source)
      if (id) ids.add(id)
    }
  }
  return [...ids]
}
