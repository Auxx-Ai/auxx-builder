/**
 * The only filters on a revision's changes, applied before the Compare regions are stored
 * (`storedRevisionRegions`):
 *
 * - **The title block**: regions inside the new revision's title block are dropped, so a sheet
 *   received again with only a new date, issue name or revision row reads as reissued without
 *   change (SR11). A region is inside when its `newerMm` box lies wholly within the title block
 *   grown by `TITLE_BLOCK_MARGIN_MM`; a region straddling the border stays. A sheet without a
 *   readable title block keeps every region.
 * - **The margin outside the drawing frame**: regions wholly outside the new revision's frame
 *   (`RevisionPageGeometry.frameMm`, `sheetFrameOf`) are dropped, lines and text alike, so a plot
 *   stamp, a file path or a plot date in the margin does not make a sheet revised. A region is
 *   outside when its `newerMm` box lies wholly beyond one side of the frame shrunk by
 *   `FRAME_MARGIN_MM` (it may reach onto the frame line); a region straddling the frame stays. A
 *   sheet with no frame found keeps every region.
 *
 * The architect's clouds and deltas and text-only changes inside the frame and outside the title
 * block stay as changes like any other. Pure.
 */
import type { PdfBox } from '../../integrations/pdf'

/** How far the title block is grown before a region is tested against it (mm). */
export const TITLE_BLOCK_MARGIN_MM = 2

/** How far a margin region may reach over the drawing frame's line and still be dropped (mm). */
export const FRAME_MARGIN_MM = 2

/** Whether `box` lies wholly within `titleBlockMm` grown by the margin. */
export function insideTitleBlock(box: PdfBox, titleBlockMm: PdfBox): boolean {
  const m = TITLE_BLOCK_MARGIN_MM
  return (
    box.minX >= titleBlockMm.minX - m &&
    box.minY >= titleBlockMm.minY - m &&
    box.maxX <= titleBlockMm.maxX + m &&
    box.maxY <= titleBlockMm.maxY + m
  )
}

/** `regions` without those inside the title block (all of them when it is unknown). */
export function outsideTitleBlock<T extends { newerMm: PdfBox }>(
  regions: readonly T[],
  titleBlockMm: PdfBox | null | undefined,
): T[] {
  if (!titleBlockMm) return [...regions]
  return regions.filter((region) => !insideTitleBlock(region.newerMm, titleBlockMm))
}

/** Whether `box` lies wholly in the margin: beyond one side of `frameMm` shrunk by the margin. */
export function outsideFrame(box: PdfBox, frameMm: PdfBox): boolean {
  const m = FRAME_MARGIN_MM
  return (
    box.maxX <= frameMm.minX + m ||
    box.minX >= frameMm.maxX - m ||
    box.maxY <= frameMm.minY + m ||
    box.minY >= frameMm.maxY - m
  )
}

/** `regions` without those in the margin outside the frame (all of them when none was found). */
export function insideFrame<T extends { newerMm: PdfBox }>(
  regions: readonly T[],
  frameMm: PdfBox | null | undefined,
): T[] {
  if (!frameMm) return [...regions]
  return regions.filter((region) => !outsideFrame(region.newerMm, frameMm))
}

/** The regions a revision's Compare stores: both filters, against the new revision's page. */
export function storedRevisionRegions<T extends { newerMm: PdfBox }>(
  regions: readonly T[],
  newerPage: { titleBlockMm?: PdfBox | null; frameMm?: PdfBox | null },
): T[] {
  return insideFrame(outsideTitleBlock(regions, newerPage.titleBlockMm), newerPage.frameMm)
}
