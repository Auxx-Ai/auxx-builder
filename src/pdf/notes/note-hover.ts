/**
 * The hover card of a note and of a highlight, underline or strikeout's note (N17): which markup
 * the pointer reads, when a card may show, and the card's content (the author, the modified date,
 * the text cut after `PDF_NOTE_HOVER.maxLines` lines with "…", the number of comments). Pure; the
 * page part is `note-hover-card.tsx`.
 */
import { PDF_NOTE_HOVER } from '../../config/pdf-policy'
import { paragraphText } from '../../model/rich-text'
import { formatMarkupTime } from '../inspector/markup-fields'
import type {
  PdfMarkup,
  PdfMarkupFont,
  PdfParagraph,
  PdfRichText,
  PdfTextRun,
} from '../model/markup'
import { type PdfNotePopup, noteFontOf } from '../model/note'

/** The note a markup is or carries: its text and popup; null for any other markup. */
export function hoverNoteOf(
  markup: PdfMarkup,
): { content: PdfRichText; popup: PdfNotePopup } | null {
  if (markup.kind === 'note') return markup.geometry
  if (markup.kind === 'text-markup') return markup.geometry.note
  return null
}

/** A pick under the pointer (`markupCandidatesAt`), topmost first. */
export interface NoteHoverCandidate {
  itemId: string
  pageId: string
  cycleOnly?: true
}

/**
 * The markup whose card the pointer asks for: the topmost markup under it when that is a note, or
 * a text markup with a note, whose popup is closed (N6: an open popup shows no card). A markup over
 * the note hides it, as it takes the click.
 */
export function hoveredNoteMarkup(
  candidates: readonly NoteHoverCandidate[],
  markupOf: (id: string, pageId: string) => PdfMarkup | undefined,
): PdfMarkup | null {
  const top = candidates.find((candidate) => !candidate.cycleOnly)
  const markup = top ? markupOf(top.itemId, top.pageId) : undefined
  if (!markup) return null
  const note = hoverNoteOf(markup)
  return note && !note.popup.open ? markup : null
}

/** What the pane is doing, for whether a card may show. */
export interface NoteHoverPane {
  /** A drawing tool holds unfinished input (`PdfToolHost.busy`). */
  toolBusy: boolean
  /** A modify tool (Move, Rotate, …) runs. */
  modifying: boolean
  /** The pipette runs. */
  pipette: boolean
  /** A text is being edited on the page. */
  editingText: boolean
}

/** Whether hover cards show (N6): in Select or any tool that is not busy. */
export const noteHoverAllowed = (pane: NoteHoverPane): boolean =>
  !pane.toolBusy && !pane.modifying && !pane.pipette && !pane.editingText

/** Whether a pointer move reads the note under it: a mouse or pen with no button down. */
export const noteHoverPointer = (event: { pointerType: string; buttons: number }): boolean =>
  event.pointerType !== 'touch' && event.buttons === 0

const ELLIPSIS = '…'

export interface NoteCardTextLimits {
  maxLines: number
  /** About how many characters fit on one line of the card. */
  charsPerLine: number
}

const DEFAULT_LIMITS: NoteCardTextLimits = {
  maxLines: PDF_NOTE_HOVER.maxLines,
  charsPerLine: PDF_NOTE_HOVER.charsPerLine,
}

/** A run with the note's whole-text emphasis where it sets none of its own. */
function withFontEmphasis(run: PdfTextRun, font: PdfMarkupFont): PdfTextRun {
  if (!font.bold && !font.italic && !font.underline && !font.strike) return run
  return {
    ...run,
    bold: run.bold ?? font.bold,
    italic: run.italic ?? font.italic,
    underline: run.underline ?? font.underline,
    strike: run.strike ?? font.strike,
  }
}

