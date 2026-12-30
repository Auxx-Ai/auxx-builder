/**
 * A typed value on a placed DI dimension: what the value badge shows of a dimension, and the
 * geometry a typed value gives it. A dimension keeps measuring (DE1): its value is always its
 * geometry at its scale, so a typed value moves the geometry and nothing else is saved.
 *
 * - **Which end moves (DE3):** the end drawn second (`end`, the markup's `b`); Tab flips it to the
 *   first (`start`, its `a`).
 * - **Strings (DE4):** typing a segment's value shifts every witness beyond its moving end by the
 *   change, along the string's line, so the other segments keep their lengths and the total
 *   changes.
 * - **The other kinds:** an Angle takes degrees and its second ray turns about the vertex (Tab: the
 *   first); a Radius or Diameter keeps its center and changes its size (no end to flip); an Arc
 *   length keeps its center and radius and its end slides along the circle (Tab: its start),
 *   refused beyond the full circle.
 * - **Scale (DE6):** a typed real length becomes paper mm through the scale and slope
 *   `measureValue` uses for this markup (its own scale, else the scale region's or the page's at
 *   its first point), so the label then reads exactly what was typed. Values ≤ 0 are refused, as is
 *   a locked markup (the lock's message) and a page without a scale (DE7, "Calibrate the page
 *   first"); an Angle needs no scale.
 *
 * Pure: the caller saves the returned markups with `setMarkupGeometriesMutation`, one undo step,
 * as a grip drag is saved.
 */
import { addScaled, distance, dot, type Point2, sub, unit } from '../../../../geometry/vec2'
import { LOCKED_MARKUP_MESSAGE } from '../../../commands/markups'
import { resolveMeasurementSettings } from '../../../measure/chain'
import {
  formatMeasureAngle,
  formatMeasureLength,
  measureLengthFormat,
  NOT_CALIBRATED,
} from '../../../measure/format'
import { gridRoundedFormat } from '../../../measure/coordinate-grid'
import { pageCoordinateGridMm } from '../../../measure/page-grids'
import { arcLength, quantityApplies, rayAngle, slopeFactor } from '../../../measure/quantities'
import { measurementScale } from '../../../measure/scale'
import type { PdfMeasureFormat } from '../../../model/calibration'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkup, PdfMarkupOfKind } from '../../../model/markup'
import {
  measureLengthString,
  normalizeDegrees,
  PDF_MEASURE_DIMENSION_POLICY,
  polarPoint,
} from './geometry'
import { isDimensionMeasurementMarkup, measureDimensionGripEdit } from './grips'

/** Refusals of a typed dimension value. */
export const DIMENSION_VALUE_MESSAGES = Object.freeze({
  /** DE7: Linear, Radius, Diameter and Arc length on a page without a scale. */
  notCalibrated: 'Calibrate the page first',
  positive: 'Enter a value greater than zero.',
  foldBack: 'The string would fold back on itself.',
  angle: 'Enter an angle greater than 0° and less than 180°.',
  fullCircle: 'An arc cannot be longer than its full circle.',
  locked: LOCKED_MARKUP_MESSAGE,
  /** The markup is gone or is no DI dimension. */
  unavailable: 'This dimension cannot take a value.',
})

/** The end a typed value moves (DE3): the end drawn second, or with Tab the first. */
export type DimensionMovingEnd = 'end' | 'start'

/** The other end. */
export const flippedEnd = (end: DimensionMovingEnd): DimensionMovingEnd =>
  end === 'end' ? 'start' : 'end'

/** The DI dimensions: Linear, Angle, Radius, Diameter and Arc length. */
export type DimensionMarkup = PdfMarkupOfKind<
  'measure-length' | 'measure-angle' | 'measure-radius' | 'measure-diameter' | 'measure-arc-length'
>
type LengthMarkup = PdfMarkupOfKind<'measure-length'>

