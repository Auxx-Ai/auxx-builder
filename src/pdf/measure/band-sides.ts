/**
 * A Linear band's justification per segment through the edits that rebuild its path. A segment's
 * own justification is saved on the vertex it starts from, as its bulge, so every edit that makes a
 * new point list carries it with the segment: a reversed segment swaps Left and Right (its left is
 * the old right), a mirrored one too, and the measurement's own value (`overrides.justification`,
 * else its type's), which the segments without a value follow, is swapped with them. A segment's
 * edge tags and segment values are saved the same way and travel with it unchanged. Pure; nothing
 * here reads a scale.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfFieldValues } from '../model/field'
import type { PdfEdgeTags, PdfLinearSegment, PdfMeasureVertex } from '../model/measurement'
import type { PdfBandJustification } from '../model/measurement-type'
import { measurementTypeOf, swappedBandJustification } from './chain'

/**
 * `vertex` as a saved point with `justification` as its segment's own (undefined: none). Its
 * segment's edge tags stay with it: `edgeTags` when given (`null`: none), else the vertex's own; so
 * do its edge's field values: `fields` when given (`null`: none), else the vertex's own; so do its
 * segment values: `segment` when given (`null`: none), else the vertex's own.
 */
export function bandVertex(
  vertex: Point2 & {
    bulge?: number
    edgeTags?: PdfEdgeTags
    fields?: PdfFieldValues
    segment?: PdfLinearSegment
  },
  justification?: PdfBandJustification,
  edgeTags?: PdfEdgeTags | null,
  fields?: PdfFieldValues | null,
  segment?: PdfLinearSegment | null,
): PdfMeasureVertex {
  const out: PdfMeasureVertex = { x: vertex.x, y: vertex.y }
  if (vertex.bulge) out.bulge = vertex.bulge
  if (justification) out.justification = justification
  const tags = edgeTags === undefined ? vertex.edgeTags : (edgeTags ?? undefined)
  if (tags && Object.keys(tags).length) out.edgeTags = tags
  const values = fields === undefined ? vertex.fields : (fields ?? undefined)
  if (values && Object.keys(values).length) out.fields = values
  const own = segment === undefined ? vertex.segment : (segment ?? undefined)
  if (own) out.segment = own
  return out
}

/** Whether a segment of `points` has a justification of its own. */
export const hasSegmentJustifications = (points: readonly PdfMeasureVertex[]): boolean =>
  points.some((vertex) => vertex.justification !== undefined)

/** `points` without their segments' own justifications: every segment follows the measurement's. */
export const withoutSegmentJustifications = (
  points: readonly PdfMeasureVertex[],
): PdfMeasureVertex[] => points.map((vertex) => bandVertex(vertex))

/**
 * `points` with each segment's own justification swapped (Left and Right; a mirrored path, whose
 * point order stays). The last point of an open path starts no segment and keeps none.
 */
export const swappedSegmentJustifications = (
  points: readonly PdfMeasureVertex[],
): PdfMeasureVertex[] =>
  points.map((vertex, index) =>
    bandVertex(
      vertex,
      vertex.justification && index < points.length - 1
        ? swappedBandJustification(vertex.justification)
        : undefined,
      index < points.length - 1 ? undefined : null,
      index < points.length - 1 ? undefined : null,
    ),
  )

/**
 * An open path's points the other way: the segment from `p[i]` to `p[i + 1]` becomes the one from
 * `p[i + 1]` to `p[i]`, so its bulge moves to `p[i + 1]` and turns the other way, and its own
 * justification moves with it, Left and Right swapped; its edge tags move with it as they are
 * (ET6: a reversed edge keeps its tags).
 */
export function reversedBandPath(points: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const count = points.length
  return points.map((_, j) => {
    const at = points[count - 1 - j]
    const from = j < count - 1 ? points[count - 2 - j] : null
    return bandVertex(
      { x: at.x, y: at.y, bulge: from?.bulge ? -from.bulge : 0 },
      from?.justification ? swappedBandJustification(from.justification) : undefined,
      from?.edgeTags ?? null,
      from?.fields ?? null,
      from?.segment ?? null,
    )
  })
}

/** The justification `markup`'s segments follow where they save none: its own, else its type's. */
export const measurementJustification = (
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): PdfBandJustification =>
  markup.overrides.justification ?? measurementTypeOf(document, markup).justification ?? 'center'

