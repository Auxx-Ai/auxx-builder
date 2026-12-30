/**
 * Grips of the DI measurements (PDF-3 plan, "Editing" > Grips; decision 14 of the PDF editor: the
 * builder's grips): for a Length its string's witness ends (a witness shared by two segments
 * moves both) and the dimension line (a drag moves the line of the whole string), for Angle the
 * vertex, both rays and the arc, for Radius and Diameter the center and the radius (the leader's
 * point), for Arc length the center, the radius, both ends and the dimension arc.
 *
 * Pure: which grips a measurement has, and the markups a grip dragged to a page point gives (one
 * or several, saved by one `setMarkupGeometriesMutation`). Values follow live; nothing about them
 * is saved. A witness of a string of two or more segments slides along the string's line, so the
 * string stays one string; a single Length's ends move freely.
 *
 * Alt detaches (`detach`, Length only): the line grip moves only the selected segment, and a
 * witness grip moves only the selected segment's end, freely. The string is geometric, so that
 * segment is out of it wherever it no longer shares a witness on the one line.
 *
 * A freely moved end drops its witness value, so its witness line starts at the moved point. The
 * other end keeps its value on the new direction, as `offsetMm` does; that start stays where it was
 * only while the direction is unchanged. A witness sliding along a string's line keeps its value.
 *
 * The line grip snaps: onto a parallel dimension's line or one row (the type's Snap distance)
 * beside it, through `./align.ts` as placing does. The candidates are read once at the press
 * (`measureLineGripSnapAt`) and each move only compares numbers (`measureLineGripAlign`); the
 * segments the drag moves are left out, so a detached segment may land back on its own string's
 * line. Whether to snap (Alt) is the caller's.
 */
import {
  addScaled,
  cross,
  distance,
  dot,
  midpoint,
  perpendicular,
  type Point2,
  sub,
  unit,
} from '../../../../geometry/vec2'
import { pdfDimensionSnapDistanceMm } from '../../../model/dimension-snap-distance'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkup, PdfMarkupOfKind } from '../../../model/markup'
import {
  type DimensionAlignCandidate,
  type DimensionAlignment,
  type DimensionLineSourceQuery,
  dimensionLineCandidates,
  snapDimensionLine,
} from './align'
import {
  degreesToward,
  lengthLinePoint,
  lengthOffsetAt,
  type MeasureStringLine,
  measureLengthString,
  polarPoint,
} from './geometry'

export type MeasureGripKey =
  | `witness-${number}`
  | 'line'
  | 'vertex'
  | 'ray-a'
  | 'ray-b'
  | 'arc'
  | 'center'
  | 'radius'
  | 'start'
  | 'end'

export interface MeasureGrip {
  key: MeasureGripKey
  point: Point2
  label: string
  shape?: 'square' | 'round'
  cursor?: string
}

const MIN = 1e-3
const SAME = 1e-6

type DimensionMarkup = PdfMarkupOfKind<
  'measure-length' | 'measure-angle' | 'measure-radius' | 'measure-diameter' | 'measure-arc-length'
>

/** Whether a markup is one of the DI measurement kinds (grips from here). */
export const isDimensionMeasurementMarkup = (markup: PdfMarkup): markup is DimensionMarkup =>
  markup.kind === 'measure-length' ||
  markup.kind === 'measure-angle' ||
  markup.kind === 'measure-radius' ||
  markup.kind === 'measure-diameter' ||
  markup.kind === 'measure-arc-length'

/** The angle's arc midpoint (between the rays, at its radius). */
function angleArcMid(g: PdfMarkupOfKind<'measure-angle'>['geometry']): Point2 {
  const ua = Math.atan2(g.a.y - g.vertex.y, g.a.x - g.vertex.x)
  const ub = Math.atan2(g.b.y - g.vertex.y, g.b.x - g.vertex.x)
  let d = ub - ua
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  const t = ua + d / 2
  return { x: g.vertex.x + g.radiusMm * Math.cos(t), y: g.vertex.y + g.radiusMm * Math.sin(t) }
}

