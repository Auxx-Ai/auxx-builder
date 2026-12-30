/**
 * Remembered page alignments (schema 9). Align pages picks matching points on an older and a newer
 * page and computes a similarity transform; it is saved on the newer document in
 * `records.pageAlignments`, one per pair, and used by later Compare and Overlay runs of the same
 * pair. Without one, the pages are aligned at their lower-left corners with no scale.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  isFiniteNumber,
  isPlainObject,
  isPoint2,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { isIsoDateTime } from './markup-validation'

/** The older side of an aligned pair: a page of any PDF (possibly this one). */
export interface PdfAlignedPageRef {
  documentId: string
  pageId: string
}

/**
 * A similarity transform from the older page's mm to the newer page's mm: the older point is
 * scaled about the origin, turned counter-clockwise by `rotationDeg`, then moved by
 * `translateMm`. Both pages in page mm (lower-left origin of the unrotated page, Y up).
 */
export interface PdfSimilarityTransform {
  /** Positive. */
  scale: number
  /** Counter-clockwise, degrees, in [0, 360). */
  rotationDeg: number
  translateMm: Point2
}

/** One picked point pair: the same feature on the older and the newer page. */
export interface PdfAlignmentPointPair {
  older: Point2
  newer: Point2
}

export interface PdfPageAlignment {
  id: string
  older: PdfAlignedPageRef
  /** A page of this (the newer) document. */
  newerPageId: string
  transform: PdfSimilarityTransform
  /** The picked pairs the transform was fitted to (three from the dialog; at least two). */
  points: PdfAlignmentPointPair[]
  /** Root mean square distance of the mapped older points from the newer ones, mm (≥ 0). */
  residualMm: number
  /** ISO 8601. */
  createdAt: string
}

/** The fewest point pairs that fix a similarity transform. */
export const MIN_ALIGNMENT_POINT_PAIRS = 2

/** `point` of the older page in the newer page's mm. */
export function applySimilarity(transform: PdfSimilarityTransform, point: Point2): Point2 {
  const angle = (transform.rotationDeg * Math.PI) / 180
  const cos = Math.cos(angle) * transform.scale
  const sin = Math.sin(angle) * transform.scale
  return {
    x: cos * point.x - sin * point.y + transform.translateMm.x,
    y: sin * point.x + cos * point.y + transform.translateMm.y,
  }
}

/** The remembered alignment of a pair, if any. */
export function findPageAlignment(
  alignments: readonly PdfPageAlignment[],
  older: PdfAlignedPageRef,
  newerPageId: string,
): PdfPageAlignment | undefined {
  return alignments.find(
    (item) =>
      item.newerPageId === newerPageId &&
      item.older.documentId === older.documentId &&
      item.older.pageId === older.pageId,
  )
}

const ALIGNMENT_KEYS = keysOf<PdfPageAlignment>()([
  'id',
  'older',
  'newerPageId',
  'transform',
  'points',
  'residualMm',
  'createdAt',
])
const REF_KEYS = keysOf<PdfAlignedPageRef>()(['documentId', 'pageId'])
const TRANSFORM_KEYS = keysOf<PdfSimilarityTransform>()(['scale', 'rotationDeg', 'translateMm'])
const PAIR_KEYS = keysOf<PdfAlignmentPointPair>()(['older', 'newer'])

const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

/**
 * The errors of a document's page alignments: valid entries on pages of the document, unique ids
 * and at most one per pair. Empty when valid.
 */
export function pageAlignmentListErrors(list: unknown, pageIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a page alignment list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const pairs = new Set<string>()
  list.forEach((item: unknown, index) => {
    const where = `Page alignment ${index + 1}`
    if (!isPlainObject(item)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(...unsupported(where, item, ALIGNMENT_KEYS))
    if (!isSafeId(item.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(item.id)) errors.push(`${where} repeats the id "${item.id}".`)
    else ids.add(item.id)
    if (!isSafeId(item.newerPageId) || !pageIds.has(item.newerPageId))
      errors.push(`${where} needs a page of the document.`)
    const older = item.older
    if (!isPlainObject(older) || !isSafeId(older.documentId) || !isSafeId(older.pageId))
      errors.push(`${where} needs the document and page of its older side.`)
    else {
      errors.push(...unsupported(`The older side of ${where}`, older, REF_KEYS))
      const key = JSON.stringify([older.documentId, older.pageId, item.newerPageId])
      if (pairs.has(key)) errors.push(`${where} repeats the alignment of its page pair.`)
      pairs.add(key)
    }
    errors.push(...transformErrors(item.transform, where))
    if (
      !Array.isArray(item.points) ||
      item.points.length < MIN_ALIGNMENT_POINT_PAIRS ||
      !item.points.every(
        (pair: unknown) =>
          isPlainObject(pair) &&
          !unsupportedKeys(pair, PAIR_KEYS).length &&
          isPoint2(pair.older) &&
          isPoint2(pair.newer),
      )
    )
      errors.push(`${where} needs at least two pairs of finite points.`)
    if (!isFiniteNumber(item.residualMm) || item.residualMm < 0)
      errors.push(`${where} needs a residual of zero or more.`)
    if (!isIsoDateTime(item.createdAt)) errors.push(`${where} needs its creation date.`)
  })
  return errors
}

function transformErrors(transform: unknown, where: string): string[] {
  if (!isPlainObject(transform)) return [`${where} needs its transform.`]
  const errors = unsupported(`The transform of ${where}`, transform, TRANSFORM_KEYS)
  if (!isFiniteNumber(transform.scale) || transform.scale <= 0)
    errors.push(`${where} needs a positive scale.`)
  if (
    !isFiniteNumber(transform.rotationDeg) ||
    transform.rotationDeg < 0 ||
    transform.rotationDeg >= 360
  )
    errors.push(`${where} needs a rotation from 0 up to 360 degrees.`)
  if (!isPoint2(transform.translateMm)) errors.push(`${where} needs a finite translation.`)
  return errors
}
