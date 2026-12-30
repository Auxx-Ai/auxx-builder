/**
 * Markup comments (PDF-2 brief, P2-b; exported as `/IRT` replies): add, edit and delete, each one
 * atomic `PdfHistory` command. A locked markup refuses them as every other change (decision 5);
 * each sets the markup's `modifiedAt`. When `author` is given, editing and deleting refuse another
 * author's comment (the Inspector edits and deletes only the user's own, decision 9).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupComment } from '../model/markup'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import {
  findOrRefuse,
  type MarkupCommandOptions,
  markupById,
  markupCommandId,
  markupCommandTime,
  refuse,
  refuseLocked,
} from './markups'

const blankText = (text: string) => !text.trim()

function commentOf(candidate: PdfDocument, markupId: string, commentId: string) {
  const markup = markupById(candidate, markupId)
  refuseLocked([markup])
  return {
    markup,
    comment: findOrRefuse(markup.comments, commentId, 'The comment no longer exists.'),
  }
}

function refuseOtherAuthor(comment: PdfMarkupComment, author: string | undefined): void {
  if (author !== undefined && comment.author !== author)
    refuse('Only the comment’s author can change it.')
}

/** Adds a comment by `author` to the markup; `onAdded` receives the new comment's id. */
export function addCommentMutation(
  markupId: string,
  author: string,
  text: string,
  options?: MarkupCommandOptions & { onAdded?: (commentId: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markup = markupById(candidate, markupId)
    refuseLocked([markup])
    if (blankText(text)) refuse('A comment cannot be empty.')
    if (blankText(author)) refuse('A comment needs an author.')
    const now = markupCommandTime(options)
    const id = markupCommandId(options)
    markup.comments.push({ id, author: author.trim(), text, createdAt: now })
    markup.modifiedAt = now
    options?.onAdded?.(id)
  }
}

export function addPdfMarkupComment(
  history: PdfHistory,
  markupId: string,
  author: string,
  text: string,
  options?: MarkupCommandOptions,
): { result: PdfCommandResult; commentId: string | null } {
  let commentId: string | null = null
  const result = runPdfCommand(
    history,
    addCommentMutation(markupId, author, text, { ...options, onAdded: (id) => (commentId = id) }),
  )
  return { result, commentId: result.status === 'committed' ? commentId : null }
}

/** Replaces a comment's text; refuses empty text, and another author's comment when `author` is set. */
export function editCommentMutation(
  markupId: string,
  commentId: string,
  text: string,
  options?: MarkupCommandOptions & { author?: string },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { markup, comment } = commentOf(candidate, markupId, commentId)
    refuseOtherAuthor(comment, options?.author)
    if (blankText(text)) refuse('A comment cannot be empty.')
    if (comment.text === text) return
    comment.text = text
    markup.modifiedAt = markupCommandTime(options)
  }
}

export function editPdfMarkupComment(
  history: PdfHistory,
  markupId: string,
  commentId: string,
  text: string,
  options?: MarkupCommandOptions & { author?: string },
): PdfCommandResult {
  return runPdfCommand(history, editCommentMutation(markupId, commentId, text, options))
}

/** Deletes a comment; refuses another author's comment when `author` is set. */
export function deleteCommentMutation(
  markupId: string,
  commentId: string,
  options?: MarkupCommandOptions & { author?: string },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { markup, comment } = commentOf(candidate, markupId, commentId)
    refuseOtherAuthor(comment, options?.author)
    markup.comments = markup.comments.filter((item) => item.id !== commentId)
    markup.modifiedAt = markupCommandTime(options)
  }
}

export function deletePdfMarkupComment(
  history: PdfHistory,
  markupId: string,
  commentId: string,
  options?: MarkupCommandOptions & { author?: string },
): PdfCommandResult {
  return runPdfCommand(history, deleteCommentMutation(markupId, commentId, options))
}
