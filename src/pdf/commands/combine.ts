/**
 * Combine shapes, the command: Merge, Subtract or Intersect of the selected closed markups as one
 * `HistoryMutation`, one undo step, over the pure core (`edit/combine.ts`).
 *
 * - **Guards (CB11):** one page; every selected markup a combine candidate (closed kinds, zones of
 *   one zone set only, CB2 and CB6); a locked markup refuses the whole operation; at least two.
 *   Geometry refusals (no overlap, a cut covering the keeper, nothing in common, a polygon with a
 *   hole) come from the core, as sentences (`COMBINE_MESSAGES`).
 * - **The keeper (CB4, CB5):** `combineKeeper` (first selected measurement, else first selected;
 *   `keeperId` overrides). It keeps its id, condition or type, overrides, categories, inputs,
 *   layer, status, subject, custom values and estimator link (it keeps its id), and its place in
 *   the draw order (A4); the others' comments are appended to its own, as Join does. An imported
 *   keeper loses its imported link.
 * - **The others** are removed (Subtract's cutters too, A1). A plain shape result in several parts
 *   (CB7) writes each other part as a copy of the keeper, placed right after it in the draw order.
 * - **`onResult`** hears `{ kept, created, removed }` for the status bar and the agent tool.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  COMBINE_MESSAGES,
  combineCandidates,
  combineKeeper,
  combinePieces,
  combineRegions,
  type PdfCombineOperation,
} from '../edit/combine'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  addMarkupCopiesMutation,
  deleteMarkupsMutation,
  type MarkupCommandOptions,
  refuse,
  replaceMarkupsMutation,
} from './markups'

export { COMBINE_MESSAGES }

export interface PdfCombineRequest {
  operation: PdfCombineOperation
  /** The selected markups, in selection order. */
  ids: readonly string[]
  /** Another keeper than the default (CB4). */
  keeperId?: string
  /** Merge only (A6): gaps up to this closed, page mm. */
  closeGapsMm?: number
}

/** What a combine did (CB5). */
export interface PdfCombineResult {
  /** The keeper's id: the combined markup (a plain shape's largest part). */
  kept: string
  /** Copies of the keeper for a plain shape's other parts (CB7). */
  created: string[]
  removed: string[]
}

export interface PdfCombineOptions extends MarkupCommandOptions {
  onResult?: (result: PdfCombineResult) => void
}

/** The markups `ids` names, in that order (unknown ids left out). */
function selected(document: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? [])
}

/** Why the selection's guards refuse a combine (CB11), or null; no geometry is computed. */
function guardReason(markups: readonly PdfMarkup[]): string | null {
  if (!markups.length) return COMBINE_MESSAGES.nothing
  if (new Set(markups.map((markup) => markup.pageId)).size > 1) return COMBINE_MESSAGES.onePage
  const { refused } = combineCandidates(markups)
  if (refused.length) return refused[0].reason
  if (markups.length < 2) return COMBINE_MESSAGES.two
  return null
}

/**
 * Why `operation` cannot run on the markups `ids` (the selection, in order), or null: the cheap
 * guards for the menus' disabled reason. A combine the guards allow may still be refused by its
 * geometry when it runs.
 */
export function combineReason(
  document: PdfDocument,
  ids: readonly string[],
  _operation: PdfCombineOperation,
): string | null {
  return guardReason(selected(document, ids))
}

/**
 * The combine of `request` as one undo step (see the module notes). Refuses with a sentence of
 * `COMBINE_MESSAGES` when a guard or the geometry does.
 */
export function combineMarkupsMutation(
  request: PdfCombineRequest,
  options: PdfCombineOptions = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const markups = selected(candidate, request.ids)
    if (markups.length !== new Set(request.ids).size) refuse(COMBINE_MESSAGES.missing)
    const reason = guardReason(markups)
    if (reason) refuse(reason)
    const { candidates } = combineCandidates(markups)
    const keeper = combineKeeper(candidates, request.keeperId)!
    const others = candidates.filter((markup) => markup.id !== keeper.id)
    const regions = combineRegions({
      operation: request.operation,
      keeper,
      others,
      closeGapsMm: request.operation === 'merge' ? request.closeGapsMm : 0,
    })
    if (!regions.ok) refuse(regions.message)
    const pieces = combinePieces(regions, keeper, candidate, options)
    if (!pieces.ok) refuse(pieces.message)
    const kept: PdfMarkup = {
      ...pieces.kept,
      comments: [...keeper.comments, ...others.flatMap((markup) => markup.comments)],
    }
    const removed = others.map((markup) => markup.id)
    replaceMarkupsMutation([kept], options)(candidate, base)
    deleteMarkupsMutation(removed)(candidate, base)
    if (pieces.copies.length) {
      addMarkupCopiesMutation(
        pieces.copies.map(() => keeper),
        pieces.copies,
        options,
      )(candidate, base)
      // The copies follow the keeper in the draw order (A4), not on top of everything.
      const created = new Set(pieces.copies.map((copy) => copy.id))
      const list = candidate.records.markups
      const moved = list.filter((markup) => created.has(markup.id))
      const rest = list.filter((markup) => !created.has(markup.id))
      const at = rest.findIndex((markup) => markup.id === keeper.id) + 1
      rest.splice(at, 0, ...moved)
      candidate.records.markups = rest
    }
    options.onResult?.({
      kept: keeper.id,
      created: pieces.copies.map((copy) => copy.id),
      removed,
    })
  }
}
