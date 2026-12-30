/**
 * What Copy takeoff copies (`./copy-takeoff.ts`): the takeoff markups of a page, by condition or by
 * id, and the conditions a page uses; with the copy's tolerances and its rule for a copy that is
 * already there (`isCopyAlreadyThere`), which a paste to levels shares
 * (`../clipboard/paste-views`). Light on purpose: the Copy takeoff dialog and the paste read it
 * while the copy itself (with the drawing readers) loads on demand.
 */
import type { Point2 } from '../../geometry/vec2'
import { markupExtentPoints } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { REGION_REVIEW_NAMES } from './region-review'

/** Tolerances of the copy and its review. */
export const COPY_TAKEOFF = Object.freeze({
  /** A grid fit needs this many crossings named on both pages. */
  minCrossings: 3,
  /** A grid fit whose residual is above this (points of the target) does not stand. */
  maxResidualPt: 3,
  /** A copy with every point within this of a markup of the same condition is already there, mm. */
  duplicateMm: 1,
  /** Edge samples every this many paper mm, at least `minSamples` per edge. */
  sampleStepMm: 1.5,
  minSamples: 5,
  /** A sample lands on a line within this (plus the fit's residual), paper mm. */
  landToleranceMm: 0.6,
  /** … running within this angle of the edge, degrees. */
  angleToleranceDeg: 6,
  /** Edges shorter than this are not judged, paper mm. */
  minEdgeMm: 3,
  /** An edge lands when at least this share of its samples do. */
  landedShare: 0.6,
  /** Openings are compared within the copied takeoff's extent grown by this, paper mm. */
  openingMarginMm: 10,
  /** Two openings are one when their centres are within this share of the smaller's size … */
  openingCentreShare: 0.25,
  /** … and at least this many mm; and their areas within this factor. */
  openingCentreMinMm: 3,
  openingAreaFactor: 2,
  /** A target page scale this far (share) from the copy's is listed. */
  scaleTolerance: 0.02,
})

/** The columns that tie a markup to a source entry: not copied. */
export const COPY_TAKEOFF_TIED_COLUMNS: readonly string[] = Object.freeze([
  REGION_REVIEW_NAMES.column,
  'Beam tag',
  'Model record',
])

/**
 * The markup of `existing` that `copy` repeats: same kind and condition (`typeId`, none for plain
 * markups), every point within `COPY_TAKEOFF.duplicateMm` of one of the other's and back; or null.
 * One rule for Copy takeoff and a paste to levels (PL8).
 */
export function copyAlreadyThere(
  copy: PdfMarkup,
  existing: readonly PdfMarkup[],
): PdfMarkup | null {
  const points = markupExtentPoints(copy)
  if (!points.length) return null
  const typeOf = (markup: PdfMarkup) => (markup as { typeId?: string }).typeId
  const near = (p: Point2, list: readonly Point2[]) =>
    list.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= COPY_TAKEOFF.duplicateMm)
  return (
    existing.find((other) => {
      if (other.kind !== copy.kind || typeOf(other) !== typeOf(copy)) return false
      const theirs = markupExtentPoints(other)
      return (
        theirs.length > 0 &&
        points.every((p) => near(p, theirs)) &&
        theirs.every((p) => near(p, points))
      )
    }) ?? null
  )
}

/** Whether `copy` repeats a markup of `existing` (`copyAlreadyThere`). */
export const isCopyAlreadyThere = (copy: PdfMarkup, existing: readonly PdfMarkup[]): boolean =>
  copyAlreadyThere(copy, existing) !== null

/** What to copy. */
export interface CopyTakeoffRequest {
  fromPageId: string
  toPageIds: readonly string[]
  /** Only markups of these conditions (measurement type ids); absent: every condition. */
  conditionIds?: readonly string[]
  /** Only these markups (of the source page); absent: every takeoff markup of the page. */
  ids?: readonly string[]
  /**
   * Target views (`LevelView.key`, `documentId|entryId`: Level above, Level below, Levels…): each
   * copied onto its page through the two views' grid fits, the page added to `toPageIds`. Needs the
   * project's level navigation (`readCopyTakeoff`'s `nav`).
   */
  toViewKeys?: readonly string[]
}

type TakeoffMarkup = PdfMeasurementMarkup

/** The takeoff markups of `request`'s source page it copies, in document order. */
export function copiedTakeoffMarkups(
  document: PdfDocument,
  request: Pick<CopyTakeoffRequest, 'fromPageId' | 'conditionIds' | 'ids'>,
): TakeoffMarkup[] {
  const ids = request.ids ? new Set(request.ids) : null
  const conditions = request.conditionIds ? new Set(request.conditionIds) : null
  return document.records.markups.filter(
    (markup): markup is TakeoffMarkup =>
      markup.pageId === request.fromPageId &&
      isTakeoffKind(markup.kind) &&
      'typeId' in markup &&
      (!ids || ids.has(markup.id)) &&
      (!conditions || conditions.has((markup as TakeoffMarkup).typeId)),
  )
}

/** The conditions used on a page's takeoff, with how many markups each has, in first use order. */
export function pageTakeoffConditions(
  document: PdfDocument,
  pageId: string,
): { typeId: string; name: string; kind: string; count: number }[] {
  const out = new Map<string, { typeId: string; name: string; kind: string; count: number }>()
  for (const markup of copiedTakeoffMarkups(document, { fromPageId: pageId })) {
    const found = out.get(markup.typeId)
    if (found) found.count++
    else {
      const type = document.records.measurementTypes.find((item) => item.id === markup.typeId)
      out.set(markup.typeId, {
        typeId: markup.typeId,
        name: type?.name ?? markup.subject,
        kind: markup.kind,
        count: 1,
      })
    }
  }
  return [...out.values()]
}
