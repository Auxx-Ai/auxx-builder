/**
 * The text tools of the PDF app (PDF-2 brief, P2-i): text box, callout, note and text highlight
 * (underline and strikeout as its options). Each is a `PdfHostedTool` of `../common`, hosted as the
 * shape tools are; the text tools that type text also ask for the inline editor
 * (`pdfTextToolEditRequest`), which the host mounts as `PdfTextToolEditor` in the page view's
 * `overlays.textEditor` slot and answers with `typed` events (`pdfTextTypedInput`).
 */
import { normalizeRichText } from '../../../model/rich-text'
import { withFrameBox } from '../../markups/geometry/leaders'
import { boxFittedToContent, type PdfTextFrame } from '../../markups/geometry/text'
import {
  markupPopupNote,
  NOTE_POPUP_LOOK,
  notePopupGeometry,
} from '../../markups/geometry/note-popup'
import type { PdfMarkup, PdfRichText } from '../../model/markup'
import { noteFontOf, notePopupColorOf } from '../../model/note'
import type { PdfHostedTool, PdfToolPage } from '../common'
import {
  boxToolEditRequest,
  pdfCalloutTool,
  pdfTextBoxTool,
  type PdfTextBoxToolState,
} from './box-tools'
import { noteToolEditTarget, pdfNoteTool, type PdfNoteToolState } from './note-tool'
import type { PdfPageTextPort } from './page-text'
import {
  boxEditRequest,
  boxTextSurface,
  fontLineMm,
  type PdfTextEditRequest,
  styleFont,
} from './shared'
import { createPdfTextMarkupTool } from './text-markup-tool'
import type { RunOffsets } from './text-selection'

export {
  ADD_LEADER_TEXTS,
  type AddLeaderState,
  PDF_ADD_LEADER_TOOL_ID,
  pdfAddLeaderTool,
} from './add-leader-tool'
export {
  type PdfCalloutSeed,
  pdfCalloutTool,
  pdfCalloutToolFrom,
  pdfTextBoxTool,
  type PdfTextBoxToolState,
  SEEDED_CALLOUT_PROMPT,
  withBoxStartText,
} from './box-tools'
export { noteAnchorOnPage, noteDraft, pdfNoteTool, type PdfNoteToolState } from './note-tool'
export {
  searchTextOf,
  TEXT_SELECTION_SEARCH_MAX_CHARS,
  textSelectionCalloutSeed,
  textSelectionEnd,
  commitTextSelectionNote,
  type PdfTextSelectionNote,
  type TextSelectionPoint,
  textSelectionQuote,
  seedFind,
  takeFindText,
  textSelectionSearchText,
  textSelectionStart,
  textSelectionTextBoxDraft,
} from './selection-commands'
export {
  listMarkerOf,
  rectColumns,
  selectionLines,
  TEXT_BLOCK_FAMILIES,
  TEXT_BLOCKS,
  type TextBlockCell,
  type TextBlockColumns,
  type TextBlockLine,
  type TextBlockParagraph,
  textBlocksContent,
  type TextListMarker,
  textSelectionBlocks,
  type TextSelectionBlocks,
  type TextSelectionHull,
  textSelectionHull,
  textSelectionLineHulls,
  textSizePt,
} from './text-blocks'
export { fixedPageText, pageTextCache, type PdfPageTextPort } from './page-text'
export {
  backgroundColorOf,
  boxRingPoints,
  maskStyle,
  REPLACE_TEXT,
  REPLACE_TEXT_MESSAGES,
  REPLACE_TEXT_WHITE,
  type ReplaceTextPlan,
  replaceTextDrafts,
  replaceTextPlan,
} from './replace-text'
export { CONTENT_FIELD, PDF_TEXT_TOOL, type PdfTextEditRequest, TEXT_FIELD } from './shared'
export {
  createPdfTextMarkupTool,
  NO_PAGE_TEXT_MESSAGE,
  PAGE_TEXT_LOADING_MESSAGE,
  type PdfTextMarkupToolState,
  textMarkupDraft,
} from './text-markup-tool'
export { pageCopyText, textSelectionCopyText } from './copy-text'
export {
  createPdfSelectTextTool,
  NO_SELECTABLE_TEXT_MESSAGE,
  PDF_SELECT_TEXT_TOOL_ID,
  type PdfSelectTextCursor,
  type PdfSelectTextToolState,
  SELECT_TEXT_FIELDS,
} from './select-text-tool'
export { createCanvasTextMeasurer, measureFont, type TextMeasureContext } from './text-measurer'
export {
  caretAt,
  createRunOffsets,
  emptyTextSelection,
  extendRangeByLines,
  extendRangeByWords,
  isRectSelection,
  isWordChar,
  lineRangeAt,
  measureRunOffsets,
  offsetFractions,
  pageHasText,
  pageTextRange,
  type PdfPageCaret,
  type PdfPageTextSelection,
  type PdfTextSelection,
  resolveTextSelection,
  textSelectionShown,
  type RunOffsets,
  runQuad,
  sameCaret,
  selectAllText,
  selectionBetween,
  selectTextBetween,
  selectTextInBox,
  spaceBetweenParts,
  type TextCaret,
  type TextMeasurer,
  type TextRange,
  type TextRectSelection,
  type TextRowJoin,
  type TextSelection,
  type TextSelectionPart,
  type TextSelectionRow,
  textSelectionCharCount,
  wordRangeAt,
} from './text-selection'
export {
  PdfTextToolEditor,
  type PdfTextEditValue,
  pdfTextEditInput,
  pdfTextTypedInput,
} from './text-tool-editor'

