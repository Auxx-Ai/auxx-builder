/**
 * Clip pictures off screen: a part of a clip's unrotated page (page mm, Y up) drawn at a resolution
 * (pixels per page mm) with the page's markups painted over it read only, through the reader of the
 * background document reader. Board export (PNG and PDF) and pictures outside the canvas use it;
 * the canvas draws clips from the shared page tiles (`clip-tiles.ts`). No page bytes are copied
 * into the board.
 */
import { loadFontMetricsFor, TEXT_FAMILIES } from '../../geometry/text-fonts'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { pagePictureLayout } from '../agent/page-picture'
import { markupsInDrawOrder } from '../markups/geometry/hits'
import { paintMarkups } from '../markups/render/canvas-markups'
import { measurementDrawer } from '../markups/render/measurements'
import type { Affine2 } from '../../geometry/affine2'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PageContent } from '../store/types'
import type { BoardBox } from '../../board/model'

/** A drawn part of a page: the canvas and the map from page mm to its pixels. */
export interface ClipPicture {
  canvas: HTMLCanvasElement
  /** Page mm → picture pixels (y down). */
  toPx: Affine2
  level: number
  /** The part of the page it covers, page mm. */
  part: BoardBox
}

/**
 * Draws `part` of `page` at `level` from `content` (the page's own file and its index there: a
 * project's sheet file, not the view's renumbered `sourceIndex`), with the markups when asked.
 */
export async function drawClipPicture(input: {
  document: PdfDocument
  page: PdfPage
  content: Pick<PageContent, 'reader' | 'sourceIndex'>
  part: BoardBox
  level: number
  markups: boolean
}): Promise<ClipPicture> {
  const { document, page, part, level } = input
  const { reader, sourceIndex } = input.content
  // The unrotated page: the board turns the picture by the page's rotation itself.
  const flat = { widthMm: page.widthMm, heightMm: page.heightMm, rotation: 0 as const }
  const layout = pagePictureLayout(
    flat,
    Math.max(1, part.width * level),
    Number.POSITIVE_INFINITY,
    {
      minX: part.x,
      minY: part.y,
      maxX: part.x + part.width,
      maxY: part.y + part.height,
    },
  )
  const filePages = await reader.pages()
  const canvas = await reader.renderTile({
    pageIndex: sourceIndex,
    pxPerMm: layout.pxPerMm,
    regionPx: layout.regionPx,
    viewRotation: normalizeRotation(0 - (filePages[sourceIndex]?.rotation ?? 0)),
  })
  if (input.markups) {
    await loadFontMetricsFor(TEXT_FAMILIES).catch(() => [])
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const hidden = new Set(
        document.layers.filter((layer) => !layer.visible).map((layer) => layer.id),
      )
      const shown = markupsInDrawOrder({
        id: page.id,
        markups: document.records.markups,
        hiddenLayerIds: hidden,
      })
      paintMarkups(ctx, shown, layout.toPx, measurementDrawer(document))
    }
  }
  return { canvas, toPx: layout.toPx, level: layout.pxPerMm, part }
}

/** What a picture is drawn from: the PDF as read now and its reader. */
export interface ClipSource {
  document: PdfDocument
  /**
   * The whole file's reader (the clip tiles, linework snaps, thumbnails): a clip's PDF is one file
   * (a library PDF, a sheet file). Rejects for a source that is not one file.
   */
  reader(): Promise<PdfReader>
  /**
   * The content of page `pageId` (Seam 2): the file it is drawn from (`fileKey`) and its index
   * there. Pictures (`drawClipPicture`) and the vector PDF export draw the page from it.
   */
  contentOf(pageId: string): Promise<PageContent>
}

/** A target with no single file: no whole-file reader. */
export const CLIP_NO_FILE_READER = 'This clip’s PDF has no file of its own to draw from.'

/**
 * The clip source of read target `target`: its pages' contents, and its whole-file reader where it
 * is one file; `document` the PDF drawn (default the target's).
 */
export const clipSourceOf = (
  target: Pick<PdfReadTarget, 'document' | 'contentOf' | 'fileReader'>,
  document: PdfDocument = target.document,
): ClipSource => ({
  document,
  reader: () =>
    target.fileReader ? target.fileReader() : Promise.reject(new Error(CLIP_NO_FILE_READER)),
  contentOf: (pageId) => target.contentOf(pageId),
})
