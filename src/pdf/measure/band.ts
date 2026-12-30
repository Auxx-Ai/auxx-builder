/**
 * Linear bands: a Linear condition drawn as a band of a real thickness along its path. The
 * thickness is scaled to paper by the calibration under the path (`measurementScale`, the scale the
 * value uses), so a band fills the wall or beam it traces; on an uncalibrated page there is no band
 * and the path draws as its line.
 *
 * The faces are the path offset to each side, corners mitered as the builder's walls (each face
 * vertex where the two neighbouring offset segments meet, along their tangents for arcs), a miter
 * longer than `BAND_MITER_LIMIT` half-widths clipped to that length so a hairpin turn cannot shoot
 * out. Arcs (bulges) offset to concentric arcs with the same sweep, so curved paths give curved
 * bands; an arc whose inner face would pass through its center draws that face straight.
 *
 * A segment can have a justification of its own (saved on the vertex it starts from, else the
 * measurement's). Between two segments of different justification each face runs to where the two
 * offset lines meet, which at equal offsets is the miter; where they do not meet (a straight joint,
 * or further than the miter limit) the faces and the centerline step square at the point (B14), and
 * that step is not length (B15).
 *
 * The band is measured on its centerline whatever the justification: the path offset by half the
 * width toward the band, mitered and clipped as the faces (so it runs midway between them), arcs
 * concentric. A Line, or a band on an uncalibrated page, measures its path.
 *
 * Nothing here is saved: the band is derived on every draw from the path and the type. The pick
 * code has no document, so `paperBand` notes each band it finds per markup object
 * (`registeredBand`), which the renderer's draw keeps current.
 */
import { add, type Point2, scale } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfBandJustification } from '../model/measurement-type'
import { flattenVertices } from '../model/polygon'
import { bandSegmentJustifications, bandSpecOf, measurementTypeOf } from './chain'
import { measurementScale } from './scale'

/** A miter longer than this many offset distances is clipped to it. */
export const BAND_MITER_LIMIT = 4
const EPSILON = 1e-9

const left = (d: Point2): Point2 => ({ x: -d.y, y: d.x })
const rotate = (d: Point2, radians: number): Point2 => {
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return { x: d.x * c - d.y * s, y: d.x * s + d.y * c }
}

/** The distances of a band's faces from its path, paper mm: `left` along the left normal. */
export function bandFaceOffsets(
  widthMm: number,
  justification: PdfBandJustification,
): { left: number; right: number } {
  switch (justification) {
    case 'center':
      return { left: widthMm / 2, right: widthMm / 2 }
    // Left: the band's left face lies on the path, so the band lies to its right.
    case 'left':
      return { left: 0, right: widthMm }
    case 'right':
      return { left: widthMm, right: 0 }
  }
}

/** The unit tangents at the start and end of the segment `a` → `b` bent by `bulge`. */
function segmentTangents(a: Point2, b: Point2, bulge = 0): { start: Point2; end: Point2 } | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const chord = Math.hypot(dx, dy)
  if (chord <= EPSILON) return null
  const c = { x: dx / chord, y: dy / chord }
  if (!bulge) return { start: c, end: c }
  // The center lies to the left of a → b for a counterclockwise (positive) bulge: the arc leaves
  // turned clockwise by half the sweep and arrives turned counterclockwise by it.
  const half = (4 * Math.atan(bulge)) / 2
  return { start: rotate(c, -half), end: rotate(c, half) }
}

/** The radius of the arc `a` → `b` bent by `bulge` (Infinity when straight). */
function arcRadius(a: Point2, b: Point2, bulge = 0): number {
  if (!bulge) return Number.POSITIVE_INFINITY
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  return chord / (2 * Math.abs(Math.sin((4 * Math.atan(bulge)) / 2)))
}

/** A path vertex between its segments: the tangents there and the segments they come from. */
interface VertexTangents {
  /** The tangent arriving (from the nearest real segment before, `before`), or null. */
  tin: Point2 | null
  tout: Point2 | null
  before: number
  after: number
}

