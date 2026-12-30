/**
 * Sized counts: what one point of a Round or Rectangular count stands for. Type-level helpers only,
 * shared by the quantities (`realQuantities`, `conditionQuantityDefs`) and the drawing, picking,
 * placement and export of later packages: the footprint of a type, its real plan area and
 * perimeter, the Quantity 2/3 choice, and a point's outline on the page at a scale.
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfMeasureCountGeometry } from '../model/measurement'
import {
  isSizedCountType,
  type PdfCountQuantity,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { formatMeasureLength } from './format'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { MEASURE_FIELD_NAMES } from '../model/field'

/** The real footprint of one point of a sized count (mm). */
export type PdfCountFootprint =
  | { shape: 'round'; diameterMm: number }
  | {
      shape: 'rectangular'
      /** Along the point's 0° (SC13). */
      widthMm: number
      /** Square to the width. */
      lengthMm: number
    }

/** What the footprint helpers read of a type. */
export type CountFootprintSource = Pick<PdfMeasurementType, 'kind'> &
  Partial<
    Pick<
      PdfMeasurementType,
      | 'countShape'
      | 'countDiameterMm'
      | 'countWidthMm'
      | 'countLengthMm'
      | 'countQuantities'
      | 'attachedFaces'
    >
  > & {
    quantities?: Pick<PdfMeasurementType['quantities'], 'heightMm'>
    /** takeoff-fields.md F5 level 5: a constant Height default reads like the saved Height. */
    fieldDefaults?: PdfMeasurementType['fieldDefaults']
  }

/**
 * A condition's Height, as saved any way: what its columns follow (A18, SC6). Its constant default
 * of the Height field (the fixed input's id) over what it still saves.
 */
export function conditionHeight(
  type: Pick<CountFootprintSource, 'quantities' | 'fieldDefaults'>,
): number | undefined {
  const own = type.fieldDefaults?.[FIXED_INPUT_IDS.heightMm]
  if (own?.kind === 'constant' && typeof own.value === 'number') return own.value
  return type.quantities?.heightMm
}

const positive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0

/** The footprint of a count type's points, or null for a Symbol count (or an incomplete size). */
export function countFootprintOf(type: CountFootprintSource): PdfCountFootprint | null {
  if (!isSizedCountType(type)) return null
  if (type.countShape === 'round')
    return positive(type.countDiameterMm)
      ? { shape: 'round', diameterMm: type.countDiameterMm }
      : null
  return positive(type.countWidthMm) && positive(type.countLengthMm)
    ? { shape: 'rectangular', widthMm: type.countWidthMm, lengthMm: type.countLengthMm }
    : null
}

/** A footprint's real plan area, mm² (SC5: π d² / 4, w × l). */
export const footprintPlanArea = (footprint: PdfCountFootprint): number =>
  footprint.shape === 'round'
    ? (Math.PI * footprint.diameterMm * footprint.diameterMm) / 4
    : footprint.widthMm * footprint.lengthMm

/** A footprint's real perimeter, mm (SC5: π d, 2 (w + l)). */
export const footprintPerimeter = (footprint: PdfCountFootprint): number =>
  footprint.shape === 'round'
    ? Math.PI * footprint.diameterMm
    : 2 * (footprint.widthMm + footprint.lengthMm)

/**
 * The length of a footprint's faces against a wall, mm: the faces taken width, length, width,
 * length (one face the width side against the wall, two a corner). 0 for a round footprint or no
 * attached faces.
 */
export function attachedFaceLength(
  footprint: PdfCountFootprint,
  faces: number | undefined,
): number {
  if (footprint.shape !== 'rectangular' || !faces) return 0
  const sides = [footprint.widthMm, footprint.lengthMm, footprint.widthMm, footprint.lengthMm]
  return sides.slice(0, Math.min(4, Math.max(0, Math.floor(faces)))).reduce((a, b) => a + b, 0)
}

/** One point's real plan area and perimeter (what `realQuantities` multiplies by the count). */
export interface CountFootprintMeasure {
  areaMm2: number
  perimeterMm: number
  /**
   * TF1 (schema 58): the length of its faces against a wall (`attachedFaceLength`), off the
   * perimeter for Contact area and giving the Wall deduction. Absent: 0.
   */
  attachedMm?: number
}

/** The per-point measure of a count type, or null for a Symbol count. */
export function countFootprintMeasure(type: CountFootprintSource): CountFootprintMeasure | null {
  const footprint = countFootprintOf(type)
  if (!footprint) return null
  const attached = attachedFaceLength(footprint, type.attachedFaces)
  return {
    areaMm2: footprintPlanArea(footprint),
    perimeterMm: footprintPerimeter(footprint),
    ...(attached > 0 ? { attachedMm: attached } : {}),
  }
}

/** A count's size measures, by their keys in `MEASURE_FIELD_IDS`. */
export const COUNT_SIZE_MEASURE_NAMES = {
  drawnShape: MEASURE_FIELD_NAMES.drawnShape,
  sectionWidth: MEASURE_FIELD_NAMES.sectionWidth,
  sectionLength: MEASURE_FIELD_NAMES.sectionLength,
  sectionDiameter: MEASURE_FIELD_NAMES.sectionDiameter,
  longSide: MEASURE_FIELD_NAMES.longSide,
  shortSide: MEASURE_FIELD_NAMES.shortSide,
  sectionArea: MEASURE_FIELD_NAMES.sectionArea,
  sectionPerimeter: MEASURE_FIELD_NAMES.sectionPerimeter,
} as const
export type CountSizeMeasureKey = keyof typeof COUNT_SIZE_MEASURE_NAMES

