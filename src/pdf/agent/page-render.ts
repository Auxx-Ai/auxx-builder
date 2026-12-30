/**
 * Draws `render_page`'s picture (improvement plan IM-5): the page through a reader, turned by the
 * page's rotation, with the markups on shown layers and the headers and footers painted over it as
 * the thumbnails do. Shared by the open PDF's host (`./use-pdf-agent-host.ts`) and the background
 * reader (`./document-reader.ts`). Needs a DOM canvas.
 */
import { AGENT_LIMITS } from '../../config/agent-policy'
import { loadFontMetricsFor, SYMBOL_FAMILY, TEXT_FAMILIES } from '../../geometry/text-fonts'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import { markupsInDrawOrder } from '../markups/geometry/hits'
import { paintFormDraws } from '../forms/appearance-paint'
import { ownedFormPageDraws } from '../forms/owned-drawing'
import { loadCanvasFonts } from '../markups/render/canvas-fonts'
import { paintMarkups } from '../markups/render/canvas-markups'
import { drawHeaderFooterBatch } from '../markups/render/markup-batch-drawing'
import { measurementDrawer } from '../markups/render/measurements'
import { HEADER_FOOTER_LIMITS, headerFooterMarkups } from '../model/header-footer'
import type { PdfDocument } from '../model/document'
import type { PageContent } from '../store/types'
import { applyAffine } from '../../geometry/affine2'
import type { PdfAgentPagePicture, PdfAgentPageRequest } from './host'
import { pageIn } from './page-of'
import { pagePictureLayout } from './page-picture'
import { loadRenderPictures, type PictureDecoder } from './render-pictures'

export { pageIn }

/** The canvas as PNG bytes; the canvas is released. */
function pngOf(canvas: HTMLCanvasElement): Promise<PdfAgentPagePicture> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('The page could not be drawn.'))
      void blob.arrayBuffer().then((buffer) => {
        resolve({ png: new Uint8Array(buffer), width: canvas.width, height: canvas.height })
        canvas.width = 0
        canvas.height = 0
      }, reject)
    }, 'image/png'),
  )
}

/** The picture of page `pageId` of `document`, drawn from its `content` (its file's page). */
export async function renderPagePicture(input: {
  document: PdfDocument
  pageId: string
  /** The page's content (`PdfReadTarget.contentOf`): its file's reader and its index there. */
  content: PageContent
  request: PdfAgentPageRequest
  /** The name the headers' and footers' author field shows. */
  author: string
  /**
   * The asset store's bytes of a file: image markups are drawn with their files, reduced and cached
   * (`./render-pictures.ts`). Absent or null for a file: its placeholder and file name.
   */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  /** Decodes a picture (tests); default the browser's `createImageBitmap`. */
  decodePicture?: PictureDecoder
}): Promise<PdfAgentPagePicture> {
  const { document } = input
  const { reader, sourceIndex } = input.content
  const { width, regionMm, markups = true } = input.request
  const page = pageIn(document, input.pageId)
  const filePages = await reader.pages()
  let images: PdfAgentPagePicture['images']
  const layout = pagePictureLayout(page, width, AGENT_LIMITS.maxRenderWidthPx, regionMm)
  const canvas = await reader.renderTile({
    pageIndex: sourceIndex,
    pxPerMm: layout.pxPerMm,
    regionPx: layout.regionPx,
    viewRotation: normalizeRotation(page.rotation - (filePages[sourceIndex]?.rotation ?? 0)),
  })
  // An owned form's fields (form authoring, FA18): the reader of such a document draws no widgets.
  const form = document.records.form
  const formCtx = form ? canvas.getContext('2d') : null
  if (form && formCtx)
    paintFormDraws(
      formCtx,
      ownedFormPageDraws(form, page.id, document.records.formValues),
      layout.toPx,
    )
  if (markups) {
    // Text waits for its fonts' metrics, as the thumbnails do when they arrive.
    await loadFontMetricsFor(TEXT_FAMILIES).catch(() => [])
    // And for the faces themselves (the symbol face's ⌀ ≤ ≥ too): this render paints once.
    await loadCanvasFonts([...TEXT_FAMILIES, SYMBOL_FAMILY])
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
      const furniture = headerFooterMarkups(document, page, new Date(), {
        author: input.author,
        opacity: HEADER_FOOTER_LIMITS.viewerOpacity,
      })
      if (furniture.length) paintMarkups(ctx, furniture, layout.toPx, drawHeaderFooterBatch)
      // The photos themselves, at the size this picture draws them.
      const pictures = await loadRenderPictures({
        markups: shown,
        toPx: layout.toPx,
        bytes: input.assetBytes ?? null,
        ...(input.decodePicture ? { decode: input.decodePicture } : {}),
      })
      if (pictures.drawn || pictures.notLoaded)
        images = { drawn: pictures.drawn, notLoaded: pictures.notLoaded }
      paintMarkups(
        ctx,
        shown,
        layout.toPx,
        measurementDrawer(document),
        'original',
        pictures.source,
      )
    }
  }
  const overlay = input.request.overlay
  const ctx = overlay?.paths.length ? canvas.getContext('2d') : null
  if (overlay && ctx) {
    // The model on the sheet, over the page and its markups.
    ctx.save()
    ctx.strokeStyle = overlay.color
    ctx.lineWidth = overlay.widthPx ?? 2
    ctx.lineJoin = 'round'
    for (const path of overlay.paths) {
      if (path.points.length < 2) continue
      ctx.beginPath()
      path.points.forEach((point, index) => {
        const at = applyAffine(layout.toPx, point)
        if (index) ctx.lineTo(at.x, at.y)
        else ctx.moveTo(at.x, at.y)
      })
      if (path.closed) ctx.closePath()
      ctx.stroke()
    }
    ctx.restore()
  }
  const picture = await pngOf(canvas)
  return images ? { ...picture, images } : picture
}