/** What the value badge of a dimension shows and reads. */
export interface DimensionValue {
  /** A length (real mm) or an angle (degrees). */
  kind: 'length' | 'angle'
  /** The shown value: real mm, or degrees; 0 without a scale. */
  value: number
  /** The value as the label writes it (no kind prefix), or `Not calibrated`. */
  text: string
  /** The scale's format, or null without a scale (a length then refuses, DE7). */
  format: PdfMeasureFormat | null
  /** Real mm per paper mm, slope included (`measureValue`'s); null without a scale. */
  factor: number | null
}

const { minimumMm, samePointMm } = PDF_MEASURE_DIMENSION_POLICY

/** Whether `markup` is a DI dimension, whose value can be typed. */
export const takesDimensionValue = (markup: PdfMarkup): markup is DimensionMarkup =>
  isDimensionMeasurementMarkup(markup)

/** Whether Tab flips the moving end (a Radius and a Diameter have none: their center stays). */
export const dimensionHasEnds = (markup: DimensionMarkup): boolean =>
  markup.kind !== 'measure-radius' && markup.kind !== 'measure-diameter'

/** The DI kinds measured in degrees, with no scale (Angle). */
const isAngle = (markup: DimensionMarkup): markup is PdfMarkupOfKind<'measure-angle'> =>
  markup.kind === 'measure-angle'

/**
 * Real mm per paper mm of a dimension (DE6): the ratio of the scale `measureValue` measures it at,
 * times the slope factor where slope applies to its kind; null without a scale.
 */
export function dimensionScaleFactor(
  document: PdfDocument,
  markup: DimensionMarkup,
): number | null {
  const scale = measurementScale(document, markup)
  if (!scale) return null
  const { slopeRad } = resolveMeasurementSettings(document, markup).quantities
  return scale.ratio * (quantityApplies('slopeRad', markup.kind) ? slopeFactor(slopeRad) : 1)
}

/** The paper length a dimension measures (page mm; `paperMeasure`'s), or null for an Angle. */
function paperLength(markup: DimensionMarkup): number | null {
  switch (markup.kind) {
    case 'measure-length':
      return distance(markup.geometry.a, markup.geometry.b)
    case 'measure-radius':
      return markup.geometry.radiusMm
    case 'measure-diameter':
      return 2 * markup.geometry.radiusMm
    case 'measure-arc-length':
      return arcLength(markup.geometry.radiusMm, markup.geometry.sweepDeg)
    case 'measure-angle':
      return null
  }
}

/** What the value badge of `markup` shows: its live value at its own scale (`measureValue`'s). */
export function dimensionValue(document: PdfDocument, markup: DimensionMarkup): DimensionValue {
  const scale = measurementScale(document, markup)
  if (isAngle(markup)) {
    const { vertex, a, b } = markup.geometry
    const radians = rayAngle(vertex, a, b)
    return {
      kind: 'angle',
      value: (radians * 180) / Math.PI,
      text: formatMeasureAngle(radians, scale?.format.angleDecimals ?? 1),
      format: scale?.format ?? null,
      factor: null,
    }
  }
  const factor = dimensionScaleFactor(document, markup)
  if (!scale || factor === null)
    return { kind: 'length', value: 0, text: NOT_CALIBRATED, format: null, factor: null }
  const value = (paperLength(markup) ?? 0) * factor
  return {
    kind: 'length',
    value,
    // As the label writes it: no finer than the page's grid.
    text: formatMeasureLength(
      value,
      gridRoundedFormat(scale.format, pageCoordinateGridMm(markup.pageId), scale.ratio),
    ),
    format: scale.format,
    factor,
  }
}

/** The display units a typed bare number is read in (the scale's length format). */
export const dimensionValueUnits = (value: DimensionValue) =>
  value.kind === 'length' && value.format
    ? measureLengthFormat(value.format).displayUnits
    : undefined

/** The edited markups, or the refusal to show under the field. */
export type DimensionValueEdit = { markups: PdfMarkup[] } | { refusal: string }

