/**
 * Notes (PDF schema 50): a note's rich text, its popup box on the page and its icon, and the note a
 * highlight, underline or strikeout may carry. Pure; shared by the model, the drawing, the tools,
 * export and import.
 */
import type { Point2 } from '../../geometry/vec2'
import { plainText, type RichText, richTextFromPlain } from '../../model/rich-text'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfFontFamily, PdfMarkupFont, PdfMarkupStyle, PdfQuad, PdfRichText } from './markup'
import { clamp, roundDecimals } from '../../units/numbers'

/** The note icon: a square with its top-left corner on the anchor, mm (Acrobat: 20 pt). */
export const NOTE_ICON_MM = 20 * MM_PER_POINT

/**
 * The icons a note draws (N5): the PDF standard `/Name` values of `/Text` and those Acrobat and
 * Bluebeam also write, as ids; `comment` (today's look) by default. `PDF_NOTE_ICON_NAMES` maps
 * each to its `/Name`.
 */
export const PDF_NOTE_ICONS = [
  'comment',
  'note',
  'key',
  'help',
  'paragraph',
  'new-paragraph',
  'insert',
  'check',
  'circle',
  'cross',
  'star',
  'cross-hairs',
  'right-arrow',
] as const
export type PdfNoteIcon = (typeof PDF_NOTE_ICONS)[number]

/**
 * A note's saved icon (`style.noteIcon`): one of `PDF_NOTE_ICONS`, or an imported `/Name` we do
 * not know kept as the name with its leading slash (`/Pushpin`). Such a note draws `comment`
 * (`noteIconDrawn`) and exports its own name again (`noteIconPdfName`).
 */
export type PdfNoteIconValue = PdfNoteIcon | `/${string}`

export const DEFAULT_NOTE_ICON: PdfNoteIcon = 'comment'

/** The `/Name` of each icon (ISO 32000 12.5.6.4, with Acrobat's and Bluebeam's extra names). */
export const PDF_NOTE_ICON_NAMES: Readonly<Record<PdfNoteIcon, string>> = Object.freeze({
  comment: 'Comment',
  note: 'Note',
  key: 'Key',
  help: 'Help',
  paragraph: 'Paragraph',
  'new-paragraph': 'NewParagraph',
  insert: 'Insert',
  check: 'Check',
  circle: 'Circle',
  cross: 'Cross',
  star: 'Star',
  'cross-hairs': 'CrossHairs',
  'right-arrow': 'RightArrow',
})

/** A PDF name's characters (no whitespace, delimiter or `#`), at least one. */
const PDF_NAME_CHARS = /^[!-~]+$/
const PDF_NAME_DELIMITERS = /[()<>[\]{}/%#]/

export const isPdfNoteIcon = (value: unknown): value is PdfNoteIcon =>
  (PDF_NOTE_ICONS as readonly unknown[]).includes(value)

/** Whether `value` is a saved icon: a known id or `/` and a kept imported name. */
export function isPdfNoteIconValue(value: unknown): value is PdfNoteIconValue {
  if (isPdfNoteIcon(value)) return true
  if (typeof value !== 'string' || !value.startsWith('/')) return false
  const name = value.slice(1)
  return PDF_NAME_CHARS.test(name) && !PDF_NAME_DELIMITERS.test(name)
}

/** The icon a saved value draws: its own, `comment` for a kept unknown name. */
export const noteIconDrawn = (value: PdfNoteIconValue): PdfNoteIcon =>
  isPdfNoteIcon(value) ? value : DEFAULT_NOTE_ICON

/** The `/Name` (without its slash) a saved icon exports. */
export const noteIconPdfName = (value: PdfNoteIconValue): string =>
  isPdfNoteIcon(value) ? PDF_NOTE_ICON_NAMES[value] : value.slice(1)

/**
 * The saved icon of an imported `/Name` (without its slash): a known name's id (case-insensitive),
 * else the name kept (N5); `comment` when there is none or it cannot be kept.
 */
export function noteIconFromPdfName(name: string | null | undefined): PdfNoteIconValue {
  if (!name) return DEFAULT_NOTE_ICON
  const lower = name.toLowerCase()
  for (const icon of PDF_NOTE_ICONS)
    if (PDF_NOTE_ICON_NAMES[icon].toLowerCase() === lower) return icon
  const kept = `/${name}` as const
  return isPdfNoteIconValue(kept) ? kept : DEFAULT_NOTE_ICON
}

/** A note's popup on the page (N4): top-left corner and size, never turned, and whether open. */
export interface PdfNotePopupBox {
  /** The left edge, page mm. */
  x: number
  /** The top edge, page mm (Y up: the box reaches down to `y - heightMm`). */
  y: number
  widthMm: number
  heightMm: number
}
export interface PdfNotePopup {
  box: PdfNotePopupBox
  open: boolean
}

/** The note a text markup carries (N17): the note's text and popup, without an icon. */
export interface PdfAttachedNote {
  content: PdfRichText
  popup: PdfNotePopup
}

export const NOTE_POPUP = Object.freeze({
  /** A new popup's size (N4), mm. */
  widthMm: 60,
  heightMm: 40,
  /** Gap between the icon (or a text markup's last quad) and a new popup, mm. */
  gapMm: 2,
  /** How much white a default popup color mixes into `strokeColor` (a pale tint). */
  tintWhite: 0.8,
  /** The popup color when the stroke has none. */
  fallbackColor: '#ffffcc',
})

/**
 * The font of a note's text when none is saved, and a new note's (N4): Inter 10 pt, black,
 * left-aligned, as the popover editor drew it before schema 50.
 */
export const DEFAULT_NOTE_FONT: Readonly<PdfMarkupFont> = Object.freeze({
  family: 'inter',
  sizePt: 10,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#000000',
  align: 'left',
  lineSpacing: 1.25,
})

/** The plain text of rich content (search, the Markups List, `/Contents`, the agent): `plainText`. */
export const richTextPlain = (content: RichText): string => plainText(content)

/** A note's content from plain text: one paragraph per line, one run each (N16). */
export const noteContentFromPlain = (text: string): PdfRichText =>
  richTextFromPlain<PdfFontFamily>(text)

const hexByte = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, '0')