/** The tangents at every vertex; zero-length segments keep their neighbours' directions. */
function vertexTangents(vertices: readonly PdfMeasureVertex[]): VertexTangents[] {
  const count = vertices.length
  const tangents = vertices.slice(0, -1).map((v, i) => segmentTangents(v, vertices[i + 1], v.bulge))
  return vertices.map((_, i) => {
    let before = -1
    for (let k = i - 1; k >= 0 && before < 0; k--) if (tangents[k]) before = k
    let after = -1
    for (let k = i; k < count - 1 && after < 0; k++) if (tangents[k]) after = k
    return {
      tin: before < 0 ? null : (tangents[before] as { end: Point2 }).end,
      tout: after < 0 ? null : (tangents[after] as { start: Point2 }).start,
      before,
      after,
    }
  })
}

/** The miter at `p` of two segments offset by the same `distanceMm`, clipped at the limit. */
function miterPoint(p: Point2, tin: Point2, tout: Point2, distanceMm: number): Point2 {
  const n1 = left(tin)
  const n2 = left(tout)
  const denominator = 1 + n1.x * n2.x + n1.y * n2.y
  const sum = add(n1, n2)
  const sumLength = Math.hypot(sum.x, sum.y)
  if (denominator <= EPSILON || sumLength <= EPSILON) return add(p, scale(n2, distanceMm))
  // The miter: the bisector scaled by 1 / cos(half the turn).
  const factor = sumLength / denominator
  const clipped = Math.min(factor, BAND_MITER_LIMIT)
  return add(p, scale(sum, (distanceMm * clipped) / sumLength))
}

/**
 * Where the offset lines of two segments of different offsets meet at `p` (B14), or null when they
 * do not: parallel lines (a straight joint), or a point further than `BAND_MITER_LIMIT` offsets.
 */
function meetingPoint(
  p: Point2,
  tin: Point2,
  tout: Point2,
  distanceIn: number,
  distanceOut: number,
): Point2 | null {
  const cross = tin.x * tout.y - tin.y * tout.x
  if (Math.abs(cross) <= EPSILON) return null
  const from = scale(left(tin), distanceIn)
  const to = scale(left(tout), distanceOut)
  const along = ((to.x - from.x) * tout.y - (to.y - from.y) * tout.x) / cross
  const reach = add(from, scale(tin, along))
  const limit = BAND_MITER_LIMIT * Math.max(Math.abs(distanceIn), Math.abs(distanceOut))
  return Math.hypot(reach.x, reach.y) > limit + EPSILON ? null : add(p, reach)
}

/**
 * The vertices whose joint steps square (B14): two segments of different offsets in one of
 * `lines` (offsets per segment) whose offset lines do not meet. Every line steps there, so the
 * faces and the centerline stay one band.
 */
function steppedJoints(
  vertices: readonly PdfMeasureVertex[],
  at: readonly VertexTangents[],
  lines: readonly (readonly number[])[],
): boolean[] {
  return at.map(({ tin, tout, before, after }, i) => {
    if (!tin || !tout) return false
    return lines.some(
      (line) =>
        Math.abs(line[before] - line[after]) > EPSILON &&
        !meetingPoint(vertices[i], tin, tout, line[before], line[after]),
    )
  })
}

/** A path offset segment by segment: per path vertex the point a segment leaves from. */
interface OffsetLine {
  /** One per path vertex: where the segment after it starts, with that segment's bulge. */
  outs: PdfMeasureVertex[]
  /** Where the segment before ends when the joint steps square (B14), else null. */
  ins: (Point2 | null)[]
}

/**
 * The open chain `vertices` offset along its left normal (negative: right) by `distances`, one per
 * segment: mitered corners (clipped at `BAND_MITER_LIMIT`), two segments of different offsets
 * joined where their offset lines meet or, at a `stepped` vertex, cut square; arcs as concentric
 * arcs with the path's bulge.
 */
