/**
 * Open note popups as batch primitives, drawn by `src/pdf/notes/note-popups.tsx` through a
 * `MarkupLayer` of their own above the page's markups: the thin line to the icon (or a text
 * markup's badge), the paper in `popupColor`, the title bar in `strokeColor` with the author and
 * modified date and a close ×, the rich text (the text boxes' layout, scrolled and clipped inside),
 * a scroll bar when it overflows, the resize grip and the outline the selection and hover halos
 * follow.
 */
import { layoutText } from '../../../geometry/text-layout'
import { noteFontOf, notePopupColorOf } from '../../model/note'
import type { PdfMarkup } from '../../model/markup'
import {
  boxRing,
  markupPopupNote,
  NOTE_POPUP_LOOK,
  notePopupGeometry,
  notePopupTextLayout,
  notePopupTitleText,
  popupScrollThumb,
  readableOn,
  scrolledPopupLayout,
  clampPopupScroll,
} from '../geometry/note-popup'
import type { MarkupBatchDrawer } from './markup-batch-drawing'

export interface NotePopupDrawOptions {
  /** How far each popup's text is scrolled, mm (absent: 0). */
  scrollOf?(markupId: string): number
  /** The markup whose text the inline editor shows in its popup: drawn without its text. */
  editingId?: string | null
  /** The title's modified date as shown (the Inspector's `formatMarkupTime`). */
  modifiedText(markup: PdfMarkup): string
}

/**
 * Draws the popup of each note (or text markup's note) it is given, whatever its saved `open`
 * (the caller picks the popups shown). Pass a new drawer when the scroll or the edited markup
 * changes: items are cached per drawer.
 */
export function notePopupDrawer(options: NotePopupDrawOptions): MarkupBatchDrawer {
  const look = NOTE_POPUP_LOOK
  return (markup, out) => {
    const note = markupPopupNote(markup)
    if (!note) return
    const geometry = notePopupGeometry(note.popup.box, note.target, markup.comments.length)
    const stroke = markup.style.strokeColor ?? look.fallbackTitleColor
    const paper = notePopupColorOf(markup.style)
    const pen = (widthMm: number, color = stroke) => ({ widthMm, color, opacity: 1 })
    if (geometry.leader) out.line(geometry.leader, false, pen(look.leaderMm))
    out.fill([boxRing(geometry.body)], { color: paper, opacity: 1 })
    out.fill([boxRing(geometry.title)], { color: stroke, opacity: 1 })
    // The close ×.
    const { close } = geometry
    const inset = Math.min(look.closeInsetMm, (close.maxX - close.minX) / 3)
    const ink = readableOn(stroke)
    out.segments(
      [
        { x: close.minX + inset, y: close.minY + inset },
        { x: close.maxX - inset, y: close.maxY - inset },
        { x: close.minX + inset, y: close.maxY - inset },
        { x: close.maxX - inset, y: close.minY + inset },
      ],
      pen(look.closePenMm, ink),
    )
    // The replies (PDF comments plan, Q4): a speech bubble and the count, left of the close ×.
    const { replies } = geometry
    const middle = (geometry.title.minY + geometry.title.maxY) / 2
    if (replies) {
      const left = replies.minX + look.titleInsetMm
      const half = look.repliesIconHeightMm / 2
      const right = left + look.repliesIconMm
      out.line(
        [
          { x: left, y: middle - half },
          { x: left + look.repliesIconMm * 0.25, y: middle - half },
          {
            x: left + look.repliesIconMm * 0.1,
            y: middle - half - look.repliesIconHeightMm * 0.35,
          },
          { x: left + look.repliesIconMm * 0.5, y: middle - half },
          { x: right, y: middle - half },
          { x: right, y: middle + half },
          { x: left, y: middle + half },
        ],
        true,
        pen(look.closePenMm, ink),
      )
      out.text({
        layout: layoutText({
          text: String(markup.comments.length),
          heightMm: look.titleTextMm,
          weight: 'bold',
          italic: false,
          align: 'left',
          anchor: 'middle',
        }),
        at: { x: right + look.repliesGapMm, y: middle },
        rotationRad: 0,
        color: ink,
      })
    }
    // The title: author and modified date, cut to the room left of the replies or close button.
    const room = (replies ?? close).minX - geometry.title.minX - 2 * look.titleInsetMm
    const title = notePopupTitleText(markup.author, options.modifiedText(markup), room)
    if (title)
      out.text({
        layout: layoutText({
          text: title,
          heightMm: look.titleTextMm,
          weight: 'bold',
          italic: false,
          align: 'left',
          anchor: 'middle',
        }),
        at: {
          x: geometry.title.minX + look.titleInsetMm,
          y: (geometry.title.minY + geometry.title.maxY) / 2,
        },
        rotationRad: 0,
        color: ink,
      })
    // The text, scrolled inside its area; the editor shows it instead while editing.
    const layout = notePopupTextLayout(note.content, noteFontOf(markup.style), geometry)
    const scroll = clampPopupScroll(options.scrollOf?.(markup.id) ?? 0, layout)
    if (options.editingId !== markup.id)
      out.richText({
        layout: scrolledPopupLayout(layout, scroll),
        at: { x: geometry.body.minX, y: geometry.body.maxY },
        rotationRad: 0,
      })
    const thumb =
      options.editingId === markup.id ? null : popupScrollThumb(geometry, layout, scroll)
    if (thumb) out.fill([boxRing(thumb)], { color: stroke, opacity: 0.6 })
    // The resize grip: three short diagonals in the lower-right corner.
    const { grip } = geometry
    const side = grip.maxX - grip.minX
    if (side > 0) {
      const pairs = [0.3, 0.6, 0.9].flatMap((f) => [
        { x: grip.maxX - f * side, y: grip.minY + look.borderMm },
        { x: grip.maxX - look.borderMm, y: grip.minY + f * side },
      ])
      out.segments(pairs, pen(look.gripPenMm))
    }
    const ring = boxRing(geometry.box)
    out.line(ring, true, pen(look.borderMm))
    out.outline(ring, true, look.borderMm)
  }
}