/**
 * Swaps the measurement's own justification (Left and Right), in place: after its path was
 * reversed or mirrored the segments without a value stay on their side. The swapped value is an
 * own value only where it differs from the type's.
 */
export function swapMeasurementJustification(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): void {
  const swapped = swappedBandJustification(measurementJustification(document, markup))
  if (swapped === (measurementTypeOf(document, markup).justification ?? 'center'))
    delete markup.overrides.justification
  else markup.overrides.justification = swapped
}

/**
 * `points` with `sides`, the justification in force of each segment, saved on a vertex only where
 * it differs from `item`, the measurement's (a finished Linear saves the same way, B16).
 */
export function withSegmentJustifications(
  points: readonly PdfMeasureVertex[],
  sides: readonly (PdfBandJustification | undefined)[],
  item: PdfBandJustification,
): PdfMeasureVertex[] {
  return points.map((vertex, index) => {
    const last = index === points.length - 1
    const side = last ? undefined : sides[index]
    const none = last ? null : undefined
    return bandVertex(vertex, side && side !== item ? side : undefined, none, none)
  })
}

/**
 * One segment of a path an edit started from, with the justification in force on it and its edge
 * tags (ET5).
 */
export interface BandSourceSegment {
  start: PdfMeasureVertex
  end: Point2
  justification: PdfBandJustification
  edgeTags?: PdfEdgeTags
  /** Its edge's field values. */
  fields?: PdfFieldValues
  /** Its segment values. */
  segment?: PdfLinearSegment
}

/** The segments of `points` with their justifications in force (`item`: the measurement's). */
export const bandSourceSegments = (
  points: readonly PdfMeasureVertex[],
  item: PdfBandJustification,
): BandSourceSegment[] =>
  points.slice(0, -1).map((start, index) => ({
    start,
    end: points[index + 1],
    justification: start.justification ?? item,
    ...(start.edgeTags ? { edgeTags: start.edgeTags } : {}),
    ...(start.fields ? { fields: start.fields } : {}),
    ...(start.segment ? { segment: start.segment } : {}),
  }))

/**
 * The source segment each segment of `points` is, a path put together from whole segments of
 * `sources` in either direction (Join): the one between the same two points (the nearest, with the
 * same bend), and whether it runs the other way; null without sources.
 */
function joinedSources(
  points: readonly PdfMeasureVertex[],
  sources: readonly BandSourceSegment[],
): ({ source: BandSourceSegment; against: boolean } | null)[] {
  const gap = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y)
  return points.slice(0, -1).map((start, index) => {
    const end = points[index + 1]
    const bulge = start.bulge ?? 0
    let best: { source: BandSourceSegment; against: boolean } | null = null
    let least = Number.POSITIVE_INFINITY
    for (const source of sources) {
      const bend = source.start.bulge ?? 0
      const along = gap(start, source.start) + gap(end, source.end) + Math.abs(bulge - bend)
      const against = gap(start, source.end) + gap(end, source.start) + Math.abs(bulge + bend)
      if (along < least) {
        least = along
        best = { source, against: false }
      }
      if (against < least) {
        least = against
        best = { source, against: true }
      }
    }
    return best
  })
}

/**
 * The justification in force of each segment of `points`, a path put together from whole segments
 * of `sources` in either direction (Join): each takes that of the source segment between the same
 * two points (the nearest, with the same bend), Left and Right swapped when it runs the other way.
 */
export const joinedSegmentJustifications = (
  points: readonly PdfMeasureVertex[],
  sources: readonly BandSourceSegment[],
): (PdfBandJustification | undefined)[] =>
  joinedSources(points, sources).map((match) =>
    !match
      ? undefined
      : match.against
        ? swappedBandJustification(match.source.justification)
        : match.source.justification,
  )

/**
 * `points`, a path put together from whole segments of `sources` (Join), with each segment's edge
 * tags, field values and segment values from its source segment, whichever way it runs (ET6). By the
 * nearest source, so a Linear's end moved to touch (`LINEAR_JOIN_TOLERANCE_MM`) keeps them.
 */
export const withJoinedEdgeTags = (
  points: readonly PdfMeasureVertex[],
  sources: readonly BandSourceSegment[],
): PdfMeasureVertex[] => {
  const matches = joinedSources(points, sources)
  return points.map((vertex, index) =>
    bandVertex(
      vertex,
      vertex.justification,
      matches[index]?.source.edgeTags ?? null,
      matches[index]?.source.fields ?? null,
      matches[index]?.source.segment ?? null,
    ),
  )
}
