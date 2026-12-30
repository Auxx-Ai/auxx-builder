/**
 * The Align pages dialog's rules without React (PDF-5 plan; brief P5-g): the pair it opens on, the
 * fit of the picked points and the result's text.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type {
  PdfAlignedPageRef,
  PdfAlignmentPointPair,
  PdfSimilarityTransform,
} from '../model/page-alignment'
import { fitSimilarity, type SimilarityFit } from './alignment'

/** The two pages Align pages works on; the alignment is saved on the newer page's document. */
export interface PdfAlignPagesRequest {
  older: PdfAlignedPageRef
  newer: PdfAlignedPageRef
}

const labelKey = (label: string) => label.trim().toLowerCase()

/**
 * The pair `Document › Align pages…` opens on: the active page as the newer side; as the older,
 * the page of the same label in another open PDF (the first that has one), else the page at the
 * same position in the first other PDF, else the page before (or after) in the same PDF. With a
 * single one-page PDF both sides are the same page and the dialog asks for another.
 */
export function defaultAlignPagesRequest(
  documents: readonly PdfDocument[],
  activeId: string,
  pageId: string | null,
): PdfAlignPagesRequest | null {
  const active = documents.find((document) => document.documentId === activeId)
  if (!active?.pages.length) return null
  const index = Math.max(
    0,
    active.pages.findIndex((page) => page.id === pageId),
  )
  const newerPage = active.pages[index]
  const newer = { documentId: active.documentId, pageId: newerPage.id }
  const others = documents.filter((document) => document !== active && document.pages.length)
  for (const other of others) {
    const same = other.pages.find((page) => labelKey(page.label) === labelKey(newerPage.label))
    if (same) return { older: { documentId: other.documentId, pageId: same.id }, newer }
  }
  if (others.length) {
    const other = others[0]
    const page = other.pages[Math.min(index, other.pages.length - 1)]
    return { older: { documentId: other.documentId, pageId: page.id }, newer }
  }
  const neighbour = active.pages[index > 0 ? index - 1 : Math.min(1, active.pages.length - 1)]
  return { older: { documentId: active.documentId, pageId: neighbour.id }, newer }
}

export const samePage = (request: PdfAlignPagesRequest): boolean =>
  request.older.documentId === request.newer.documentId &&
  request.older.pageId === request.newer.pageId

/**
 * The pairs of the picks, in pick order, when both pages have all `count` points
 * (`PDF_COMPARE.alignPoints`; two for a view's fit).
 */
export function pickedPairs(
  older: readonly Point2[],
  newer: readonly Point2[],
  count: number = PDF_COMPARE.alignPoints,
): PdfAlignmentPointPair[] | null {
  if (older.length !== count || newer.length !== count) return null
  return older.map((point, i) => ({ older: point, newer: newer[i] }))
}

/** The fit of the picks, or null while points are missing. */
export function alignPicksFit(
  older: readonly Point2[],
  newer: readonly Point2[],
): SimilarityFit | null {
  const pairs = pickedPairs(older, newer)
  return pairs ? fitSimilarity(pairs) : null
}

const fixed = (value: number, digits: number) => {
  const text = value.toFixed(digits)
  return /^-0\.?0*$/.test(text) ? text.slice(1) : text
}

/** "Scale 100.00 %, rotation 0.00°, moved 10.00, 10.00 mm" (rotation in −180° to 180°). */
export function transformText(transform: PdfSimilarityTransform): string {
  const turn = transform.rotationDeg > 180 ? transform.rotationDeg - 360 : transform.rotationDeg
  return `Scale ${fixed(transform.scale * 100, 2)} %, rotation ${fixed(turn, 2)}°, moved ${fixed(
    transform.translateMm.x,
    2,
  )}, ${fixed(transform.translateMm.y, 2)} mm`
}

/** "Residual 0.12 mm". */
export const residualText = (residualMm: number): string => `Residual ${fixed(residualMm, 2)} mm`

/** The residual is large enough to suspect points picked on different features. */
export const residualIsLarge = (residualMm: number): boolean =>
  residualMm > PDF_COMPARE.alignResidualWarningMm
