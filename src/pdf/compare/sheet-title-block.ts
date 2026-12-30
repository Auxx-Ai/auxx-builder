/**
 * The title block of a sheet file's page as the drawing index read it (`IndexedSheet.titleBlockMm`,
 * the sheet pass intake runs), from the stored entries without opening the file: what the title
 * block filter of an issue's Compare result reads (`./issue-compare.ts`; SR13). Null for a page
 * that is not a sheet file's, without a drawing index store, or not indexed yet (then every region
 * is kept).
 */
import type { PdfBox } from '../../integrations/pdf'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { drawingIndexStore } from '../drawing-index/cache'
import { readDocumentIndex } from '../drawing-index/index-view'
import { projectSheetDocument } from '../drawing-index/project-source'

/** The title block of page `pageId` of sheet file `documentId`, page mm; null when unknown. */
export async function sheetFileTitleBlock(
  page: { documentId: string; pageId: string },
  store: DrawingIndexStore | null = drawingIndexStore(),
): Promise<PdfBox | null> {
  const file = sheetFileOfPage(page.documentId, page.pageId)
  if (!file || !store) return null
  const document = projectSheetDocument({
    sha256: file.sha256,
    number: '',
    title: null,
    sourceIndex: file.sourceIndex,
  })
  const index = await readDocumentIndex(document, store).catch(() => null)
  return index?.sheets?.find((sheet) => sheet.pageId === page.pageId)?.titleBlockMm ?? null
}
