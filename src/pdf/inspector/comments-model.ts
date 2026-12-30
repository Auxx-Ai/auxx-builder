/**
 * The Inspector's Comments list (PDF-2 brief, P2-k): a markup's comments oldest first; the
 * current author may edit and delete their own (plan decision 10), others are read-only.
 */
import type { PdfMarkup } from '../model/markup'
import { formatMarkupTime } from './markup-fields'

export interface MarkupCommentRow {
  id: string
  author: string
  text: string
  /** Local time, "2026-10-11 09:30". */
  time: string
  /** Written by the current author: Edit and Delete apply. */
  own: boolean
}

export function markupCommentRows(markup: PdfMarkup, author: string): MarkupCommentRow[] {
  return [...markup.comments]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((comment) => ({
      id: comment.id,
      author: comment.author,
      text: comment.text,
      time: formatMarkupTime(comment.createdAt),
      own: comment.author === author,
    }))
}

/**
 * The comments as chat runs (PDF comments plan, C11): consecutive comments by one author share one
 * author line, with the time of the run's first comment.
 */
export interface MarkupCommentRun {
  author: string
  own: boolean
  time: string
  rows: MarkupCommentRow[]
}

export function markupCommentRuns(rows: readonly MarkupCommentRow[]): MarkupCommentRun[] {
  const runs: MarkupCommentRun[] = []
  for (const row of rows) {
    const last = runs.at(-1)
    if (last && last.author === row.author) last.rows.push(row)
    else runs.push({ author: row.author, own: row.own, time: row.time, rows: [row] })
  }
  return runs
}

/** Up to two initials for another author's avatar ("Jane Doe" → "JD", "reviewer" → "R"). */
export function authorInitials(author: string): string {
  const words = author.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0]!, words.at(-1)!] : words
  return letters.map((word) => Array.from(word)[0]!.toUpperCase()).join('') || '?'
}
