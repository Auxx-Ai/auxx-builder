/**
 * The board sidebar's Sources: the PDFs a board can clip from (Q1). Inside a project, its
 * register's sheets at their current revisions (their sheet files with the sheet's id), else the
 * project's PDF members in the set's order; outside one, the library's PDFs, the ones opened last
 * first. Each PDF lists its pages (sheet number and title from the drawing index when it has one)
 * and its views (the index's, by sheet), each a `BoardDropSource` as the Pages section and the
 * Drawing index give one (DB3). The search filters by the PDF's name, a page's sheet number, title
 * or label, and a view's number and title (BW6). Pure.
 */
import type { BoardItem } from '../../../board/model'
import type { LibraryEntry } from '../../../persistence/library-entry'
import type { IndexedSheet, IndexedView } from '../../drawing-index/index-view'
import type { PdfDocument } from '../../model/document'
import type { BoardDropSource } from '../board-drop'

/** A PDF row of Sources. */
export interface SourcePdf {
  documentId: string
  name: string
  /** Clips of it on the board (BW8: "a PDF already on the board shows its count of clips"). */
  clips: number
  /** The register sheet it is the current revision of; its drops take it. */
  sheetId?: string
}

/** A view of a page (the drawing index's). */
export interface SourceView {
  key: string
  pageId: string
  number: string | null
  title: string | null
  source: BoardDropSource
}

/** A page of a source PDF. */
export interface SourcePage {
  pageId: string
  label: string
  sheetNumber: string | null
  title: string | null
  views: SourceView[]
  source: BoardDropSource
}

/** What the set shows of a project's PDF members (`PdfSetMemberView`). */
export interface SourceMember {
  documentId: string | null
  name: string
  /** A register sheet's current revision (`registerSourcePdfs`). */
  sheetId?: string
}

/**
 * The PDFs Sources lists (BW8, Q1): a project's PDF members (`members`, in its order) when the
 * board is in one, else the library's PDFs (not in Trash), those in `recent` first in its order,
 * then the last modified first. Each with its count of clips on the board.
 */
export function boardSourcePdfs(input: {
  /** The project's PDF members; null: the board is in no project. */
  members: readonly SourceMember[] | null
  library: readonly Pick<LibraryEntry, 'id' | 'kind' | 'name' | 'trashed' | 'modifiedAt'>[]
  /** Library ids opened last, newest first (the Recent list). */
  recent?: readonly string[]
  items: readonly BoardItem[]
}): SourcePdf[] {
  const clips = new Map<string, number>()
  const add = (key: string) => clips.set(key, (clips.get(key) ?? 0) + 1)
  for (const item of input.items)
    if (item.kind === 'clip') {
      // A clip of a register sheet counts for the sheet, whichever revision it shows.
      if (item.source.sheetId) add(`sheet:${item.source.sheetId}`)
      else add(item.source.documentId)
    }
  const row = (documentId: string, name: string, sheetId?: string): SourcePdf => ({
    documentId,
    name,
    clips: (clips.get(documentId) ?? 0) + (sheetId ? (clips.get(`sheet:${sheetId}`) ?? 0) : 0),
    ...(sheetId ? { sheetId } : {}),
  })
  if (input.members) {
    const seen = new Set<string>()
    return input.members.flatMap((member) => {
      if (!member.documentId || seen.has(member.documentId)) return []
      seen.add(member.documentId)
      return [row(member.documentId, member.name, member.sheetId)]
    })
  }
  const recent = new Map((input.recent ?? []).map((id, index) => [id, index]))
  return input.library
    .filter((entry) => entry.kind === 'pdf' && !entry.trashed)
    .map((entry) => ({ entry, recent: recent.get(entry.id) ?? Number.MAX_SAFE_INTEGER }))
    .sort(
      (a, b) =>
        a.recent - b.recent ||
        (b.entry.modifiedAt ?? '').localeCompare(a.entry.modifiedAt ?? '') ||
        a.entry.name.localeCompare(b.entry.name),
    )
    .map(({ entry }) => row(entry.id, entry.name))
}

/** A view's name as the board names its clip: "5/A-501 Wall section" (`boardSourceOfIndexRow`). */
const viewName = (view: IndexedView, sheetNumber: string): string | undefined =>
  [view.number && sheetNumber ? `${view.number}/${sheetNumber}` : view.number, view.title]
    .filter(Boolean)
    .join(' ') || undefined

/**
 * The pages of `document` with what the drawing index read of them (`sheets`, null: no index):
 * each page's sheet number, title and views, and the drop source of each (a page whole, its title
 * block left out by the board; a view its box with its reference, DB12).
 */
export function sourcePagesOf(
  document: Pick<PdfDocument, 'documentId' | 'pages'>,
  sheets: readonly IndexedSheet[] | null,
  /** The register sheet the document is a revision of: every drop source takes it. */
  sheetId?: string,
): SourcePage[] {
  const onSheet = sheetId ? { sheetId } : {}
  const byPage = new Map((sheets ?? []).map((sheet) => [sheet.pageId, sheet]))
  return document.pages.map((page) => {
    const sheet = byPage.get(page.id)
    const sheetNumber = sheet?.sheetNumber ?? null
    const title = sheet?.title ?? null
    const views = (sheet?.views ?? []).map((view): SourceView => {
      const box = view.boxMm
      const name = viewName(view, sheetNumber ?? '')
      return {
        key: `${page.id}|${view.id}`,
        pageId: page.id,
        number: view.number,
        title: view.title,
        source: {
          ...onSheet,
          documentId: document.documentId,
          pageId: page.id,
          box: {
            x: box.minX,
            y: box.minY,
            width: box.maxX - box.minX,
            height: box.maxY - box.minY,
          },
          viewRef: {
            detail: view.number ?? '',
            sheet: sheetNumber ?? '',
            ...(view.title ? { title: view.title } : {}),
          },
          ...(name ? { name } : {}),
        },
      }
    })
    const name = [sheetNumber, title].filter(Boolean).join(' ')
    return {
      pageId: page.id,
      label: page.label,
      sheetNumber,
      title,
      views,
      source: {
        ...onSheet,
        documentId: document.documentId,
        pageId: page.id,
        ...(name ? { name } : {}),
      },
    }
  })
}

/** What one PDF row shows for a search (BW6). */
export interface SourceMatch {
  /** The row is listed. */
  shown: boolean
  /** The pages listed under it (null: not read yet); views kept only where they match. */
  pages: SourcePage[] | null
  /** The search opens the row to show its matching pages. */
  open: boolean
}

const includes = (text: string | null | undefined, query: string) =>
  !!text && text.toLowerCase().includes(query)

/**
 * A PDF row under the search `query`: its name matching lists it whole; else the pages whose sheet
 * number, title or label match, and those with a matching view (with those views only), opened to
 * show them. No query: the row with all its pages, open as the person left it.
 */
export function matchSourcePdf(
  pdf: Pick<SourcePdf, 'name'>,
  pages: readonly SourcePage[] | null,
  query: string,
): SourceMatch {
  const q = query.trim().toLowerCase()
  if (!q || includes(pdf.name, q))
    return { shown: true, pages: pages ? [...pages] : null, open: false }
  if (!pages) return { shown: false, pages: null, open: false }
  const matched = pages.flatMap((page) => {
    if (includes(page.sheetNumber, q) || includes(page.title, q) || includes(page.label, q))
      return [page]
    const views = page.views.filter((view) => includes(view.number, q) || includes(view.title, q))
    return views.length ? [{ ...page, views }] : []
  })
  return { shown: matched.length > 0, pages: matched, open: matched.length > 0 }
}