function offsetLine(
  vertices: readonly PdfMeasureVertex[],
  at: readonly VertexTangents[],
  stepped: readonly boolean[],
  distances: readonly number[],
): OffsetLine {
  const count = vertices.length
  const ins: (Point2 | null)[] = []
  const outs = vertices.map((vertex, i) => {
    const { tin, tout, before, after } = at[i]
    const p = { x: vertex.x, y: vertex.y }
    let arrives: Point2 | null = null
    let point: Point2
    if (!tin && !tout) point = p
    else if (!tin || !tout)
      point = add(p, scale(left((tin ?? tout) as Point2), distances[tin ? before : after]))
    else {
      const distanceIn = distances[before]
      const distanceOut = distances[after]
      if (stepped[i]) {
        // Of coincident vertices only the first holds the step.
        if (before === i - 1) arrives = add(p, scale(left(tin), distanceIn))
        point = add(p, scale(left(tout), distanceOut))
      } else if (Math.abs(distanceIn - distanceOut) <= EPSILON)
        point = miterPoint(p, tin, tout, distanceOut)
      else
        point =
          meetingPoint(p, tin, tout, distanceIn, distanceOut) ??
          add(p, scale(left(tout), distanceOut))
    }
    ins.push(arrives)
    const out: PdfMeasureVertex = point
    const bulge = vertex.bulge
    if (bulge && i < count - 1) {
      // A concentric arc keeps the sweep; one shrunk through its center draws straight.
      const radius = arcRadius(vertex, vertices[i + 1], bulge)
      if (radius - distances[i] * Math.sign(bulge) > EPSILON) out.bulge = bulge
    }
    return out
  })
  return { outs, ins }
}

/**
 * An offset line as one chain: two points at a path vertex whose joint steps square, and `steps`,
 * the indexes of the chain's segments that are such steps.
 */
function lineChain(line: OffsetLine): {
  vertices: PdfMeasureVertex[]
  steps: number[]
  starts: number[]
} {
  const vertices: PdfMeasureVertex[] = []
  const steps: number[] = []
  const starts: number[] = []
  line.outs.forEach((out, i) => {
    const arrives = line.ins[i]
    if (arrives && Math.hypot(out.x - arrives.x, out.y - arrives.y) > EPSILON) {
      steps.push(vertices.length)
      vertices.push(arrives)
    }
    starts.push(vertices.length)
    vertices.push(out)
  })
  return { vertices, steps, starts }
}

/** The path's own vertices, without the saved values of its segments' bands. */
const pathCopy = (vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] =>
  vertices.map((vertex) => {
    const copy = { ...vertex }
    delete copy.justification
    return copy
  })

/**
 * The open chain `vertices` offset by `distanceMm` along its left normal (negative: right), one
 * vertex per path vertex: mitered corners (clipped at `BAND_MITER_LIMIT`), arcs as concentric arcs
 * with the path's bulge. Zero-length segments keep their neighbours' directions.
 */
export function offsetOpenChain(
  vertices: readonly PdfMeasureVertex[],
  distanceMm: number,
): PdfMeasureVertex[] {
  if (!distanceMm) return pathCopy(vertices)
  const distances = new Array<number>(Math.max(0, vertices.length - 1)).fill(distanceMm)
  const at = vertexTangents(vertices)
  return offsetLine(
    vertices,
    at,
    at.map(() => false),
    distances,
  ).outs
}

/** The face offsets of a band, paper mm: `left` along the left normal. */
type BandOffsets = { left: number; right: number }

/**
 * The lines of a band whose segments have the face offsets `segments` (one per path segment): the
 * joints that step square, decided once for the faces and the centerline, and each line on demand.
 */
function bandLines(vertices: readonly PdfMeasureVertex[], segments: readonly BandOffsets[]) {
  const lefts = segments.map((offsets) => offsets.left)
  const rights = segments.map((offsets) => -offsets.right)
  const centers = segments.map((offsets) => (offsets.left - offsets.right) / 2)
  const at = vertexTangents(vertices)
  const stepped = steppedJoints(vertices, at, [lefts, rights, centers])
  const line = (distances: readonly number[]): OffsetLine =>
    // A line on the path is the path, as `offsetOpenChain` by nothing.
    distances.every((distance) => !distance)
      ? { outs: pathCopy(vertices), ins: vertices.map(() => null) }
      : offsetLine(vertices, at, stepped, distances)
  return { left: () => line(lefts), right: () => line(rights), center: () => line(centers) }
}

