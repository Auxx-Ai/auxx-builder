/**
 * The alignment of an older page onto a newer one (brief P5-g): a similarity transform (uniform
 * scale, rotation, translation, no mirror) from the older page's mm to the newer page's mm, fitted
 * by least squares to picked point pairs, or the default (the page boxes' lower-left corners
 * together, no scale). Compare (`P5-h`) and Overlay Pages (`P5-j`) read it through `alignmentFor`.
 *
 * The fit treats points as complex numbers: the newer point n ≈ a·o + t with a = s·e^{iθ}. Centred
 * on the means, the least-squares a is Σ conj(o′)·n′ / Σ |o′|², which is the 2D Umeyama/Procrustes
 * solution restricted to proper rotations; t follows from the means.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { normalizeDegrees } from '../../units/angle'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument, PdfPage } from '../model/document'
import {
  applySimilarity,
  findPageAlignment,
  MIN_ALIGNMENT_POINT_PAIRS,
  type PdfAlignedPageRef,
  type PdfAlignmentPointPair,
  type PdfPageAlignment,
  type PdfSimilarityTransform,
} from '../model/page-alignment'

/** No scale, no turn, no move: the page boxes aligned at their lower-left corners. */
export const DEFAULT_PAGE_ALIGNMENT: PdfSimilarityTransform = Object.freeze({
  scale: 1,
  rotationDeg: 0,
  translateMm: Object.freeze({ x: 0, y: 0 }),
}) as PdfSimilarityTransform

/** What `displayedCornersAlignment` reads of a page: its stored size and its `/Rotate` flag. */
export type PageAsStored = Pick<PdfPage, 'widthMm' | 'heightMm' | 'rotation'>

/** Where a page's shown lower-left corner lies in its stored (unrotated) page mm. */
function shownLowerLeft({ widthMm, heightMm, rotation }: PageAsStored): Point2 {
  if (rotation === 90) return { x: widthMm, y: 0 }
  if (rotation === 180) return { x: widthMm, y: heightMm }
  if (rotation === 270) return { x: 0, y: heightMm }
  return { x: 0, y: 0 }
}

/**
 * The placement of page `from` on page `to` when no alignment applies, as the two are displayed:
 * turned by the difference of their rotation flags, no scale, the shown pages' lower-left corners
 * together (revision links RL-0). Two pages stored the same way give the identity; a portrait page
 * flagged `/Rotate 90` (762 × 1066.8) on a landscape one with no flag gives 270° and (0, 762), not
 * the sideways drawing `DEFAULT_PAGE_ALIGNMENT` gives it.
 */
export function displayedCornersAlignment(
  from: PageAsStored,
  to: PageAsStored,
): PdfSimilarityTransform {
  const rotationDeg = normalizeDegrees(to.rotation - from.rotation)
  const corner = shownLowerLeft(from)
  // Quarter turns exactly: no cosine rounding in a translation meant to land on a page corner.
  const turned =
    rotationDeg === 90
      ? { x: -corner.y, y: corner.x }
      : rotationDeg === 180
        ? { x: -corner.x, y: -corner.y }
        : rotationDeg === 270
          ? { x: corner.y, y: -corner.x }
          : corner
  const target = shownLowerLeft(to)
  return {
    scale: 1,
    rotationDeg,
    translateMm: { x: target.x - turned.x, y: target.y - turned.y },
  }
}

export const ALIGNMENT_REFUSALS = Object.freeze({
  tooFew: `Pick at least ${MIN_ALIGNMENT_POINT_PAIRS} matching points on each page.`,
  notFinite: 'A picked point is not on the page.',
  together: 'The picked points lie too close together. Pick points far apart on each page.',
})

export type SimilarityFit =
  | { ok: true; transform: PdfSimilarityTransform; residualMm: number }
  | { ok: false; error: string }

const mean = (points: readonly Point2[]): Point2 => {
  let x = 0
  let y = 0
  for (const p of points) {
    x += p.x
    y += p.y
  }
  return { x: x / points.length, y: y / points.length }
}

/** Largest distance of a point from the points' mean, mm. */
const spread = (points: readonly Point2[], centre: Point2): number =>
  Math.max(...points.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y)))

/**
 * The least-squares similarity transform mapping each pair's older point onto its newer point,
 * with the root mean square residual. Refuses fewer than two pairs, points off any page
 * (non-finite) and points that lie together on either page (`PDF_COMPARE.alignMinSpreadMm`).
 */
