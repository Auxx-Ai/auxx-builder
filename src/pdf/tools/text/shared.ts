/**
 * What the text tools share (PDF-2 brief, P2-i): their constants, the inline text editor request a
 * tool's state answers (`PdfTextEditRequest`, mounted by the host as `PdfTextToolEditor`), boxes
 * kept on the page, the preview markup of a draft and the text style row of the action bar.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { TypedInput } from '../../../shell/tools/hosted-tool-traits'
import { plainText, richTextFromPlain } from '../../../model/rich-text'
import { MM_PER_POINT } from '../../../units/paper'
import { boxToPage } from '../../markups/geometry/box'
import {
  boxFittedToContent,
  boxRichTextPlacement,
  type PdfTextFrame,
  richTextToPage,
  singleFaceAlign,
  textWrapWidthMm,
} from '../../markups/geometry/text'
import { MARKUP_CONTRAST, type MarkupTextSurface } from '../../appearance/markup-contrast'
import {
  defaultMarkupStyle,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfFontFamily,
  type PdfMarkupFont,
  type PdfMarkupStyle,
  type PdfRichText,
  plainTextFrame,
} from '../../model/markup'
import {
  barValue,
  cancelButton,
  finishButton,
  markupFromDraft,
  type PdfDraftButtons,
  type PdfMarkupDraft,
  type PdfTextStyleStatusField,
  type PdfToolMarker,
  type PdfToolPage,
} from '../common'

/** Adjustable constants of the text tools. */
export const PDF_TEXT_TOOL = Object.freeze({
  /** Width of a text box or callout box placed by a click at `clickBoxSizePt`, mm. */
  clickBoxWidthMm: 50,
  /** A larger font widens the click's box in step (a board's text starts larger), points. */
  clickBoxSizePt: 10,
  /** A drag shorter than this on either axis places the box as a click does, mm. */
  minDragMm: 3,
  /** Width of the note's popover editor, mm of the page. */
  noteEditorWidthMm: 60,
  /** Gap between the note icon and its popover editor, mm. */
  noteEditorGapMm: 2,
  /** Font of the note's popover editor (the note itself has no font). */
  noteEditorSizePt: 10,
  /** Font sizes offered in the bar, points. */
  fontSizesPt: Object.freeze([6, 8, 9, 10, 12, 14, 16, 18, 24, 36, 48]),
})

/**
 * The bar's buttons while a text tool's editor is open: Finish ‹tool› commits the text as ⌘/Ctrl
 * Enter does (the tool's Enter), Cancel leaves the tool. `tool` in lower case ("text box").
 */
export const textEditButtons = (tool: string): PdfDraftButtons => ({
  green: { ...finishButton(tool), shortcut: '⌘/Ctrl Enter' },
  red: cancelButton(tool),
})

/** The inline editor a text tool asks the host to show (page mm of `pageId`). */
export interface PdfTextEditRequest {
  /** Changes when a new editor opens (the host remounts on a new key). */
  key: string
  pageId: string
  /** `box`: in a text box or callout box; `note`: the note's popover. */
  variant: 'box' | 'note'
  /** The text's insertion point, page mm (top of the first line, at the alignment edge). */
  at: Point2
  /** Counter-clockwise, degrees (the box's turn). */
  rotationDeg: number
  /** Wrap width, mm. */
  widthMm: number
  align: 'left' | 'center' | 'right'
  sizePt: number
  bold: boolean
  italic: boolean
  /** `#rrggbb`. */
  color: string
  /**
   * What the text sits on, for the editor to agree with the page in Dim and Dark; absent: the
   * paper.
   */
  surface?: MarkupTextSurface
  /** The text when the editor opens (a box's as `plainText`). */
  text: string
  /**
   * A text box's or callout's formatted text and whole-markup font (the rich editor); null for the
   * note's plain popover.
   */
  rich: { content: PdfRichText; font: PdfMarkupFont } | null
  /** Accessible name of the field. */
  label: string
  /** The editor opens with all its text selected (Replace text); else the caret at its end. */
  selectAll?: boolean
  /**
   * The field stops growing at this height and scrolls, page mm (a note's popup: its box does not
   * grow); absent: it grows with the text.
   */
  maxHeightMm?: number
}

/** The typed input field of the inline editor's plain text. */
export const TEXT_FIELD = 'text'
/** The typed input field of the inline editor's rich text (`value`: the content as JSON). */
export const CONTENT_FIELD = 'content'

/**
 * The editor's text input: `content` the rich text (plain text arrives as one paragraph per line),
 * `text` its plain text, `commit` when the editor closes with it.
 */
export function textInput(
  input: TypedInput,
): { content: PdfRichText; text: string; commit: boolean } | null {
  if (typeof input.value !== 'string') return null
  let content: PdfRichText
  if (input.field === TEXT_FIELD) content = richTextFromPlain<PdfFontFamily>(input.value)
  else if (input.field === CONTENT_FIELD) {
    try {
      content = JSON.parse(input.value) as PdfRichText
    } catch {
      return null
    }
    if (!content || !Array.isArray(content.paragraphs)) return null
  } else return null
  return { content, text: plainText(content), commit: input.commit === true }
}

/**
 * The editor request of a box being typed in: the surface sits where the canvas draws the text,
 * from the rich layout (`boxRichTextPlacement`): inside the padding at the alignment edge, its top
 * at the first line's top after the vertical alignment. The place is taken when the editor opens; a
 * middle- or bottom-aligned box's text moves on the canvas as lines are added, the surface only on
 * reopening.
 */