/** A band on paper: its faces and the rings that fill it. */
export interface PaperBand {
  /** Paper width, mm (> 0). */
  widthMm: number
  /**
   * The justification of every segment when they share one; for a `mixed` band the measurement's
   * own, the default of its segments (B11).
   */
  justification: PdfBandJustification
  /** The justification of each path segment (B13), one per segment. */
  justifications: PdfBandJustification[]
  /** Whether the segments differ in justification. */
  mixed: boolean
  /**
   * The face left of the path (on the path for justification `left`), as vertices with bulges. A
   * joint that steps square (B14) holds two points, so a face can be longer than the path.
   */
  leftFace: PdfMeasureVertex[]
  rightFace: PdfMeasureVertex[]
  /** Faces flattened (arcs as chords). */
  leftPoints: Point2[]
  rightPoints: Point2[]
  /** The centerline: midway between the faces, the line the band is measured on. */
  centerline: PdfMeasureVertex[]
  /**
   * The segments of `centerline` (by the index of their first vertex) that are the square step of
   * a joint (B14): drawn geometry, not length (B15).
   */
  centerlineSteps: number[]
  /** One ring per path segment (its piece of the band), filled each on its own. */
  pieces: Point2[][]
  /** The band's outline: the left face, the end, the right face back, the start (closed). */
  outline: Point2[]
}

/**
 * The band of the open chain `vertices` with faces `offsets` from it (paper mm). `segments`, one
 * justification per path segment (B13), places each segment's faces by its own justification
 * across the same width; without it every segment has `offsets`.
 */
export function bandGeometry(
  vertices: readonly PdfMeasureVertex[],
  offsets: BandOffsets,
  justification: PdfBandJustification = 'center',
  segments?: readonly PdfBandJustification[],
): PaperBand {
  const widthMm = offsets.left + offsets.right
  const count = Math.max(0, vertices.length - 1)
  const justifications = Array.from({ length: count }, (_, i) => segments?.[i] ?? justification)
  const mixed = justifications.some((value) => value !== justifications[0])
  const lines = bandLines(
    vertices,
    justifications.map((value, i) => (segments?.[i] ? bandFaceOffsets(widthMm, value) : offsets)),
  )
  const leftLine = lines.left()
  const rightLine = lines.right()
  const leftFace = lineChain(leftLine).vertices
  const rightFace = lineChain(rightLine).vertices
  const centerline = lineChain(lines.center())
  /** The piece of `line` along path segment `i`: from its start joint to its end joint. */
  const along = (line: OffsetLine, i: number) =>
    flattenVertices([line.outs[i], { ...(line.ins[i + 1] ?? line.outs[i + 1]), bulge: 0 }], false)
  const pieces: Point2[][] = []
  for (let i = 0; i < count; i++)
    pieces.push([...along(leftLine, i), ...along(rightLine, i).reverse()])
  const leftPoints = flattenVertices(leftFace, false)
  const rightPoints = flattenVertices(rightFace, false)
  return {
    widthMm,
    justification: mixed ? justification : (justifications[0] ?? justification),
    justifications,
    mixed,
    leftFace,
    rightFace,
    leftPoints,
    rightPoints,
    centerline: centerline.vertices,
    centerlineSteps: centerline.steps,
    pieces,
    outline: [...leftPoints, ...[...rightPoints].reverse()],
  }
}

const noted = new WeakMap<PdfMarkup, PaperBand | null>()
let revision = 0

/** Counts the noted bands that changed for a markup object (the pick index rebuilds on a new one). */
export const bandRevision = (): number => revision

/**
 * The band `markup` draws in `document` (paper mm), or null: not a Linear drawn as a band, no
 * thickness, or no scale under it (the line is drawn instead, A17). Notes the result for picking;
 * the same band as noted before (same width and justifications, the measurement's and each
 * segment's, of the same markup object) keeps the noted object.
 */
export function paperBand(document: PdfDocument, markup: PdfMeasurementMarkup): PaperBand | null {
  const band = computeBand(document, markup)
  const before = noted.get(markup)
  const same =
    before === band ||
    (!!before &&
      !!band &&
      Math.abs(before.widthMm - band.widthMm) < 1e-9 &&
      before.justification === band.justification &&
      before.justifications.length === band.justifications.length &&
      before.justifications.every((value, i) => value === band.justifications[i]))
  if (same) return before ?? band
  if (before !== undefined || band) revision += 1
  noted.set(markup, band)
  return band
}

function computeBand(document: PdfDocument, markup: PdfMeasurementMarkup): PaperBand | null {
  if (markup.kind !== 'measure-polylength') return null
  return scaledBand(
    markup.geometry.points,
    measurementTypeOf(document, markup),
    measurementScale(document, markup)?.ratio ?? null,
    markup.overrides,
  )
}

