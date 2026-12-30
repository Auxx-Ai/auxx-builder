/**
 * The Inspector's Count section: for one selected count, its condition's Shape and size (read-only:
 * SC3, they belong to the condition), and for its selected points (the grip selection) their
 * **Mark** and, on a Rectangular count, their **Rotation** (SC7), Mixed where the points differ.
 * Writes go through `setCountPointValuesMutation` as one undo step.
 */
import {
  countFootprintOf,
  countPointMark,
  countPointRotation,
  formatCountFootprint,
} from '../measure/count-footprint'
import { measurementTypeOf } from '../measure/chain'
import { fallbackMeasureFormat, measurementScale } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { PdfFieldState } from './markup-fields'

/** The names of the count shapes in the Inspector. */
export const COUNT_SHAPE_LABELS = Object.freeze({
  symbol: 'Symbol',
  round: 'Round',
  rectangular: 'Rectangular',
})

export interface PdfCountPointFieldStates {
  markupId: string
  /** `Round`, `Rectangular` or `Symbol`. */
  shape: string
  /** The condition's size written in the count's format (`Ø 1′-6″`, `1′-0″ × 2′-0″`); null for Symbol. */
  size: string | null
  /** The selected points, in point order (valid indexes only). */
  indexes: number[]
  /** `Point 3`, `3 of 12 points`; null with no point selected. */
  pointsText: string | null
  /** The selected points' mark ('' for none); null with no point selected. */
  mark: PdfFieldState<string> | null
  /** The selected points' rotation in degrees [0, 360); null unless the count is Rectangular. */
  rotationDeg: PdfFieldState<number> | null
  locked: boolean
}

const DEG = 180 / Math.PI

/** The common value of `values` (`Object.is`), or Mixed. */
function common<V>(values: readonly V[]): PdfFieldState<V> {
  const first = values[0]
  return values.every((value) => Object.is(value, first))
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

/** A rotation shown in degrees, rounded to a millionth so a typed value reads back unchanged. */
const degreesOf = (radians: number): number => {
  const degrees = Math.round(radians * DEG * 1e6) / 1e6
  return degrees >= 360 ? 0 : degrees
}

/**
 * The Count section of the selected markups: only for one selected count, and only when it is a
 * sized count or some of its points are selected; null otherwise.
 */
export function countPointFieldStates(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  selectedPoints: readonly number[] = [],
): PdfCountPointFieldStates | null {
  if (markups.length !== 1 || markups[0].kind !== 'measure-count') return null
  const markup = markups[0]
  const geometry = markup.geometry
  const indexes = [...new Set(selectedPoints)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < geometry.points.length)
    .sort((a, b) => a - b)
  const type = measurementTypeOf(document, markup)
  const footprint = countFootprintOf(type)
  if (!footprint && !indexes.length) return null
  const format = measurementScale(document, markup)?.format ?? fallbackMeasureFormat(document)
  const size = footprint ? formatCountFootprint(footprint, format) : null
  const total = geometry.points.length
  return {
    markupId: markup.id,
    shape: COUNT_SHAPE_LABELS[footprint?.shape ?? 'symbol'],
    size,
    indexes,
    pointsText: !indexes.length
      ? null
      : indexes.length === 1
        ? `Point ${indexes[0] + 1} of ${total}`
        : `${indexes.length} of ${total} points`,
    mark: indexes.length ? common(indexes.map((i) => countPointMark(geometry, i))) : null,
    rotationDeg:
      indexes.length && footprint?.shape === 'rectangular'
        ? common(indexes.map((i) => degreesOf(countPointRotation(geometry, i))))
        : null,
    locked: markup.locked,
  }
}

/** Radians of a typed rotation in degrees. */
export const rotationRadOfDegrees = (degrees: number): number => degrees / DEG
