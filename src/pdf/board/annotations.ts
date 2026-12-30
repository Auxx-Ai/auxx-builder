/**
 * Helpers for board markups. Since `BA-4` a board's text, clouds, shapes, lines and ink are drawn
 * with the PDF's own tools hosted on the board (`board-pdf-tools.ts`, `use-board-pdf-tools.tsx`),
 * styled in the Inspector (`PdfMarkupInspector`) and typed in the PDF's rich text editor. What is
 * left here: the note's look (BA7), the plain text of a text kind (the agent's `get_board`), a
 * grip's geometry written into a markup item (Select's markup grips) and `newAnnotation`, a markup
 * item made as the board's earlier tools made them (tests and fixtures).
 */
import type { BoardLineStyle, BoardMarkupItem, BoardPoint } from '../../board/model'
import { boxFittedToContent } from '../markups/geometry/text'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  defaultMarkupStyle,
  defaultMarkupSubject,
  GUEST_MARKUP_AUTHOR,
  type PdfLineEnd,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMarkupGeometry,
  type PdfMarkupOfKind,
  type PdfTextFrameGeometry,
  plainTextFrame,
} from '../model/markup'
import { plainText, richTextFromPlain } from '../../model/rich-text'
import { BOARD_PAGE_ID, itemMarkup, markupHasText, markupItem } from './markups'

export { BOARD_PAGE_ID }

/** The shapes `newAnnotation` makes (the board's tools before `BA-4`). */
export type BoardAnnotationTool = 'text' | 'note' | 'cloud' | 'rectangle' | 'arrow'

/** Looks and sizes of `newAnnotation`'s markups and the note's look (BA7); none changes saved data. */
export const BOARD_ANNOTATIONS = Object.freeze({
  /** A click without a drag makes a box this size, board mm (text and notes). */
  clickBoxMm: { text: { width: 60, height: 10 }, note: { width: 50, height: 30 } },
  /** A drawn shape smaller than this on both sides is no shape, board mm. */
  minSizeMm: 1,
  /** A new arrow made by a click is this long, board mm. */
  clickArrowMm: 30,
  /** The note's fill, line and text colours (BA7: Note is a text box in this look). */
  noteFill: '#fff3a8',
  noteLine: '#c9a227',
  noteText: '#1f2937',
  /** The note's line width, board mm. */
  noteLineWidthMm: 0.25,
  /**
   * The font size a board's Text box, Callout and Note start with, points: a board is seen whole,
   * zoomed far out, where the PDF's 10 pt would be a speck.
   */
  textSizePt: 36,
})

/** Whether `item` holds text that the person edits (text boxes and callouts). */
export const annotationHasText = (item: BoardMarkupItem) => markupHasText(itemMarkup(item))

/** The plain text of a text box or callout; `''` for other kinds. */
export function annotationText(item: BoardMarkupItem): string {
  const markup = itemMarkup(item)
  return markup.kind === 'text-box' || markup.kind === 'callout'
    ? plainText(markup.geometry.content)
    : ''
}

/** A text kind's box grown to its text (Grow fit). */
function fitted<M extends PdfMarkup>(markup: M): M {
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') return markup
  const geometry = markup.geometry as PdfTextFrameGeometry
  const font = markup.style.font
  if (!font) return markup
  return {
    ...markup,
    geometry: { ...geometry, box: boxFittedToContent(geometry, font, geometry.box.heightMm) },
  }
}

/**
 * `item` with the geometry a markup grip made (`markupGripEdit`) written in; a text box grows to
 * its text. Unchanged when the geometry is null.
 */
export function annotationWithGeometry(
  item: BoardMarkupItem,
  geometry: PdfMarkupGeometry | null,
): BoardMarkupItem {
  if (!geometry) return item
  return markupItem(fitted({ ...itemMarkup(item), geometry } as PdfMarkup))
}

/** A text box or callout with plain `text` (one paragraph per line), its box grown to it. */
export function annotationWithText(item: BoardMarkupItem, text: string): BoardMarkupItem {
  const markup = itemMarkup(item)
  if (markup.kind !== 'text-box' && markup.kind !== 'callout') return item
  return markupItem(
    fitted({
      ...markup,
      geometry: { ...markup.geometry, content: richTextFromPlain(text) },
    }),
  )
}

const nowIso = () => new Date().toISOString()

