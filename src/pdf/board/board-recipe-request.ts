/**
 * New board requests (used by `DB-6`'s `create_board`): what the New board dialog and the agent ask
 * for, turned into recipes (`board-recipes.ts`) with what they read: the PDF (live when open), its
 * stored drawing index, and the elements of its set. One implementation for both; the caller saves
 * the recipes (`createBoardFromRecipe`) and adds them to a set.
 */
import type { BoardRegion } from '../../board/model'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { foldMark } from '../drawing/schedule'
import { type DocumentIndex, readDocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { BoardElements } from './board-elements'
import type { ClipRegisterRead } from './clip-versions'
import { followedDocumentId, followedPage, holdsZone, readFollowedDocument } from './follow-subject'
import {
  type BoardRecipe,
  elementRecipe,
  floorRecipe,
  freeRecipe,
  levelNameOfSheet,
  pourRecipe,
  pourRecipesOfZoneSet,
  regionElementRecipe,
  titleBlockBoxOf,
} from './board-recipes'

/** A new board of a type and subject; several boards for `pour-set` and several element keys. */
export type NewBoardRequest =
  | { type: 'free'; name: string }
  /** `level` empty: the level the sheet's views or title name, else the page's label. */
  | { type: 'floor'; documentId: string; pageId: string; level: string }
  | { type: 'pour'; documentId: string; zoneId: string; marginMm: number }
  | { type: 'pour-set'; documentId: string; zoneSetId: string; marginMm: number }
  /** `keys`: drawing-index element keys, or marks (matched case- and space-folded). */
  | { type: 'element'; documentId: string; keys: string[] }
  | { type: 'region'; documentId: string; pageId: string; region: BoardRegion; name?: string }

export interface NewBoardReads {
  /** A PDF (live when open), or null. */
  readDocument(documentId: string): Promise<PdfDocument | null>
  /** The drawing index's derived store, or null. */
  store: DrawingIndexStore | null
  /** The elements of the set of `documentId` (`readBoardElements`), or a refusal. */
  elements(documentId: string): Promise<BoardElements | string>
  /**
   * The real document of page `pageId` of the request's document (a project's Sheets tab's page is
   * its sheet file's, `pageDocumentOf`); absent or null: the request's document. What the clips and
   * the subject name the page by.
   */
  documentOf?(pageId: string): string | null
  /**
   * The request's document's sheet store: a project's Sheets tab's pages are indexed in their own
   * sheet files (`indexOf`), never under the view's stand-in source. Absent or null: the document's
   * own stored index.
   */
  sheets?: Pick<SheetStore, 'indexOf' | 'refOf'> | null
  /**
   * The register a PDF belongs to: a request naming an earlier revision's sheet file (Floor, Pour,
   * Element; an agent's id) reads the sheet's current revision. A Region stays on the page it was
   * drawn on. Absent: the request's document as named.
   */
  readRegister?: ClipRegisterRead
}

/** A sheet row of the drawing index. */
type IndexSheet = NonNullable<DocumentIndex['sheets']>[number]

/**
 * The drawing index's sheet rows of `document`'s pages (`pageIds`, absent: every page): through
 * `reads.sheets` when given (each page's own file), else the document's own stored index.
 */
export async function boardIndexSheets(
  document: PdfDocument,
  reads: Pick<NewBoardReads, 'store' | 'sheets'>,
  pageIds?: readonly string[],
): Promise<IndexSheet[]> {
  const ids = pageIds ?? document.pages.map((page) => page.id)
  const sheets = reads.sheets
  if (!sheets) {
    const index = await readDocumentIndex(document, reads.store).catch(() => null)
    const wanted = new Set(ids)
    return (index?.sheets ?? []).filter((sheet) => wanted.has(sheet.pageId))
  }
  const refs = ids.flatMap((pageId) => sheets.refOf(pageId) ?? [])
  if (!refs.length) return []
  const parts = await sheets.indexOf(refs, { store: reads.store }).catch(() => [])
  const wanted = new Set(ids)
  return parts.flatMap((part) => part.sheets ?? []).filter((sheet) => wanted.has(sheet.pageId))
}

export interface NewBoardRecipes {
  recipes: BoardRecipe[]
  /** Why some subjects (zones, elements) made no board. */
  skipped: string[]
}

/** The recipes of `request`, or why none can be made. */
export async function recipesOfRequest(
  request: NewBoardRequest,
  reads: NewBoardReads,
): Promise<NewBoardRecipes | string> {
  if (request.type === 'free') return { recipes: [freeRecipe(request.name)], skipped: [] }
  const documentOf = (pageId: string) => reads.documentOf?.(pageId) ?? request.documentId
  if (request.type === 'region')
    return {
      recipes: [regionElementRecipe({ ...request, documentId: documentOf(request.pageId) })],
      skipped: [],
    }
  if (request.type === 'element') {
    const read = await reads.elements(
      await followedDocumentId(request.documentId, reads.readRegister),
    )
    if (typeof read === 'string') return read
    const recipes: BoardRecipe[] = []
    const skipped: string[] = []
    for (const key of request.keys) {
      const folded = foldMark(key)
      const element =
        read.elements.find((item) => item.key === key) ??
        read.elements.find((item) => foldMark(item.mark) === folded)
      if (!element) {
        skipped.push(`${key} is not in the drawing index.`)
        continue
      }
      const recipe = elementRecipe({ element, reading: read.reading })
      if (typeof recipe === 'string') skipped.push(recipe)
      else recipes.push(recipe)
    }
    if (!recipes.length) return skipped[0] ?? 'The elements are no longer in the drawing index.'
    return { recipes, skipped }
  }
  if (request.type === 'floor') {
    const at = await followedPage(request.documentId, request.pageId, reads.readRegister)
    const document = await reads.readDocument(at.documentId)
    if (!document) return 'This PDF cannot be read.'
    const page = document.pages.find((item) => item.id === at.pageId)
    if (!page) return 'The page is gone.'
    const sheet = (await boardIndexSheets(document, reads, [page.id]))[0]
    return {
      recipes: [
        floorRecipe({
          documentId: at.documentId === request.documentId ? documentOf(page.id) : at.documentId,
          page,
          titleBlock: titleBlockBoxOf(sheet),
          level: request.level.trim() || levelNameOfSheet(sheet ?? null),
        }),
      ],
      skipped: [],
    }
  }
  const zones = await readFollowedDocument(
    request.documentId,
    reads.readDocument,
    reads.readRegister,
    (document) =>
      holdsZone(
        document,
        request.type === 'pour' ? { zoneId: request.zoneId } : { zoneSetId: request.zoneSetId },
      ),
  )
  if (!zones) return 'This PDF cannot be read.'
  const { document, documentId } = zones
  const zoneDocumentOf = (pageId: string) =>
    documentId === request.documentId ? documentOf(pageId) : documentId
  if (request.type === 'pour') {
    const recipe = pourRecipe({
      documentId,
      document,
      zoneId: request.zoneId,
      marginMm: request.marginMm,
      documentOf: zoneDocumentOf,
    })
    return typeof recipe === 'string' ? recipe : { recipes: [recipe], skipped: [] }
  }
  const { recipes, skipped } = pourRecipesOfZoneSet({
    documentId,
    document,
    zoneSetId: request.zoneSetId,
    marginMm: request.marginMm,
    documentOf: zoneDocumentOf,
  })
  if (!recipes.length) return skipped[0] ?? 'The zone set has no zones.'
  return { recipes, skipped }
}
