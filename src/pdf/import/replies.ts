/**
 * Replies of an imported annotation (`/IRT` with `/RT /R` or no `/RT`): review states
 * (`/State` with `/StateModel /Review`) become the markup's status, the latest one winning; every
 * other reply with text becomes a comment, in date order. The reverse of our export's replies.
 */
import type { PdfRawAnnotation } from '../../integrations/pdf/annotations'
import type { PdfMarkupStatus } from '../model/document'
import {
  DEFAULT_MARKUP_STATUS_ID,
  GUEST_MARKUP_AUTHOR,
  type PdfMarkupComment,
} from '../model/markup'
import { annotationText } from './style'

/** Bluebeam's and Acrobat's review states by name (lower case) as our seeded status ids. */
const STATUS_OF_STATE: Readonly<Record<string, string>> = Object.freeze({
  none: DEFAULT_MARKUP_STATUS_ID,
  accepted: 'accepted',
  rejected: 'rejected',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  completed: 'completed',
})

export interface RepliesResult {
  comments: PdfMarkupComment[]
  /** The status id, or null when no reply sets one. */
  statusId: string | null
}

/** Whether a reply is a review state (Marked/Unmarked states are not statuses). */
const isReviewState = (reply: PdfRawAnnotation) =>
  reply.state !== null && (reply.stateModel === null || reply.stateModel === 'Review')

/**
 * The comments and status of a markup from its replies. `statuses` are the document's (a state
 * named like none of them is added to it, with an id from `newId`).
 */
export function repliesOf(
  replies: readonly PdfRawAnnotation[],
  statuses: PdfMarkupStatus[],
  fallbackDate: string,
  newId: () => string,
): RepliesResult {
  const dated = (reply: PdfRawAnnotation) => reply.createdAt ?? reply.modifiedAt ?? fallbackDate
  const comments: PdfMarkupComment[] = []
  let status: { at: string; state: string } | null = null
  for (const reply of replies) {
    if (reply.state !== null && reply.stateModel !== null && reply.stateModel !== 'Review') continue
    if (isReviewState(reply)) {
      const at = reply.modifiedAt ?? dated(reply)
      if (!status || at >= status.at) status = { at, state: reply.state as string }
      continue
    }
    const text = annotationText(reply).trim()
    if (!text) continue
    comments.push({
      id: newId(),
      author: reply.author?.trim() || GUEST_MARKUP_AUTHOR,
      text,
      createdAt: dated(reply),
    })
  }
  comments.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
  return { comments, statusId: status ? statusIdOf(status.state, statuses, newId) : null }
}

/** The status id of a state name: a seeded state, a status of that name, else a new status. */
function statusIdOf(state: string, statuses: PdfMarkupStatus[], newId: () => string): string {
  const name = state.trim()
  const seeded = STATUS_OF_STATE[name.toLowerCase()]
  if (seeded && statuses.some((s) => s.id === seeded)) return seeded
  const named = statuses.find((s) => s.name.trim().toLowerCase() === name.toLowerCase())
  if (named) return named.id
  if (!name) return DEFAULT_MARKUP_STATUS_ID
  const added = { id: newId(), name }
  statuses.push(added)
  return added.id
}
