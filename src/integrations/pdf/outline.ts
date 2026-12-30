/**
 * Bookmarks: the PDF's outline (pdf.js `getOutline`) flattened into rows with their depth, and the
 * target of a destination (the left panel's Bookmarks section). Pure: the reader resolves page
 * references and named destinations.
 */
import type { PdfPoint } from './page-geometry'

/** One bookmark row: its title, depth from 0, target page (from 0) and point in page mm. */
export interface PdfBookmark {
  title: string
  depth: number
  /** The page it opens, from 0; `null` when it has no page in this file (a web link, a bad target). */
  pageIndex: number | null
  /** The point it scrolls to, in page millimetres, when the destination names one. */
  pointMm?: PdfPoint
}

/** An outline node as pdf.js gives it (only what is read here). */
export interface PdfOutlineNode {
  title: string
  dest: string | readonly unknown[] | null
  items: readonly PdfOutlineNode[]
}

/** A flattened outline row before its destination is resolved. */
export interface PdfOutlineRow {
  title: string
  depth: number
  dest: string | readonly unknown[] | null
}

/** Deeper outlines are cut here (a malformed file cannot make the list unbounded). */
const MAX_OUTLINE_DEPTH = 32

/** The outline in reading order, each node followed by its children. */
export function flattenOutline(
  nodes: readonly PdfOutlineNode[] | null | undefined,
): PdfOutlineRow[] {
  const rows: PdfOutlineRow[] = []
  const visit = (list: readonly PdfOutlineNode[], depth: number) => {
    for (const node of list) {
      rows.push({ title: cleanTitle(node.title), depth, dest: node.dest ?? null })
      if (node.items?.length && depth + 1 < MAX_OUTLINE_DEPTH) visit(node.items, depth + 1)
    }
  }
  visit(nodes ?? [], 0)
  return rows
}

/** A title with control characters and surrounding white space removed. */
function cleanTitle(title: unknown): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed.
  return typeof title === 'string' ? title.replace(/[\u0000-\u001f]/g, ' ').trim() : ''
}

/** What an explicit destination array says: the page (a reference or an index) and a point. */
export interface PdfDestinationTarget {
  /** The page: a reference object `{ num, gen }` to resolve, or a page index from 0. */
  page: unknown
  /** The point in PDF user space; either coordinate may be missing (`null` keeps the current one). */
  x: number | null
  y: number | null
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/**
 * The target of an explicit destination `[page, /Kind, …]` (PDF 32000 12.3.2.2): XYZ gives left
 * and top, FitH and FitBH the top, FitV and FitBV the left, FitR its upper-left corner; Fit and
 * FitB no point. `null` when the array is no destination.
 */
export function destinationTarget(
  dest: readonly unknown[] | null | undefined,
): PdfDestinationTarget | null {
  if (!Array.isArray(dest) || dest.length < 2) return null
  const page = dest[0]
  const kind = (dest[1] as { name?: unknown } | null)?.name
  switch (kind) {
    case 'XYZ':
      return { page, x: finite(dest[2]), y: finite(dest[3]) }
    case 'FitH':
    case 'FitBH':
      return { page, x: null, y: finite(dest[2]) }
    case 'FitV':
    case 'FitBV':
      return { page, x: finite(dest[2]), y: null }
    case 'FitR':
      return { page, x: finite(dest[2]), y: finite(dest[5]) }
    default:
      return { page, x: null, y: null }
  }
}
