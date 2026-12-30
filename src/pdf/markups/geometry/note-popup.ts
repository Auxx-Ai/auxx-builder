/**
 * A note's popup on the page: its parts in page mm (title bar, close ×, text area, resize grip, the
 * line to the icon or to a text markup's badge), the rich layout of its text inside (scrolled,
 * never grown), what a point hits and the box a title drag or a grip drag makes. Pure; drawn by
 * `render/note-popup-batch.ts`, picked by `interaction/picking.ts`, edited by
 * `src/pdf/notes/note-popups.tsx`.
 *
 * The popup is drawn at paper size: it pans, zooms and turns with the page. Its box is never turned
 * on the page (`PdfNotePopupBox`). A popup belongs to a note or to the note a highlight, underline
 * or strikeout carries (N17): `markupPopupNote` reads either.
 */
import { clamp } from '../../../units/numbers'
import { layoutRichText, type RichTextLayout } from '../../../geometry/rich-text-layout'
import { measureTextMm } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import { MM_PER_POINT } from '../../../units/paper'
import type { PdfMarkup, PdfMarkupFont, PdfRichText } from '../../model/markup'
import {
  attachedNoteBadgePoint,
  NOTE_ICON_MM,
  type PdfNotePopup,
  type PdfNotePopupBox,
} from '../../model/note'

/** The popup's look and handling, page mm (presentation only: nothing saved changes). */
export const NOTE_POPUP_LOOK = Object.freeze({
  /** Height of the title bar. */
  titleMm: 5,
  /** The title's text height (one em). */
  titleTextMm: 2.3,
  /** Space left of the title's text. */
  titleInsetMm: 1.2,
  /** Inset of the close × inside its square (the title bar's height). */
  closeInsetMm: 1.5,
  closePenMm: 0.3,
  /** Space between the text area's edge and the text. */
  paddingMm: 1.5,
  /** The outline around the whole popup, in `strokeColor`. */
  borderMm: 0.25,
  /** The line from the popup to the icon (or the badge). */
  leaderMm: 0.2,
  /** Side of the resize grip's square in the lower-right corner. */
  gripMm: 3,
  gripPenMm: 0.2,
  /** Width of the scroll position bar at the right edge when the text overflows. */
  scrollBarMm: 0.7,
  /** The smallest popup a grip drag leaves (each side; the Inspector's `MIN_NOTE_POPUP_MM`). */
  minMm: 10,
  /** The title's color when the stroke has none (the yellow of a note). */
  fallbackTitleColor: '#ffd400',
  /**
   * The replies part left of the close × (PDF comments plan): a speech bubble this wide and tall,
   * then the count; a click opens the note's thread in the Comments view.
   */
  repliesIconMm: 2.4,
  repliesIconHeightMm: 1.7,
  repliesGapMm: 0.6,
  /** Room each digit of the count takes. */
  repliesDigitMm: 1.4,
})

/** The note a markup is or carries, as its popup reads it; null for other markups. */
export interface MarkupPopupNote {
  content: PdfRichText
  popup: PdfNotePopup
  /** Where the popup's line runs to: the icon's middle, a text markup's badge; null: no line. */
  target: Point2 | null
}

/** The popup of a note or of a highlight's, underline's or strikeout's note (N17); else null. */
export function markupPopupNote(markup: PdfMarkup): MarkupPopupNote | null {
  if (markup.kind === 'note') {
    const { anchor, content, popup } = markup.geometry
    return {
      content,
      popup,
      target: { x: anchor.x + NOTE_ICON_MM / 2, y: anchor.y - NOTE_ICON_MM / 2 },
    }
  }
  if (markup.kind === 'text-markup' && markup.geometry.note) {
    const { content, popup } = markup.geometry.note
    return { content, popup, target: attachedNoteBadgePoint(markup.geometry.quads) }
  }
  return null
}

/** Whether the markup has a popup that is open (saved state; Show note popups aside). */
export const popupOpen = (markup: PdfMarkup): boolean => !!markupPopupNote(markup)?.popup.open

/** `markup` with its popup's box replaced (a note's or a text markup's note's); others as they are. */
export function withPopupBox(markup: PdfMarkup, box: PdfNotePopupBox): PdfMarkup {
  if (markup.kind === 'note')
    return { ...markup, geometry: { ...markup.geometry, popup: { ...markup.geometry.popup, box } } }
  if (markup.kind === 'text-markup' && markup.geometry.note) {
    const note = markup.geometry.note
    return {
      ...markup,
      geometry: { ...markup.geometry, note: { ...note, popup: { ...note.popup, box } } },
    }
  }
  return markup
}

/** `markup` with its popup opened or closed; others (and a popup already so) as they are. */
export function withPopupOpen(markup: PdfMarkup, open: boolean): PdfMarkup {
  if (markup.kind === 'note') {
    if (markup.geometry.popup.open === open) return markup
    return {
      ...markup,
      geometry: { ...markup.geometry, popup: { ...markup.geometry.popup, open } },
    }
  }
  if (markup.kind === 'text-markup' && markup.geometry.note) {
    const note = markup.geometry.note
    if (note.popup.open === open) return markup
    return {
      ...markup,
      geometry: { ...markup.geometry, note: { ...note, popup: { ...note.popup, open } } },
    }
  }
  return markup
}

