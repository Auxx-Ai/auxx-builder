/**
 * The Inspector's note edits: a text markup's note added, removed and its text set (`NT-8` reuses
 * them for Add note and Remove note on the page), and the popup's size and open state over notes
 * and text markups' notes.
 *
 * Each is one command over the markups it names; a locked markup refuses it, a markup the edit
 * leaves as it was keeps its `modifiedAt`.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { normalizeRichText } from '../../model/rich-text'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfRichText } from '../model/markup'
import {
  closedNotePopup,
  defaultAttachedNotePopupBox,
  noteFontOf,
  notePopupColorOf,
  type PdfNotePopup,
} from '../model/note'
import {
  type MarkupCommandOptions,
  markupById,
  markupsById,
  refuse,
  refuseLocked,
  replaceMarkupsMutation,
} from './markups'

export const NOTE_EDIT_MESSAGES = Object.freeze({
  notTextMarkup: 'Only a highlight, underline or strikeout takes a note.',
  hasNote: 'The text markup already has a note.',
  noNote: 'The text markup has no note.',
  noPopup: 'Select notes or text markups with a note.',
  popupSize: 'The popup must be at least 10 × 10 mm.',
})

/** The smallest popup the Inspector takes, mm (each side). */
export const MIN_NOTE_POPUP_MM = 10

/** The popup of a note or of a text markup's note, or null. */
export function notePopupOf(markup: PdfMarkup): PdfNotePopup | null {
  if (markup.kind === 'note') return markup.geometry.popup
  if (markup.kind === 'text-markup') return markup.geometry.note?.popup ?? null
  return null
}

/** Whether a markup is a note or carries one (the Inspector's Note section). */
export const hasNote = (markup: PdfMarkup): boolean => notePopupOf(markup) !== null

/** Runs `edit` on a copy of each markup and writes those it changed, in one step. */
function editEach(
  candidate: PdfDocument,
  base: PdfDocument,
  markups: readonly PdfMarkup[],
  edit: (copy: PdfMarkup) => void,
  options: MarkupCommandOptions | undefined,
): void {
  const changed: PdfMarkup[] = []
  for (const markup of markups) {
    const copy = structuredClone(markup)
    edit(copy)
    if (JSON.stringify(copy) !== JSON.stringify(markup)) changed.push(copy)
  }
  if (changed.length) replaceMarkupsMutation(changed, options)(candidate, base)
}

/**
 * Gives a highlight, underline or strikeout an empty note (N17, Add note): its popup at the default
 * box beside the upper end of its last quad, closed (`open: true` opens it, as Add note on the page
 * does), its font and popup color those it saved, else the defaults written out so the Text section
 * and the popup row edit them.
 */
export function addAttachedNoteMutation(
  id: string,
  options?: MarkupCommandOptions & { open?: boolean; content?: PdfRichText },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    refuseLocked([markup])
    if (markup.kind !== 'text-markup') refuse(NOTE_EDIT_MESSAGES.notTextMarkup)
    if (markup.geometry.note) refuse(NOTE_EDIT_MESSAGES.hasNote)
    const page =
      candidate.pages.find((item) => item.id === markup.pageId) ??
      refuse('The markup’s page is not in the document.')
    const font = noteFontOf(markup.style)
    const popup = closedNotePopup(defaultAttachedNotePopupBox(markup.geometry.quads, page))
    const next = structuredClone(markup)
    next.style.font = font
    next.style.popupColor = notePopupColorOf(markup.style)
    next.geometry.note = {
      content: normalizeRichText(options?.content ?? { paragraphs: [{ runs: [] }] }, font),
      popup: options?.open ? { ...popup, open: true } : popup,
    }
    replaceMarkupsMutation([next], options)(candidate, base)
  }
}

/**
 * Takes a text markup's note away (N17, Remove note) and leaves the highlight: with it go the
 * note's font and popup color, so the markup saves as one that never had a note.
 */
export function removeAttachedNoteMutation(
  id: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    refuseLocked([markup])
    if (markup.kind !== 'text-markup') refuse(NOTE_EDIT_MESSAGES.notTextMarkup)
    if (!markup.geometry.note) refuse(NOTE_EDIT_MESSAGES.noNote)
    const next = structuredClone(markup)
    next.geometry.note = null
    delete next.style.font
    delete next.style.popupColor
    replaceMarkupsMutation([next], options)(candidate, base)
  }
}

/**
 * Sets the text of a text markup's note (the Inspector's Note field), normalized against its font.
 * Unlike a note's (`setMarkupContentMutation`), blank text is kept: the note stays, empty.
 */
export function setAttachedNoteContentMutation(
  id: string,
  content: PdfRichText,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    refuseLocked([markup])
    if (markup.kind !== 'text-markup') refuse(NOTE_EDIT_MESSAGES.notTextMarkup)
    const note = markup.geometry.note ?? refuse(NOTE_EDIT_MESSAGES.noNote)
    editEach(
      candidate,
      base,
      [markup],
      (copy) => {
        if (copy.kind !== 'text-markup' || !copy.geometry.note) return
        copy.geometry.note = {
          ...note,
          content: normalizeRichText(content, noteFontOf(markup.style)),
        }
      },
      options,
    )
  }
}

/** What `setNotePopupsMutation` writes; absent fields keep each popup's own (Mixed stays mixed). */
export interface PdfNotePopupPatch {
  open?: boolean
  /** mm, at least `MIN_NOTE_POPUP_MM`; the popup keeps its top-left corner. */
  widthMm?: number
  heightMm?: number
}

/**
 * Sets the popups of the notes and text markups' notes among `ids` (the Inspector's Popup row):
 * open state and size, the top-left corner kept. Markups without a note are skipped; a selection
 * with none is refused.
 *
 * Opening and closing is not undoable (Q1): the Inspector's Open switch commits
 * `setNotePopupsOpenMutation` with `NOTE_POPUP_OPEN_COMMIT` instead; `open` here is an undo step.
 */
export function setNotePopupsMutation(
  ids: readonly string[],
  patch: PdfNotePopupPatch,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = markupsById(candidate, ids).filter(hasNote)
    if (!markups.length) refuse(NOTE_EDIT_MESSAGES.noPopup)
    refuseLocked(markups)
    for (const size of [patch.widthMm, patch.heightMm])
      if (size !== undefined && !(Number.isFinite(size) && size >= MIN_NOTE_POPUP_MM))
        refuse(NOTE_EDIT_MESSAGES.popupSize)
    const write = (popup: PdfNotePopup): PdfNotePopup => ({
      open: patch.open ?? popup.open,
      box: {
        ...popup.box,
        ...(patch.widthMm !== undefined ? { widthMm: patch.widthMm } : {}),
        ...(patch.heightMm !== undefined ? { heightMm: patch.heightMm } : {}),
      },
    })
    editEach(
      candidate,
      base,
      markups,
      (copy) => {
        if (copy.kind === 'note') copy.geometry.popup = write(copy.geometry.popup)
        else if (copy.kind === 'text-markup' && copy.geometry.note)
          copy.geometry.note = { ...copy.geometry.note, popup: write(copy.geometry.note.popup) }
      },
      options,
    )
  }
}