/** The grips of a DI measurement; none for a locked one or another kind. */
export function measureDimensionGrips(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): MeasureGrip[] {
  if (markup.locked || !isDimensionMeasurementMarkup(markup)) return []
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm } = markup.geometry
      const string = measureLengthString(document, markup.id)
      const points = string?.points ?? [a, b]
      return [
        ...points.map(
          (point, i): MeasureGrip => ({
            key: `witness-${i}`,
            point: { ...point },
            label: `Move witness ${i + 1}`,
          }),
        ),
        {
          key: 'line',
          point: midpoint(lengthLinePoint(a, b, offsetMm), lengthLinePoint(b, a, -offsetMm)),
          label: 'Move dimension line',
          cursor: 'move',
        },
      ]
    }
    case 'measure-angle': {
      const g = markup.geometry
      return [
        { key: 'vertex', point: { ...g.vertex }, label: 'Move vertex' },
        { key: 'ray-a', point: { ...g.a }, label: 'Move first ray' },
        { key: 'ray-b', point: { ...g.b }, label: 'Move second ray' },
        { key: 'arc', point: angleArcMid(g), label: 'Move arc', shape: 'round' },
      ]
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const g = markup.geometry
      return [
        { key: 'center', point: { ...g.center }, label: 'Move center' },
        {
          key: 'radius',
          point: polarPoint(g.center, g.radiusMm, g.angleDeg),
          label: 'Change radius',
          shape: 'round',
        },
      ]
    }
    case 'measure-arc-length': {
      const g = markup.geometry
      const midDeg = g.startDeg + g.sweepDeg / 2
      return [
        { key: 'center', point: { ...g.center }, label: 'Move center' },
        { key: 'start', point: polarPoint(g.center, g.radiusMm, g.startDeg), label: 'Move start' },
        {
          key: 'end',
          point: polarPoint(g.center, g.radiusMm, g.startDeg + g.sweepDeg),
          label: 'Move end',
        },
        {
          key: 'radius',
          point: polarPoint(g.center, g.radiusMm, midDeg),
          label: 'Change radius',
          shape: 'round',
        },
        {
          key: 'line',
          point: polarPoint(g.center, g.radiusMm + g.offsetMm, midDeg),
          label: 'Move dimension arc',
          cursor: 'move',
        },
      ]
    }
  }
}

const withGeometry = <M extends PdfMarkup>(markup: M, geometry: M['geometry']): M =>
  ({ ...markup, geometry }) as M

/** A Length with its end at `end` moved to `point`, that end's witness value gone. */
function withFreeEnd(
  markup: PdfMarkupOfKind<'measure-length'>,
  end: Point2,
  point: Point2,
): PdfMarkupOfKind<'measure-length'> | null {
  const { a, b, witnessAMm, witnessBMm, ...rest } = markup.geometry
  const atA = distance(a, end) <= SAME
  if (!atA && distance(b, end) > SAME) return null
  if (distance(atA ? b : a, point) <= MIN) return null
  return withGeometry(markup, {
    ...rest,
    a: atA ? { ...point } : { ...a },
    b: atA ? { ...b } : { ...point },
    ...(!atA && witnessAMm !== undefined ? { witnessAMm } : {}),
    ...(atA && witnessBMm !== undefined ? { witnessBMm } : {}),
  })
}