/** The popup's parts on the page. */
export interface NotePopupGeometry {
  /** The whole popup. */
  box: PdfBox
  /** The title bar across its top. */
  title: PdfBox
  /** The close button: a square at the title bar's right end. */
  close: PdfBox
  /** Below the title bar: the paper the text is on. */
  body: PdfBox
  /** The replies part left of the close ×; null without replies or without room for it. */
  replies: PdfBox | null
  /** The resize grip's square in the body's lower-right corner. */
  grip: PdfBox
  /** From the popup's edge to its target; null when there is none or it lies inside the box. */
  leader: [Point2, Point2] | null
}

/** A box's ring (counter-clockwise from the lower left). */
export const boxRing = (box: PdfBox): Point2[] => [
  { x: box.minX, y: box.minY },
  { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY },
  { x: box.minX, y: box.maxY },
]

/**
 * The popup's parts for its saved box and target (`markupPopupNote`). `replyCount` (the markup's
 * comments) adds the replies part on the page; export leaves it out.
 */
export function notePopupGeometry(
  saved: PdfNotePopupBox,
  target: Point2 | null,
  replyCount = 0,
): NotePopupGeometry {
  const look = NOTE_POPUP_LOOK
  const box = {
    minX: saved.x,
    maxX: saved.x + saved.widthMm,
    minY: saved.y - saved.heightMm,
    maxY: saved.y,
  }
  const titleMm = Math.min(look.titleMm, saved.heightMm)
  const title = { ...box, minY: box.maxY - titleMm }
  const side = Math.min(titleMm, saved.widthMm)
  const close = { ...title, minX: title.maxX - side }
  const body = { ...box, maxY: title.minY }
  const repliesMm =
    look.titleInsetMm * 2 +
    look.repliesIconMm +
    look.repliesGapMm +
    String(replyCount).length * look.repliesDigitMm
  // Room is left for at least a few letters of the title.
  const replies =
    replyCount > 0 && close.minX - title.minX >= repliesMm + 3 * look.titleTextMm
      ? { ...title, minX: close.minX - repliesMm, maxX: close.minX }
      : null
  const gripSide = Math.min(look.gripMm, saved.widthMm, Math.max(body.maxY - body.minY, 0))
  const grip = {
    minX: box.maxX - gripSide,
    maxX: box.maxX,
    minY: box.minY,
    maxY: box.minY + gripSide,
  }
  let leader: [Point2, Point2] | null = null
  if (target) {
    const edge = { x: clamp(target.x, box.minX, box.maxX), y: clamp(target.y, box.minY, box.maxY) }
    if (Math.hypot(edge.x - target.x, edge.y - target.y) > 1e-6) leader = [edge, target]
  }
  return { box, title, close, body, replies, grip, leader }
}

/**
 * What a point on the popup hits: the close ×, the replies part, the grip, the title bar or the
 * text; null: none.
 */
export type NotePopupPart = 'close' | 'replies' | 'grip' | 'title' | 'body'

const inBox = (p: Point2, b: PdfBox, margin = 0) =>
  p.x >= b.minX - margin &&
  p.x <= b.maxX + margin &&
  p.y >= b.minY - margin &&
  p.y <= b.maxY + margin

/**
 * The part of the popup at `point` (page mm): the close button and the grip first, then the title
 * bar, then the text area; `toleranceMm` widens the whole popup (the pick tolerance).
 */
export function notePopupPartAt(
  geometry: NotePopupGeometry,
  point: Point2,
  toleranceMm = 0,
): NotePopupPart | null {
  if (!inBox(point, geometry.box, toleranceMm)) return null
  if (inBox(point, geometry.close)) return 'close'
  if (geometry.replies && inBox(point, geometry.replies)) return 'replies'
  if (inBox(point, geometry.grip, toleranceMm) && point.y <= geometry.grip.maxY) return 'grip'
  return point.y >= geometry.title.minY ? 'title' : 'body'
}

/** The popup moved by `delta` (a title bar drag), its size kept. */
export const popupBoxMoved = (box: PdfNotePopupBox, delta: Point2): PdfNotePopupBox => ({
  ...box,
  x: box.x + delta.x,
  y: box.y + delta.y,
})

/**
 * The popup resized by a drag of its lower-right grip by `delta`, its top-left corner kept and
 * each side at least `NOTE_POPUP_LOOK.minMm`.
 */
export const popupBoxResized = (box: PdfNotePopupBox, delta: Point2): PdfNotePopupBox => ({
  ...box,
  widthMm: Math.max(NOTE_POPUP_LOOK.minMm, box.widthMm + delta.x),
  heightMm: Math.max(NOTE_POPUP_LOOK.minMm, box.heightMm - delta.y),
})