/**
 * The markups a typed `value` (real mm, or degrees for an Angle, as the badge reads it) gives the
 * dimension `markupId` with `moving` the end that moves: the dimension and, on a string, every
 * segment the shift reaches. Refused: a locked or missing markup, no scale (but for an Angle), a
 * value ≤ 0, a string that would fold, an angle of 180° or more, an arc beyond its circle.
 */
export function dimensionValueEdit(
  document: PdfDocument,
  markupId: string,
  value: number,
  moving: DimensionMovingEnd,
): DimensionValueEdit {
  const markup = document.records.markups.find((m) => m.id === markupId)
  if (!markup || !takesDimensionValue(markup))
    return { refusal: DIMENSION_VALUE_MESSAGES.unavailable }
  if (markup.locked) return { refusal: DIMENSION_VALUE_MESSAGES.locked }
  if (isAngle(markup)) return angleEdit(document, markup, value, moving)
  const factor = dimensionScaleFactor(document, markup)
  if (factor === null) return { refusal: DIMENSION_VALUE_MESSAGES.notCalibrated }
  if (!(value > 0) || !Number.isFinite(value)) return { refusal: DIMENSION_VALUE_MESSAGES.positive }
  const paperMm = value / factor
  if (!(paperMm > minimumMm)) return { refusal: DIMENSION_VALUE_MESSAGES.positive }
  switch (markup.kind) {
    case 'measure-length':
      return lengthEdit(document, markup, paperMm, moving)
    case 'measure-radius':
    case 'measure-diameter': {
      // The center stays; the leader keeps its direction (the radius grip at the new size).
      const { center, angleDeg } = markup.geometry
      const radiusMm = markup.kind === 'measure-diameter' ? paperMm / 2 : paperMm
      return gripResult(
        measureDimensionGripEdit(
          document,
          markup,
          'radius',
          polarPoint(center, radiusMm, angleDeg),
        ),
      )
    }
    case 'measure-arc-length':
      return arcLengthEdit(markup, paperMm, moving)
  }
}

/** A grip edit as a value edit (null: the grip refused the geometry). */
const gripResult = (markups: PdfMarkup[] | null): DimensionValueEdit =>
  markups ? { markups } : { refusal: DIMENSION_VALUE_MESSAGES.unavailable }

/**
 * An Angle typed to `degrees`: the second ray (Tab: the first) turns about the vertex, on the side
 * it lies now, keeping its length; saved as its ray grip would save it.
 */
function angleEdit(
  document: PdfDocument,
  markup: PdfMarkupOfKind<'measure-angle'>,
  degrees: number,
  moving: DimensionMovingEnd,
): DimensionValueEdit {
  if (!(degrees > 0 && degrees < 180)) return { refusal: DIMENSION_VALUE_MESSAGES.angle }
  const { vertex, a, b } = markup.geometry
  const ta = Math.atan2(a.y - vertex.y, a.x - vertex.x)
  const tb = Math.atan2(b.y - vertex.y, b.x - vertex.x)
  // The measured sweep from the first ray to the second, the short way.
  const turn = Math.sign(Math.atan2(Math.sin(tb - ta), Math.cos(tb - ta))) || 1
  const sweep = (turn * degrees * Math.PI) / 180
  const ray = (from: number, length: number): Point2 => ({
    x: vertex.x + length * Math.cos(from),
    y: vertex.y + length * Math.sin(from),
  })
  return moving === 'end'
    ? gripResult(
        measureDimensionGripEdit(document, markup, 'ray-b', ray(ta + sweep, distance(vertex, b))),
      )
    : gripResult(
        measureDimensionGripEdit(document, markup, 'ray-a', ray(tb - sweep, distance(vertex, a))),
      )
}

/**
 * An Arc length typed to `paperMm`: center and radius stay; the end (Tab: the start) slides along
 * the circle, the sweep keeping its turning direction. Refused beyond the full circle.
 */