export function boxEditRequest(
  key: string,
  pageId: string,
  frame: PdfTextFrame,
  font: PdfMarkupFont,
  label: string,
): PdfTextEditRequest {
  const { box, content, paddingMm } = frame
  const placement = boxRichTextPlacement(frame, font)
  const align = singleFaceAlign(font.align)
  const x =
    align === 'left' ? paddingMm : align === 'right' ? box.widthMm - paddingMm : box.widthMm / 2
  return {
    key,
    pageId,
    variant: 'box',
    at: richTextToPage(placement, { x, y: placement.layout.textBox.maxY }),
    rotationDeg: box.rotationDeg,
    widthMm: textWrapWidthMm(box, paddingMm),
    align,
    sizePt: font.sizePt,
    bold: font.bold,
    italic: font.italic,
    color: font.color,
    text: plainText(content),
    rich: { content, font },
    label,
  }
}

/** A text box's or callout's fill as what its text sits on; none when it has no fill. */
export function boxTextSurface(
  style: Pick<PdfMarkupStyle, 'fillColor' | 'fillOpacity' | 'strokeColor'>,
): { surface?: MarkupTextSurface } {
  if (!style.fillColor || style.fillOpacity < MARKUP_CONTRAST.surfaceOpacity) return {}
  return {
    surface: {
      color: style.fillColor,
      opacity: style.fillOpacity,
      role: style.fillColor === style.strokeColor ? 'ink' : 'surface',
    },
  }
}

/** A box from its own top-left corner and size, turned by `rotationDeg` (counter-clockwise). */
export const boxFromTopLeft = (
  topLeft: Point2,
  widthMm: number,
  heightMm: number,
  rotationDeg = 0,
): PdfMarkupBox => ({
  center: boxToPage(
    { center: topLeft, widthMm: 0, heightMm: 0, rotationDeg },
    { x: widthMm / 2, y: -heightMm / 2 },
  ),
  widthMm,
  heightMm,
  rotationDeg,
})

/**
 * The turn of a box that reads upright on `page` as shown: the page's own rotation plus the
 * view's is clockwise on screen, a box's turn counter-clockwise in page mm, so they are equal.
 */
export const uprightRotationDeg = (page: PdfToolPage): number => page.slot.rotation

/**
 * A new box grown to its rich text (`richTextBoxHeightMm`, one line of the font when empty): at
 * least `minHeightMm`, its top edge kept.
 */
export function fitBoxToText(
  box: PdfMarkupBox,
  minHeightMm: number,
  content: PdfRichText,
  font: PdfMarkupFont,
): PdfMarkupBox {
  return boxFittedToContent({ ...plainTextFrame(''), box, content }, font, minHeightMm)
}

/** The font of a style (text kinds always carry one; a fallback keeps a damaged default usable). */
export const styleFont = (style: PdfMarkupStyle): PdfMarkupFont =>
  style.font ?? {
    ...(defaultMarkupStyle('text-box').font as PdfMarkupFont),
    color: style.strokeColor ?? '#ff0000',
  }

/** The markup the preview draws for a draft (not committed: placeholder identity). */
export const previewMarkup = (draft: PdfMarkupDraft): PdfMarkup =>
  markupFromDraft(draft, { id: 'pdf-tool-preview', author: '', now: '' })

/** The live cursor marker, or none. */
export const cursorMarkers = (cursor: Point2 | null): PdfToolMarker[] =>
  cursor ? [{ at: cursor, role: 'cursor' }] : []

const FONT_SIZE_FIELD = 'font.sizePt'
const FONT_TOGGLE_FIELDS = {
  'font.bold': 'bold',
  'font.italic': 'italic',
  'font.underline': 'underline',
  'font.strike': 'strike',
} as const
const FONT_COLOR_FIELD = 'font.color'

/** The bar's text style row: Bold, Italic, Underline, Strikethrough, text color and size. */
export function textStyleStatusField(font: PdfMarkupFont): PdfTextStyleStatusField {
  return {
    kind: 'text-style',
    field: 'font',
    sizePt: barValue(Math.round(font.sizePt * 100) / 100),
    bold: barValue(font.bold),
    italic: barValue(font.italic),
    underline: barValue(font.underline),
    strike: barValue(font.strike),
    color: barValue(font.color),
    ...(font.family ? { family: font.family } : {}),
  }
}

/** `style` with the font field `field` set to `value`, or null when it is not a font field. */
export function applyFontField(
  style: PdfMarkupStyle,
  field: string | null,
  value: TypedInput['value'],
): PdfMarkupStyle | null {
  const font = styleFont(style)
  if (field === FONT_SIZE_FIELD) {
    const pt = Number(value)
    return Number.isFinite(pt) && pt > 0 ? { ...style, font: { ...font, sizePt: pt } } : null
  }
  if (field === FONT_COLOR_FIELD)
    return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
      ? { ...style, font: { ...font, color: value } }
      : null
  const toggle = field && field in FONT_TOGGLE_FIELDS
  if (!toggle || typeof value !== 'boolean') return null
  const key = FONT_TOGGLE_FIELDS[field as keyof typeof FONT_TOGGLE_FIELDS]
  return { ...style, font: { ...font, [key]: value } }
}

/** One text line's height for a font, mm (the smallest box a click places). */
export const fontLineMm = (font: PdfMarkupFont) => font.sizePt * MM_PER_POINT
