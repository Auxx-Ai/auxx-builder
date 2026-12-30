/**
 * Linked items across a seam: the mutations that turn one drawn shape into one ordinary markup per
 * sheet, sharing a `seamItemId`, and that cut a reshaped item again. The geometry is
 * `takeoff/seam-cut.ts`.
 *
 * Everything here runs inside one `HistoryMutation`, so a cut is one commit: a single PDF's one
 * history, or a project's one history across its sheet files (`ProjectHistory`, one step whatever
 * sheets it touches). A refusal throws, which leaves nothing: no piece is ever saved without the
 * others. Before writing, every sheet a shape reaches is checked: it must be in the document the
 * command runs on (not another PDF of a set), and a measured piece must have a scale at its first
 * point there, and a region's piece must be a region once saved on that page's grid
 * (`seamCutRefusal`); a count needs no scale. The same check stops a tool's finish before it lets go
 * of the points (`seamDraftRefusal`) and a commit, so a finish that passes is saved.
 *
 * - A shape with one owner stays as it is, unless that owner is another page (a reshape can do
 *   this), and has no `seamItemId`: `isSeamCut` tells.
 * - A piece keeps the record of the sheet it stays on, so its id, comments and creation date stay;
 *   new sheets get a copy without comments; a sheet the shape left loses its piece.
 * - `noteSeamRecut` tells the project store which items a mutation rewrote, so it can refuse one
 *   whose other pieces lie on a sheet not loaded (`seamItemsRewritten`).
 * - With Stitch on every edit splits the unlinked takeoffs it changed, on any sheet of the plan
 *   (`seamRecutMutation`); a shape is cut once per commit, whichever step cut it first.
 */
import type { Point2 } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { measurementScale } from '../measure/scale'
import { type PdfDocument, newPdfId } from '../model/document'
import { type PdfMarkup, type PdfMeasurementMarkup, roundMarkupPoints } from '../model/markup'
import { loopErrors } from '../model/measure-validation'
import type { PdfMeasureRegionGeometry } from '../model/measurement'
import { pointInPolygon } from '../model/polygon'
import {
  type SeamCell,
  type SeamFrame,
  type SeamPiece,
  cutSeamCount,
  cutSeamLength,
  cutSeamPath,
  cutSeamRegion,
  isSeamCutKind,
  recutSeamCount,
  recutSeamLength,
  recutSeamPath,
  recutSeamRegion,
} from '../takeoff/seam-cut'
import { markupCommandTime, putMarkup } from './markups'

export const SEAM_REFUSALS = Object.freeze({
  noScale: (sheet: string) =>
    `${sheet} has no scale, so this shape cannot be measured there. Set its scale, then finish again. Nothing was saved.`,
  notHere: (sheet: string) =>
    `${sheet} is in another PDF of this set, so a shape cannot be saved across it. Nothing was saved.`,
  notRegion: (sheet: string, issue: string) =>
    `Cut at the seam, this shape is not one ${sheet} can save (${issue}). Move a point off the seam, then finish again. Nothing was saved.`,
})

const sheetOf = (cell: SeamCell) => cell.sheetNumber ?? 'A sheet of this plan'

type AnyPiece = SeamPiece<PdfMarkup['geometry']>

/** Whether `pieces` change anything: a shape that stays whole on its own page is left alone. */
export const isSeamCut = (pieces: readonly AnyPiece[], pageId: string): boolean =>
  !(pieces.length === 1 && pieces[0].whole && pieces[0].cell.pageId === pageId)

/** The active sheet's cell: what is drawn is on its page, in its frame. */
const activeCell = (frame: SeamFrame): SeamCell | null =>
  frame.cells.find((cell) => cell.key === frame.activeKey) ?? null

