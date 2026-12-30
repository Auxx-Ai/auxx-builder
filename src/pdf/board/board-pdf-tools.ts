/**
 * The PDF markup tools a detail board runs. Pure: the tool list, the hosted tool of each id and the
 * Note's look.
 *
 * - **`BOARD_PDF_TOOLS`** (BA6, Q1): Text box, Callout, Note, Cloud, Rectangle, Ellipse, Line,
 *   Arrow, Polyline, Polygon and Pen, each the PDF's own row (`PDF_MARKUP_TOOLS`: label, icon,
 *   key, chord). Measurement, takeoff, calibration, links, forms, signatures, stamps and images
 *   stay off (DB13). The board's own Connector (`BC`) and Perimeter strip (`BS`) are not here.
 * - **`boardPdfHostedTool(id)`**: the PDF's hosted tool of the row (`PDF_SHAPE_TOOLS`,
 *   `pdfTextBoxTool`, `pdfCalloutTool`), except Note: the sticky note stays a board look (BA7),
 *   the Text box tool under the Note's id, started with the note's style (`boardNoteStyles`), its
 *   markups saved as `text-box` with the subject "Note".
 * - **`boardToolStyles(id)`**: the styles a tool starts with and remembers: the PDF app's
 *   (`appMarkupStyleDefaults`, the last style used per kind), but text boxes and callouts start at
 *   the board's size (`BOARD_ANNOTATIONS.textSizePt`) and are remembered for the session apart
 *   from the PDF's; for Note, the note's own, so the PDF's text box default never takes the
 *   note's colours.
 */
import type { PdfMarkupKind, PdfMarkupStyle } from '../model/markup'
import { defaultMarkupStyle } from '../model/markup'
import { PDF_MARKUP_TOOLS, type PdfMarkupToolRow } from '../app/actions'
import {
  appMarkupStyleDefaults,
  endButtons,
  type PdfHostedTool,
  type PdfMarkupStyleDefaults,
} from '../tools/common'
import { PDF_SHAPE_TOOLS } from '../tools/shapes'
import {
  boxToolDraftButtons,
  boxToolEditRequest,
  pdfCalloutTool,
  pdfTextBoxTool,
} from '../tools/text/box-tools'
import type { PdfTextBoxToolState } from '../tools/text/box-tools'
import type { PdfTextEditRequest } from '../tools/text/shared'
import { BOARD_ANNOTATIONS } from './annotations'
import { BOARD_PDF_TOOL_IDS, type BoardPdfToolId } from './board-pdf-tool-ids'

export { BOARD_PDF_TOOL_IDS, type BoardPdfToolId, isBoardPdfToolId } from './board-pdf-tool-ids'

/** The PDF's rows of the board's tools (label, icon, key and chord), in the strip's order. */
export const BOARD_PDF_TOOLS: readonly (PdfMarkupToolRow & { id: BoardPdfToolId })[] =
  BOARD_PDF_TOOL_IDS.map((id) => {
    const row = PDF_MARKUP_TOOLS.find((candidate) => candidate.id === id)
    if (!row) throw new Error(`No PDF markup tool row ${id}`)
    return id === 'pdf-note'
      ? { ...row, id, help: 'Add a sticky note: a text box in the note’s colors' }
      : { ...row, id }
  })

/** The keys of a row as the tooltips show them: `W, TX`. */
export const boardToolKeys = (row: Pick<PdfMarkupToolRow, 'key' | 'chord'>): string =>
  [row.key, row.chord]
    .filter(Boolean)
    .map((key) => key!.toUpperCase())
    .join(', ')

/** The PDF app's style of a text kind at the board's size (`BOARD_ANNOTATIONS.textSizePt`). */
export function boardTextStyle(base: PdfMarkupStyle): PdfMarkupStyle {
  const style = structuredClone(base)
  if (style.font) style.font = { ...style.font, sizePt: BOARD_ANNOTATIONS.textSizePt }
  return style
}

/** The style a Note starts with (BA7): the text box's, in the note's fill, line and text colours. */
export function boardNoteStyle(
  base: PdfMarkupStyle = boardTextStyle(defaultMarkupStyle('text-box')),
): PdfMarkupStyle {
  const style = structuredClone(base)
  style.fillColor = BOARD_ANNOTATIONS.noteFill
  style.strokeColor = BOARD_ANNOTATIONS.noteLine
  if (!(style.lineWidthMm > 0)) style.lineWidthMm = BOARD_ANNOTATIONS.noteLineWidthMm
  if (style.font) style.font = { ...style.font, color: BOARD_ANNOTATIONS.noteText }
  return style
}