/** The inline editor a text tool's state asks for, or null (other tools, other steps). */
export function pdfTextToolEditRequest(toolId: string, state: unknown): PdfTextEditRequest | null {
  if (toolId === pdfTextBoxTool.id || toolId === pdfCalloutTool.id)
    return boxToolEditRequest(state as PdfTextBoxToolState)
  if (toolId === pdfNoteTool.id) {
    const target = noteToolEditTarget(state as PdfNoteToolState)
    return target ? notePopupEditRequest(target.markup, target.key) : null
  }
  return null
}

/**
 * The inline editor of an existing text box, callout or note (double-click in Select, P2-z), at the
 * markup's own place and size; null for other kinds. A note's text is edited in its popup
 * (`notePopupEditRequest`). `_page` is kept for callers (the popup's box is already on the page).
 */
export function markupTextEditRequest(
  markup: PdfMarkup,
  _page?: Pick<PdfToolPage, 'pageId' | 'widthMm' | 'heightMm'>,
): PdfTextEditRequest | null {
  const key = `edit:${markup.id}`
  if (markup.kind === 'text-box' || markup.kind === 'callout') {
    const font = styleFont(markup.style)
    const label = markup.kind === 'callout' ? 'Callout text' : 'Text box text'
    return {
      ...boxEditRequest(key, markup.pageId, markup.geometry, font, label),
      ...boxTextSurface(markup.style),
    }
  }
  // A highlight's, underline's or strikeout's note too (N17).
  if (markup.kind === 'note' || markup.kind === 'text-markup')
    return notePopupEditRequest(markup, key)
  return null
}

/**
 * The rich editor in the popup of a note, or of a text markup's note: over the popup's text area at
 * paper size, from its saved content in its font, scrolling inside (`maxHeightMm`) as the popup
 * does not grow. Null for a markup without a note. The editor commits through
 * `setMarkupContentMutation`. For a draft (the Note tool) pass a markup made from it and the tool's
 * own `key`.
 */
export function notePopupEditRequest(
  markup: PdfMarkup,
  key = `edit:${markup.id}`,
): PdfTextEditRequest | null {
  const note = markupPopupNote(markup)
  if (!note) return null
  const { body } = notePopupGeometry(note.popup.box, note.target)
  const widthMm = body.maxX - body.minX
  const heightMm = Math.max(body.maxY - body.minY, 0)
  const font = noteFontOf(markup.style)
  const paddingMm = NOTE_POPUP_LOOK.paddingMm
  const frame: PdfTextFrame = {
    content: note.content,
    fit: 'fixed',
    verticalAlign: 'top',
    paddingMm,
    box: {
      center: { x: (body.minX + body.maxX) / 2, y: (body.minY + body.maxY) / 2 },
      widthMm,
      heightMm,
      rotationDeg: 0,
    },
  }
  return {
    ...boxEditRequest(key, markup.pageId, frame, font, 'Note text'),
    maxHeightMm: Math.max(heightMm - 2 * paddingMm, fontLineMm(font)),
    surface: { color: notePopupColorOf(markup.style), opacity: 1 },
  }
}

/**
 * A text box or callout as its text edit in place would commit it with `content`: a Grow box grown
 * to the text (never below its own height), as `setMarkupContentMutation` fits it. The page view
 * draws it while the editor is open, so the box follows the typing. Other kinds as they are.
 */
export function markupWithEditedText(markup: PdfMarkup, content: PdfRichText): PdfMarkup {
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') return markup
  const font = styleFont(markup.style)
  const geometry = { ...markup.geometry, content: normalizeRichText(content, font) }
  // The knees follow the growing box, as the commit carries them (`withFrameBox`).
  return {
    ...markup,
    geometry: withFrameBox(geometry, boxFittedToContent(geometry, font)),
  } as PdfMarkup
}

/**
 * Every text tool that draws a markup, the text highlight reading `pageText` (the host's
 * `pageTextCache`) with the app's character `offsets`. The Select text tool is made on its own
 * (`createPdfSelectTextTool`).
 */
export function createPdfTextTools(
  pageText: PdfPageTextPort,
  offsets?: RunOffsets,
): PdfHostedTool<unknown>[] {
  return [
    pdfTextBoxTool,
    pdfCalloutTool,
    pdfNoteTool,
    createPdfTextMarkupTool(pageText, offsets),
  ] as unknown as PdfHostedTool<unknown>[]
}