/** A shape on the page `toGrid` reads, by cell; null: a kind that is not cut. */
export function cutShape(
  shape: Pick<PdfMarkup, 'kind' | 'geometry'>,
  toGrid: (point: Point2) => Point2,
  frame: SeamFrame,
): AnyPiece[] | null {
  const { kind } = shape
  const geometry = shape.geometry as never
  if (kind === 'measure-area' || kind === 'measure-perimeter')
    return cutSeamRegion(geometry, toGrid, frame)
  if (kind === 'measure-polylength') return cutSeamPath(geometry, toGrid, frame)
  if (kind === 'measure-length') return cutSeamLength(geometry, toGrid, frame)
  if (kind === 'measure-count') return cutSeamCount(geometry, toGrid, frame)
  return null
}

/** What the commit's validation says of a region's piece as it will be saved, or null. */
function regionPieceIssue(kind: PdfMarkup['kind'], piece: AnyPiece): string | null {
  if (kind !== 'measure-area' && kind !== 'measure-perimeter') return null
  const { geometry } = roundMarkupPoints({ kind, geometry: piece.geometry } as PdfMarkup)
  const loops = (geometry as PdfMeasureRegionGeometry).loops
  return loopErrors({ loops }, 'Piece', true)[0]?.replace(/^Piece: /, '') ?? null
}

/** Why `pieces` cannot be saved on `document`, or null. */
export function seamCutRefusal(
  document: PdfDocument,
  kind: PdfMarkup['kind'],
  pieces: readonly AnyPiece[],
  /** Whether the document holds the records of a page (false: a scale cannot be told yet). */
  known: (pageId: string) => boolean = () => true,
): string | null {
  for (const piece of pieces) {
    const { cell, geometry } = piece
    if (!document.pages.some((page) => page.id === cell.pageId))
      return SEAM_REFUSALS.notHere(sheetOf(cell))
    const issue = regionPieceIssue(kind, piece)
    if (issue) return SEAM_REFUSALS.notRegion(sheetOf(cell), issue)
    if (kind === 'measure-count' || !known(cell.pageId)) continue
    const measured = { kind, geometry, pageId: cell.pageId } as unknown as PdfMeasurementMarkup
    if (!measurementScale(document, measured)) return SEAM_REFUSALS.noScale(sheetOf(cell))
  }
  return null
}

/** What writing needs. */
export interface SeamWriteOptions {
  now?: string
  newId?: () => string
  /** Runs in the same commit once the shape is cut (the Overlapping area subtraction). */
  afterCut?: HistoryMutation<PdfDocument>
}

/** A piece for a sheet the item was not on: a copy of `from`, no comments, its group left behind. */
function pieceRecord(from: PdfMarkup, cell: SeamCell, newId: () => string): PdfMarkup {
  const copy = structuredClone(from)
  copy.id = newId()
  copy.comments = []
  if (copy.pageId !== cell.pageId) delete copy.groupId
  copy.pageId = cell.pageId
  return copy
}

const cutAlready = new WeakMap<PdfDocument, Set<string>>()

/**
 * Marks markup `id` as cut by this candidate's mutation (a tool's finish, a re-cut, the stitched
 * commit), so a later cut in the same commit leaves it: one shape is cut once.
 */
function noteCut(candidate: PdfDocument, id: string): void {
  const known = cutAlready.get(candidate)
  if (known) known.add(id)
  else cutAlready.set(candidate, new Set([id]))
}

const wasCut = (candidate: PdfDocument, id: string) => cutAlready.get(candidate)?.has(id) ?? false

/**
 * Writes `pieces` as the item of `source`, whose records are reused sheet by sheet; the item's
 * `seamItemId`, or null when it stays one piece.
 */
