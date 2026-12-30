/**
 * Note popups on the page: opened and closed, and moved or resized by their title bar and grip.
 * Popups of notes and of the notes highlights, underlines and strikeouts carry (N17) alike.
 *
 * - **Open and Close** (one note, Open all notes on page, Close all notes on page, Close all notes)
 *   are saved and mark the document changed, but are no undo step (as Acrobat): run them with
 *   `NOTE_POPUP_OPEN_COMMIT` (`CommitOptions.undoable` false), which still saves them and sends
 *   them live. They leave `modifiedAt` alone and are taken on a locked markup too (reading it is
 *   not changing it).
 * - **Move and resize** are ordinary undo steps: a locked markup refuses them and the markup's
 *   `modifiedAt` is stamped.
 */
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import { markupPopupNote, withPopupBox, withPopupOpen } from '../markups/geometry/note-popup'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfNotePopupBox } from '../model/note'
import {
  type MarkupCommandOptions,
  markupById,
  refuse,
  refuseLocked,
  replaceMarkupsMutation,
} from './markups'

/** How Open and Close commit (Q1): saved and sent live, no undo step. */
export const NOTE_POPUP_OPEN_COMMIT: CommitOptions = Object.freeze({ undoable: false })

export const NOTE_POPUP_MESSAGES = Object.freeze({
  noNote: 'This markup has no note.',
  size: 'A popup must be at least 10 × 10 mm.',
})

/** The smallest popup a move or resize writes, mm (each side; as the Inspector's). */
const MIN_POPUP_MM = 10

/** Which popups an Open or Close command takes. */
export type PdfNotePopupScope =
  | { kind: 'markups'; ids: readonly string[] }
  | { kind: 'page'; pageId: string }
  | { kind: 'all' }

const inScope = (scope: PdfNotePopupScope, markup: PdfMarkup, ids: ReadonlySet<string> | null) =>
  scope.kind === 'all' ||
  (scope.kind === 'page' ? markup.pageId === scope.pageId : !!ids?.has(markup.id))

/** The markups of `markups` in `scope` whose popup is not yet `open`. */
export function popupsToSet(
  markups: readonly PdfMarkup[],
  scope: PdfNotePopupScope,
  open: boolean,
): PdfMarkup[] {
  const ids = scope.kind === 'markups' ? new Set(scope.ids) : null
  return markups.filter((markup) => {
    const note = markupPopupNote(markup)
    return !!note && note.popup.open !== open && inScope(scope, markup, ids)
  })
}

/** How many popups of `markups` in `scope` are open and closed (the commands' availability). */
export function popupCounts(
  markups: readonly PdfMarkup[],
  scope: PdfNotePopupScope,
): { open: number; closed: number } {
  const ids = scope.kind === 'markups' ? new Set(scope.ids) : null
  let open = 0
  let closed = 0
  for (const markup of markups) {
    const note = markupPopupNote(markup)
    if (!note || !inScope(scope, markup, ids)) continue
    if (note.popup.open) open++
    else closed++
  }
  return { open, closed }
}

/**
 * Opens (or closes) the popups in `scope`; those already so, and markups without a note, are left
 * as they are (nothing to change commits nothing). Commit with `NOTE_POPUP_OPEN_COMMIT`. Keeps
 * `modifiedAt` and takes locked markups (see the file comment).
 */
export function setNotePopupsOpenMutation(
  scope: PdfNotePopupScope,
  open: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const list = candidate.records.markups
    const wanted = new Set(popupsToSet(list, scope, open).map((markup) => markup.id))
    if (!wanted.size) return
    for (let i = 0; i < list.length; i++)
      if (wanted.has(list[i].id)) list[i] = withPopupOpen(structuredClone(list[i]), open)
  }
}

/**
 * Moves or resizes the popup of the note (or text markup's note) `id` to `box` (a title bar drag,
 * a grip drag): one undo step. Refuses a markup without a note, a locked one and a box smaller
 * than 10 mm on a side.
 */
export function setNotePopupBoxMutation(
  id: string,
  box: PdfNotePopupBox,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markup = markupById(candidate, id)
    const note = markupPopupNote(markup)
    if (!note) refuse(NOTE_POPUP_MESSAGES.noNote)
    refuseLocked([markup])
    if (
      ![box.x, box.y, box.widthMm, box.heightMm].every(Number.isFinite) ||
      box.widthMm < MIN_POPUP_MM - 1e-9 ||
      box.heightMm < MIN_POPUP_MM - 1e-9
    )
      refuse(NOTE_POPUP_MESSAGES.size)
    const old = note.popup.box
    if (
      old.x === box.x &&
      old.y === box.y &&
      old.widthMm === box.widthMm &&
      old.heightMm === box.heightMm
    )
      return
    replaceMarkupsMutation([withPopupBox(structuredClone(markup), { ...box })], options)(
      candidate,
      base,
    )
  }
}
