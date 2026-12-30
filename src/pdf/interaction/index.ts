/**
 * Page interactions of the PDF app (PDF-2 brief, P2-g): the markup selection store per
 * presentation, picking and marquee over the page stack, and the page scene the page view's
 * slots (tool previews, grips, text editor) draw in.
 */
export {
  formFieldAt,
  formWidgetAt,
  type PdfFormPick,
  type PickableFormFields,
  type PickableFormWidget,
} from './form-picking'
export {
  leaveEditGroupFor,
  type PageFormFieldPicks,
  type PageInteractionView,
  type PageInteractionsOptions,
  usePageInteractions,
} from './page-interactions'
export {
  type PageContextPickOptions,
  type PdfPageContext,
  contextPick,
  usePageContextPick,
} from './page-context-pick'
export {
  type PageOverlayState,
  type PageOverlayStore,
  PageInteractionOverlay,
  createPageOverlayStore,
} from './page-overlay'
export {
  type PdfPageScene,
  PdfPageGroup,
  PdfPageSceneProvider,
  usePdfPageScene,
} from './page-scene-context'
export {
  type PaneRect,
  type PickableMarkups,
  markupCandidatesAt,
  markupsByPage,
  markupsInStackMarquee,
  marqueeRect,
  pagePointAt,
  paneRectToStack,
  stackBoxToPage,
} from './picking'
export {
  EMPTY_PDF_SELECTION,
  type PdfSelectionAction,
  type PdfSelectionModifier,
  type PdfSelectionState,
  type PdfSelectionStore,
  createPdfSelectionStore,
  mergePickedSelection,
  mergeSelection,
  pdfSelectionStore,
  reduceSelection,
  releasePdfSelectionStore,
  usePdfSelection,
  usePdfSelectionContent,
} from './selection'
export {
  type PdfPipetteRequest,
  type PdfPipetteState,
  type PdfPipetteStore,
  createPdfPipetteStore,
  pdfPipetteStore,
  usePdfPipette,
} from './pipette'