function arcLengthEdit(
  markup: PdfMarkupOfKind<'measure-arc-length'>,
  paperMm: number,
  moving: DimensionMovingEnd,
): DimensionValueEdit {
  const g = markup.geometry
  const degrees = ((paperMm / g.radiusMm) * 180) / Math.PI
  if (degrees > 360 + 1e-9) return { refusal: DIMENSION_VALUE_MESSAGES.fullCircle }
  const sweepDeg = (g.sweepDeg < 0 ? -1 : 1) * Math.min(360, degrees)
  const startDeg =
    moving === 'end' ? g.startDeg : normalizeDegrees(g.startDeg + g.sweepDeg - sweepDeg)
  return { markups: [{ ...markup, geometry: { ...g, startDeg, sweepDeg } }] }
}

/**
 * A Length typed to `paperMm`: its moving end, and on a string every witness beyond it, shift by
 * the change along the string's line (DE4).
 */
function lengthEdit(
  document: PdfDocument,
  markup: LengthMarkup,
  paperMm: number,
  moving: DimensionMovingEnd,
): DimensionValueEdit {
  const { a, b } = markup.geometry
  const string = measureLengthString(document, markup.id)
  const ids = string?.ids ?? [markup.id]
  const points = string?.points ?? [a, b]
  const direction = string?.direction ?? unit(sub(b, a), minimumMm)
  const index = ids.indexOf(markup.id)
  if (!direction || index < 0) return { refusal: DIMENSION_VALUE_MESSAGES.unavailable }
  // The witness that moves: the markup's `b` (or `a` with Tab), the later or the earlier of its two
  // along the string.
  const movingPoint = moving === 'end' ? b : a
  const later = distance(points[index + 1], movingPoint) <= samePointMm
  const delta = paperMm - distance(points[index], points[index + 1])
  const shifted = points.map((point, k) =>
    later
      ? k > index
        ? addScaled(point, direction, delta)
        : { ...point }
      : k <= index
        ? addScaled(point, direction, -delta)
        : { ...point },
  )
  // Every segment keeps its order along the line.
  const along = shifted.map((p) => dot(sub(p, shifted[0]), direction))
  for (let k = 0; k + 1 < along.length; k++)
    if (!(along[k + 1] - along[k] > minimumMm))
      return { refusal: DIMENSION_VALUE_MESSAGES.foldBack }
  const moved = (p: Point2): Point2 | null => {
    const k = points.findIndex((q) => distance(p, q) <= samePointMm)
    return k >= 0 ? shifted[k] : null
  }
  const out: PdfMarkup[] = []
  for (const id of ids) {
    const member = document.records.markups.find(
      (m): m is LengthMarkup => m.id === id && m.kind === 'measure-length',
    )
    if (!member) continue
    const na = moved(member.geometry.a) ?? member.geometry.a
    const nb = moved(member.geometry.b) ?? member.geometry.b
    if (
      distance(na, member.geometry.a) <= samePointMm &&
      distance(nb, member.geometry.b) <= samePointMm
    )
      continue
    if (member.locked) return { refusal: DIMENSION_VALUE_MESSAGES.locked }
    out.push({ ...member, geometry: { ...member.geometry, a: { ...na }, b: { ...nb } } })
  }
  return out.length ? { markups: out } : { refusal: DIMENSION_VALUE_MESSAGES.unavailable }
}

/**
 * The point of `markup` a typed value moves (the badge's arrow and the ghost's marker point at
 * it): a Length's `b` (Tab: its `a`), an Angle's second ray end (Tab: the first), a Radius's or
 * Diameter's leader point, an Arc length's end (Tab: its start).
 */
export function dimensionMovingPoint(markup: DimensionMarkup, moving: DimensionMovingEnd): Point2 {
  switch (markup.kind) {
    case 'measure-length':
    case 'measure-angle':
      return { ...(moving === 'end' ? markup.geometry.b : markup.geometry.a) }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      return polarPoint(center, radiusMm, angleDeg)
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg } = markup.geometry
      return polarPoint(center, radiusMm, moving === 'end' ? startDeg + sweepDeg : startDeg)
    }
  }
}
