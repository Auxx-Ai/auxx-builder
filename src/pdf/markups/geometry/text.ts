/**
 * Text of text boxes and callouts, laid out by the shared rich text layout
 * (`geometry/rich-text-layout.ts`) so the screen, picking and export break lines identically. Page
 * mm are paper mm here: the layout is drawn at scale 1. `MarkupTextPlacement` (one face,
 * `layoutText`) is the measurement labels' placement. The note's icon lives here too; leaders are
 * in `./leaders`.
 */
import { layoutRichText, type RichTextLayout } from '../../../geometry/rich-text-layout'
import type { TextLayout } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import type {
  PdfMarkupBox,
  PdfMarkupFont,
  PdfTextAlign,
  PdfTextFrameFields,
} from '../../model/markup'
import { boxToPage } from './box'
import { MARKUP_GEOMETRY } from './policy'

/** Laid-out text placed on the page. */
export interface MarkupTextPlacement {
  /** From `layoutText`, in mm around the insertion point, before rotation. */
  layout: TextLayout
  /** Insertion point, page mm. */
  at: Point2
  /** Counter-clockwise, radians (the box's turn). */
  rotationRad: number
  /** `#rrggbb`. */
  color: string
}

/**
 * Rich text laid out in its box and placed on the page. `layout` is box-local (origin at the box's
 * top-left corner, x right, y up, before rotation); `toPage` maps its points to the page.
 */
export interface MarkupRichTextPlacement {
  layout: RichTextLayout
  /** The box's top-left corner (unturned), page mm: where the layout's origin lies. */
  at: Point2
  /** Counter-clockwise, radians (the box's turn). */
  rotationRad: number
}

/** A box's text frame: its box with the text and fitting fields (text box or callout). */
export type PdfTextFrame = PdfTextFrameFields & { box: PdfMarkupBox }

/** The rich layout of a box's content in `font` (Fixed boxes clip to the box's height). */
export function boxRichTextLayout(frame: PdfTextFrame, font: PdfMarkupFont): RichTextLayout {
  return layoutRichText({
    content: frame.content,
    defaults: font,
    mmPerPoint: MM_PER_POINT,
    widthMm: frame.box.widthMm,
    heightMm: frame.box.heightMm,
    fit: frame.fit,
    verticalAlign: frame.verticalAlign,
    paddingMm: frame.paddingMm,
  })
}

export function boxRichTextPlacement(
  frame: PdfTextFrame,
  font: PdfMarkupFont,
): MarkupRichTextPlacement {
  const { box } = frame
  return {
    layout: boxRichTextLayout(frame, font),
    at: boxToPage(box, { x: -box.widthMm / 2, y: box.heightMm / 2 }),
    rotationRad: (box.rotationDeg * Math.PI) / 180,
  }
}

/** A point of a rich layout on the page. */
export function richTextToPage(placement: MarkupRichTextPlacement, local: Point2): Point2 {
  const c = Math.cos(placement.rotationRad)
  const s = Math.sin(placement.rotationRad)
  return {
    x: placement.at.x + local.x * c - local.y * s,
    y: placement.at.y + local.x * s + local.y * c,
  }
}

/**
 * The height a Grow box needs for its rich content at its current width: the laid-out paragraphs
 * plus the padding above and below.
 */
export const richTextBoxHeightMm = (frame: PdfTextFrame, font: PdfMarkupFont): number =>
  layoutRichText({
    content: frame.content,
    defaults: font,
    mmPerPoint: MM_PER_POINT,
    widthMm: frame.box.widthMm,
    paddingMm: frame.paddingMm,
  }).fitHeightMm

/**
 * The box a frame's content needs: a Grow box at least `minHeightMm` tall and as tall as its
 * content (`richTextBoxHeightMm`), its top edge kept (turned with the box); a Fixed box as it is.
 * Edits keep a Grow box's own height as the minimum, so it grows with its text and never shrinks
 * below a height the user gave it.
 */
export function boxFittedToContent(
  frame: PdfTextFrame,
  font: PdfMarkupFont,
  minHeightMm: number = frame.box.heightMm,
): PdfMarkupBox {
  const { box } = frame
  if (frame.fit !== 'grow') return box
  const heightMm = Math.max(minHeightMm, richTextBoxHeightMm(frame, font))
  if (Math.abs(heightMm - box.heightMm) < 1e-9) return box
  // The center moves down the box's own y axis by half the change: the top edge stays.
  const center = boxToPage(box, { x: 0, y: (box.heightMm - heightMm) / 2 })
  return { ...box, heightMm, center }
}

/** Width laid out to when measuring text's unwrapped width, mm (wider than any page). */
const UNWRAPPED_WIDTH_MM = 1e5
/** Slack added to a fitted width so the text lays out on the same lines again, mm. */
const FIT_WIDTH_SLACK_MM = 0.01

/**
 * The box that fits a frame's content exactly (Fit box to text): as wide as its longest line
 * unwrapped (each paragraph's own line breaks kept) and as tall as the text then needs, its
 * top-left corner kept (turned with the box). Grow and Fixed boxes alike.
 */
export function boxFittedToText(frame: PdfTextFrame, font: PdfMarkupFont): PdfMarkupBox {
  const { box, paddingMm } = frame
  // Laid out left-aligned in a box wider than any line: each line's right end is its natural width.
  const content = {
    ...frame.content,
    paragraphs: frame.content.paragraphs.map((paragraph) => ({
      ...paragraph,
      align: 'left' as const,
    })),
  }
  const layout = layoutRichText({
    content,
    defaults: { ...font, align: 'left' },
    mmPerPoint: MM_PER_POINT,
    widthMm: UNWRAPPED_WIDTH_MM,
    paddingMm,
  })
  const textWidthMm = Math.max(0, ...layout.lines.map((line) => line.x + line.widthMm - paddingMm))
  const widthMm = Math.max(textWidthMm + FIT_WIDTH_SLACK_MM, 1) + 2 * paddingMm
  const heightMm = richTextBoxHeightMm({ ...frame, box: { ...box, widthMm } }, font)
  if (Math.abs(widthMm - box.widthMm) < 1e-6 && Math.abs(heightMm - box.heightMm) < 1e-6) return box
  // The center moves by half of each change along the box's own axes: the top-left corner stays.
  const center = boxToPage(box, {
    x: (widthMm - box.widthMm) / 2,
    y: (box.heightMm - heightMm) / 2,
  })
  return { ...box, widthMm, heightMm, center }
}

/** The width text wraps to inside a box. */
export const textWrapWidthMm = (
  box: PdfMarkupBox,
  paddingMm: number = MARKUP_GEOMETRY.textPaddingMm,
): number => Math.max(box.widthMm - 2 * paddingMm, 1)

/**
 * The editing surface's alignment edge (`boxEditRequest`): justify starts at the left edge.
 */
export const singleFaceAlign = (align: PdfTextAlign): 'left' | 'center' | 'right' =>
  align === 'justify' ? 'left' : align

/** The note icon's square (closed ring, counter-clockwise), its top-left corner on the anchor. */
export function noteIconRing(anchor: Point2): Point2[] {
  const s = MARKUP_GEOMETRY.noteIconMm
  return [
    { x: anchor.x, y: anchor.y - s },
    { x: anchor.x + s, y: anchor.y - s },
    { x: anchor.x + s, y: anchor.y },
    { x: anchor.x, y: anchor.y },
  ]
}
