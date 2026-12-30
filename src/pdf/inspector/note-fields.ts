/**
 * The Inspector's Note section over the selected markups: which note fields apply and what each
 * shows, Mixed where the markups differ. The section covers notes and text markups that carry a
 * note; the Icon only notes; the text field one markup alone. A text markup without a note offers
 * Add note.
 */
import { hasNote, notePopupOf } from '../commands/note-edits'
import type { PdfMarkup, PdfRichText } from '../model/markup'
import { noteFontOf, notePopupColorOf, type PdfNoteIconValue } from '../model/note'
import { fieldState, type PdfFieldState } from './markup-fields'

export interface PdfNoteFieldStates {
  /** The notes and text markups with a note the fields write. */
  ids: string[]
  /** Notes' icons; null when none of them is a note. */
  icon: PdfFieldState<PdfNoteIconValue> | null
  open: PdfFieldState<boolean>
  popupColor: PdfFieldState<string>
  widthMm: PdfFieldState<number>
  heightMm: PdfFieldState<number>
  /** One selected markup with a note: its text, for the text field. */
  text: {
    markupId: string
    kind: 'note' | 'text-markup'
    content: PdfRichText
    font: ReturnType<typeof noteFontOf>
    /** Its modified time: the field restarts from the saved text when it changes. */
    modifiedAt: string
  } | null
  /** One selected text markup with a note: Remove note is offered. */
  removable: string | null
}

/** The Note section's fields over `markups`; null when none is or carries a note. */
export function noteFieldStates(markups: readonly PdfMarkup[]): PdfNoteFieldStates | null {
  const noted = markups.filter(hasNote)
  if (!noted.length) return null
  const popup = <V>(read: (box: NonNullable<ReturnType<typeof notePopupOf>>) => V) =>
    fieldState(noted, (markup) => {
      const value = notePopupOf(markup)
      return value ? read(value) : undefined
    })!
  const one = markups.length === 1 ? markups[0] : null
  const text =
    one?.kind === 'note'
      ? { kind: 'note' as const, content: one.geometry.content }
      : one?.kind === 'text-markup' && one.geometry.note
        ? { kind: 'text-markup' as const, content: one.geometry.note.content }
        : null
  return {
    ids: noted.map((markup) => markup.id),
    icon: fieldState(noted, (markup) =>
      markup.kind === 'note' ? markup.style.noteIcon : undefined,
    ),
    open: popup((value) => value.open),
    popupColor: fieldState(noted, (markup) => notePopupColorOf(markup.style))!,
    widthMm: popup((value) => value.box.widthMm),
    heightMm: popup((value) => value.box.heightMm),
    text:
      one && text
        ? { ...text, markupId: one.id, font: noteFontOf(one.style), modifiedAt: one.modifiedAt }
        : null,
    removable: one?.kind === 'text-markup' && one.geometry.note ? one.id : null,
  }
}

/** The one selected text markup without a note (Add note), or null. */
export const noteAddable = (markups: readonly PdfMarkup[]): string | null =>
  markups.length === 1 && markups[0].kind === 'text-markup' && !markups[0].geometry.note
    ? markups[0].id
    : null