export function fitSimilarity(pairs: readonly PdfAlignmentPointPair[]): SimilarityFit {
  if (pairs.length < MIN_ALIGNMENT_POINT_PAIRS)
    return { ok: false, error: ALIGNMENT_REFUSALS.tooFew }
  const older = pairs.map((pair) => pair.older)
  const newer = pairs.map((pair) => pair.newer)
  if (![...older, ...newer].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
    return { ok: false, error: ALIGNMENT_REFUSALS.notFinite }
  const oc = mean(older)
  const nc = mean(newer)
  const minSpread = PDF_COMPARE.alignMinSpreadMm / 2
  if (spread(older, oc) < minSpread || spread(newer, nc) < minSpread)
    return { ok: false, error: ALIGNMENT_REFUSALS.together }
  // a = Σ conj(o′)·n′ / Σ |o′|², with o′ and n′ centred.
  let re = 0
  let im = 0
  let norm = 0
  for (let i = 0; i < pairs.length; i++) {
    const ox = older[i].x - oc.x
    const oy = older[i].y - oc.y
    const nx = newer[i].x - nc.x
    const ny = newer[i].y - nc.y
    re += ox * nx + oy * ny
    im += ox * ny - oy * nx
    norm += ox * ox + oy * oy
  }
  const ar = re / norm
  const ai = im / norm
  const scale = Math.hypot(ar, ai)
  if (!(scale > 0) || !Number.isFinite(scale))
    return { ok: false, error: ALIGNMENT_REFUSALS.together }
  const transform: PdfSimilarityTransform = {
    scale,
    rotationDeg: normalizeDegrees((Math.atan2(ai, ar) * 180) / Math.PI),
    translateMm: { x: nc.x - (ar * oc.x - ai * oc.y), y: nc.y - (ai * oc.x + ar * oc.y) },
  }
  return { ok: true, transform, residualMm: alignmentResidual(transform, pairs) }
}

/** Root mean square distance of the mapped older points from the newer ones, mm (0 for none). */
export function alignmentResidual(
  transform: PdfSimilarityTransform,
  pairs: readonly PdfAlignmentPointPair[],
): number {
  if (!pairs.length) return 0
  let sum = 0
  for (const pair of pairs) {
    const mapped = applySimilarity(transform, pair.older)
    sum += (mapped.x - pair.newer.x) ** 2 + (mapped.y - pair.newer.y) ** 2
  }
  return Math.sqrt(sum / pairs.length)
}

/** The transform from the newer page's mm back to the older page's mm. */
export function invertSimilarity(transform: PdfSimilarityTransform): PdfSimilarityTransform {
  const scale = 1 / transform.scale
  const rotationDeg = normalizeDegrees(-transform.rotationDeg)
  const back = applySimilarity(
    { scale, rotationDeg, translateMm: { x: 0, y: 0 } },
    transform.translateMm,
  )
  return { scale, rotationDeg, translateMm: { x: -back.x, y: -back.y } }
}

/** `first`, then `second`: a point mapped by the result is `second(first(p))`. */
export function composeSimilarity(
  first: PdfSimilarityTransform,
  second: PdfSimilarityTransform,
): PdfSimilarityTransform {
  const turnedMove = applySimilarity({ ...second, translateMm: { x: 0, y: 0 } }, first.translateMm)
  return {
    scale: first.scale * second.scale,
    rotationDeg: normalizeDegrees(first.rotationDeg + second.rotationDeg),
    translateMm: {
      x: turnedMove.x + second.translateMm.x,
      y: turnedMove.y + second.translateMm.y,
    },
  }
}

/**
 * The transform as an affine `[a, b, c, d, e, f]` (newer = (a x + c y + e, b x + d y + f)), the
 * layout of `Affine2` and of a canvas `setTransform` or PDF `cm` in page mm.
 */
export function similarityAffine(
  transform: PdfSimilarityTransform,
): [number, number, number, number, number, number] {
  const angle = (transform.rotationDeg * Math.PI) / 180
  const cos = Math.cos(angle) * transform.scale
  const sin = Math.sin(angle) * transform.scale
  return [cos, sin, -sin, cos, transform.translateMm.x, transform.translateMm.y]
}

/** The default transform: no saved alignment. */
export const isDefaultAlignment = (transform: PdfSimilarityTransform): boolean =>
  transform.scale === 1 &&
  transform.rotationDeg === 0 &&
  transform.translateMm.x === 0 &&
  transform.translateMm.y === 0

/** What Compare and Overlay use for a pair: the remembered alignment, else the default. */
export interface PageAlignmentUse {
  transform: PdfSimilarityTransform
  /** The saved alignment, or null when the default applies. */
  alignment: PdfPageAlignment | null
}

/**
 * The alignment of `older` onto `newerPageId` of `newer`: remembered on the newer document
 * (`records.pageAlignments`), else the default (lower-left corners together, no scale).
 */
export function alignmentFor(
  newer: Pick<PdfDocument, 'records'>,
  older: PdfAlignedPageRef,
  newerPageId: string,
): PageAlignmentUse {
  const alignment = findPageAlignment(newer.records.pageAlignments, older, newerPageId) ?? null
  return { transform: alignment?.transform ?? DEFAULT_PAGE_ALIGNMENT, alignment }
}

/** The documents an alignment may be saved on, by id (null: not at hand). */
export type AlignmentDocuments = (
  documentId: string,
) => Pick<PdfDocument, 'records'> | null | undefined

/**
 * A saved alignment of `older` onto `newer`, wherever it was saved: on the newer document (as
 * `alignmentFor` reads it), else on the older one the other way round, inverted (as Paste aligned
 * reads it). Null: none saved.
 */
export function savedAlignmentBetween(
  documents: AlignmentDocuments,
  older: PdfAlignedPageRef,
  newer: PdfAlignedPageRef,
): PdfSimilarityTransform | null {
  const onNewer = documents(newer.documentId)
  const forward = onNewer && findPageAlignment(onNewer.records.pageAlignments, older, newer.pageId)
  if (forward) return forward.transform
  const onOlder = documents(older.documentId)
  const backward = onOlder && findPageAlignment(onOlder.records.pageAlignments, newer, older.pageId)
  return backward ? invertSimilarity(backward.transform) : null
}

/**
 * The alignment an issue's Compare uses for a pair: the pair's own saved alignment, else one saved
 * between the older page and the issue PDF's page the newer page was slipped from (`slippedFrom`:
 * the same drawing at the same page coordinates), else null (the default).
 */
export function issuePairAlignment(
  documents: AlignmentDocuments,
  pair: { older: PdfAlignedPageRef; newer: PdfAlignedPageRef },
  slippedFrom?: PdfAlignedPageRef | null,
): PdfSimilarityTransform | null {
  return (
    savedAlignmentBetween(documents, pair.older, pair.newer) ??
    (slippedFrom ? savedAlignmentBetween(documents, pair.older, slippedFrom) : null)
  )
}