/** The Note's styles: read as the note's look, remembered for the session apart from text boxes. */
function createNoteStyles(): PdfMarkupStyleDefaults {
  let remembered: PdfMarkupStyle | null = null
  return {
    read: (kind: PdfMarkupKind) =>
      kind === 'text-box'
        ? structuredClone(remembered ?? boardNoteStyle())
        : appMarkupStyleDefaults.read(kind),
    write: (kind: PdfMarkupKind, style: PdfMarkupStyle) => {
      if (kind === 'text-box') remembered = structuredClone(style)
    },
  }
}

const noteStyles = createNoteStyles()

const isTextKind = (kind: PdfMarkupKind) => kind === 'text-box' || kind === 'callout'

/** The other tools' styles: the PDF app's, text kinds at the board's size, remembered apart. */
function createBoardStyles(): PdfMarkupStyleDefaults {
  const remembered = new Map<PdfMarkupKind, PdfMarkupStyle>()
  return {
    ...appMarkupStyleDefaults,
    read: (kind: PdfMarkupKind) => {
      if (!isTextKind(kind)) return appMarkupStyleDefaults.read(kind)
      const style = remembered.get(kind)
      return style ? structuredClone(style) : boardTextStyle(appMarkupStyleDefaults.read(kind))
    },
    write: (kind: PdfMarkupKind, style: PdfMarkupStyle) => {
      if (isTextKind(kind)) remembered.set(kind, structuredClone(style))
      else appMarkupStyleDefaults.write(kind, style)
    },
  }
}

const boardStyles = createBoardStyles()

/** The styles tool `id` starts with and remembers. */
export const boardToolStyles = (id: BoardPdfToolId | null): PdfMarkupStyleDefaults =>
  id === 'pdf-note' ? noteStyles : boardStyles

/** The subject of a Note's markups (a text box, BA7). */
export const BOARD_NOTE_SUBJECT = 'Note'

/** The Note (BA7): the Text box tool under the Note's id and label, its markups subject "Note". */
const boardNoteTool: PdfHostedTool<PdfTextBoxToolState> = {
  ...pdfTextBoxTool,
  id: 'pdf-note',
  label: 'Note',
  reduce(state, event, context) {
    const step = pdfTextBoxTool.reduce(state, event, context)
    return step.commit?.length
      ? { ...step, commit: step.commit.map((draft) => ({ ...draft, subject: BOARD_NOTE_SUBJECT })) }
      : step
  },
  statusRow(state, context, preview) {
    const row = pdfTextBoxTool.statusRow!(state, context, preview)
    return {
      ...row,
      label: 'Note tool',
      title: 'Note',
      keys: 'TN',
      // The buttons name the Note.
      ...endButtons({ tool: 'note', draft: boxToolDraftButtons(state, 'note') }),
    }
  },
}

/** The hosted tool of `id` (one object per id: the host restarts on a new object). */
export function boardPdfHostedTool(id: BoardPdfToolId): PdfHostedTool<unknown> {
  switch (id) {
    case 'pdf-text-box':
      return pdfTextBoxTool as unknown as PdfHostedTool<unknown>
    case 'pdf-callout':
      return pdfCalloutTool as unknown as PdfHostedTool<unknown>
    case 'pdf-note':
      return boardNoteTool as unknown as PdfHostedTool<unknown>
    default:
      return PDF_SHAPE_TOOLS[
        id.slice('pdf-'.length) as keyof typeof PDF_SHAPE_TOOLS
      ] as unknown as PdfHostedTool<unknown>
  }
}

/** The inline editor the running tool's state asks for (Text box, Callout, Note), or null. */
export function boardToolEditRequest(
  id: BoardPdfToolId | null,
  state: unknown,
): PdfTextEditRequest | null {
  if (!state || (id !== 'pdf-text-box' && id !== 'pdf-callout' && id !== 'pdf-note')) return null
  const request = boxToolEditRequest(state as PdfTextBoxToolState)
  return request && id === 'pdf-note' ? { ...request, label: 'Note text' } : request
}