function writePieces(
  candidate: PdfDocument,
  source: readonly PdfMarkup[],
  pieces: readonly AnyPiece[],
  options: SeamWriteOptions,
): string | null {
  const now = options.now ?? markupCommandTime()
  const newId = options.newId ?? newPdfId
  const free = [...source]
  const taken = pieces.map((piece) => {
    const at = free.findIndex((markup) => markup.pageId === piece.cell.pageId)
    return at >= 0 ? free.splice(at, 1)[0] : null
  })
  // A shape that left its only page entirely keeps its record, and so its id, on the new one.
  if (!taken.some(Boolean) && free.length) {
    const moved = structuredClone(free.shift()!)
    if (moved.pageId !== pieces[0].cell.pageId) delete moved.groupId
    moved.pageId = pieces[0].cell.pageId
    taken[0] = moved
    candidate.records.markups = candidate.records.markups.filter((m) => m.id !== moved.id)
  }
  const itemId =
    pieces.length > 1 ? (source.find((m) => m.seamItemId)?.seamItemId ?? newId()) : null
  const gone = new Set(free.map((markup) => markup.id))
  candidate.records.markups = candidate.records.markups.filter((m) => !gone.has(m.id))
  pieces.forEach((piece, index) => {
    const record = structuredClone(taken[index]) ?? pieceRecord(source[0], piece.cell, newId)
    record.geometry = piece.geometry as never
    if (itemId) record.seamItemId = itemId
    else delete record.seamItemId
    putMarkup(candidate, record, now)
    noteCut(candidate, record.id)
  })
  return itemId
}

const recutOf = (
  kind: PdfMarkup['kind'],
  pieces: readonly { geometry: never; toGrid(point: Point2): Point2 }[],
  frame: SeamFrame,
): AnyPiece[] | null => {
  if (kind === 'measure-area' || kind === 'measure-perimeter') return recutSeamRegion(pieces, frame)
  if (kind === 'measure-polylength') return recutSeamPath(pieces, frame)
  if (kind === 'measure-length') return recutSeamLength(pieces, frame)
  if (kind === 'measure-count') return recutSeamCount(pieces, frame)
  return null
}

/** The first point of a piece's shape, page mm. */
const firstPointOf = (markup: PdfMarkup): Point2 => {
  const geometry = markup.geometry as { loops?: Point2[][]; points?: Point2[]; a?: Point2 }
  return geometry.loops?.[0]?.[0] ?? geometry.points?.[0] ?? geometry.a ?? { x: 0, y: 0 }
}

/** The cell a piece lies in: the one on its page, of two the one around its first point. */
function cellOfPiece(frame: SeamFrame, markup: PdfMarkup): SeamCell | null {
  const cells = frame.cells.filter((cell) => cell.pageId === markup.pageId)
  if (cells.length < 2) return cells[0] ?? null
  const first = firstPointOf(markup)
  const around = cells.find(
    (cell) => pointInPolygon(cell.toGrid(first), [...cell.polygon]) !== 'outside',
  )
  return around ?? cells[0]
}

const rewritten = new WeakMap<PdfDocument, Set<string>>()

/** The linked items this candidate's mutation rewrote, by `seamItemId` (`noteSeamRecut`). */
export const seamItemsRewritten = (candidate: PdfDocument): ReadonlySet<string> =>
  rewritten.get(candidate) ?? new Set()

function noteSeamRecut(candidate: PdfDocument, itemId: string): void {
  const known = rewritten.get(candidate)
  if (known) known.add(itemId)
  else rewritten.set(candidate, new Set([itemId]))
}

const sameGeometry = (a: PdfMarkup, b: PdfMarkup) =>
  JSON.stringify(a.geometry) === JSON.stringify(b.geometry)

/**
 * The linked items whose pieces this mutation reshaped, joined and cut again by `frame`. An item
 * with a piece outside the plan is left: that piece reshapes alone, as with Stitch off.
 */
function recutItems(
  candidate: PdfDocument,
  base: PdfDocument,
  frame: SeamFrame,
  options: SeamWriteOptions,
): void {
  const before = new Map(base.records.markups.map((markup) => [markup.id, markup]))
  // An item the mutation cut again itself (the stitched commit) is not cut twice.
  const done = seamItemsRewritten(candidate)
  const reshaped = new Set<string>()
  for (const markup of candidate.records.markups) {
    if (!markup.seamItemId || done.has(markup.seamItemId)) continue
    const old = before.get(markup.id)
    if (old?.seamItemId === markup.seamItemId && !sameGeometry(old, markup))
      reshaped.add(markup.seamItemId)
  }
  for (const itemId of reshaped) recutItem(candidate, frame, itemId, options)
}

