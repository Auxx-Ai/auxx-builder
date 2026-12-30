/**
 * Editing selected markups (PDF-2 brief, P2-j): grips, drag move, the Move, Copy, Rotate and Scale
 * tools on the shared modify machines, and the Edit commands (Delete, Cut, Copy, Paste, Select
 * all). P2-m wires them to menus, keys and the page view's `overlays` slots.
 */
export {
  canPasteMarkups,
  clipboardBasePointRefusal,
  convertSelectedMarkups,
  copyGuideLinesToLevel,
  copySelectedMarkups,
  cutSelectedMarkups,
  deleteSelectedMarkups,
  type MarkupEditInput,
  pasteMarkups,
  pasteMarkupsSpecial,
  type PastedPlacement,
  type PasteSpecialOutcome,
  selectAllMarkupsOnPage,
} from './commands'
export {
  type ClipboardBasePointKind,
  type ClipboardBasePointState,
  pdfClipboardBasePointTool,
} from './clipboard-base-point-tool'
export { markupDragDrop, markupDragPreview } from './drag'
export {
  type GroupGripKey,
  groupExtent,
  groupGrips,
  groupGripTransform,
} from './group-grips'
export {
  editMarkupGroup,
  finishMarkupGroupEdit,
  GROUP_EDIT_REFUSALS,
  groupCommandReason,
  groupSelectedMarkups,
  ungroupSelectedMarkups,
} from './groups'
export {
  MARKUP_GRIP_POLICY,
  type MarkupGrip,
  type MarkupGripKey,
  markupGripEdit,
  markupGrips,
} from './grips'
export { PdfMarkupGrips, type PdfMarkupGripsProps } from './markup-grips'
export { PdfMarkupModifyOverlay, type PdfMarkupModifyOverlayProps } from './modify-overlay'
export { markupMoveDistanceScale } from './move-badges'
export {
  beginMarkupModify,
  type MarkupModifySession,
  type MarkupModifyStep,
  markupModifyKey,
  markupModifyPointer,
  markupModifyPrompt,
  markupModifyTitle,
  markupModifyTyped,
  markupModifyView,
  markupFilletSize,
  markupOffsetDistance,
  markupSplitMode,
  PDF_SPLIT_MODES,
  PDF_TRIM_DEFAULTS,
  type PdfSplitMode,
  type PdfTrimOptions,
} from './modify-session'
export {
  applyPdfModifyStep,
  beginPdfMarkupModify,
  cancelPdfMarkupModify,
  createPdfModifyStore,
  type PdfModifyHost,
  type PdfModifyState,
  type PdfModifyStore,
  pdfMarkupModifyKey,
  pdfModifyContext,
  pdfModifyStatus,
  pdfModifyStore,
  pdfToolModes,
  releasePdfModifyStore,
  setPdfMarkupModifyArray,
  setPdfMarkupModifyCopy,
  setPdfMarkupModifyFillet,
  setPdfMarkupModifyLineSwitches,
  setPdfMarkupModifyMirrorAxis,
  setPdfMarkupModifyMirrorCopy,
  setPdfMarkupModifyOffset,
  setPdfMarkupModifySplitMode,
  setPdfMarkupModifyTyped,
  usePdfModifyState,
} from './modify-store'
export {
  MARKUP_MODIFY_REFUSALS,
  MARKUP_MODIFY_TARGET,
  MARKUP_MOVE_TARGET,
  type MarkupModifyContext,
  PDF_MARKUP_MODIFY_POLICY,
  PDF_MARKUP_MODIFY_TOOLS,
  type PdfMarkupModifyTool,
} from './modify-target'
export { activeSheetStitch, type MarkupModifyStitch } from './stitch-modify'
export { type PdfPointSnap, snapPdfPoint } from '../snap/provider'
export { PDF_FILLET_MODES, type PdfFilletMode } from './fillet'
export {
  PDF_LINE_COMMANDS,
  type PdfLineCommand,
  pdfLineCommandEdit,
  pdfLineCommandReason,
} from './line-commands'
export {
  createPdfFormatPainterStore,
  formatPainterPrompt,
  PDF_FORMAT_PAINTER_OFF,
  type PdfFormatPainterState,
  type PdfFormatPainterStore,
  pdfFormatPainter,
  usePdfFormatPainter,
} from './format-painter'