/** A Length string edited by a witness grip or the line grip. */
function editLength(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkupOfKind<'measure-length'>,
  key: MeasureGripKey,
  point: Point2,
  detach: boolean,
): PdfMarkup[] | null {
  const string = measureLengthString(document, markup.id)
  const ids = string?.ids ?? [markup.id]
  const members = ids
    .map((id) => document.records.markups.find((m) => m.id === id))
    .filter((m): m is PdfMarkupOfKind<'measure-length'> => m?.kind === 'measure-length')
  if (key === 'line') {
    return (detach ? members.filter((m) => m.id === markup.id) : members).map((m) =>
      withGeometry(m, {
        ...m.geometry,
        offsetMm: lengthOffsetAt(m.geometry.a, m.geometry.b, point),
      }),
    )
  }
  if (!key.startsWith('witness-')) return null
  const index = Number(key.slice(8))
  const points = string?.points ?? [markup.geometry.a, markup.geometry.b]
  if (!Number.isInteger(index) || index < 0 || index >= points.length) return null
  const old = points[index]
  if (!string || members.length < 2 || detach) {
    const self = members.find((m) => m.id === markup.id)
    const edited = self ? withFreeEnd(self, old, point) : null
    return edited ? [edited] : null
  }
  // A string of several segments keeps its line: the witness slides along it.
  const moved = addScaled(points[0], string.direction, dot(sub(point, points[0]), string.direction))
  const out: PdfMarkup[] = []
  for (const m of members) {
    const { a, b } = m.geometry
    const atA = distance(a, old) <= SAME,
      atB = distance(b, old) <= SAME
    if (!atA && !atB) continue
    const next = { ...m.geometry, a: atA ? moved : { ...a }, b: atB ? moved : { ...b } }
    if (distance(next.a, next.b) <= MIN) return null
    out.push(withGeometry(m, next))
  }
  // Moving a witness past a neighbour would fold the string over itself.
  const at = (p: Point2) => dot(sub(p, points[0]), string.direction)
  const before = index > 0 ? at(points[index - 1]) : Number.NEGATIVE_INFINITY
  const after = index + 1 < points.length ? at(points[index + 1]) : Number.POSITIVE_INFINITY
  const t = at(moved)
  if (!(t > before + MIN && t < after - MIN)) return null
  return out.length ? out : null
}

/** What a Length's line grip snaps to, read at the press (DLS10). */
export interface MeasureLineGripSnap {
  /** The string's line at the press: the frame of the candidates and of every move. */
  line: MeasureStringLine
  /** The page's parallel dimension lines, the string's own segments included (left out per move). */
  candidates: readonly DimensionAlignCandidate[]
  /** The row spacing, page mm: the Snap distance of the pressed segment's type. */
  rowSpacingMm: number
}

/** The line grip's snap targets for `markup` (a Length), or null for anything else. */
export function measureLineGripSnapAt(
  query: DimensionLineSourceQuery,
  markup: PdfMarkup,
): MeasureLineGripSnap | null {
  if (markup.kind !== 'measure-length') return null
  const string = measureLengthString(query.document, markup.id)
  const { a, b } = markup.geometry
  const direction = string?.direction ?? unit(sub(b, a), MIN)
  if (!direction) return null
  const line = { origin: string?.points[0] ?? a, direction }
  return {
    line,
    candidates: dimensionLineCandidates(query, line),
    rowSpacingMm: pdfDimensionSnapDistanceMm(query.document, markup.typeId),
  }
}

/**
 * The line grip's point at `point` with the line snapped: moved square to the line onto the
 * snapped offset, and how it snapped; null when nothing is within `toleranceMm`. `detach` moves only
 * `markup` (as `measureDimensionGripEdit`), so only it is left out of the candidates and spans.
 */
export function measureLineGripAlign(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  point: Point2,
  snap: MeasureLineGripSnap,
  options: { toleranceMm: number; detach?: boolean },
): { point: Point2; alignment: DimensionAlignment } | null {
  if (markup.kind !== 'measure-length') return null
  const ids = options.detach
    ? [markup.id]
    : (measureLengthString(document, markup.id)?.ids ?? [markup.id])
  const moved = new Set(ids)
  const { line } = snap
  const along = (p: Point2) => dot(sub(p, line.origin), line.direction)
  const positions: number[] = []
  for (const m of document.records.markups)
    if (m.kind === 'measure-length' && moved.has(m.id))
      positions.push(along(m.geometry.a), along(m.geometry.b))
  const offsetMm = cross(line.direction, sub(point, line.origin))
  const alignment = snapDimensionLine({
    line,
    positions,
    offsetMm,
    toleranceMm: options.toleranceMm,
    rowSpacingMm: snap.rowSpacingMm,
    candidates: snap.candidates,
    exceptIds: moved,
  })
  if (!alignment) return null
  return {
    point: addScaled(point, perpendicular(line.direction), alignment.offsetMm - offsetMm),
    alignment,
  }
}