/** The pieces of linked item `itemId` joined and cut again by `frame` (see `recutItems`). */
function recutItem(
  candidate: PdfDocument,
  frame: SeamFrame,
  itemId: string,
  options: SeamWriteOptions,
): void {
  const records = candidate.records.markups.filter(
    (markup) => markup.seamItemId === itemId,
  ) as PdfMeasurementMarkup[]
  if (!records.length) return
  const located = records.map((markup) => ({ markup, cell: cellOfPiece(frame, markup) }))
  if (located.some((each) => !each.cell)) return
  const pieces = recutOf(
    records[0].kind,
    located.map(({ markup, cell }) => ({
      geometry: markup.geometry as never,
      toGrid: (cell as SeamCell).toGrid,
    })),
    frame,
  )
  if (!pieces) return
  const refusal = seamCutRefusal(candidate, records[0].kind, pieces)
  if (refusal) throw new Error(refusal)
  noteSeamRecut(candidate, itemId)
  writePieces(candidate, records, pieces, options)
}

/**
 * The linked items `itemIds` (by `seamItemId`) joined and cut again by `frame`, whatever changed:
 * an edit across sheets re-cuts the items it moved and the copies it added, which `recutItems`
 * would not see (a copy has no record in the base). Throws a `SEAM_REFUSALS` text when a piece
 * cannot be saved, so the whole edit is refused. An item left on one sheet loses its link
 * (`writePieces`).
 */
export function recutSeamItems(
  candidate: PdfDocument,
  frame: SeamFrame,
  itemIds: Iterable<string>,
  options: SeamWriteOptions = {},
): void {
  for (const itemId of new Set(itemIds)) recutItem(candidate, frame, itemId, options)
}

/**
 * The unlinked takeoffs this mutation added or reshaped, each read through the cell `cellOf` gives
 * it (null: left alone), cut by `frame`; the `seamItemId`s of the items made. A markup whose
 * geometry did not change, one with its own scale, and one already cut in this commit are left.
 */
function cutChanged(
  candidate: PdfDocument,
  base: PdfDocument,
  frame: SeamFrame,
  options: SeamWriteOptions,
  cellOf: (markup: PdfMarkup) => SeamCell | null,
): Set<string> {
  const before = new Map(base.records.markups.map((markup) => [markup.id, markup]))
  const made = new Set<string>()
  for (const markup of [...candidate.records.markups]) {
    if (markup.seamItemId || !isSeamCutKind(markup.kind) || 'ownScale' in markup) continue
    if (wasCut(candidate, markup.id)) continue
    const old = before.get(markup.id)
    if (old && sameGeometry(old, markup)) continue
    const cell = cellOf(markup)
    if (!cell) continue
    noteCut(candidate, markup.id)
    const pieces = cutShape(markup, cell.toGrid, frame)
    if (!pieces || !isSeamCut(pieces, markup.pageId)) continue
    const refusal = seamCutRefusal(candidate, markup.kind, pieces)
    if (refusal) throw new Error(refusal)
    const itemId = writePieces(candidate, [markup], pieces, options)
    if (itemId) made.add(itemId)
  }
  return made
}

/** The markups this mutation added on the active sheet, or reshaped there, cut by `frame`. */
function cutDrawn(
  candidate: PdfDocument,
  base: PdfDocument,
  frame: SeamFrame,
  options: SeamWriteOptions,
): void {
  const active = activeCell(frame)
  if (!active) return
  cutChanged(candidate, base, frame, options, (markup) =>
    markup.pageId === active.pageId ? active : null,
  )
}