/** The lines a paragraph takes on the card: one per `charsPerLine` characters, at least one. */
const paragraphLines = (paragraph: PdfParagraph, charsPerLine: number) =>
  Math.max(1, Math.ceil(paragraphText(paragraph).length / Math.max(1, charsPerLine)))

/** `paragraph` cut to its first `chars` characters (back to a word's start when near), and "…". */
function cutParagraph(paragraph: PdfParagraph, chars: number): PdfParagraph {
  const text = paragraphText(paragraph)
  let end = Math.min(chars, text.length)
  const space = text.lastIndexOf(' ', end)
  if (end < text.length && space > end * 0.6) end = space
  const runs: PdfTextRun[] = []
  let at = 0
  for (const run of paragraph.runs) {
    if (at >= end) break
    const kept = run.text.slice(0, end - at)
    at += run.text.length
    if (kept) runs.push({ ...run, text: kept })
  }
  return withEllipsis({ ...paragraph, runs })
}

/** `paragraph` with "…" after its text (trailing spaces dropped). */
function withEllipsis(paragraph: PdfParagraph): PdfParagraph {
  const runs = paragraph.runs.map((run) => ({ ...run }))
  while (runs.length && !runs[runs.length - 1]!.text.trimEnd()) runs.pop()
  const last = runs[runs.length - 1]
  if (last) last.text = `${last.text.trimEnd()}${ELLIPSIS}`
  else runs.push({ text: ELLIPSIS })
  return { ...paragraph, runs }
}

/**
 * The card's text (N6): `content` with the note's whole-text emphasis on its runs, cut after
 * `maxLines` lines (each paragraph takes its wrapped lines, about `charsPerLine` characters each)
 * with "…" at the cut. Trailing blank paragraphs are dropped. `cut` tells whether text was left out.
 */
export function noteCardText(
  content: PdfRichText,
  font: PdfMarkupFont,
  limits: NoteCardTextLimits = DEFAULT_LIMITS,
): { content: PdfRichText; cut: boolean } {
  const source = [...content.paragraphs]
  while (source.length > 1 && !paragraphText(source[source.length - 1]!).trim()) source.pop()
  const paragraphs: PdfParagraph[] = []
  let lines = 0
  let cut = false
  for (const paragraph of source) {
    const styled = { ...paragraph, runs: paragraph.runs.map((run) => withFontEmphasis(run, font)) }
    const need = paragraphLines(paragraph, limits.charsPerLine)
    if (lines + need <= limits.maxLines) {
      paragraphs.push(styled)
      lines += need
      continue
    }
    cut = true
    const room = limits.maxLines - lines
    if (room > 0) paragraphs.push(cutParagraph(styled, room * limits.charsPerLine - 1))
    else if (paragraphs.length)
      paragraphs[paragraphs.length - 1] = withEllipsis(paragraphs[paragraphs.length - 1]!)
    else paragraphs.push(withEllipsis({ ...styled, runs: [] }))
    break
  }
  return { content: { paragraphs: paragraphs.length ? paragraphs : [{ runs: [] }] }, cut }
}

/** What a hover card shows. */
export interface NoteCard {
  author: string
  /** The modified date as the Inspector shows it (`formatMarkupTime`). */
  modified: string
  comments: number
  content: PdfRichText
  cut: boolean
}

/** The card of a note or a text markup's note; null for a markup without one. */
export function noteCardOf(markup: PdfMarkup, limits?: NoteCardTextLimits): NoteCard | null {
  const note = hoverNoteOf(markup)
  if (!note) return null
  const text = noteCardText(note.content, noteFontOf(markup.style), limits)
  return {
    author: markup.author,
    modified: formatMarkupTime(markup.modifiedAt),
    comments: markup.comments.length,
    content: text.content,
    cut: text.cut,
  }
}

/** The card's comment line: `No comments`, `1 comment`, `3 comments`. */
export const noteCardCommentsLabel = (count: number): string =>
  count === 0 ? 'No comments' : count === 1 ? '1 comment' : `${count} comments`
