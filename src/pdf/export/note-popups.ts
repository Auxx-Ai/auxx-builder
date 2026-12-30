/**
 * Open note popups in a flattened export: the popup of a note, or of a highlight's, underline's or
 * strikeout's note, drawn into the page as the page shows it (`render/note-popup-batch.ts`): the
 * thin line to the icon or badge, the paper in `popupColor`, the title bar in `strokeColor` with
 * the author and modified date, the rich text (the text boxes' drawing, `richTextOps`, clipped to
 * the text area) and the outline. The close ×, the grip and the scroll bar are controls, not drawn.
 * Behind "Flatten open note popups" (on by default).
 */
import { PDFName, PDFNumber, PDFOperator, type PDFDocument, type PDFObject } from 'pdf-lib'
import type { Point2 } from '../../geometry/vec2'
import { loadFontMetricsFor } from '../../geometry/text-fonts'
import { layoutRichText } from '../../geometry/rich-text-layout'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { MM_PER_POINT } from '../../units/paper'
import { formatMarkupTime } from '../inspector/markup-fields'
import type { PdfMarkup, PdfRichText } from '../model/markup'
import { DEFAULT_NOTE_FONT, noteFontOf, notePopupColorOf } from '../model/note'
import {
  boxRing,
  markupPopupNote,
  NOTE_POPUP_LOOK,
  notePopupGeometry,
  notePopupTextLayout,
  notePopupTitleText,
  readableOn,
  scrolledPopupLayout,
} from '../markups/geometry/note-popup'
import { type ExportFontOf, type MarkupAppearance, rgbOf, richTextOps } from './appearance'
import type { PageSpace } from './page-space'

const round = (value: number) => Math.round(value * 1e4) / 1e4
const op = (name: string, ...args: (number | PDFName)[]) =>
  PDFOperator.of(
    name as never,
    args.map((a) => (typeof a === 'number' ? PDFNumber.of(round(a)) : a)),
  )

/** Margin around the popup in its form's `/BBox`, points. */
const BBOX_MARGIN_PT = 1

/**
 * The open popup of `markup` as a form XObject in the page's user space, or null when it has none
 * open. Its text is laid out again once a family's metrics have loaded.
 */
export async function notePopupAppearance(
  doc: PDFDocument,
  markup: PdfMarkup,
  space: PageSpace,
  fontOf: ExportFontOf,
): Promise<MarkupAppearance | null> {
  const note = markupPopupNote(markup)
  if (!note?.popup.open) return null
  const { context } = doc
  const look = NOTE_POPUP_LOOK
  const geometry = notePopupGeometry(note.popup.box, note.target)
  const stroke = markup.style.strokeColor ?? look.fallbackTitleColor
  const paper = notePopupColorOf(markup.style)
  const ink = readableOn(stroke)
  const u = space.unitsPerMm
  const user = (p: Point2) => space.toUser(p)
  const ops: PDFOperator[] = []
  const ringOps = (box: PdfBox) => {
    const [a, b, c, d] = boxRing(box).map(user)
    ops.push(op('m', a.x, a.y), op('l', b.x, b.y), op('l', c.x, c.y), op('l', d.x, d.y), op('h'))
  }

  ops.push(op('J', 1), op('j', 1))
  if (geometry.leader) {
    const [from, to] = geometry.leader.map(user)
    ops.push(
      op('w', look.leaderMm * u),
      op('RG', ...rgbOf(stroke)),
      op('m', from.x, from.y),
      op('l', to.x, to.y),
      op('S'),
    )
  }
  ops.push(op('rg', ...rgbOf(paper)))
  ringOps(geometry.body)
  ops.push(op('f'), op('rg', ...rgbOf(stroke)))
  ringOps(geometry.title)
  ops.push(op('f'))

  const fonts: Record<string, PDFObject> = {}
  const xObjects: Record<string, PDFObject> = {}
  // The note's text on the paper, from its top (no scroll), clipped to the text area.
  const font = noteFontOf(markup.style)
  let layout = notePopupTextLayout(note.content, font, geometry)
  if (layout.pendingFamilies.length) {
    await loadFontMetricsFor(layout.pendingFamilies)
    layout = notePopupTextLayout(note.content, font, geometry)
  }
  const text = await richTextOps(
    context,
    {
      layout: scrolledPopupLayout(layout, 0),
      at: { x: geometry.body.minX, y: geometry.body.maxY },
      rotationRad: 0,
    },
    space,
    fontOf,
  )
  if (text) {
    ops.push(...text.ops)
    Object.assign(fonts, text.fonts)
  }

  // The title (author and modified date) in a form of its own: its font names are its own.
  const { title } = geometry
  const titleWidth = title.maxX - title.minX
  const titleText = notePopupTitleText(
    markup.author,
    formatMarkupTime(markup.modifiedAt),
    titleWidth - 2 * look.titleInsetMm,
  )
  if (titleText) {
    const content: PdfRichText = { paragraphs: [{ runs: [{ text: titleText }] }] }
    const titleOps = await richTextOps(
      context,
      {
        layout: layoutRichText({
          content,
          defaults: {
            ...DEFAULT_NOTE_FONT,
            bold: true,
            color: ink,
            sizePt: look.titleTextMm / MM_PER_POINT,
            lineSpacing: 1,
          },
          mmPerPoint: MM_PER_POINT,
          widthMm: titleWidth,
          heightMm: title.maxY - title.minY,
          fit: 'fixed',
          verticalAlign: 'middle',
          paddingMm: Math.min(look.titleInsetMm, (title.maxY - title.minY) / 4),
        }),
        at: { x: title.minX, y: title.maxY },
        rotationRad: 0,
      },
      space,
      fontOf,
    )
    if (titleOps) {
      const rect = boundsOf([title], space)
      const form = context.formXObject(titleOps.ops, {
        BBox: context.obj(rect),
        Resources: context.obj({ Font: titleOps.fonts }),
      })
      xObjects.Ttl0 = context.register(form)
      ops.push(op('q'), op('Do', PDFName.of('Ttl0')), op('Q'))
    }
  }

  ops.push(op('w', look.borderMm * u), op('RG', ...rgbOf(stroke)))
  ringOps(geometry.box)
  ops.push(op('S'))

  const extent: PdfBox[] = [geometry.box]
  if (geometry.leader) {
    const [a, b] = geometry.leader
    extent.push({
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    })
  }
  const rect = boundsOf(extent, space)
  const resources: Record<string, Record<string, PDFObject>> = {}
  if (Object.keys(fonts).length) resources.Font = fonts
  if (Object.keys(xObjects).length) resources.XObject = xObjects
  const form = context.formXObject(ops, {
    BBox: context.obj(rect),
    Resources: context.obj(resources),
  })
  return { ref: context.register(form), rect }
}

/** The user-space rectangle around page-mm boxes, with a small margin. */
function boundsOf(boxes: readonly PdfBox[], space: PageSpace): [number, number, number, number] {
  const points = boxes.flatMap((box) => boxRing(box).map((p) => space.toUser(p)))
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const m = BBOX_MARGIN_PT / space.frame.userUnit
  return [
    round(Math.min(...xs) - m),
    round(Math.min(...ys) - m),
    round(Math.max(...xs) + m),
    round(Math.max(...ys) + m),
  ]
}