/** A new markup on the board's page of `kind` with `geometry` and `style`. */
function boardMarkup<K extends PdfMarkup['kind']>(
  kind: K,
  geometry: PdfMarkupOfKind<K>['geometry'],
  style: PdfMarkup['style'],
  id: string,
  now: string,
): BoardMarkupItem {
  return markupItem({
    id,
    pageId: BOARD_PAGE_ID,
    kind,
    geometry,
    subject: defaultMarkupSubject(kind),
    author: GUEST_MARKUP_AUTHOR,
    statusId: DEFAULT_MARKUP_STATUS_ID,
    layerId: DEFAULT_MARKUP_LAYER_ID,
    comments: [],
    createdAt: now,
    modifiedAt: now,
    locked: false,
    style,
  } as PdfMarkup)
}

const boxOf = (p: BoardPoint, q: BoardPoint): PdfMarkupBox => ({
  center: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
  widthMm: Math.max(Math.abs(q.x - p.x), 1e-3),
  heightMm: Math.max(Math.abs(q.y - p.y), 1e-3),
  rotationDeg: 0,
})

/** The line a new annotation of `tool` starts with: the PDF markup's default, as Bluebeam's. */
function defaultAnnotationLine(tool: BoardAnnotationTool): BoardLineStyle {
  if (tool === 'note')
    return {
      color: BOARD_ANNOTATIONS.noteLine,
      widthMm: BOARD_ANNOTATIONS.noteLineWidthMm,
      dash: 'solid',
    }
  const style = defaultMarkupStyle(tool === 'text' ? 'text-box' : tool)
  return {
    color: style.strokeColor ?? '#ff0000',
    widthMm: tool === 'text' ? 0 : Math.round(style.lineWidthMm * 100) / 100,
    dash: 'solid',
  }
}

/** The style of a new markup of `tool`. */
function newStyle(tool: BoardAnnotationTool): PdfMarkup['style'] {
  const line = defaultAnnotationLine(tool)
  const base = defaultMarkupStyle(tool === 'text' || tool === 'note' ? 'text-box' : tool)
  const style: PdfMarkup['style'] = {
    ...base,
    strokeColor: line.widthMm > 0 ? line.color : null,
    lineWidthMm: line.widthMm,
    linePattern: 'solid',
  }
  if (tool === 'note') {
    style.fillColor = BOARD_ANNOTATIONS.noteFill
    if (style.font) style.font = { ...style.font, color: BOARD_ANNOTATIONS.noteText }
  }
  return style
}

/**
 * The markup `tool` makes from a press at `a` and a release at `b` (board mm), or null when the
 * drag is too small for its shape. A click (`a` equal to `b`) makes a text or note box of its
 * click size and an arrow of its click length; other shapes need a drag. A text box starts with a
 * blank line: the text editor opens on it, and an empty text is removed when it closes.
 */
export function newAnnotation(
  tool: BoardAnnotationTool,
  a: BoardPoint,
  b: BoardPoint,
  id: string = crypto.randomUUID(),
  now: string = nowIso(),
): BoardMarkupItem | null {
  const min = BOARD_ANNOTATIONS.minSizeMm
  const width = Math.abs(b.x - a.x)
  const height = Math.abs(b.y - a.y)
  const style = newStyle(tool)
  if (tool === 'arrow') {
    const end =
      Math.hypot(b.x - a.x, b.y - a.y) < min
        ? { x: a.x + BOARD_ANNOTATIONS.clickArrowMm, y: a.y }
        : b
    const lineEnds: [PdfLineEnd, PdfLineEnd] = ['none', 'open']
    return boardMarkup('arrow', { start: { ...a }, end: { ...end }, lineEnds }, style, id, now)
  }
  if (tool === 'text' || tool === 'note') {
    const size = BOARD_ANNOTATIONS.clickBoxMm[tool]
    // A click puts the box's upper-left corner at the click.
    const [p, q] =
      width < min || height < min
        ? [
            { x: a.x, y: a.y - size.height },
            { x: a.x + size.width, y: a.y },
          ]
        : [a, b]
    return boardMarkup(
      'text-box',
      { ...plainTextFrame(''), box: boxOf(p, q), leaders: [] },
      style,
      id,
      now,
    )
  }
  if (width < min && height < min) return null
  return boardMarkup(
    'rectangle',
    { box: boxOf(a, b), cloudy: tool === 'cloud', arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM },
    style,
    id,
    now,
  )
}
