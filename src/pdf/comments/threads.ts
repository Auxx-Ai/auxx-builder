/**
 * The Comments view's threads (PDF comments plan, C5, C6, C8): one per markup that has words for
 * someone: every note, every highlight, underline or strikeout carrying a note (N17), and every
 * other markup with at least one comment, except text boxes and callouts (C2: their text is the
 * drawing's). A note's text is the thread's first message; comments are its replies. A thread is
 * open while its markup's status is None and done with any other. Pure.
 */
import { markupBounds } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import {
  DEFAULT_MARKUP_STATUS_ID,
  markupNoteText,
  type PdfMarkup,
  type PdfMarkupKind,
} from '../model/markup'

/** The status ✓ Done sets; Reopen sets `DEFAULT_MARKUP_STATUS_ID`. */
export const COMMENT_DONE_STATUS_ID = 'completed'

/** Kinds never listed (C2). */
const LEFT_OUT: ReadonlySet<PdfMarkupKind> = new Set(['text-box', 'callout'])

export interface PdfCommentThreadEntry {
  markupId: string
  pageId: string
  /** The page's place in the page order, from 0. */
  pageIndex: number
  kind: PdfMarkupKind
  subject: string
  /** The thread's starter: the markup's author. */
  author: string
  /** The note's plain text; null for a markup with comments and no note. */
  note: string | null
  /** The newest comment's text (null: none), for the row's preview after a note. */
  latest: { author: string; text: string } | null
  replies: number
  createdAt: string
  /** The newest of the markup's creation and its comments, ISO 8601. */
  activityAt: string
  open: boolean
  statusId: string
  layerId: string
  /** The markup's color (its stroke), `#rrggbb`, or null. */
  color: string | null
  /** The top-left of what it draws, page mm (Y up): the reading order on the page. */
  top: number
  left: number
  /** Everything searched: subject, author, note and comments, lower case. */
  search: string
}

export function isCommentThreadMarkup(markup: PdfMarkup): boolean {
  if (LEFT_OUT.has(markup.kind)) return false
  return markupNoteText(markup) !== null || markup.comments.length > 0
}