/** The rich text of the popup laid out in its text area (box-local, origin at the body's top-left). */
export function notePopupTextLayout(
  content: PdfRichText,
  font: PdfMarkupFont,
  geometry: NotePopupGeometry,
): RichTextLayout {
  const { body } = geometry
  return layoutRichText({
    content,
    defaults: font,
    mmPerPoint: MM_PER_POINT,
    widthMm: body.maxX - body.minX,
    heightMm: Math.max(body.maxY - body.minY, 0),
    fit: 'fixed',
    verticalAlign: 'top',
    paddingMm: NOTE_POPUP_LOOK.paddingMm,
  })
}

/** How far the text can scroll up, mm: what it needs below the text area's height; 0 when it fits. */
export const notePopupMaxScrollMm = (layout: RichTextLayout): number =>
  Math.max(0, layout.fitHeightMm - (layout.frame.maxY - layout.frame.minY))

/** A scroll offset kept within the text (0 to `notePopupMaxScrollMm`). */
export const clampPopupScroll = (scrollMm: number, layout: RichTextLayout): number =>
  clamp(scrollMm, 0, notePopupMaxScrollMm(layout))

/**
 * The layout with its text moved up by `scrollMm` inside the same clip (overflowing text scrolls
 * inside the popup, which does not grow). The overflow marker of a Fixed box is not shown: the
 * scroll bar says there is more.
 */
export function scrolledPopupLayout(layout: RichTextLayout, scrollMm: number): RichTextLayout {
  const s = scrollMm
  if (!s && !layout.overflow) return layout
  const up = <B extends { minY: number; maxY: number }>(box: B): B => ({
    ...box,
    minY: box.minY + s,
    maxY: box.maxY + s,
  })
  return {
    ...layout,
    overflow: false,
    textBox: up(layout.textBox),
    lines: layout.lines.map((line) => ({
      ...line,
      top: line.top + s,
      bottom: line.bottom + s,
      baselineY: line.baselineY + s,
    })),
    glyphRuns: layout.glyphRuns.map((run) => ({ ...run, baselineY: run.baselineY + s })),
    decorations: layout.decorations.map((deco) =>
      deco.kind === 'highlight'
        ? { ...deco, box: up(deco.box) }
        : deco.kind === 'bullet'
          ? { ...deco, center: { x: deco.center.x, y: deco.center.y + s } }
          : { ...deco, y: deco.y + s },
    ),
  }
}

/**
 * The scroll bar's thumb at the body's right edge, page mm; null when the text fits. Its length is
 * the shown share of the text, its place the scroll's.
 */
export function popupScrollThumb(
  geometry: NotePopupGeometry,
  layout: RichTextLayout,
  scrollMm: number,
): PdfBox | null {
  const max = notePopupMaxScrollMm(layout)
  if (!(max > 1e-6)) return null
  const { body } = geometry
  const track = body.maxY - body.minY - NOTE_POPUP_LOOK.gripMm
  if (!(track > 0)) return null
  const shown = track * Math.min(1, (body.maxY - body.minY) / layout.fitHeightMm)
  const top = body.maxY - (track - shown) * (clamp(scrollMm, 0, max) / max)
  return {
    minX: body.maxX - NOTE_POPUP_LOOK.scrollBarMm - NOTE_POPUP_LOOK.borderMm,
    maxX: body.maxX - NOTE_POPUP_LOOK.borderMm,
    minY: top - shown,
    maxY: top,
  }
}

/**
 * The title bar's text: the author, then the modified date, cut with "…" to `widthMm` at
 * `NOTE_POPUP_LOOK.titleTextMm` (the author is cut first; the date goes when nothing of the author
 * is left).
 */
export function notePopupTitleText(author: string, modified: string, widthMm: number): string {
  const size = NOTE_POPUP_LOOK.titleTextMm
  const fits = (text: string) => measureTextMm(text, 'bold', size) <= widthMm
  const gap = '  '
  const whole = modified ? `${author}${gap}${modified}` : author
  if (fits(whole)) return whole
  const tail = modified ? `${gap}${modified}` : ''
  const chars = [...author]
  for (let keep = chars.length - 1; keep > 0; keep--) {
    const cut = `${chars.slice(0, keep).join('').trimEnd()}…${tail}`
    if (fits(cut)) return cut
  }
  if (tail && fits(`…${tail}`)) return `…${tail}`
  for (let keep = chars.length - 1; keep > 0; keep--) {
    const cut = `${chars.slice(0, keep).join('').trimEnd()}…`
    if (fits(cut)) return cut
  }
  return ''
}

/** Black or white, whichever reads better on `color` (`#rrggbb`) by its relative luminance. */
export function readableOn(color: string): '#000000' | '#ffffff' {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return '#000000'
  const channel = (at: number) => {
    const c = Number.parseInt(color.slice(at, at + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return luminance > 0.4 ? '#000000' : '#ffffff'
}
