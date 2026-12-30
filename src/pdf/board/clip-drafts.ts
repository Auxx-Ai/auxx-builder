/**
 * Clips of dropped pages and views: a whole page is clipped without its title block (the drawing
 * index's title block box, when the page is indexed); a view gives its box and its detail number,
 * title and sheet (`viewRef`, DB12). Placed side by side, centred on the drop point, at printed
 * size (DB4).
 */
import { pageRegionWithoutTitleBlock, regionBounds } from '../../board/geometry'
import type { BoardBox, BoardClipSource, BoardPoint } from '../../board/model'
import type { PdfDocument } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import type { BoardDropSource } from './board-drop'
import { type BoardClipDraft, rowOfDrafts } from './edits'

/** A page's title block box (page mm) from the drawing index, or null when not indexed. */
export type TitleBlockOf = (document: PdfDocument, pageId: string) => Promise<BoardBox | null>

/** The clip source of a dropped page or view, with its name; null when its page is gone. */
export async function clipSourceOf(
  drop: BoardDropSource,
  document: PdfDocument,
  titleBlockOf: TitleBlockOf,
): Promise<{ source: BoardClipSource; name?: string } | null> {
  const page = findPdfPage(document, drop.pageId)
  if (!page) return null
  const region = drop.box
    ? { kind: 'box' as const, box: { ...drop.box } }
    : pageRegionWithoutTitleBlock(page, await titleBlockOf(document, page.id).catch(() => null))
  const name = drop.name ?? drop.viewRef?.title ?? page.label
  return {
    source: {
      ...(drop.sheetId ? { sheetId: drop.sheetId } : {}),
      documentId: drop.documentId,
      pageId: page.id,
      region,
      ...(drop.viewRef ? { viewRef: { ...drop.viewRef } } : {}),
    },
    ...(name ? { name } : {}),
  }
}

/**
 * The clips of `drops` centred on `at` (board mm) side by side, each shown as its page displays
 * (a page turned a quarter is as wide as it is tall). Drops whose PDF or page is gone are left out.
 */
export async function clipDraftsOf(
  drops: readonly BoardDropSource[],
  at: BoardPoint,
  documentOf: (documentId: string) => Promise<PdfDocument | null>,
  titleBlockOf: TitleBlockOf,
): Promise<BoardClipDraft[]> {
  const drafts: BoardClipDraft[] = []
  const widths: number[] = []
  for (const drop of drops) {
    const document = await documentOf(drop.documentId).catch(() => null)
    if (!document) continue
    const made = await clipSourceOf(drop, document, titleBlockOf)
    if (!made) continue
    const bounds = regionBounds(made.source.region)
    const rotation = findPdfPage(document, drop.pageId)?.rotation ?? 0
    widths.push(rotation % 180 ? bounds.height : bounds.width)
    drafts.push({ source: made.source, ...(made.name ? { name: made.name } : {}), at })
  }
  return rowOfDrafts(drafts, widths)
}
