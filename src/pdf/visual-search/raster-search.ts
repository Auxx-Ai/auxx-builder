/**
 * The raster fallback per page for the `pdf.visual-search` job: a page the vector matcher returned
 * as `notSearched` (or a raster template's page) rendered gray by pdf.js at
 * `PDF_VISUAL_SEARCH.raster.dpi`, capped at `maxPixels` as the `pdf.compare` job caps its pages,
 * then searched by `matchRasterPage`. The render source is the job's open file (`openPdfGrayPages`,
 * with `workerDrawing()` in the worker; tests pass a Node one), so this module imports no pdf.js.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfBox, PdfGrayPage, PdfGrayResolution } from '../../integrations/pdf'
import { comparePxPerMm } from '../compare/diff'
import type { VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'
import { matchRasterPage } from './raster-match'
import { type RasterPage, rasterTemplateFromPage } from './raster-template'

const P = PDF_VISUAL_SEARCH.raster

/** An open PDF file whose pages render gray (`PdfGrayPages`, `CompareGrayPages`). */
export interface RasterPageSource {
  render(pageIndex: number, resolution: PdfGrayResolution): Promise<PdfGrayPage>
}

/** The raster search's resolution: `dpi` lowered so a page has at most `maxPixels` pixels. */
export function rasterResolution(
  dpi: number = P.dpi,
  maxPixels: number = P.maxPixels,
): PdfGrayResolution {
  return (widthMm, heightMm) => comparePxPerMm(widthMm, heightMm, dpi, maxPixels)
}

/** A rendered page as the matcher reads it. */
export function rasterPageOf(page: PdfGrayPage): RasterPage {
  return { width: page.widthPx, height: page.heightPx, pxPerMm: page.pxPerMm, pixels: page.pixels }
}

/**
 * Page `page.pageIndex` of `source` rendered at the raster resolution and searched for `template`
 * (vector templates are drawn at the page's resolution). `ms` counts the render too. Stops before
 * the match when `signal` is aborted.
 */
export async function searchRasterPage(
  source: RasterPageSource,
  template: VisualTemplate,
  options: VisualSearchOptions,
  page: { documentId: string; pageIndex: number },
  signal?: AbortSignal,
): Promise<VisualPageResult> {
  const started = performance.now()
  const gray = await source.render(page.pageIndex, rasterResolution())
  signal?.throwIfAborted()
  const result = matchRasterPage(rasterPageOf(gray), template, options, page)
  return { ...result, ms: performance.now() - started }
}

/** A raster template boxed on page `pageIndex` of `source` (`rasterTemplateFromPage`). */
export async function boxRasterTemplate(
  source: RasterPageSource,
  documentId: string | null,
  pageIndex: number,
  boxMm: PdfBox,
): Promise<VisualTemplate | null> {
  const gray = await source.render(pageIndex, rasterResolution())
  return rasterTemplateFromPage(rasterPageOf(gray), boxMm, { documentId, pageIndex })
}
