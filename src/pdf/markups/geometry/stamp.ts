/**
 * Stamps and images in page mm (`model/stamp.ts`): what the batch drawing, picking and export read
 * of them.
 *
 * - A **standard stamp** is drawn by us: its word in bold capitals, centered, inside a double
 *   border, all in the stamp's stroke color (the standard color when a stamp is placed). The text
 *   height follows the box, so a resized stamp keeps its look.
 * - A **custom stamp, snapshot or image** draws its file as a picture (`render/markup-images.tsx`);
 *   here it is only a box: it picks anywhere inside and its halo follows the box. A line width
 *   above 0 draws a border in the stroke color.
 * - A **snapshot** is framed as a rectangle is: its fill under the picture, its border over it, on
 *   its box or on a polygon snapshot's saved outline (`stampFrameRing`), which picks, halos and
 *   snaps in place of the box.
 * - A **signature** draws its vector art in the stroke color (`./signature`) or its picture as a
 *   custom stamp does; it picks and shows its halo by its box as well.
 */
import { layoutText } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import { richTextFromPlain } from '../../../model/rich-text'
import { MM_PER_POINT } from '../../../units/paper'
import {
  DEFAULT_TEXT_LINE_SPACING,
  type PdfFontFamily,
  type PdfMarkupBox,
} from '../../model/markup'
import {
  PDF_STANDARD_STAMPS,
  type PdfStampGeometry,
  type PdfStandardStampId,
} from '../../model/stamp'
import { boxCorners, boxToPage } from './box'
import { boxRichTextPlacement, type MarkupRichTextPlacement } from './text'

/** Proportions of a standard stamp, as fractions of its text height. */
export const STANDARD_STAMP_LOOK = Object.freeze({
  /** Text height of a newly placed stamp, mm (about 17 pt). */
  textHeightMm: 6,
  /** Box height over text height. */
  heightRatio: 1.9,
  /** Space left and right of the text inside the box, over text height (each side). */
  sidePadRatio: 0.7,
  /** Outer border width over text height. */
  outerLineRatio: 0.09,
  /** Inner border inset from the outer one, over text height. */
  innerInsetRatio: 0.2,
  /** Inner border width over text height. */
  innerLineRatio: 0.04,
})

/** The width of `text` in bold at a text height of 1 mm, mm. */
function boldWidthPerMm(text: string): number {
  const layout = layoutText({
    text,
    heightMm: 1,
    weight: 'bold',
    italic: false,
    align: 'center',
    anchor: 'middle',
  })
  return Math.max(layout.box.maxX - layout.box.minX, 0.5)
}

/** The size of a newly placed standard stamp, mm. */
export function standardStampSizeMm(id: PdfStandardStampId): { widthMm: number; heightMm: number } {
  const t = STANDARD_STAMP_LOOK.textHeightMm
  const { text } = PDF_STANDARD_STAMPS[id]
  return {
    widthMm: t * (boldWidthPerMm(text) + 2 * STANDARD_STAMP_LOOK.sidePadRatio),
    heightMm: t * STANDARD_STAMP_LOOK.heightRatio,
  }
}

/** The text height that fits `text` in `box` with the standard proportions, mm. */
export function standardStampTextHeightMm(box: PdfMarkupBox, text: string): number {
  const look = STANDARD_STAMP_LOOK
  return Math.max(
    Math.min(
      box.heightMm / look.heightRatio,
      box.widthMm / (boldWidthPerMm(text) + 2 * look.sidePadRatio),
    ),
    0.01,
  )
}

/** A ring of `box` inset by `inset` mm on every side (a smaller box with the same turn). */
function insetRing(box: PdfMarkupBox, inset: number): Point2[] {
  const w = Math.max(box.widthMm / 2 - inset, 0)
  const h = Math.max(box.heightMm / 2 - inset, 0)
  return [
    boxToPage(box, { x: -w, y: -h }),
    boxToPage(box, { x: w, y: -h }),
    boxToPage(box, { x: w, y: h }),
    boxToPage(box, { x: -w, y: h }),
  ]
}

/** What a standard stamp draws: its two borders (ring, width) and its text. */
export interface StandardStampDrawing {
  borders: { ring: Point2[]; widthMm: number }[]
  /** The word, laid out by the shared rich text layout as text boxes are (one bold Inter run). */
  richText: MarkupRichTextPlacement
}

/** The drawing of a standard stamp in `box`, its text and lines in `color`. */
export function standardStampDrawing(
  box: PdfMarkupBox,
  id: PdfStandardStampId,
  color: string,
): StandardStampDrawing {
  const look = STANDARD_STAMP_LOOK
  const { text } = PDF_STANDARD_STAMPS[id]
  const t = standardStampTextHeightMm(box, text)
  const outer = t * look.outerLineRatio
  const inner = t * look.innerLineRatio
  const richText = boxRichTextPlacement(
    {
      box,
      content: richTextFromPlain<PdfFontFamily>(text),
      fit: 'fixed',
      verticalAlign: 'middle',
      paddingMm: 0,
    },
    {
      family: 'inter',
      sizePt: t / MM_PER_POINT,
      bold: true,
      italic: false,
      underline: false,
      strike: false,
      color,
      align: 'center',
      lineSpacing: DEFAULT_TEXT_LINE_SPACING,
    },
  )
  return {
    borders: [
      { ring: insetRing(box, outer / 2), widthMm: outer },
      { ring: insetRing(box, outer + t * look.innerInsetRatio), widthMm: inner },
    ],
    richText,
  }
}

/** The box of a stamp or image as a closed ring (picking and halos). */
export const pictureBoxRing = (box: PdfMarkupBox): Point2[] => boxCorners(box)

/**
 * A stamp's frame on the page: a polygon snapshot's outline (box fractions from the box's
 * lower-left corner, schema 51) placed on its turned box, else the box's corners.
 */
export function stampFrameRing(geometry: Pick<PdfStampGeometry, 'box' | 'outline'>): Point2[] {
  const { box, outline } = geometry
  if (!outline || outline.length < 3) return boxCorners(box)
  return outline.map((point) =>
    boxToPage(box, { x: (point.x - 0.5) * box.widthMm, y: (point.y - 0.5) * box.heightMm }),
  )
}
