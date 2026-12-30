/**
 * The name and date under a placed signature: one borderless text box below the mark, its left edge
 * on the mark's left edge, holding the signer's name and the date on separate lines (the name
 * first; only the lines that are switched on). Initials take no name. The date is plain text of the
 * day it is placed and does not update.
 *
 * The text follows the mark's size: its font size is `textHeightRatio` of the mark's height (never
 * below `minSizePt`), and the gap between mark and text `gapRatio` of it, so a mark dragged larger
 * gets larger text. The box has no padding, so the text itself starts at the mark's left edge; it
 * is as wide as the mark, or wider when a line is (lines never wrap), and as tall as its lines.
 * Under a turned mark the box takes the same turn about the mark's center, so it stays under it.
 */
import { layoutRichText } from '../../../geometry/rich-text-layout'
import { RICH_TEXT_LIMITS } from '../../../model/rich-text'
import { sub } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import { boxToPage } from '../../markups/geometry/box'
import { boxFittedToContent } from '../../markups/geometry/text'
import {
  defaultMarkupStyle,
  type PdfMarkupBox,
  type PdfMarkupFont,
  type PdfMarkupStyle,
  type PdfTextFrameFields,
  plainTextFrame,
  oneOpacity,
} from '../../model/markup'
import type { PdfSignatureMarkRole } from '../../model/stamp'
import type { PdfMarkupDraft } from '../common'

/** Adjustable constants of the caption. */
export const SIGNATURE_CAPTION = Object.freeze({
  /** Font size (one em) ÷ the mark's height: 3 mm (8.5 pt) under a 12 mm signature. */
  textHeightRatio: 0.25,
  /** The smallest font size, pt (under 8 mm initials the ratio alone would give 5.5 pt). */
  minSizePt: 6,
  /** Font sizes are rounded to this, pt. */
  sizeStepPt: 0.5,
  /** Gap between the mark's lower edge and the text box ÷ the mark's height. */
  gapRatio: 0.08,
  /** Width added to the longest line ÷ the font size, so rounding never wraps it. */
  slackRatio: 0.25,
})

/** What the caption is made of. */
export interface SignatureCaptionInput {
  /** The mark's box as placed. */
  box: PdfMarkupBox
  mark: PdfSignatureMarkRole
  /** The signer's name. */
  name: string
  showName: boolean
  showDate: boolean
  /** The date as text (`formatSignatureDate`). */
  date: string
  /** The text color, `#rrggbb`: the ink color, or black under a picture. */
  color: string
  opacity: number
}

/** The caption's lines: the name (not for initials), then the date; empty when both are off. */
export function signatureCaptionLines(
  input: Pick<SignatureCaptionInput, 'mark' | 'name' | 'showName' | 'showDate' | 'date'>,
): string[] {
  const name = input.name.trim()
  return [
    ...(input.showName && input.mark === 'signature' && name ? [name] : []),
    ...(input.showDate && input.date ? [input.date] : []),
  ]
}

/** The caption's font size under a mark `markHeightMm` tall, pt. */
export function signatureCaptionSizePt(markHeightMm: number): number {
  const { textHeightRatio, minSizePt, sizeStepPt } = SIGNATURE_CAPTION
  const pt = (markHeightMm * textHeightRatio) / MM_PER_POINT
  const rounded = Math.round(pt / sizeStepPt) * sizeStepPt
  return Math.min(Math.max(rounded, minSizePt), RICH_TEXT_LIMITS.maxSizePt)
}

/** The caption's style: no border, no fill, the text in `color`. */
function captionStyle(color: string, opacity: number, sizePt: number): PdfMarkupStyle {
  const base = defaultMarkupStyle('text-box')
  const font: PdfMarkupFont = { ...(base.font as PdfMarkupFont), sizePt, color, align: 'left' }
  return {
    ...base,
    strokeColor: color,
    fillColor: null,
    lineWidthMm: 0,
    ...oneOpacity(opacity),
    font,
  }
}

/** The text box draft under the mark on `pageId`, or null when no line is on. */
export function signatureCaptionDraft(
  pageId: string,
  input: SignatureCaptionInput,
): PdfMarkupDraft | null {
  const lines = signatureCaptionLines(input)
  if (!lines.length) return null
  const { box } = input
  const sizePt = signatureCaptionSizePt(box.heightMm)
  const style = captionStyle(input.color, input.opacity, sizePt)
  const font = style.font as PdfMarkupFont
  const frame: PdfTextFrameFields = { ...plainTextFrame(lines.join('\n')), paddingMm: 0 }
  // The longest line, laid out too wide to wrap.
  const natural = layoutRichText({
    content: frame.content,
    defaults: font,
    mmPerPoint: MM_PER_POINT,
    widthMm: Number.MAX_SAFE_INTEGER,
  }).lines.reduce((widest, line) => Math.max(widest, line.widthMm), 0)
  const widthMm = Math.max(
    box.widthMm,
    natural + SIGNATURE_CAPTION.slackRatio * sizePt * MM_PER_POINT,
  )
  const left = box.center.x - box.widthMm / 2
  const top = box.center.y - box.heightMm / 2 - SIGNATURE_CAPTION.gapRatio * box.heightMm
  const lineMm = sizePt * MM_PER_POINT
  const placed: PdfMarkupBox = {
    center: { x: left + widthMm / 2, y: top - lineMm / 2 },
    widthMm,
    heightMm: lineMm,
    rotationDeg: 0,
  }
  const fitted = boxFittedToContent({ ...frame, box: placed }, font, 0)
  return {
    kind: 'text-box',
    pageId,
    geometry: {
      ...frame,
      box: {
        ...fitted,
        center: boxToPage(box, sub(fitted.center, box.center)),
        rotationDeg: box.rotationDeg,
      },
      leaders: [],
    },
    style,
  }
}
