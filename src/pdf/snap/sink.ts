/**
 * Collecting snap targets with their references: one sink per source (markups, measurements,
 * linework near the cursor), merged by the provider.
 */
import type { SnapPointTarget, SnapSegmentTarget } from '../../editor/snap/inference'
import type { Point2 } from '../../geometry/vec2'
import type { PdfSnapArc, PdfSnapGeometry } from './content'
import { arcPieces, arcQuadrants, type PdfSnapReference, type PdfSnapSource } from './reference'

export interface PdfTargetSink {
  points: SnapPointTarget[]
  segments: SnapSegmentTarget[]
  /** Reference by target key (segments, arc pieces, arc centers and quadrants). */
  references: Map<string, PdfSnapReference>
  /**
   * The snap class (`SNAP_CLASS`) by target key of the linework targets of a classified page
   * (segments, joined lines, arcs with their pieces, quadrants and centers, vertices); absent: none
   * known (`PdfSnapTargetSet.snapClass`, R8).
   */
  classes?: Map<string, number>
}

export const newSink = (): PdfTargetSink => ({ points: [], segments: [], references: new Map() })

/** A straight segment target with its reference. */
export function addStraight(
  sink: PdfTargetSink,
  key: string,
  start: Point2,
  end: Point2,
  source: PdfSnapSource,
  options: Partial<Omit<SnapSegmentTarget, 'key' | 'sourceId' | 'start' | 'end'>> = {},
): void {
  sink.segments.push({ key, sourceId: key, start, end, midpoint: true, ...options })
  sink.references.set(key, { kind: 'segment', source, id: key, start, end })
}

/**
 * An arc's targets under `key`: its pieces as curve segments (`key:k<n>`; nearest, tangent, and the
 * midpoint when the arc is one piece), its quadrants (`key:q<n>`) and, with `center`, its center
 * (`key:c`). Its ends are left to the caller (vertices).
 */
export function addArc(
  sink: PdfTargetSink,
  key: string,
  arc: PdfSnapArc,
  source: PdfSnapSource,
  options: {
    center?: boolean
    midpoint?: boolean
    /** Quadrants and the midpoint (default true; false: the nearest point only, a short arc). */
    points?: boolean
    /** Tie-break weight of every target of the arc (`SnapPointTarget.weight`); absent: none. */
    weight?: number
  } = {},
): void {
  const reference: PdfSnapReference = { kind: 'arc', source, id: key, ...arc }
  const pieces = arcPieces(arc)
  const points = options.points !== false
  const weight = options.weight ? { weight: options.weight } : {}
  pieces.forEach((piece, n) => {
    const pieceKey = `${key}:k${n}`
    sink.segments.push({
      key: pieceKey,
      sourceId: pieceKey,
      start: piece.start,
      end: piece.end,
      curve: piece.curve,
      midpoint: points && options.midpoint !== false && pieces.length === 1,
      projections: false,
      equalSpan: false,
      parallelGuide: false,
      ...weight,
    })
    sink.references.set(pieceKey, reference)
  })
  if (points)
    for (const { index, point } of arcQuadrants(arc)) {
      const quadrantKey = `${key}:q${index}`
      sink.points.push({ key: quadrantKey, point, kind: 'quadrant', ...weight })
      sink.references.set(quadrantKey, reference)
    }
  if (points && options.center !== false) addArcCenter(sink, key, arc, source, options.weight)
}

/** The center of an arc as a `center` point (`key:c`). */
export function addArcCenter(
  sink: PdfTargetSink,
  key: string,
  arc: PdfSnapArc,
  source: PdfSnapSource,
  weight?: number,
): void {
  const centerKey = `${key}:c`
  sink.points.push({
    key: centerKey,
    point: { ...arc.center },
    kind: 'center',
    ...(weight ? { weight } : {}),
  })
  sink.references.set(centerKey, { kind: 'arc', source, id: key, ...arc })
}

/** Supplied geometry (measurements) under `prefix`. */
export function addGeometry(
  sink: PdfTargetSink,
  prefix: string,
  geometry: PdfSnapGeometry,
  source: PdfSnapSource,
): void {
  for (const point of geometry.points)
    sink.points.push({
      key: `${prefix}:${point.id}`,
      point: point.point,
      kind: point.kind ?? 'endpoint',
      align: (point.kind ?? 'endpoint') === 'endpoint',
    })
  for (const segment of geometry.segments) {
    const key = `${prefix}:${segment.id}`
    if (segment.arc) {
      addArc(sink, key, segment.arc, source, { midpoint: segment.midpoint })
      continue
    }
    addStraight(sink, key, segment.start, segment.end, source, {
      midpoint: segment.midpoint !== false,
      equalSpan: 'any',
    })
  }
}