/**
 * Split on edit: the unlinked takeoffs this mutation added or reshaped on any sheet of the plan,
 * cut at the seams, each read through its own page's cell (the active one on the active page). A
 * takeoff drawn with Stitch off across a match line is split at its first edit, and one moved
 * wholly onto a neighbour's cell moves to that page. Throws a `SEAM_REFUSALS` text when a piece
 * cannot be saved, so the whole edit is refused. The `seamItemId`s of the items made, for the edit
 * to select their pieces.
 */
export function cutSeamTakeoffs(
  candidate: PdfDocument,
  base: PdfDocument,
  frame: SeamFrame,
  options: SeamWriteOptions = {},
): ReadonlySet<string> {
  const active = activeCell(frame)
  return cutChanged(candidate, base, frame, options, (markup) =>
    active && markup.pageId === active.pageId ? active : cellOfPiece(frame, markup),
  )
}

/**
 * `mutate`, then what a tool drew or continued on the active sheet cut at the seams, then
 * `options.afterCut`: one commit. Null `frame`: nothing is stitched, and nothing is cut.
 */
export function seamCutMutation(
  mutate: HistoryMutation<PdfDocument>,
  frame: SeamFrame | null,
  options: SeamWriteOptions = {},
): HistoryMutation<PdfDocument> {
  if (!frame && !options.afterCut) return mutate
  return (candidate, base) => {
    mutate(candidate, base)
    if (frame) cutDrawn(candidate, base, frame, options)
    options.afterCut?.(candidate, base)
  }
}

/**
 * Every edit on a stitched tab: `mutate`, then the linked items it reshaped cut again by `frame`,
 * then the unlinked takeoffs it added or reshaped on any sheet of the plan split at the seams
 * (`cutSeamTakeoffs`): a grip, Edit sketch, the edit tools, the Inspector, an agent. What the
 * mutation cut itself (a tool's finish, the stitched commit) is not cut again.
 */
export function seamRecutMutation(
  mutate: HistoryMutation<PdfDocument>,
  frame: SeamFrame,
  options: SeamWriteOptions = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    mutate(candidate, base)
    recutItems(candidate, base, frame, options)
    cutSeamTakeoffs(candidate, base, frame, options)
  }
}

/**
 * Where an Area about to be committed on the active sheet will lie, piece by piece, or null: it stays
 * one markup where it was drawn, or it cannot be cut (`seamDraftRefusal` says so).
 */
export function seamDraftParts(
  draft: Pick<PdfMarkup, 'kind' | 'geometry' | 'pageId'>,
  frame: SeamFrame,
): { pageId: string; loops: PdfMeasureRegionGeometry['loops'] }[] | null {
  const active = activeCell(frame)
  if (!active || draft.pageId !== active.pageId || draft.kind !== 'measure-area') return null
  try {
    const pieces = cutShape(draft, active.toGrid, frame)
    if (!pieces || !isSeamCut(pieces, draft.pageId)) return null
    return pieces.map(({ cell, geometry }) => ({
      pageId: cell.pageId,
      loops: (geometry as PdfMeasureRegionGeometry).loops,
    }))
  } catch {
    return null
  }
}

/** Why a shape about to be committed on the active sheet cannot be, or null (see the host). */
export function seamDraftRefusal(
  document: PdfDocument,
  drafts: readonly Pick<PdfMarkup, 'kind' | 'geometry' | 'pageId'>[],
  frame: SeamFrame,
  known?: (pageId: string) => boolean,
): string | null {
  const active = activeCell(frame)
  if (!active) return null
  for (const draft of drafts) {
    if (draft.pageId !== active.pageId || !isSeamCutKind(draft.kind)) continue
    let pieces: AnyPiece[] | null
    try {
      pieces = cutShape(draft, active.toGrid, frame)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    if (!pieces || !isSeamCut(pieces, draft.pageId)) continue
    const refusal = seamCutRefusal(document, draft.kind, pieces, known)
    if (refusal) return refusal
  }
  return null
}
