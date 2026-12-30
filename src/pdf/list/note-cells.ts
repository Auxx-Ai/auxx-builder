/**
 * The Markups List's Comments cell of a note: a note or a text markup with a note shows the note's
 * plain text there (other markups their reply count), which the search finds and the column sorts.
 * The cell takes typed text when the note's content is one plain paragraph; otherwise it opens the
 * Inspector's Note field.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { setMarkupContentMutation, refuse, type MarkupCommandOptions } from '../commands/markups'
import { setAttachedNoteContentMutation } from '../commands/note-edits'
import type { PdfDocument } from '../model/document'
import { type PdfMarkup, markupNoteText, type PdfRichText } from '../model/markup'
import { noteContentFromPlain } from '../model/note'

export const NOTE_CELL_MESSAGES = Object.freeze({
  notPlain: 'Only a note of one plain paragraph is edited here. Edit it in the Inspector.',
  blank: 'A note’s text cannot be blank.',
})

/** What a Comments cell shows of a markup's note, or null without one. */
export interface MarkupsListNote {
  text: string
  /** One paragraph of one unformatted run (or none): the cell edits it as plain text. */
  plain: boolean
}

/** Whether rich content is one plain paragraph: no paragraph or run formatting, one run at most. */
export function isPlainNoteContent(content: PdfRichText): boolean {
  if (content.paragraphs.length !== 1) return false
  const [paragraph] = content.paragraphs
  if (Object.keys(paragraph).some((key) => key !== 'runs')) return false
  if (paragraph.runs.length > 1) return false
  return paragraph.runs.every((run) => Object.keys(run).every((key) => key === 'text'))
}

const noteContentOf = (markup: PdfMarkup): PdfRichText | null =>
  markup.kind === 'note'
    ? markup.geometry.content
    : markup.kind === 'text-markup'
      ? (markup.geometry.note?.content ?? null)
      : null

/** A markup's note as a Comments cell shows it, or null when it has none. */
export function markupsListNote(markup: PdfMarkup): MarkupsListNote | null {
  const content = noteContentOf(markup)
  if (!content) return null
  return { text: markupNoteText(markup) ?? '', plain: isPlainNoteContent(content) }
}

/**
 * Sets the plain note text of `markups` (a Comments cell's edit, one undo step): each must be a
 * note or carry one whose content is one plain paragraph. A note's text cannot be blank; a text
 * markup's note may be (it stays, empty).
 */
export function setMarkupsListNoteTextMutation(
  markups: readonly PdfMarkup[],
  value: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const notes = markups.filter((markup) => markupsListNote(markup)?.plain)
    if (!notes.length) refuse(NOTE_CELL_MESSAGES.notPlain)
    const text = value.trim()
    if (!text && notes.some((markup) => markup.kind === 'note')) refuse(NOTE_CELL_MESSAGES.blank)
    const content = noteContentFromPlain(text)
    for (const markup of notes)
      (markup.kind === 'note'
        ? setMarkupContentMutation(markup.id, content, options)
        : setAttachedNoteContentMutation(markup.id, content, options))(candidate, base)
  }
}