/**
 * One size of a count type's single point, real mm, mm² or a shape's name; null where it has none (a
 * round count's width, any size of a Symbol count). A round count's Long and Short side are its
 * diameter, so a rule on the long side reads every sized count.
 */
export function countSizeMeasure(
  key: CountSizeMeasureKey,
  type: CountFootprintSource,
): number | string | null {
  if (type.kind !== 'measure-count') return null
  if (key === 'drawnShape')
    return type.countShape === 'round'
      ? 'Round'
      : type.countShape === 'rectangular'
        ? 'Rectangular'
        : 'Symbol'
  const footprint = countFootprintOf(type)
  if (!footprint) return null
  const round = footprint.shape === 'round'
  switch (key) {
    case 'sectionArea':
      return footprintPlanArea(footprint)
    case 'sectionPerimeter':
      return footprintPerimeter(footprint)
    case 'sectionDiameter':
      return round ? footprint.diameterMm : null
    case 'sectionWidth':
      return round ? null : footprint.widthMm
    case 'sectionLength':
      return round ? null : footprint.lengthMm
    case 'longSide':
      return round ? footprint.diameterMm : Math.max(footprint.widthMm, footprint.lengthMm)
    case 'shortSide':
      return round ? footprint.diameterMm : Math.min(footprint.widthMm, footprint.lengthMm)
  }
}

/**
 * The quantities in Quantity 2 and 3 of a sized count type (SC6): its own choice, else Contact
 * area and Volume with a Height, else Footprint area and Perimeter. Null for a Symbol count.
 */
export function countSlotQuantities(
  type: CountFootprintSource,
): readonly [PdfCountQuantity, PdfCountQuantity] | null {
  if (!isSizedCountType(type)) return null
  if (type.countQuantities) return type.countQuantities
  const height = conditionHeight(type)
  return height !== undefined && height > 0
    ? ['contact-area', 'volume']
    : ['footprint-area', 'perimeter']
}

/** The names of the count quantities (dialog, Summary, Markups List). */
export const COUNT_QUANTITY_LABELS: Readonly<Record<PdfCountQuantity, string>> = Object.freeze({
  'footprint-area': 'Footprint area',
  perimeter: 'Perimeter',
  'contact-area': 'Contact area',
  volume: 'Volume',
})

/** Point `index`'s rotation (radians; 0 without saved rotations). */
export const countPointRotation = (geometry: PdfMeasureCountGeometry, index: number): number =>
  geometry.rotations?.[index] ?? 0

/** Point `index`'s mark ('' without one). */
export const countPointMark = (geometry: PdfMeasureCountGeometry, index: number): string =>
  geometry.marks?.[index] ?? ''

/** A point's outline on the page (page mm): a circle, or a rectangle's four corners (ccw). */
export type CountFootprintOutline =
  | { kind: 'circle'; center: Point2; radiusMm: number }
  | { kind: 'polygon'; points: Point2[] }

/**
 * The outline of a footprint centered on `center` (page mm) at `ratio` real mm per paper mm, turned
 * by `rotationRad` (ignored for Round). The width runs along the rotation (SC13).
 */
export function footprintOutline(
  footprint: PdfCountFootprint,
  center: Point2,
  rotationRad: number,
  ratio: number,
): CountFootprintOutline {
  if (footprint.shape === 'round')
    return { kind: 'circle', center, radiusMm: footprint.diameterMm / 2 / ratio }
  const halfW = footprint.widthMm / 2 / ratio
  const halfL = footprint.lengthMm / 2 / ratio
  const cos = Math.cos(rotationRad)
  const sin = Math.sin(rotationRad)
  const at = (u: number, v: number): Point2 => ({
    x: center.x + u * cos - v * sin,
    y: center.y + u * sin + v * cos,
  })
  return {
    kind: 'polygon',
    points: [at(-halfW, -halfL), at(halfW, -halfL), at(halfW, halfL), at(-halfW, halfL)],
  }
}

/**
 * How a found footprint matches a condition's (SC9, SC14): `same` when the diameter, or the width
 * and length, are each within `toleranceMm` (`PDF_SIZED_COUNT.matchToleranceMm`); `turned` when a
 * rectangle's width and length match the other way round (its rotation then takes a quarter turn);
 * null for another shape or size.
 */
export function footprintMatch(
  found: PdfCountFootprint,
  condition: PdfCountFootprint,
  toleranceMm: number = PDF_SIZED_COUNT.matchToleranceMm,
): 'same' | 'turned' | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= toleranceMm
  if (found.shape === 'round' || condition.shape === 'round')
    return found.shape === 'round' &&
      condition.shape === 'round' &&
      near(found.diameterMm, condition.diameterMm)
      ? 'same'
      : null
  if (near(found.widthMm, condition.widthMm) && near(found.lengthMm, condition.lengthMm))
    return 'same'
  if (near(found.widthMm, condition.lengthMm) && near(found.lengthMm, condition.widthMm))
    return 'turned'
  return null
}

/** A footprint's size written in `format` (`Ø 1′-6″`, `1′-0″ × 2′-0″`: width × length, SC13). */
export function formatCountFootprint(
  footprint: PdfCountFootprint,
  format: PdfMeasureFormat,
): string {
  const length = (mm: number) => formatMeasureLength(mm, format)
  return footprint.shape === 'round'
    ? `Ø ${length(footprint.diameterMm)}`
    : `${length(footprint.widthMm)} × ${length(footprint.lengthMm)}`
}
