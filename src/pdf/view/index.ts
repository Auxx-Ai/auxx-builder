/**
 * The page view of the PDF app (PDF-1 brief, P1-i): continuous pages and tiles. `P1-h` mounts
 * `PdfPageView` per tab; `P1-k` drives it through `PdfPageViewController` and draws search hits
 * through `highlights`.
 */
export {
  type PageSlot,
  type PageStack,
  type PdfGoToPlacement,
  type StackPage,
  type ViewportSize,
  clampPdfZoom,
  cssPxPerMm,
  currentPageId,
  pageBoxToStack,
  pageQuadsToStackTriangles,
  pageToStack,
  stackPages,
  stackToPageMm,
  steppedPageId,
} from './page-layout'
export { releasePageTiles, trimPageTiles } from './page-textures'
export {
  mainThreadRegionDrawer,
  type PdfRegionDrawer,
  type PdfRegionImage,
  regionDrawerOf,
  releaseRegionImage,
  setRegionDrawer,
} from './region-drawer'
export {
  PDF_PAGE_OVERLAY_ORDER,
  type PdfPageBoxHighlight,
  type PdfPageHighlight,
  type PdfPageQuadHighlight,
  type PdfPageOverlays,
  PdfPageView,
  type PdfPageViewChange,
  type PdfPageViewController,
  type PdfPageViewProps,
  type PdfPageViewState,
} from './page-view'