/** The viewport notes of an Alt drag on a segment of a string (DS8). */
export const MEASURE_WITNESS_DETACH_NOTE = 'Witness disconnected in preview · release to apply'
export const MEASURE_SEGMENT_DETACH_NOTE = 'Segment disconnected in preview · release to apply'

/**
 * The note for an Alt drag of grip `key` of `markup`: a Length in a string of two or more, on the
 * line grip or a witness on its own ends. Null for anything else, which detaches nothing.
 */
export function measureDetachNote(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  key: MeasureGripKey,
): string | null {
  if (markup.kind !== 'measure-length') return null
  const string = measureLengthString(document, markup.id)
  if (!string || string.ids.length < 2) return null
  if (key === 'line') return MEASURE_SEGMENT_DETACH_NOTE
  if (!key.startsWith('witness-')) return null
  const point = string.points[Number(key.slice(8))]
  if (!point) return null
  const { a, b } = markup.geometry
  return distance(a, point) <= SAME || distance(b, point) <= SAME
    ? MEASURE_WITNESS_DETACH_NOTE
    : null
}

/**
 * The markups grip `key` of `markup` gives at `point` (page mm, snapped by the
 * caller): the edited measurement, or every segment of a Length string the grip changes. Null
 * when the grip gives no edit there. `detach` (Length only) edits only `markup`; a witness of the
 * string that is not on its ends then gives no edit.
 */
export function measureDimensionGripEdit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  key: MeasureGripKey,
  point: Point2,
  options: { detach?: boolean } = {},
): PdfMarkup[] | null {
  if (markup.locked || !isDimensionMeasurementMarkup(markup)) return null
  switch (markup.kind) {
    case 'measure-length':
      return editLength(document, markup, key, point, !!options.detach)
    case 'measure-angle': {
      const g = markup.geometry
      if (key === 'arc') {
        const radiusMm = distance(g.vertex, point)
        return radiusMm > MIN ? [withGeometry(markup, { ...g, radiusMm })] : null
      }
      const next =
        key === 'vertex'
          ? { ...g, vertex: { ...point } }
          : key === 'ray-a'
            ? { ...g, a: { ...point } }
            : key === 'ray-b'
              ? { ...g, b: { ...point } }
              : null
      if (!next) return null
      if (distance(next.vertex, next.a) <= MIN || distance(next.vertex, next.b) <= MIN) return null
      // Parallel rays measure nothing.
      if (Math.abs(cross(sub(next.a, next.vertex), sub(next.b, next.vertex))) <= MIN * MIN)
        return null
      return [withGeometry(markup, next)]
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const g = markup.geometry
      if (key === 'center') return [withGeometry(markup, { ...g, center: { ...point } })]
      if (key !== 'radius') return null
      const radiusMm = distance(g.center, point)
      if (!(radiusMm > MIN)) return null
      return [withGeometry(markup, { ...g, radiusMm, angleDeg: degreesToward(g.center, point) })]
    }
    case 'measure-arc-length': {
      const g = markup.geometry
      if (key === 'center') return [withGeometry(markup, { ...g, center: { ...point } })]
      const r = distance(g.center, point)
      if (key === 'radius') return r > MIN ? [withGeometry(markup, { ...g, radiusMm: r })] : null
      if (key === 'line') return [withGeometry(markup, { ...g, offsetMm: r - g.radiusMm })]
      if (key !== 'start' && key !== 'end') return null
      if (!(r > MIN)) return null
      const at = degreesToward(g.center, point)
      const end = g.startDeg + g.sweepDeg
      // The other end stays; the sweep keeps its turning direction.
      const turn = (from: number, to: number) => {
        const d = (((to - from) % 360) + 360) % 360
        return g.sweepDeg >= 0 ? d : d - 360
      }
      const startDeg = key === 'start' ? at : g.startDeg
      const sweepDeg = key === 'start' ? turn(at, end) : turn(g.startDeg, at)
      if (Math.abs(sweepDeg) <= 1e-6) return null
      return [withGeometry(markup, { ...g, startDeg, sweepDeg })]
    }
  }
}
