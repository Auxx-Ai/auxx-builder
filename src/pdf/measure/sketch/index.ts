/**
 * Edit sketch (PDF-3 brief, P3-j): `startPdfSketchSession` checks whether the session opens (its
 * refusal names why Edit sketch is not offered), `createPdfEditSketchTool(markupId)` runs the
 * builder's sketch session on it through the PDF tool host; `./sketch-session.ts` is the session
 * itself, shared with the chain measure tools' Sketch switch.
 */
export {
  isPdfSketchKind,
  isPdfSketchMarkup,
  isPdfSketchMarkupKind,
  isPdfSketchShapeKind,
  pdfSketchChains,
  pdfSketchPolicy,
  SKETCH_BOX_MESSAGE,
  SKETCH_KINDS_MESSAGE,
  SKETCH_LOCKED_MESSAGE,
  SKETCH_MISSING_MESSAGE,
  validatePdfSketch,
  type PdfSketchKind,
  type PdfSketchValidation,
} from './chains'
export {
  createPdfEditSketchTool,
  editSketchPageGone,
  type EditSketchState,
  PDF_EDIT_SKETCH_TOOL_ID,
  type PdfSketchStart,
  startPdfSketchSession,
} from './edit-sketch-tool'
export {
  isPdfSketchModifyTool,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
  SKETCH_NUDGE_FIELD,
  type PdfSketchMode,
  type PdfSketchState,
  pdfSketchNudgeKeys,
  pdfSketchNudgeValue,
  pdfSketchIdle,
  pdfSketchLineRuns,
  pdfSketchSteps,
  pdfSketchTakesNudge,
} from './sketch-session'