/** The default popup color (N4): a pale tint of `strokeColor` (`#rrggbb`), lowercase. */
export function notePopupTint(strokeColor: string | null): string {
  if (!strokeColor || !/^#[0-9a-fA-F]{6}$/.test(strokeColor)) return NOTE_POPUP.fallbackColor
  const white = NOTE_POPUP.tintWhite
  const channel = (at: number) => {
    const value = Number.parseInt(strokeColor.slice(at, at + 2), 16)
    return hexByte(value + (255 - value) * white)
  }
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

/** The font a note's (or a text markup's note's) text draws in: its own, else the default. */
export const noteFontOf = (style: PdfMarkupStyle): PdfMarkupFont =>
  style.font ?? { ...DEFAULT_NOTE_FONT }

/** The popup color in force: its own, else the tint of `strokeColor`. */
export const notePopupColorOf = (style: PdfMarkupStyle): string =>
  style.popupColor ?? notePopupTint(style.strokeColor)

type PageSize = { widthMm: number; heightMm: number }

/** A corner on the saved 0.01 mm grid (`MARKUP_POINT_GRID_MM`), so a new box saves as made. */
const onGrid = (value: number) => roundDecimals(value, 2) || 0

/**
 * A popup box of the default size beside `right`/`left` (the edges of what it belongs to) with its
 * top at `top`: on the right when there is room, else on the left, then moved onto the page.
 */
function popupBesideEdges(
  left: number,
  right: number,
  top: number,
  page: PageSize,
): PdfNotePopupBox {
  const width = Math.min(NOTE_POPUP.widthMm, page.widthMm)
  const height = Math.min(NOTE_POPUP.heightMm, page.heightMm)
  const onRight = right + NOTE_POPUP.gapMm
  const x = onRight + width <= page.widthMm ? onRight : left - NOTE_POPUP.gapMm - width
  return {
    x: onGrid(clamp(x, 0, page.widthMm - width)),
    y: onGrid(clamp(top, height, page.heightMm)),
    widthMm: width,
    heightMm: height,
  }
}

/**
 * A new note's popup box (N4): 60 × 40 mm beside the icon at `anchor` (its top-left corner) with
 * its top level with the icon's, on the icon's left when there is no room on the right, kept on
 * the page.
 */
export const defaultNotePopupBox = (anchor: Point2, page: PageSize): PdfNotePopupBox =>
  popupBesideEdges(anchor.x, anchor.x + NOTE_ICON_MM, anchor.y, page)

/**
 * A new text markup note's popup box (N17): as `defaultNotePopupBox`, beside the upper end of the
 * markup's last quad (its upper-right corner, where the badge sits).
 */
export function defaultAttachedNotePopupBox(
  quads: readonly PdfQuad[],
  page: PageSize,
): PdfNotePopupBox {
  const last = quads[quads.length - 1]
  if (!last) return defaultNotePopupBox({ x: 0, y: page.heightMm }, page)
  const end = last[2]
  return popupBesideEdges(end.x, end.x, end.y, page)
}

/** A closed popup of the default box (an upgraded or imported note without one). */
export const closedNotePopup = (box: PdfNotePopupBox): PdfNotePopup => ({ box, open: false })

/** `popup` moved by the offset from `from` to `to` (its icon's or badge's move), its size kept. */
export function popupMovedWith(popup: PdfNotePopup, from: Point2, to: Point2): PdfNotePopup {
  const dx = to.x - from.x
  const dy = to.y - from.y
  if (!dx && !dy) return popup
  return { ...popup, box: { ...popup.box, x: popup.box.x + dx, y: popup.box.y + dy } }
}

/** Where a text markup's note badge sits (N17): the upper-right corner of its last quad. */
export const attachedNoteBadgePoint = (quads: readonly PdfQuad[]): Point2 | null =>
  quads[quads.length - 1]?.[2] ?? null

/** Stands in for an unknown page size: a popup box is then not moved onto a page. */
const UNBOUNDED_PAGE: PageSize = { widthMm: 1e6, heightMm: 1e6 }

/**
 * A note's geometry from plain text (the agent, upgrades, fixtures): the icon at `anchor`, the
 * text as plain content and the default popup box beside it on `page` (absent: not moved onto a
 * page), closed.
 */
export const plainNoteGeometry = (
  anchor: Point2,
  text: string,
  page: PageSize = UNBOUNDED_PAGE,
): { anchor: Point2; content: PdfRichText; popup: PdfNotePopup } => ({
  anchor,
  content: noteContentFromPlain(text),
  popup: closedNotePopup(defaultNotePopupBox(anchor, page)),
})
