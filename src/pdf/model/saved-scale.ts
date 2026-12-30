/**
 * Saved scales (`TPL-S`; schema 17): `records.savedScales` on the PDF document. A saved scale is a
 * ratio with its units, kept by the PDF so the Scale list offers it as a **Saved** group after
 * Recent. It calibrates nothing by itself; choosing it sets a page scale or a region's scale as any
 * other row does. A template's Scales section copies these.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { PdfMeasureFormat } from './calibration'
import { isCalibrationRatio, measureFormatErrors } from './measure-validation'
import { PDF_MEASURE } from '../../config/pdf-policy'

export interface PdfSavedScale {
  id: string
  /** Shown instead of the scale's label when present (trimmed, not blank). */
  name?: string
  /** Real mm per paper mm, within `PDF_MEASURE.ratioRange`. */
  ratio: number
  /** The units the scale shows (M3), as a calibration's. */
  format: PdfMeasureFormat
}

/** Ratios this close (relative) are one scale, as the Scale list compares them. */
const SAME_RATIO = 1e-5

/** Same ratio (within the Scale list's tolerance) and the same units: one saved scale. */
export function isSameSavedScale(
  a: Pick<PdfSavedScale, 'ratio' | 'format'>,
  b: Pick<PdfSavedScale, 'ratio' | 'format'>,
): boolean {
  return (
    Math.abs(a.ratio - b.ratio) <= SAME_RATIO * Math.max(a.ratio, b.ratio) &&
    sameFormat(a.format, b.format)
  )
}

function sameFormat(a: PdfMeasureFormat, b: PdfMeasureFormat): boolean {
  return JSON.stringify(sortedKeys(a)) === JSON.stringify(sortedKeys(b))
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => [key, sortedKeys(value[key])]),
  )
}

const SAVED_SCALE_KEYS = keysOf<PdfSavedScale>()(['id', 'name', 'ratio', 'format'])

/** The errors of a document's saved scales; empty when valid. */
export function savedScaleListErrors(list: unknown): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs its saved scale list.']
  const errors: string[] = []
  const ids = new Set<string>()
  list.forEach((scale: unknown, index) => {
    const where = `Saved scale ${index + 1}`
    if (!isPlainObject(scale)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(
      ...unsupportedKeys(scale, SAVED_SCALE_KEYS).map(
        (key) => `${where} has an unsupported field "${key}".`,
      ),
    )
    if (!isSafeId(scale.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(scale.id)) errors.push(`${where} repeats the saved scale id "${scale.id}".`)
    else ids.add(scale.id)
    if (
      scale.name !== undefined &&
      !(isNonBlankText(scale.name) && scale.name === scale.name.trim())
    )
      errors.push(`${where} needs a trimmed, non-blank name or none.`)
    if (!isCalibrationRatio(scale.ratio))
      errors.push(
        `${where} needs a scale from ${PDF_MEASURE.ratioRange[0]} to ${PDF_MEASURE.ratioRange[1]}.`,
      )
    errors.push(...measureFormatErrors(scale.format, where))
  })
  return errors
}