function threadOf(markup: PdfMarkup, pageIndex: number): PdfCommentThreadEntry {
  const note = markupNoteText(markup)
  const comments = [...markup.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const newest = comments.at(-1)
  const bounds = markupBounds(markup)
  const activityAt =
    newest && newest.createdAt > markup.createdAt ? newest.createdAt : markup.createdAt
  return {
    markupId: markup.id,
    pageId: markup.pageId,
    pageIndex,
    kind: markup.kind,
    subject: markup.subject,
    author: markup.author,
    note,
    latest: newest ? { author: newest.author, text: newest.text } : null,
    replies: comments.length,
    createdAt: markup.createdAt,
    activityAt,
    open: markup.statusId === DEFAULT_MARKUP_STATUS_ID,
    statusId: markup.statusId,
    layerId: markup.layerId,
    color: markup.style.strokeColor,
    top: Number.isFinite(bounds.maxY) ? bounds.maxY : 0,
    left: Number.isFinite(bounds.minX) ? bounds.minX : 0,
    search: [
      markup.subject,
      markup.author,
      note ?? '',
      ...comments.flatMap((c) => [c.author, c.text]),
    ]
      .join('\n')
      .toLowerCase(),
  }
}

/** Every thread of the document's current pages, in reading order (`sortCommentThreads`). */
export function pdfCommentThreads(document: PdfDocument): PdfCommentThreadEntry[] {
  const pageIndex = new Map(document.pages.map((page, index) => [page.id, index]))
  const threads: PdfCommentThreadEntry[] = []
  for (const markup of document.records.markups) {
    const index = pageIndex.get(markup.pageId)
    if (index === undefined || !isCommentThreadMarkup(markup)) continue
    threads.push(threadOf(markup, index))
  }
  return sortCommentThreads(threads, 'position')
}

export type PdfCommentSort = 'position' | 'newest'

/**
 * `position`: by page, then top to bottom and left to right (rows within 1 mm are one line);
 * `newest`: the newest activity first.
 */
export function sortCommentThreads(
  threads: readonly PdfCommentThreadEntry[],
  sort: PdfCommentSort,
): PdfCommentThreadEntry[] {
  return [...threads].sort((a, b) =>
    sort === 'newest'
      ? b.activityAt.localeCompare(a.activityAt) || a.markupId.localeCompare(b.markupId)
      : a.pageIndex - b.pageIndex ||
        (Math.abs(a.top - b.top) > 1 ? b.top - a.top : 0) ||
        a.left - b.left ||
        a.markupId.localeCompare(b.markupId),
  )
}

export interface PdfCommentFilter {
  /** Open threads only (the default), or all. */
  show: 'open' | 'all'
  /** Lower-cased by the filter; blank: everything. */
  query: string
  /** Empty: every author. */
  authors: readonly string[]
  /** Empty: every kind. */
  kinds: readonly PdfMarkupKind[]
}

export const DEFAULT_COMMENT_FILTER: PdfCommentFilter = Object.freeze({
  show: 'open',
  query: '',
  authors: [],
  kinds: [],
})

export function filterCommentThreads(
  threads: readonly PdfCommentThreadEntry[],
  filter: PdfCommentFilter,
): PdfCommentThreadEntry[] {
  const query = filter.query.trim().toLowerCase()
  return threads.filter(
    (thread) =>
      (filter.show === 'all' || thread.open) &&
      (!query || thread.search.includes(query)) &&
      (!filter.authors.length || filter.authors.includes(thread.author)) &&
      (!filter.kinds.length || filter.kinds.includes(thread.kind)),
  )
}

/** The authors and kinds the filter menu offers, sorted. */
export function commentFilterChoices(threads: readonly PdfCommentThreadEntry[]): {
  authors: string[]
  kinds: PdfMarkupKind[]
} {
  return {
    authors: [...new Set(threads.map((thread) => thread.author))].sort((a, b) =>
      a.localeCompare(b),
    ),
    kinds: [...new Set(threads.map((thread) => thread.kind))].sort(),
  }
}

/** The number of open threads (the Inspector header's count). */
export function openCommentThreadCount(document: PdfDocument): number {
  const pages = new Set(document.pages.map((page) => page.id))
  return document.records.markups.filter(
    (markup) =>
      pages.has(markup.pageId) &&
      markup.statusId === DEFAULT_MARKUP_STATUS_ID &&
      isCommentThreadMarkup(markup),
  ).length
}

/** Threads grouped by page, in the threads' order (C8). */
export function commentThreadsByPage(
  threads: readonly PdfCommentThreadEntry[],
): { pageId: string; pageIndex: number; threads: PdfCommentThreadEntry[] }[] {
  const groups: { pageId: string; pageIndex: number; threads: PdfCommentThreadEntry[] }[] = []
  for (const thread of threads) {
    const last = groups.at(-1)
    if (last && last.pageId === thread.pageId) last.threads.push(thread)
    else groups.push({ pageId: thread.pageId, pageIndex: thread.pageIndex, threads: [thread] })
  }
  return groups
}

/** A page group's title: "S-201 · p.3", or "Page 3" when the label is the page's number. */
export function commentPageTitle(document: PdfDocument, pageIndex: number): string {
  const number = String(pageIndex + 1)
  const label = document.pages[pageIndex]?.label.trim() ?? ''
  return !label || label === number ? `Page ${number}` : `${label} · p.${number}`
}

/** A row's time: "now", "5m", "3h", "2d", then the date ("Oct 11"; with the year when not this year). */
export function commentTimeText(iso: string, now: number): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d`
  const date = new Date(time)
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}),
  })
}
