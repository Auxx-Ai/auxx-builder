/**
 * The text edited in place, committed (out of `pdf-app.tsx`'s `editText.onCommit`): the mutation to
 * run on the document, or null when nothing changes. `report` says how the root reports a refusal,
 * as before: `refused` for a text markup's note, `toast` for the others.
 */
import { hasRichTextContent } from '../../../model/rich-text'
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  deleteMarkupsMutation,
  setMarkupContentMutation,
  setMarkupTextMutation,
} from '../../commands/markups'
import { setAttachedNoteContentMutation } from '../../commands/note-edits'
import type { PdfDocument } from '../../model/document'
import { markupText, type PdfMarkup, type PdfRichText } from '../../model/markup'

export interface MarkupTextEditing {
  markupId: string
  /** The highlights Note on a text selection just made. */
  fresh?: readonly string[]
}

export interface MarkupTextCommit {
  mutation: HistoryMutation<PdfDocument>
  report: 'refused' | 'toast'
}

export function markupTextCommit(
  markups: readonly PdfMarkup[],
  textEditing: MarkupTextEditing,
  value: string | PdfRichText,
): MarkupTextCommit | null {
  const markup = markups.find((item) => item.id === textEditing.markupId)
  if (!markup) return null
  // A highlight's, underline's or strikeout's note (N17): blank text keeps it, unless Note on a
  // text selection just made it (N10): then both go.
  if (markup.kind === 'text-markup') {
    if (typeof value === 'string' || !markup.geometry.note) return null
    const fresh = textEditing.fresh
    if (!hasRichTextContent(value)) {
      if (fresh) return { mutation: deleteMarkupsMutation(fresh), report: 'refused' }
      return null
    }
    if (JSON.stringify(value) === JSON.stringify(markup.geometry.note.content)) return null
    return {
      mutation: setAttachedNoteContentMutation(textEditing.markupId, value),
      report: 'refused',
    }
  }
  if (!('text' in markup.geometry || 'content' in markup.geometry)) return null
  let mutation: ReturnType<typeof setMarkupTextMutation>
  if (typeof value === 'string') {
    // A note: a blank edit keeps the old text.
    if (!value.trim() || value === markupText(markup)) return null
    mutation = setMarkupTextMutation(textEditing.markupId, value)
  } else {
    // A note emptied keeps its text (as before); a text box or callout emptied is deleted in the
    // same step.
    if (markup.kind === 'note' && !hasRichTextContent(value)) return null
    if (
      'content' in markup.geometry &&
      JSON.stringify(value) === JSON.stringify(markup.geometry.content)
    )
      return null
    mutation = setMarkupContentMutation(textEditing.markupId, value)
  }
  return { mutation, report: 'toast' }
}
