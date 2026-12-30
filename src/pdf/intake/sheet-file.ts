/**
 * A sheet file as a `PdfDocument`: the view the drawing index and the readers read a project-owned
 * sheet file through (`indexKey` keys its entries `{ assetId: sha256, sourceIndex }`), with the ids
 * of `src/persistence/sheet-file-ref.ts` (`documentId` `sf-<sha256>`, page ids `sf-<sha256>-p<n>`).
 * Built the same way at intake and by the project store, so the sheet entries intake writes (their
 * `context` is the file's asset id and page sizes) are current for both.
 */
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'

/** One page of a sheet file: its unrotated size and rotation, and its label. */
export interface SheetFilePage {
  widthMm: number
  heightMm: number
  rotation: number
  label?: string
}

/** The document of sheet file `sha256` (its pages in file order, `sourceIndex` from 0). */
export function sheetFileDocument(input: {
  sha256: string
  fileName: string
  byteLength: number
  pages: readonly SheetFilePage[]
  /** Default the file name without `.pdf`. */
  name?: string
}): PdfDocument {
  const document = createPdfDocument({
    documentId: sheetFileDocumentId(input.sha256),
    assetId: input.sha256,
    fileName: input.fileName,
    byteLength: input.byteLength,
    pageCount: input.pages.length,
    pages: input.pages.map((page, sourceIndex) => ({
      sourceIndex,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: page.rotation,
      ...(page.label ? { label: page.label } : {}),
    })),
    ...(input.name ? { name: input.name } : {}),
  })
  return {
    ...document,
    pages: document.pages.map((page) => ({
      ...page,
      id: sheetFilePageId(input.sha256, page.sourceIndex),
    })),
  }
}