/** The paper width of the band `spec` draws at `ratio`, or null: no scale or no width. */
function paperWidthMm(spec: { thicknessMm: number } | null, ratio: number | null): number | null {
  if (!spec || ratio === null || !(ratio > 0)) return null
  const widthMm = spec.thicknessMm / ratio
  return widthMm > 0 && Number.isFinite(widthMm) ? widthMm : null
}

/**
 * The band of the path `points` for `type` and the measurement's `overrides` (its justification,
 * J1; a segment's own from its start vertex, B13) at `ratio` (real mm per paper mm; null: no
 * scale), or null when the type draws a line or there is no scale. Export and `measureValue` call
 * it with the type and scale of the value.
 */
export function scaledBand(
  points: readonly PdfMeasureVertex[],
  type: Parameters<typeof bandSpecOf>[0],
  ratio: number | null,
  overrides?: Parameters<typeof bandSpecOf>[1],
): PaperBand | null {
  const spec = bandSpecOf(type, overrides)
  const widthMm = paperWidthMm(spec, ratio)
  if (!spec || widthMm === null) return null
  return bandGeometry(
    points,
    bandFaceOffsets(widthMm, spec.justification),
    spec.justification,
    bandSegmentJustifications(points, spec.justification),
  )
}

/** The line a band is measured on (J2, B15): its centerline and the segments that are not length. */
export interface BandMeasuredLine {
  points: PdfMeasureVertex[]
  /** The segments of `points` (by their first vertex) that are a joint's square step (B14). */
  steps: number[]
  /**
   * The segment of `points` each segment of the path is measured on, by the path segment's index: a
   * Linear's piece leaves its other segments out there.
   */
  segmentStarts: number[]
}

/**
 * The line the band `scaledBand` would draw is measured on, or null when it draws its line: each
 * segment's centerline (the path offset by half the width toward its band) between its two
 * joints, without building the faces (measuring calls it on every value).
 */
export function scaledBandMeasuredLine(
  points: readonly PdfMeasureVertex[],
  type: Parameters<typeof bandSpecOf>[0],
  ratio: number | null,
  overrides?: Parameters<typeof bandSpecOf>[1],
): BandMeasuredLine | null {
  const spec = bandSpecOf(type, overrides)
  const widthMm = paperWidthMm(spec, ratio)
  if (!spec || widthMm === null) return null
  const segments = bandSegmentJustifications(points, spec.justification)
  const line = lineChain(
    bandLines(
      points,
      segments.map((justification) => bandFaceOffsets(widthMm, justification)),
    ).center(),
  )
  return { points: line.vertices, steps: line.steps, segmentStarts: line.starts }
}

/**
 * The centerline of the band `scaledBand` would draw, or null when it draws its line. A band of
 * mixed justifications holds two points at a joint that steps square (`scaledBandMeasuredLine`
 * names those steps).
 */
export function scaledBandCenterline(
  points: readonly PdfMeasureVertex[],
  type: Parameters<typeof bandSpecOf>[0],
  ratio: number | null,
  overrides?: Parameters<typeof bandSpecOf>[1],
): PdfMeasureVertex[] | null {
  return scaledBandMeasuredLine(points, type, ratio, overrides)?.points ?? null
}

/**
 * The line of `band` a path with `justification` lies on: the left face, the centerline or the
 * right face, as vertices (bulges kept). A band redrawn from that path with that justification is
 * the same band, so changing a placed band's justification moves its path there. That holds for a
 * band of one justification; a `mixed` band's lines hold its joints' steps.
 */
export function bandLineOf(
  band: PaperBand,
  justification: PdfBandJustification,
): PdfMeasureVertex[] {
  const line =
    justification === 'left'
      ? band.leftFace
      : justification === 'right'
        ? band.rightFace
        : band.centerline
  return line.map((vertex) => ({ ...vertex }))
}

/** The band last found for this markup object by `paperBand` (drawing notes it), else null. */
export const registeredBand = (markup: PdfMarkup): PaperBand | null => noted.get(markup) ?? null

/**
 * Why a band draws as its line (the hover tooltip, A17), or null when it draws as a band or is no
 * band: a Linear band on a page or region without a scale.
 */
export function bandFallbackReason(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): string | null {
  if (markup.kind !== 'measure-polylength') return null
  if (!bandSpecOf(measurementTypeOf(document, markup))) return null
  return measurementScale(document, markup)
    ? null
    : 'Drawn as a line: the band needs a calibrated page to scale its thickness.'
}
