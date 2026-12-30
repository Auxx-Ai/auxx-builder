/**
 * Saving and forgetting a remembered page alignment (PDF-5 plan; brief P5-g): the alignment lives
 * on the newer document (`records.pageAlignments`), one per older page and newer page. Saving
 * replaces the pair's earlier alignment (keeping its id) in one undo step.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { fitSimilarity } from '../compare/alignment'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  findPageAlignment,
  type PdfAlignedPageRef,
  type PdfAlignmentPointPair,
  type PdfPageAlignment,
} from '../model/page-alignment'
import { refuse } from './markups'

export const PAGE_ALIGNMENT_REFUSALS = Object.freeze({
  noPage: 'The newer page is no longer in this PDF.',
  samePage: 'A page cannot be aligned to itself.',
  none: 'This pair of pages has no saved alignment.',
})

export interface SavePageAlignmentInput {
  older: PdfAlignedPageRef
  /** A page of the document the command runs on (the newer side). */
  newerPageId: string
  /** The picked pairs (`PDF_COMPARE.alignPoints` from the dialog; at least two). */
  points: readonly PdfAlignmentPointPair[]
  /** ISO 8601; default now. */
  now?: string
  /** The new alignment's id when the pair has none; default a fresh id. */
  id?: string
}

/**
 * Fits the transform to `points` and saves it for the pair on the newer document, replacing an
 * earlier alignment of the pair. Refused when the points cannot fix a transform.
 */
export function savePageAlignmentMutation(
  input: SavePageAlignmentInput,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!candidate.pages.some((page) => page.id === input.newerPageId))
      refuse(PAGE_ALIGNMENT_REFUSALS.noPage)
    if (input.older.documentId === candidate.documentId && input.older.pageId === input.newerPageId)
      refuse(PAGE_ALIGNMENT_REFUSALS.samePage)
    const fit = fitSimilarity(input.points)
    if (!fit.ok) refuse(fit.error)
    const list = candidate.records.pageAlignments
    const earlier = findPageAlignment(list, input.older, input.newerPageId)
    const alignment: PdfPageAlignment = {
      id: earlier?.id ?? input.id ?? newPdfId(),
      older: { documentId: input.older.documentId, pageId: input.older.pageId },
      newerPageId: input.newerPageId,
      transform: fit.transform,
      points: input.points.map((pair) => ({
        older: { x: pair.older.x, y: pair.older.y },
        newer: { x: pair.newer.x, y: pair.newer.y },
      })),
      residualMm: fit.residualMm,
      createdAt: input.now ?? new Date().toISOString(),
    }
    candidate.records.pageAlignments = earlier
      ? list.map((item) => (item === earlier ? alignment : item))
      : [...list, alignment]
  }
}

/** Forgets the pair's alignment: Compare and Overlay use the default again. */
export function removePageAlignmentMutation(
  older: PdfAlignedPageRef,
  newerPageId: string,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const list = candidate.records.pageAlignments
    const earlier = findPageAlignment(list, older, newerPageId)
    if (!earlier) refuse(PAGE_ALIGNMENT_REFUSALS.none)
    candidate.records.pageAlignments = list.filter((item) => item !== earlier)
  }
}
