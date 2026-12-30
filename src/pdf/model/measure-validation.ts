/**
 * Atomic validation of the PDF-3 records (plan "Saved data: pdfSchemaVersion 3"): calibrations,
 * measurement types, the Markups List setup, and the fields and geometry of measurement markups.
 * Every error is listed; a document with any error is refused as a whole, never repaired.
 */
import { PDF_MEASURE } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { zoneColumnSetIdOf } from './zone'
import { GUIDE_ENTRY_ID } from '../../guides/model'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isPoint2,
  isPositiveNumber,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import type { LengthFormatOverrides } from '../../units/display'
import {
  DECIMAL_PLACES_MAX,
  FRACTION_FORMATS,
  IMPERIAL_NOTATIONS,
  LENGTH_UNITS,
} from '../../units/length'
import {
  PDF_AREA_UNITS,
  PDF_QUANTITY_FORMAT_FIELDS,
  PDF_SLOPE_FORMATS,
  PDF_VOLUME_UNITS,
  type PdfCalibration,
  type PdfMeasureFormat,
  type PdfOwnScale,
} from './calibration'
import { autoSetupMarkErrors } from './auto-setup-mark'
import { PDF_LABEL_LEADERS } from './label-text'
import {
  isPdfEndSizeMm,
  PDF_END_SIZE_LIMITS_MM,
  PDF_FONT_FAMILIES,
  PDF_MARKUP_KINDS,
} from './markup'
import { isMarkupColor, styleErrors } from './markup-validation'
import { sameEdgeFields } from './edge-tags'
import type { PdfFieldValues } from './field'
import { isImportedExtra } from './imported'
import {
  customColumnIdOf,
  fieldSourceColumnIdOf,
  PDF_CUSTOM_COLUMN_KINDS,
  PDF_CUSTOM_NUMBER_SPLITS,
  PDF_MARKUPS_LIST_COLUMNS,
  PDF_MARKUPS_LIST_GROUPINGS,
  PDF_MARKUPS_LIST_SORT_DIRECTIONS,
  type PdfCustomColumn,
  type PdfCustomColumnKind,
  type PdfMarkupsListFilter,
  type PdfMarkupsListSetup,
} from './markups-list'
import {
  PDF_COUNT_SYMBOLS,
  PDF_DIMENSION_MEASUREMENT_KINDS,
  PDF_MEASURE_END_MARKS,
  PDF_MEASUREMENT_KINDS,
  type PdfCountItemGroup,
  type PdfMeasurementKind,
  type PdfLinearSegment,
  type PdfMeasureVertex,
} from './measurement'
import {
  defaultMeasurementStyle,
  BAND_KINDS,
  isSizedCountType,
  LENGTH_FORMAT_KINDS,
  QUANTITY_FORMAT_KINDS,
  MEASUREMENT_QUANTITY_KINDS,
  MEASURE_TO_KINDS,
  PDF_BAND_JUSTIFICATIONS,
  PDF_ATTACHED_FACES,
  PDF_COUNT_QUANTITIES,
  PDF_COUNT_SHAPES,
  PDF_LINEAR_DRAW_AS,
  PDF_DRAW_FROM_KEYS,
  PDF_MEASURE_TO,
  PDF_PERIMETER_FROM,
  type PdfMeasurementOverrides,
  type PdfMeasurementQuantities,
  type PdfMeasurementType,
} from './measurement-type'
import {
  PDF_FAMILY_FIELDS,
  PDF_SCHEDULE_TARGETS,
  PDF_TAKEOFF_QUANTITY_NUMBERS,
  type PdfClassRecord,
  type PdfConditionFamily,
  savesConditionPlace,
} from './takeoff'
import { isSimplePolygon, POLYGON_EPSILON_MM, polygonsOverlap } from './polygon'
import { isFieldValueRecord, OLD_MODEL_KEYS, oldModelErrors } from './field-validation'
import { regionIssues } from './region'

/** The message the calibration commands refuse an overlapping region with (plan M4). */
export const SCALE_REGIONS_OVERLAP_MESSAGE = 'Scale regions cannot overlap.'

const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

const isDimensionKind = (kind: PdfMeasurementKind): boolean =>
  (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)

// --- Length format: a narrow copy of `src/model/length-format.ts`, which src/pdf may not import.

const LENGTH_FORMAT_KEYS = keysOf<LengthFormatOverrides>()([
  'units',
  'imperialDenominator',
  'metricIncrementMm',
  'decimalPlaces',
  'fractionFormat',
  'imperialNotation',
])
const isDecimalPlaces = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) <= DECIMAL_PLACES_MAX
const LENGTH_FORMAT_USABLE: Record<keyof LengthFormatOverrides, (value: unknown) => boolean> = {
  units: (value) => isOneOf(LENGTH_UNITS, value),
  imperialDenominator: (value) =>
    Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 1024,
  metricIncrementMm: (value) => isFiniteNumber(value) && value > 0,
  decimalPlaces: isDecimalPlaces,
  fractionFormat: (value) => isOneOf(FRACTION_FORMATS, value),
  imperialNotation: (value) => isOneOf(IMPERIAL_NOTATIONS, value),
}

/** The errors of a length format's fields (each optional); empty when valid. */
function lengthFormatErrors(length: Record<string, unknown>, where: string): string[] {
  const errors = unsupported(`The length format of ${where}`, length, LENGTH_FORMAT_KEYS)
  for (const key of LENGTH_FORMAT_KEYS)
    if (length[key] !== undefined && !LENGTH_FORMAT_USABLE[key](length[key]))
      errors.push(`${where} has an invalid length format field "${key}".`)
  return errors
}

const FORMAT_KEYS = keysOf<PdfMeasureFormat>()([
  'length',
  'areaUnit',
  'areaDecimals',
  'volumeUnit',
  'volumeDecimals',
  'angleDecimals',
  'slopeFormat',
])

/** The errors of a type's area and volume format; empty when valid. */
function quantityFormatErrors(format: unknown, where: string): string[] {
  if (!isPlainObject(format) || !Object.keys(format).length)
    return [`${where} needs an area and volume format with at least one field, or none.`]
  const errors = unsupported(`The area and volume format of ${where}`, format, [
    ...PDF_QUANTITY_FORMAT_FIELDS,
  ])
  if (format.areaUnit !== undefined && !isOneOf(PDF_AREA_UNITS, format.areaUnit))
    errors.push(`${where} needs a known area unit.`)
  if (format.volumeUnit !== undefined && !isOneOf(PDF_VOLUME_UNITS, format.volumeUnit))
    errors.push(`${where} needs a known volume unit.`)
  for (const key of ['areaDecimals', 'volumeDecimals'] as const)
    if (format[key] !== undefined && !isDecimalPlaces(format[key]))
      errors.push(`${where} needs ${key} from 0 to ${DECIMAL_PLACES_MAX}.`)
  return errors
}

/** The errors of a scale's format; empty when valid. */
export function measureFormatErrors(format: unknown, where: string): string[] {
  if (!isPlainObject(format)) return [`${where} needs its units.`]
  const errors = unsupported(`The units of ${where}`, format, FORMAT_KEYS)
  if (!isPlainObject(format.length)) errors.push(`${where} needs its length format.`)
  else errors.push(...lengthFormatErrors(format.length, where))
  if (!isOneOf(PDF_AREA_UNITS, format.areaUnit)) errors.push(`${where} needs an area unit.`)
  if (!isOneOf(PDF_VOLUME_UNITS, format.volumeUnit)) errors.push(`${where} needs a volume unit.`)
  for (const key of ['areaDecimals', 'volumeDecimals', 'angleDecimals'] as const)
    if (!isDecimalPlaces(format[key]))
      errors.push(`${where} needs ${key} from 0 to ${DECIMAL_PLACES_MAX}.`)
  if (!isOneOf(PDF_SLOPE_FORMATS, format.slopeFormat)) errors.push(`${where} needs a slope format.`)
  return errors
}

// --- Calibrations

const OWN_SCALE_KEYS = keysOf<PdfOwnScale>()(['ratio', 'source', 'format'])
const CALIBRATION_KEYS = keysOf<PdfCalibration>()([
  'id',
  'pageId',
  'region',
  'ratio',
  'source',
  'format',
  'autoSetup',
])

/** A ratio within `PDF_MEASURE.ratioRange`. */
export const isCalibrationRatio = (value: unknown): value is number =>
  isFiniteNumber(value) && value >= PDF_MEASURE.ratioRange[0] && value <= PDF_MEASURE.ratioRange[1]

/** The errors of a document's calibrations against its pages; empty when valid. */
export function calibrationListErrors(list: unknown, pageIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a calibration list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const pageScales = new Set<string>()
  const regionsByPage = new Map<string, { name: string; outline: Point2[] }[]>()
  list.forEach((calibration: unknown, index) => {
    const where = `Calibration ${index + 1}`
    if (!isPlainObject(calibration)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(...unsupported(where, calibration, CALIBRATION_KEYS))
    if (!isSafeId(calibration.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(calibration.id))
      errors.push(`${where} repeats the calibration id "${calibration.id}".`)
    else ids.add(calibration.id)
    const pageId = isSafeId(calibration.pageId) ? calibration.pageId : null
    if (!pageId || !pageIds.has(pageId)) errors.push(`${where} needs a page of the document.`)
    if (!isCalibrationRatio(calibration.ratio))
      errors.push(
        `${where} needs a scale from ${PDF_MEASURE.ratioRange[0]} to ${PDF_MEASURE.ratioRange[1]}.`,
      )
    errors.push(...sourceErrors(calibration.source, where))
    errors.push(...measureFormatErrors(calibration.format, where))
    if (calibration.autoSetup !== undefined)
      errors.push(...autoSetupMarkErrors(calibration.autoSetup, where))
    const region = calibration.region
    if (region === null) {
      if (pageId) {
        if (pageScales.has(pageId)) errors.push(`${where} is a second page scale on its page.`)
        pageScales.add(pageId)
      }
    } else if (!isPlainObject(region)) errors.push(`${where} needs a region or none.`)
    else {
      errors.push(...unsupported(`The region of ${where}`, region, ['name', 'outline']))
      const outline = region.outline
      const valid =
        Array.isArray(outline) &&
        outline.length >= 3 &&
        outline.every((p) => isPoint2(p)) &&
        isSimplePolygon(outline as Point2[])
      if (!valid) errors.push(`${where} needs a closed, simple region outline.`)
      if (!isNonBlankText(region.name)) errors.push(`${where} needs a region name.`)
      if (pageId && valid && isNonBlankText(region.name)) {
        const regions = regionsByPage.get(pageId) ?? []
        const name = region.name.trim().toLowerCase()
        if (regions.some((other) => other.name === name))
          errors.push(`${where} repeats the region name "${region.name}" on its page.`)
        if (regions.some((other) => polygonsOverlap(other.outline, outline as Point2[])))
          errors.push(`${where}: ${SCALE_REGIONS_OVERLAP_MESSAGE}`)
        regions.push({ name, outline: outline as Point2[] })
        regionsByPage.set(pageId, regions)
      }
    }
  })
  return errors
}

function sourceErrors(source: unknown, where: string): string[] {
  if (!isPlainObject(source)) return [`${where} needs its source.`]
  if (source.kind === 'preset') {
    const errors = unsupported(`The source of ${where}`, source, ['kind', 'presetId'])
    if (!isNonBlankText(source.presetId)) errors.push(`${where} needs its scale preset.`)
    return errors
  }
  if (source.kind === 'points') {
    const errors = unsupported(`The source of ${where}`, source, ['kind', 'a', 'b', 'realMm'])
    if (!isPoint2(source.a) || !isPoint2(source.b))
      errors.push(`${where} needs its two calibration points.`)
    if (!isFiniteNumber(source.realMm) || source.realMm <= 0)
      errors.push(`${where} needs a positive real length.`)
    return errors
  }
  if (source.kind === 'file') {
    const errors = unsupported(`The source of ${where}`, source, ['kind', 'text'])
    if (typeof source.text !== 'string') errors.push(`${where} needs the scale text of its file.`)
    return errors
  }
  return [`${where} needs a preset, two-point or file source.`]
}

// --- Measurement types

const TYPE_KEYS = keysOf<PdfMeasurementType>()([
  'id',
  'kind',
  'name',
  'subject',
  'style',
  'lineEnds',
  'endMarkSizeMm',
  'snapDistanceMm',
  'textSizePt',
  'textColor',
  'textBold',
  'textItalic',
  'textFamily',
  'textBackground',
  'textFollowsLine',
  'labelText',
  'labelLeader',
  'quantities',
  'countSymbol',
  'countSizeMm',
  'folderId',
  'order',
  'hiddenQuantities',
  'drawAs',
  'thicknessMm',
  'justification',
  'length',
  'quantityFormat',
  'countShape',
  'countDiameterMm',
  'countWidthMm',
  'countLengthMm',
  'countQuantities',
  'attachedFaces',
  'sizeIsProjection',
  'fieldDefaults',
  'fieldZoneOptOut',
  'fieldVaryingDefaults',
  'barFields',
  'guideEntryIds',
  'measureTo',
  'familyOverrides',
  'drawFrom',
  'perimeterReads',
  'hostConditionId',
])
/**
 * The errors of what a condition or a family draws from (schema 66; by field id since 75). Its
 * Formulas, own inputs and input values are the old model's (`oldModelErrors`).
 */
function oneListErrors(
  type: Record<string, unknown>,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  const errors: string[] = []
  if (type.drawFrom !== undefined && !savesConditionPlace(kind))
    errors.push(`${where} of kind ${kind} saves no drawFrom.`)
  if (!savesConditionPlace(kind)) return errors
  const drawFrom = type.drawFrom
  if (drawFrom !== undefined) {
    if (!isPlainObject(drawFrom)) errors.push(`${where} needs what it draws from as an object.`)
    else {
      errors.push(...unsupported(`What ${lower(where)} draws from`, drawFrom, PDF_DRAW_FROM_KEYS))
      if (!Object.values(drawFrom).every((id) => isSafeId(id)))
        errors.push(`${where} needs what it draws from as input ids.`)
    }
  }
  return errors
}

/**
 * The errors of a condition's guide entry links (schema 29): takeoff kinds only; a non-empty list
 * of distinct guide entry ids (`GUIDE_ENTRY_ID`).
 */
export function conditionGuideEntryErrors(
  ids: unknown,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  if (ids === undefined) return []
  if (!savesConditionPlace(kind)) return [`${where} of kind ${kind} links no guide entries.`]
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    !ids.every((id) => typeof id === 'string' && GUIDE_ENTRY_ID.test(id)) ||
    new Set(ids).size !== ids.length
  )
    return [`The guide entries of ${where} must be a list of distinct entry ids, or none.`]
  return []
}
const OVERRIDE_KEYS = keysOf<PdfMeasurementOverrides>()([
  'subject',
  'style',
  'lineEnds',
  'endMarkSizeMm',
  'textSizePt',
  'textColor',
  'textBold',
  'textItalic',
  'textFamily',
  'textBackground',
  'textFollowsLine',
  'quantities',
  'countSymbol',
  'countSizeMm',
  'length',
  'justification',
])
const QUANTITY_KEYS = keysOf<PdfMeasurementQuantities>()([
  'depthMm',
  'heightMm',
  'deductMm',
  'slopeRad',
  'wastePercent',
  'perimeterFrom',
])

/** The errors of a measurement type or override's quantities for `kind`; empty when valid. */
export function quantitiesErrors(
  quantities: unknown,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  if (!isPlainObject(quantities)) return [`${where} needs its quantities.`]
  const errors = unsupported(`The quantities of ${where}`, quantities, QUANTITY_KEYS)
  for (const key of QUANTITY_KEYS) {
    const value = quantities[key]
    if (value === undefined) continue
    if (!MEASUREMENT_QUANTITY_KINDS[key].includes(kind)) {
      errors.push(`${where} of kind ${kind} saves no ${key}.`)
      continue
    }
    const ok =
      key === 'perimeterFrom'
        ? isOneOf(PDF_PERIMETER_FROM, value)
        : key === 'slopeRad'
          ? isFiniteNumber(value) && value >= 0 && value < Math.PI / 2
          : key === 'wastePercent'
            ? isFiniteNumber(value) && value >= 0
            : isFiniteNumber(value) && value > 0
    if (!ok) errors.push(`${where} has an invalid ${key}.`)
  }
  return errors
}

/** The errors of the kind-dependent fields shared by types and overrides. */
function chainFieldErrors(
  value: Record<string, unknown>,
  kind: PdfMeasurementKind,
  where: string,
  typeLevel = false,
): string[] {
  const errors: string[] = []
  if (value.lineEnds !== undefined) {
    if (!isDimensionKind(kind)) errors.push(`${where} of kind ${kind} saves no end marks.`)
    else if (!isOneOf(PDF_MEASURE_END_MARKS, value.lineEnds))
      errors.push(`${where} needs tick, arrow, dot or none end marks.`)
  }
  // pdf-line-end-size.md (ES2, ES8; schema 93): a dimension's end mark size, Auto when absent.
  if (value.endMarkSizeMm !== undefined) {
    if (!isDimensionKind(kind)) errors.push(`${where} of kind ${kind} saves no end mark size.`)
    else if (!isPdfEndSizeMm(value.endMarkSizeMm))
      errors.push(
        `${where} needs an end mark size of ${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max} mm, or none.`,
      )
  }
  const count = kind === 'measure-count'
  if (value.countSymbol !== undefined) {
    if (!count) errors.push(`${where} of kind ${kind} saves no count symbol.`)
    else if (!isOneOf(PDF_COUNT_SYMBOLS, value.countSymbol))
      errors.push(`${where} needs a known count symbol.`)
  }
  if (value.countSizeMm !== undefined) {
    if (!count) errors.push(`${where} of kind ${kind} saves no count size.`)
    else if (!isFiniteNumber(value.countSizeMm) || value.countSizeMm <= 0)
      errors.push(`${where} needs a positive count size.`)
  }
  if (
    value.textSizePt !== undefined &&
    (!isFiniteNumber(value.textSizePt) || value.textSizePt <= 0)
  )
    errors.push(`${where} needs a positive text size.`)
  if (value.textColor !== undefined && !isMarkupColor(value.textColor))
    errors.push(`${where} needs a text color as #rrggbb.`)
  for (const key of ['textBold', 'textItalic'] as const)
    if (value[key] !== undefined && typeof value[key] !== 'boolean')
      errors.push(`${where} needs ${key} as true or false.`)
  // Schema 56: the label's family, background and Follow line. A type saves a background or none,
  // and follows the line or not (absent).
  if (value.textFamily !== undefined && !isOneOf(PDF_FONT_FAMILIES, value.textFamily))
    errors.push(`${where} needs a known text family.`)
  if (
    value.textBackground !== undefined &&
    !(value.textBackground === null && !typeLevel) &&
    !isMarkupColor(value.textBackground)
  )
    errors.push(`${where} needs a text background as #rrggbb${typeLevel ? '' : ', null'} or none.`)
  if (
    value.textFollowsLine !== undefined &&
    (typeLevel ? value.textFollowsLine !== true : typeof value.textFollowsLine !== 'boolean')
  )
    errors.push(
      `${where} needs textFollowsLine as ${typeLevel ? 'true' : 'true or false'} or none.`,
    )
  // Schema 37: an own length format over the scale's (a type) or the type's (a measurement).
  if (value.length !== undefined) {
    if (!LENGTH_FORMAT_KINDS.includes(kind))
      errors.push(`${where} of kind ${kind} saves no length format.`)
    else if (!isPlainObject(value.length) || !Object.keys(value.length).length)
      errors.push(`${where} needs a length format with at least one field, or none.`)
    else errors.push(...lengthFormatErrors(value.length, where))
  }
  // Schema 72: an own area and volume format over the scale's (a type only).
  if (value.quantityFormat !== undefined) {
    if (!QUANTITY_FORMAT_KINDS.includes(kind))
      errors.push(`${where} of kind ${kind} saves no area and volume format.`)
    else errors.push(...quantityFormatErrors(value.quantityFormat, where))
  }
  return errors
}

/** The errors of a type's band fields (Linear types only); empty when valid. */
function bandFieldErrors(
  type: Record<string, unknown>,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  const errors: string[] = []
  const band = BAND_KINDS.includes(kind)
  for (const key of ['drawAs', 'thicknessMm', 'justification'] as const)
    if (type[key] !== undefined && !band) errors.push(`${where} of kind ${kind} saves no ${key}.`)
  if (!band) return errors
  if (type.drawAs !== undefined && !isOneOf(PDF_LINEAR_DRAW_AS, type.drawAs))
    errors.push(`${where} needs to draw as a line or a band.`)
  if (type.thicknessMm !== undefined && !(isFiniteNumber(type.thicknessMm) && type.thicknessMm > 0))
    errors.push(`${where} needs a positive thickness.`)
  if (type.justification !== undefined && !isOneOf(PDF_BAND_JUSTIFICATIONS, type.justification))
    errors.push(`${where} needs a center, left or right justification.`)
  return errors
}

/**
 * The errors of a condition's Measure to (schema 33): area and perimeter types only, centerline or
 * outside face (inside face is saved as none).
 */
function measureToErrors(value: unknown, kind: PdfMeasurementKind, where: string): string[] {
  if (value === undefined) return []
  if (!MEASURE_TO_KINDS.includes(kind)) return [`${where} of kind ${kind} saves no Measure to.`]
  if (value === 'inside' || !isOneOf(PDF_MEASURE_TO, value))
    return [`${where} needs a Measure to of centerline or outside face, or none.`]
  return []
}

/** The size field each sized shape needs (and no other shape saves). */
const COUNT_SIZE_FIELDS = {
  round: ['countDiameterMm'],
  rectangular: ['countWidthMm', 'countLengthMm'],
} as const
const COUNT_SIZE_NAMES = {
  countDiameterMm: 'diameter',
  countWidthMm: 'width',
  countLengthMm: 'length',
} as const

/**
 * The errors of a type's count shape fields (count types only): a known shape, the size fields of
 * its shape and no others (finite, > 0), two distinct Quantity 2/3 choices and a Height only with a
 * sized shape.
 */
function countShapeErrors(
  type: Record<string, unknown>,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  const errors: string[] = []
  const fields = [
    'countShape',
    'countDiameterMm',
    'countWidthMm',
    'countLengthMm',
    'countQuantities',
    'attachedFaces',
    'sizeIsProjection',
  ] as const
  if (kind !== 'measure-count') {
    for (const key of fields)
      if (type[key] !== undefined) errors.push(`${where} of kind ${kind} saves no ${key}.`)
    return errors
  }
  if (type.countShape !== undefined && !isOneOf(PDF_COUNT_SHAPES, type.countShape)) {
    errors.push(`${where} needs a symbol, round or rectangular count shape.`)
    return errors
  }
  const shape = type.countShape ?? 'symbol'
  const needed: readonly string[] = shape === 'symbol' ? [] : COUNT_SIZE_FIELDS[shape]
  for (const key of ['countDiameterMm', 'countWidthMm', 'countLengthMm'] as const) {
    if (needed.includes(key)) {
      if (!isPositiveNumber(type[key]))
        errors.push(`${where} needs a positive ${COUNT_SIZE_NAMES[key]}.`)
    } else if (type[key] !== undefined)
      errors.push(`${where} with a ${shape} count shape saves no ${key}.`)
  }
  const sized = isSizedCountType({ kind, countShape: shape })
  const chosen = type.countQuantities
  if (chosen !== undefined) {
    if (!sized) errors.push(`${where} with a ${shape} count shape saves no count quantities.`)
    else if (
      !Array.isArray(chosen) ||
      chosen.length !== 2 ||
      !chosen.every((value) => isOneOf(PDF_COUNT_QUANTITIES, value)) ||
      chosen[0] === chosen[1]
    )
      errors.push(`${where} needs two different count quantities.`)
  }
  // TF1, TF2 (schema 58): attached faces on a rectangular footprint only; projection with them.
  if (type.attachedFaces !== undefined) {
    if (shape !== 'rectangular')
      errors.push(`${where} with a ${shape} count shape saves no attached faces.`)
    else if (!isOneOf(PDF_ATTACHED_FACES, type.attachedFaces))
      errors.push(`${where} needs 1 to 4 attached faces, or none.`)
  }
  if (type.sizeIsProjection !== undefined) {
    if (type.sizeIsProjection !== true)
      errors.push(`${where} saves its size as projection only as true, or not at all.`)
    else if (type.attachedFaces === undefined)
      errors.push(`${where} needs attached faces for a size as projection only.`)
  }
  if (!sized && isPlainObject(type.quantities) && type.quantities.heightMm !== undefined)
    errors.push(`${where} with a ${shape} count shape saves no heightMm.`)
  if (!sized && isPlainObject(type.quantities) && type.quantities.deductMm !== undefined)
    errors.push(`${where} with a ${shape} count shape saves no deductMm.`)
  return errors
}

/**
 * The errors of the document's measurement types; empty when valid. Names are unique per kind and
 * each kind keeps its seeded Default type.
 */
export function measurementTypeListErrors(
  list: unknown,
  folderIds: ReadonlySet<string> = new Set(),
): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs a measurement type list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Map<string, Set<string>>()
  list.forEach((type: unknown, index) => {
    const where = `Measurement type ${index + 1}`
    if (!isPlainObject(type)) {
      errors.push(`${where} must be an object.`)
      return
    }
    errors.push(...unsupported(where, type, [...TYPE_KEYS, ...OLD_MODEL_KEYS.condition]))
    if (!isSafeId(type.id)) errors.push(`${where} needs a valid id.`)
    else if (ids.has(type.id)) errors.push(`${where} repeats the type id "${type.id}".`)
    else ids.add(type.id)
    if (!isOneOf(PDF_MEASUREMENT_KINDS, type.kind)) {
      errors.push(`${where} needs a measurement kind.`)
      return
    }
    const kind = type.kind
    if (!isNonBlankText(type.name)) errors.push(`${where} needs a name.`)
    else {
      const seen = names.get(kind) ?? new Set<string>()
      const name = type.name.trim().toLowerCase()
      if (seen.has(name)) errors.push(`${where} repeats the ${kind} type name "${type.name}".`)
      seen.add(name)
      names.set(kind, seen)
    }
    if (typeof type.subject !== 'string') errors.push(`${where} needs a subject.`)
    // pdf-labels.md (LB14, LB19; schema 48).
    if (type.labelText !== undefined && typeof type.labelText !== 'string')
      errors.push(`${where} needs a text label or none.`)
    if (type.labelLeader !== undefined && !isOneOf(PDF_LABEL_LEADERS, type.labelLeader))
      errors.push(`${where} needs a label leader of away, arc, elbow or never, or none.`)
    if (type.textSizePt === undefined) errors.push(`${where} needs a text size.`)
    if (type.textColor === undefined) errors.push(`${where} needs a text color.`)
    errors.push(...styleErrors(type.style, kind, where))
    errors.push(...chainFieldErrors(type, kind, where, true))
    // dimension-line-snap.md (DLS3; schema 95): a Length type's Snap distance, the default when absent.
    if (type.snapDistanceMm !== undefined) {
      if (kind !== 'measure-length') errors.push(`${where} of kind ${kind} saves no snap distance.`)
      else if (!isFiniteNumber(type.snapDistanceMm) || type.snapDistanceMm <= 0)
        errors.push(`${where} needs a positive snap distance in mm, or none.`)
    }
    errors.push(...bandFieldErrors(type, kind, where))
    errors.push(...countShapeErrors(type, kind, where))
    errors.push(...quantitiesErrors(type.quantities, kind, where))
    errors.push(...conditionPlaceErrors(type, kind, folderIds, where))
    errors.push(...oldModelErrors(type, OLD_MODEL_KEYS.condition, where))
    errors.push(...conditionGuideEntryErrors(type.guideEntryIds, kind, where))
    errors.push(...measureToErrors(type.measureTo, kind, where))
    errors.push(...familyOverrideErrors(type.familyOverrides, kind, where))
    errors.push(...oneListErrors(type, kind, where))
    if (
      type.hostConditionId !== undefined &&
      (!savesConditionPlace(kind) || !isNonBlankText(type.hostConditionId))
    )
      errors.push(`${where} of kind ${kind} saves no host condition.`)
    if (
      type.perimeterReads !== undefined &&
      (!MEASUREMENT_QUANTITY_KINDS.perimeterFrom.includes(kind) ||
        !isOneOf(PDF_PERIMETER_FROM, type.perimeterReads))
    )
      errors.push(`${where} needs a Perimeter rule of outer, inner or total, or none.`)
  })
  // At least one type per kind (a measurement falls back to it); the Default may be deleted.
  const kinds = new Set(list.map((type: unknown) => (isPlainObject(type) ? type.kind : undefined)))
  for (const kind of PDF_MEASUREMENT_KINDS)
    if (!kinds.has(kind)) errors.push(`The ${kind} measurements need at least one type.`)
  return errors
}

/** The errors of a condition's family overrides (schema 35): family fields, each once. */
function familyOverrideErrors(value: unknown, kind: PdfMeasurementKind, where: string): string[] {
  if (value === undefined) return []
  if (!savesConditionPlace(kind)) return [`${where} of kind ${kind} saves no family overrides.`]
  if (
    !Array.isArray(value) ||
    !value.length ||
    !value.every((field) => isOneOf(PDF_FAMILY_FIELDS, field)) ||
    new Set(value).size !== value.length
  )
    return [`${where} needs its family overrides as family fields, each once, or none.`]
  return []
}

const PDF_FAMILY_DRAWN_AS = ['linear', 'area', 'perimeter', 'count'] as const

const FAMILY_KEYS = keysOf<PdfConditionFamily>()([
  'drawnAs',
  'extra',
  'classRecord',
  'hiddenQuantities',
  'guideEntryIds',
  'fieldDefaults',
  'fieldZoneOptOut',
  'fieldVaryingDefaults',
  'barFields',
  'drawFrom',
  'measureTo',
  'perimeterReads',
  'shadeBySize',
  'scheduleKinds',
])

const CLASS_RECORD_KEYS = keysOf<PdfClassRecord>()([
  'bookId',
  'assemblyCode',
  'itemCode',
  'recordId',
])

/**
 * The errors of a family's class record (WE30, schema 90): a safe book id, exactly one non-blank
 * assembly or item code, and a non-blank record id or none.
 */
export function classRecordErrors(value: unknown, at: string): string[] {
  if (value === undefined) return []
  const where = `The class record of ${lower(at)}`
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors = unsupported(where, value, CLASS_RECORD_KEYS)
  if (!isSafeId(value.bookId)) errors.push(`${where} needs a cost book id.`)
  const assembly = value.assemblyCode
  const item = value.itemCode
  if (assembly !== undefined && !isNonBlankText(assembly))
    errors.push(`${where} needs a non-blank assembly code or none.`)
  if (item !== undefined && !isNonBlankText(item))
    errors.push(`${where} needs a non-blank item code or none.`)
  if ((assembly === undefined) === (item === undefined))
    errors.push(`${where} names exactly one assembly or item.`)
  if (value.recordId !== undefined && !isNonBlankText(value.recordId))
    errors.push(`${where} needs a non-blank record id or none.`)
  return errors
}

/**
 * The errors of a folder's family (schema 35): each field as a condition saves it, a ramp's color,
 * and at least one value. That the fields it names are the document's is checked with the field
 * list (`fieldReferenceErrors`).
 */
export function conditionFamilyErrors(family: unknown, where: string): string[] {
  if (family === undefined) return []
  if (!isPlainObject(family)) return [`The family of ${where} must be an object.`]
  const at = `The family of ${lower(where)}`
  const errors = unsupported(at, family, [...FAMILY_KEYS, ...OLD_MODEL_KEYS.family])
  if (!Object.keys(family).some((key) => family[key] !== undefined))
    errors.push(`${at} needs a value, or no family.`)
  if (family.drawnAs !== undefined && !isOneOf(PDF_FAMILY_DRAWN_AS, family.drawnAs))
    errors.push(`${at} needs Drawn as of linear, area, perimeter or count, or none.`)
  if (family.extra !== undefined && family.extra !== true)
    errors.push(`${at} needs Extras as true, or none.`)
  errors.push(...classRecordErrors(family.classRecord, at))
  errors.push(...oldModelErrors(family, OLD_MODEL_KEYS.family, at))
  errors.push(...conditionGuideEntryErrors(family.guideEntryIds, 'measure-area', at))
  errors.push(
    ...oneListErrors({ drawFrom: family.drawFrom }, 'measure-area', at),
    ...measureToErrors(family.measureTo, 'measure-area', at),
  )
  if (family.perimeterReads !== undefined && !isOneOf(PDF_PERIMETER_FROM, family.perimeterReads))
    errors.push(`${at} needs a Perimeter rule of outer, inner or total, or none.`)
  const hidden = family.hiddenQuantities
  if (
    hidden !== undefined &&
    (!Array.isArray(hidden) ||
      !hidden.every((n) => isOneOf(PDF_TAKEOFF_QUANTITY_NUMBERS, n)) ||
      new Set(hidden).size !== hidden.length)
  )
    errors.push(`${at} needs hidden quantities of 1, 2 or 3, each once.`)
  const ramp = family.shadeBySize
  if (
    ramp !== undefined &&
    (!isPlainObject(ramp) ||
      unsupportedKeys(ramp, ['color']).length > 0 ||
      !isMarkupColor(ramp.color))
  )
    errors.push(`${at} needs its shade ramp as one color.`)
  const schedules = family.scheduleKinds
  if (
    schedules !== undefined &&
    (!Array.isArray(schedules) ||
      !schedules.length ||
      !schedules.every((kind) => isOneOf(PDF_SCHEDULE_TARGETS, kind)) ||
      new Set(schedules).size !== schedules.length)
  )
    errors.push(`${at} needs its schedule kinds as known kinds, each once, or none.`)
  return errors
}

/**
 * The errors of a type's place in the Conditions panel (schema 11): takeoff kinds may save an
 * `order` (the reconcile step gives every new one its place; absent sorts after its siblings by
 * name), a folder of the document and hidden quantity columns; other kinds save none.
 */
function conditionPlaceErrors(
  type: Record<string, unknown>,
  kind: PdfMeasurementKind,
  folderIds: ReadonlySet<string>,
  where: string,
): string[] {
  const errors: string[] = []
  if (!savesConditionPlace(kind)) {
    for (const key of ['folderId', 'order', 'hiddenQuantities'] as const)
      if (type[key] !== undefined) errors.push(`${where} of kind ${kind} saves no ${key}.`)
    return errors
  }
  if (type.order !== undefined && !isFiniteNumber(type.order))
    errors.push(`${where} needs a finite place in the conditions or none.`)
  if (type.folderId !== undefined && (!isSafeId(type.folderId) || !folderIds.has(type.folderId)))
    errors.push(`${where} needs a takeoff folder of the document or none.`)
  const hidden = type.hiddenQuantities
  if (
    hidden !== undefined &&
    (!Array.isArray(hidden) ||
      !hidden.every((n) => isOneOf(PDF_TAKEOFF_QUANTITY_NUMBERS, n)) ||
      new Set(hidden).size !== hidden.length)
  )
    errors.push(`${where} needs hidden quantities of 1, 2 or 3, each once.`)
  return errors
}

/** The kind of each valid type id, for the markups' `typeId` check. */
export function measurementTypeKinds(list: unknown): Map<string, PdfMeasurementKind> {
  const kinds = new Map<string, PdfMeasurementKind>()
  if (Array.isArray(list))
    for (const type of list as unknown[])
      if (isPlainObject(type) && isSafeId(type.id) && isOneOf(PDF_MEASUREMENT_KINDS, type.kind))
        kinds.set(type.id, type.kind)
  return kinds
}

// --- Measurement markups

/** The errors of a measurement's `typeId`, `overrides` and `label`; empty when valid. */
export function measurementFieldErrors(
  markup: Record<string, unknown>,
  kind: PdfMeasurementKind,
  typeKinds: ReadonlyMap<string, PdfMeasurementKind>,
  where: string,
): string[] {
  const errors: string[] = []
  if (!isSafeId(markup.typeId) || !typeKinds.has(markup.typeId))
    errors.push(`${where} needs a measurement type of the document.`)
  else if (typeKinds.get(markup.typeId) !== kind)
    errors.push(`${where} needs a measurement type of its kind.`)
  if (markup.volumeNote !== undefined && typeof markup.volumeNote !== 'string')
    errors.push(`${where} needs its volume note as text, or none.`)
  // pdf-labels.md (LB4; schema 48): the stale guard's reference, on dimensions only.
  const reference = markup.labelReference
  if (reference !== undefined) {
    if (!isDimensionKind(kind)) errors.push(`${where} of kind ${kind} saves no label reference.`)
    else if (
      !isPlainObject(reference) ||
      unsupportedKeys(reference, ['measuredMm']).length > 0 ||
      (reference.measuredMm !== undefined && !isFiniteNumber(reference.measuredMm))
    )
      errors.push(`${where} needs its label reference as a measured value, or none.`)
  }
  // takeoff-fields.md M1: values by hand are `fields` (schema 75).
  errors.push(...oldModelErrors(markup, OLD_MODEL_KEYS.values, where))
  if (
    markup.hostConditionId !== undefined &&
    (!savesConditionPlace(kind) || !isNonBlankText(markup.hostConditionId))
  )
    errors.push(`${where} of kind ${kind} saves no host condition.`)
  // Takeoff fields (takeoff-fields.md F5 level 2; schema 75): takeoff objects only; that the fields
  // are the document's and the values fit them is checked with the list (`field-validation.ts`).
  if (markup.fields !== undefined) {
    if (!savesConditionPlace(kind)) errors.push(`${where} of kind ${kind} saves no field values.`)
    else if (!isFieldValueRecord(markup.fields))
      errors.push(`${where} needs its field values as values by field, or none.`)
  }
  if (markup.ownScale !== undefined) {
    const scale = markup.ownScale
    const at = `The own scale of ${where.charAt(0).toLowerCase()}${where.slice(1)}`
    if (!isPlainObject(scale)) errors.push(`${at} must be an object.`)
    else {
      errors.push(...unsupported(at, scale, OWN_SCALE_KEYS))
      if (!isCalibrationRatio(scale.ratio))
        errors.push(
          `${at} needs a scale from ${PDF_MEASURE.ratioRange[0]} to ${PDF_MEASURE.ratioRange[1]}.`,
        )
      errors.push(...sourceErrors(scale.source, at), ...measureFormatErrors(scale.format, at))
    }
  }
  const overrides = markup.overrides
  if (!isPlainObject(overrides)) {
    errors.push(`${where} needs its overrides.`)
    return errors
  }
  const at = `The overrides of ${where.charAt(0).toLowerCase()}${where.slice(1)}`
  errors.push(...unsupported(at, overrides, OVERRIDE_KEYS))
  if (overrides.subject !== undefined && typeof overrides.subject !== 'string')
    errors.push(`${at} need a text subject.`)
  if (overrides.style !== undefined) {
    if (!isPlainObject(overrides.style)) errors.push(`${at} need a style or none.`)
    else {
      // A null fill pattern (schema 45) is "none" over the type's pattern.
      const { fillPattern, ...own } = overrides.style
      errors.push(
        ...styleErrors(
          {
            ...defaultMeasurementStyle(kind),
            ...own,
            ...(fillPattern === null ? {} : { fillPattern }),
          },
          kind,
          at,
        ),
      )
    }
  }
  errors.push(...chainFieldErrors(overrides, kind, at))
  // A Linear's own justification; Draw as and Thickness stay the type's (A20).
  if (overrides.justification !== undefined) {
    if (!BAND_KINDS.includes(kind)) errors.push(`${at} of kind ${kind} save no justification.`)
    else if (!isOneOf(PDF_BAND_JUSTIFICATIONS, overrides.justification))
      errors.push(`${at} need a center, left or right justification.`)
  }
  if (overrides.quantities !== undefined)
    errors.push(...quantitiesErrors(overrides.quantities, kind, at))
  return errors
}

const ITEM_GROUP_KEYS = keysOf<PdfCountItemGroup>()(['id', 'quantities', 'fields'])

/**
 * The errors of a count's item groups (schema 70), the shapes as on a markup:
 * `measurementFieldErrors`. That the sets and input fields are the document's and the condition's
 * is checked with them (`fieldReferenceErrors`). A Height is taken on any count, as the count's own
 * override: ignored without a sized shape, so that a condition's shape change never invalidates its
 * counts, and the command refuses setting one on a Symbol count.
 */
function countItemGroupErrors(
  geometry: Record<string, unknown>,
  count: number,
  where: string,
): string[] {
  const errors: string[] = []
  const { itemGroupIds: ids, itemGroups: groups } = geometry
  const known = new Set<string>()
  if (groups !== undefined && !Array.isArray(groups))
    errors.push(`${where} needs its item groups as a list or none.`)
  else
    (groups ?? []).forEach((group: unknown, index: number) => {
      const at = `Item group ${index + 1} of ${where.charAt(0).toLowerCase()}${where.slice(1)}`
      if (!isPlainObject(group)) {
        errors.push(`${at} must be an object.`)
        return
      }
      errors.push(...unsupported(at, group, [...ITEM_GROUP_KEYS, ...OLD_MODEL_KEYS.values]))
      if (!isSafeId(group.id) || known.has(group.id)) errors.push(`${at} needs an id of its own.`)
      else known.add(group.id)
      const { quantities } = group
      if (quantities !== undefined) {
        errors.push(...quantitiesErrors(quantities, 'measure-count', at))
        if (isPlainObject(quantities) && unsupportedKeys(quantities, ['heightMm']).length)
          errors.push(`${at} saves a Height only among its quantities.`)
      }
      errors.push(...oldModelErrors(group, OLD_MODEL_KEYS.values, at))
      // F17 (schema 75): checked against the list with the markup's (`field-validation.ts`).
      if (group.fields !== undefined && !isFieldValueRecord(group.fields))
        errors.push(`${at} needs its field values as values by field, or none.`)
    })
  if (ids === undefined) return errors
  if (
    !Array.isArray(ids) ||
    ids.length !== count ||
    !ids.every((id) => id === '' || known.has(id as string))
  )
    errors.push(`${where} needs one item group of the count, or '', per point or none.`)
  return errors
}

/**
 * A vertex by its point and bulge; its `justification` (B13) and `edgeTags` (ET5) are checked per
 * kind.
 */
const isVertex = (value: unknown): value is PdfMeasureVertex =>
  isPoint2(value) &&
  unsupportedKeys(value, [
    'x',
    'y',
    'bulge',
    'justification',
    'edgeTags',
    'fields',
    'segment',
    'varying',
    'seamEdge',
    'seamHole',
  ]).length === 0 &&
  ((value as Record<string, unknown>).bulge === undefined ||
    isFiniteNumber((value as Record<string, unknown>).bulge))

const hasJustification = (vertex: PdfMeasureVertex) => vertex.justification !== undefined
const hasEdgeTags = (vertex: PdfMeasureVertex) =>
  vertex.edgeTags !== undefined || vertex.fields !== undefined

const hasVarying = (vertex: PdfMeasureVertex) => vertex.varying !== undefined

const isVaryingValue = (value: unknown): boolean =>
  isFiniteNumber(value)
    ? value >= 0
    : isPlainObject(value) &&
      unsupportedKeys(value, ['markupId', 'valueMm']).length === 0 &&
      isSafeId(value.markupId) &&
      isFiniteNumber(value.valueMm) &&
      value.valueMm >= 0

const ARROW_KEYS = ['tail', 'head', 'specify', 'tailValue', 'headValue', 'slopeRadians', 'runRatio']

/** Whether a saved slope arrow holds together (VF32; schema 81). A blank value is allowed (VF29). */
function isVaryingArrow(arrow: unknown): boolean {
  if (!isPlainObject(arrow) || unsupportedKeys(arrow, ARROW_KEYS).length) return false
  const { tail, head, specify, tailValue, headValue, slopeRadians, runRatio } = arrow
  if (!isPoint2(tail) || !isPoint2(head) || (tail.x === head.x && tail.y === head.y)) return false
  if (tailValue !== undefined && !isVaryingValue(tailValue)) return false
  if (specify === 'values')
    return (
      slopeRadians === undefined &&
      runRatio === undefined &&
      (headValue === undefined || isVaryingValue(headValue))
    )
  if (specify !== 'slope' || headValue !== undefined) return false
  return (
    (slopeRadians === undefined ||
      (isFiniteNumber(slopeRadians) && Math.abs(slopeRadians) < Math.PI / 2)) &&
    (runRatio === undefined || (isFiniteNumber(runRatio) && runRatio > 0))
  )
}

/** The errors of an area's varying fields, folds and slope arrows. */
function varyingErrors(g: Record<string, unknown>, kind: string, where: string): string[] {
  const errors: string[] = []
  const loops = (Array.isArray(g.loops) ? g.loops : []) as PdfMeasureVertex[][]
  const points = loops.flat()
  if (kind !== 'measure-area') {
    if (
      g.varyingFieldIds !== undefined ||
      g.folds !== undefined ||
      g.varyingArrows !== undefined ||
      points.some(hasVarying)
    )
      errors.push(`${where} saves no varying values or folds.`)
    return errors
  }
  const ids = g.varyingFieldIds
  const idsOk =
    ids === undefined ||
    (Array.isArray(ids) &&
      ids.length > 0 &&
      ids.every(isSafeId) &&
      new Set(ids as string[]).size === ids.length)
  if (!idsOk) errors.push(`${where} needs its varying fields as field ids, each once, or none.`)
  const known = new Set(idsOk && ids ? (ids as string[]) : [])
  for (const { varying } of points) {
    if (varying === undefined) continue
    const entries = isPlainObject(varying) ? Object.entries(varying) : []
    if (
      !entries.length ||
      !entries.every(([id, value]) => known.has(id) && isVaryingValue(value))
    ) {
      errors.push(
        `${where} needs each point's varying values as a value of 0 or more or a link, by varying field, or none.`,
      )
      break
    }
  }
  const folds = g.folds
  if (
    folds !== undefined &&
    (!Array.isArray(folds) ||
      !folds.length ||
      !folds.every(
        (fold) =>
          isPlainObject(fold) &&
          unsupportedKeys(fold, ['a', 'b']).length === 0 &&
          isPoint2(fold.a) &&
          isPoint2(fold.b) &&
          (fold.a.x !== fold.b.x || fold.a.y !== fold.b.y),
      ))
  )
    errors.push(`${where} needs its folds as pairs of different points, or none.`)
  const arrows = g.varyingArrows
  if (arrows !== undefined) {
    const entries = isPlainObject(arrows) ? Object.entries(arrows) : []
    if (!entries.length || !entries.every(([id, arrow]) => known.has(id) && isVaryingArrow(arrow)))
      errors.push(`${where} needs its slope arrows by varying field, or none.`)
  }
  return errors
}

const isSeamHole = ({ seamHole }: PdfMeasureVertex) =>
  isPlainObject(seamHole) &&
  unsupportedKeys(seamHole, ['share', 'fields']).length === 0 &&
  (seamHole.fields === undefined || isPlainObject(seamHole.fields)) &&
  isFiniteNumber(seamHole.share) &&
  seamHole.share !== 0

/** The errors of the edge tags on `vertices` (an open chain's last vertex starts no edge). */
function edgeTagErrors(
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
  where: string,
): string[] {
  const errors: string[] = []
  // takeoff-fields.md F10: an edge's tags are its `fields` (schema 75).
  if (vertices.some((vertex) => vertex.edgeTags !== undefined))
    errors.push(...oldModelErrors({ edgeTags: true }, OLD_MODEL_KEYS.vertex, where))
  // Takeoff fields (F10; schema 75): an edge's values, checked against the list with the markup's.
  if (vertices.some((vertex) => vertex.fields !== undefined && !isFieldValueRecord(vertex.fields)))
    errors.push(`${where} needs its edges' field values as values by field or none.`)
  if (!closed && vertices.length && hasEdgeTags(vertices[vertices.length - 1]))
    errors.push(`${where} saves no edge tags or edge values on its last point.`)
  // A cut edge belongs to a piece of a region.
  if (
    vertices.some(
      (vertex) => vertex.seamEdge !== undefined && (!closed || vertex.seamEdge !== true),
    )
  )
    errors.push(`${where} saves a seam edge only on a closed loop, as true.`)
  if (vertices.some((vertex) => vertex.seamHole !== undefined && (!closed || !isSeamHole(vertex))))
    errors.push(`${where} saves a seam hole only on a closed loop, with its kind and share.`)
  return errors
}

/**
 * The errors of a Linear's segment values: a safe id and values by field, none on the last point,
 * one id one value set. That the fields may be held there is checked against the list
 * (`fieldReferenceErrors`).
 */
function linearSegmentErrors(points: readonly PdfMeasureVertex[], where: string): string[] {
  const errors: string[] = []
  const byId = new Map<string, PdfLinearSegment>()
  points.forEach((vertex, index) => {
    const segment: unknown = vertex.segment
    if (segment === undefined) return
    if (index === points.length - 1)
      errors.push(`${where} saves no segment values on its last point.`)
    if (
      !isPlainObject(segment) ||
      unsupportedKeys(segment, ['id', 'fields']).length ||
      !isSafeId(segment.id) ||
      (segment.fields !== undefined && !isFieldValueRecord(segment.fields))
    ) {
      errors.push(`${where} needs its segment values as an id and values by field.`)
      return
    }
    const same = byId.get(segment.id as string)
    if (same && !sameEdgeFields(same.fields, segment.fields as PdfFieldValues | undefined))
      errors.push(`${where} holds two different value sets on segment id "${segment.id}".`)
    if (!same) byId.set(segment.id as string, segment as unknown as PdfLinearSegment)
  })
  return errors
}

const isVertexList = (value: unknown, fewest: number): value is PdfMeasureVertex[] =>
  Array.isArray(value) && value.length >= fewest && value.every(isVertex)

const distinct = (a: Point2, b: Point2) => Math.hypot(b.x - a.x, b.y - a.y) > POLYGON_EPSILON_MM
const isDegrees = (value: unknown) => isFiniteNumber(value) && value >= 0 && value < 360
const isPositive = (value: unknown) => isFiniteNumber(value) && value > 0

/** The errors of a measurement's geometry (keys are checked by the caller); empty when valid. */
export function measurementGeometryErrors(
  g: Record<string, unknown>,
  kind: PdfMeasurementKind,
  where: string,
): string[] {
  const errors: string[] = []
  switch (kind) {
    case 'measure-length':
      if (!isPoint2(g.a) || !isPoint2(g.b)) errors.push(`${where} needs two finite points.`)
      else if (!distinct(g.a, g.b)) errors.push(`${where} needs two different points.`)
      if (!isFiniteNumber(g.offsetMm)) errors.push(`${where} needs a finite line offset.`)
      if (
        (g.witnessAMm !== undefined && !isFiniteNumber(g.witnessAMm)) ||
        (g.witnessBMm !== undefined && !isFiniteNumber(g.witnessBMm))
      )
        errors.push(`${where} needs finite witness starts or none.`)
      if (g.stringId !== undefined && !isSafeId(g.stringId))
        errors.push(`${where} needs a valid string id or none.`)
      break
    case 'measure-polylength':
      if (!isVertexList(g.points, 2)) errors.push(`${where} needs at least two finite points.`)
      else {
        if (g.points[g.points.length - 1].bulge)
          errors.push(`${where} cannot bend past its last point.`)
        // A segment's own band justification, saved on the vertex it starts from.
        if (
          g.points.some(
            (v) => hasJustification(v) && !isOneOf(PDF_BAND_JUSTIFICATIONS, v.justification),
          )
        )
          errors.push(`${where} needs a center, left or right justification on its points or none.`)
        errors.push(...edgeTagErrors(g.points, false, where))
        errors.push(...linearSegmentErrors(g.points, where))
        if (g.points.some(hasVarying))
          errors.push(`${where} saves no varying values on its points.`)
      }
      break
    case 'measure-area':
    case 'measure-perimeter':
      errors.push(...loopErrors(g, where, true))
      errors.push(...varyingErrors(g, kind, where))
      // takeoff-hole-fields.md, HF6: a hole's values, one entry per loop (`null`: none); checked
      // against the field list with the object's (`fieldReferenceErrors`).
      if (g.holeFields !== undefined) {
        const values = g.holeFields
        if (kind !== 'measure-area') errors.push(`${where} saves no hole values.`)
        else if (
          !Array.isArray(values) ||
          !Array.isArray(g.loops) ||
          values.length !== g.loops.length ||
          !values.every((entry) => entry === null || isPlainObject(entry))
        )
          errors.push(`${where} needs one entry of hole values (or none) per loop.`)
      }
      break
    case 'measure-count': {
      if (!Array.isArray(g.points) || !g.points.length || !g.points.every((p) => isPoint2(p))) {
        errors.push(`${where} needs at least one finite point.`)
        break
      }
      // Per-point values, one per point.
      const count = g.points.length
      const rotations = g.rotations
      if (
        rotations !== undefined &&
        (!Array.isArray(rotations) ||
          rotations.length !== count ||
          !rotations.every((r) => isFiniteNumber(r) && r >= 0 && r < 2 * Math.PI))
      )
        errors.push(`${where} needs one rotation in [0, 2π) per point or none.`)
      const marks = g.marks
      if (
        marks !== undefined &&
        (!Array.isArray(marks) ||
          marks.length !== count ||
          !marks.every((mark) => typeof mark === 'string'))
      )
        errors.push(`${where} needs one text mark per point or none.`)
      errors.push(...countItemGroupErrors(g, count, where))
      break
    }
    case 'measure-angle':
      if (!isPoint2(g.vertex) || !isPoint2(g.a) || !isPoint2(g.b))
        errors.push(`${where} needs three finite points.`)
      else if (!distinct(g.vertex, g.a) || !distinct(g.vertex, g.b))
        errors.push(`${where} needs points apart from its vertex.`)
      if (!isPositive(g.radiusMm)) errors.push(`${where} needs a positive arc radius.`)
      break
    case 'measure-radius':
    case 'measure-diameter':
      if (!isPoint2(g.center)) errors.push(`${where} needs a finite center.`)
      if (!isPositive(g.radiusMm)) errors.push(`${where} needs a positive radius.`)
      if (!isDegrees(g.angleDeg)) errors.push(`${where} needs a leader angle from 0 up to 360.`)
      break
    case 'measure-arc-length':
      if (!isPoint2(g.center)) errors.push(`${where} needs a finite center.`)
      if (!isPositive(g.radiusMm)) errors.push(`${where} needs a positive radius.`)
      if (!isDegrees(g.startDeg)) errors.push(`${where} needs a start angle from 0 up to 360.`)
      if (!isFiniteNumber(g.sweepDeg) || g.sweepDeg === 0 || Math.abs(g.sweepDeg) > 360)
        errors.push(`${where} needs a sweep that is not zero and at most 360 degrees.`)
      if (!isFiniteNumber(g.offsetMm)) errors.push(`${where} needs a finite arc offset.`)
      break
  }
  return errors
}

/**
 * A filled region (A5): at least one loop of finite points, then the builder's loop analysis
 * (`regionIssues`: closed, simple, nonzero area, no two loops crossing, overlapping or touching).
 */
/**
 * The errors of a filled region's `loops` (areas, perimeters, zones; A5). `edgeTags`: its edges may
 * carry tags (areas and perimeters, ET4; a zone's may not).
 */
export function loopErrors(g: Record<string, unknown>, where: string, edgeTags = false): string[] {
  if (!Array.isArray(g.loops) || !g.loops.length) return [`${where} needs at least one loop.`]
  const bad = g.loops.findIndex((loop: unknown) => !isVertexList(loop, 2))
  if (
    bad < 0 &&
    (g.loops as PdfMeasureVertex[][]).some((loop) =>
      loop.some((vertex) => vertex.segment !== undefined),
    )
  )
    return [`${where} saves segment values only on a Linear.`]
  if (bad >= 0) return [`Loop ${bad + 1} of ${lower(where)} needs finite points.`]
  const loops = g.loops as PdfMeasureVertex[][]
  // Only a Linear's segments take a justification (B13).
  if (loops.some((loop) => loop.some(hasJustification)))
    return [`${where} saves no justification on its points.`]
  if (!edgeTags && loops.some((loop) => loop.some(hasEdgeTags)))
    return [`${where} saves no edge tags on its points.`]
  if (!edgeTags && loops.some((loop) => loop.some(hasVarying)))
    return [`${where} saves no varying values on its points.`]
  const tagErrors = loops.flatMap((loop) => edgeTagErrors(loop, true, where))
  if (tagErrors.length) return [tagErrors[0]]
  return regionIssues(g.loops as PdfMeasureVertex[][]).map((issue) => `${where}: ${issue}`)
}

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`

// --- Markups List setup

const SETUP_KEYS = keysOf<PdfMarkupsListSetup>()([
  'columns',
  'filter',
  'sort',
  'groupBy',
  'customColumns',
])
const CUSTOM_COLUMN_KEYS = keysOf<PdfCustomColumn>()([
  'id',
  'name',
  'kind',
  'choices',
  'expression',
  'decimals',
  'split',
  'bands',
  'otherwise',
  'extra',
])

/** A rule band's or otherwise's optional number. */
const ruleValueOk = (value: unknown) => value === undefined || isFiniteNumber(value)

/** The errors of a rule column's bands and otherwise; the formulas are parsed by `ZR-3`. */
function ruleErrors(column: Record<string, unknown>, at: string): string[] {
  const errors: string[] = []
  const bands = column.bands
  if (!Array.isArray(bands) || !bands.length) errors.push(`${at} needs at least one band.`)
  else
    bands.forEach((band: unknown, index) => {
      const where = `Band ${index + 1} of ${lower(at)}`
      if (!isPlainObject(band)) {
        errors.push(`${where} must be an object.`)
        return
      }
      errors.push(...unsupported(where, band, ['when', 'label', 'value']))
      if (!isNonBlankText(band.when)) errors.push(`${where} needs its condition.`)
      if (!isNonBlankText(band.label)) errors.push(`${where} needs a label.`)
      if (!ruleValueOk(band.value)) errors.push(`${where} needs a number value or none.`)
    })
  const otherwise = column.otherwise
  if (otherwise !== undefined) {
    const where = `The otherwise of ${lower(at)}`
    if (!isPlainObject(otherwise)) errors.push(`${where} must be an object.`)
    else {
      errors.push(...unsupported(where, otherwise, ['label', 'value']))
      if (!isNonBlankText(otherwise.label)) errors.push(`${where} needs a label.`)
      if (!ruleValueOk(otherwise.value)) errors.push(`${where} needs a number value or none.`)
    }
  }
  return errors
}

/** The custom columns of a setup by id (whatever else is wrong with them), for the markups' values. */
export function customColumnsById(
  setup: unknown,
): Map<string, { kind: PdfCustomColumnKind; choices?: readonly string[] }> {
  const columns = new Map<string, { kind: PdfCustomColumnKind; choices?: readonly string[] }>()
  if (isPlainObject(setup) && Array.isArray(setup.customColumns))
    for (const column of setup.customColumns as unknown[])
      if (
        isPlainObject(column) &&
        isSafeId(column.id) &&
        isOneOf(PDF_CUSTOM_COLUMN_KINDS, column.kind)
      )
        columns.set(column.id, {
          kind: column.kind,
          ...(Array.isArray(column.choices) ? { choices: column.choices as string[] } : {}),
        })
  return columns
}

function customColumnListErrors(list: unknown, where: string): string[] {
  if (!Array.isArray(list)) return [`${where} needs a custom column list.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((column: unknown, index) => {
    const at = `Custom column ${index + 1}`
    if (!isPlainObject(column)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(...unsupported(at, column, CUSTOM_COLUMN_KEYS))
    if (!isSafeId(column.id)) errors.push(`${at} needs a valid id.`)
    else if (ids.has(column.id)) errors.push(`${at} repeats the column id "${column.id}".`)
    else ids.add(column.id)
    if (!isNonBlankText(column.name)) errors.push(`${at} needs a name.`)
    else if (names.has(column.name.trim().toLowerCase()))
      errors.push(`${at} repeats the column name "${column.name}".`)
    else names.add(column.name.trim().toLowerCase())
    if (!isOneOf(PDF_CUSTOM_COLUMN_KINDS, column.kind)) {
      errors.push(`${at} needs a text, number, choice, formula or rule kind.`)
      return
    }
    const kind = column.kind
    if (kind === 'choice') {
      const choices = column.choices
      if (
        !Array.isArray(choices) ||
        !choices.length ||
        !choices.every((choice) => typeof choice === 'string') ||
        new Set(choices).size !== choices.length
      )
        errors.push(`${at} needs at least one choice, each once.`)
    } else if (column.choices !== undefined) errors.push(`${at} of kind ${kind} saves no choices.`)
    if (kind === 'formula') {
      if (!isNonBlankText(column.expression)) errors.push(`${at} needs its formula.`)
    } else if (column.expression !== undefined)
      errors.push(`${at} of kind ${kind} saves no formula.`)
    if (kind === 'rule') errors.push(...ruleErrors(column, at))
    else {
      if (column.bands !== undefined) errors.push(`${at} of kind ${kind} saves no bands.`)
      if (column.otherwise !== undefined) errors.push(`${at} of kind ${kind} saves no otherwise.`)
    }
    if (column.split !== undefined) {
      if (kind !== 'number') errors.push(`${at} of kind ${kind} saves no split.`)
      else if (!isOneOf(PDF_CUSTOM_NUMBER_SPLITS, column.split))
        errors.push(`${at} needs a split of share or whole.`)
    }
    if (column.decimals !== undefined) {
      if (kind !== 'number' && kind !== 'formula')
        errors.push(`${at} of kind ${kind} saves no decimals.`)
      else if (!isDecimalPlaces(column.decimals))
        errors.push(`${at} needs decimals from 0 to ${DECIMAL_PLACES_MAX}.`)
    }
    if (column.extra !== undefined && !isImportedExtra(column.extra))
      errors.push(`${at} needs its extra keys as a dictionary.`)
  })
  return errors
}

/**
 * A built-in column, a custom column key naming one of `customIds`, or a zone set's column
 * (`zone:<set id>`; that the set exists is checked with the zones, `zone-validation.ts`).
 */
const isListColumnKey = (value: unknown, customIds: ReadonlySet<string>): boolean => {
  if (isOneOf(PDF_MARKUPS_LIST_COLUMNS, value)) return true
  const setId = typeof value === 'string' ? zoneColumnSetIdOf(value) : null
  if (setId !== null) return isSafeId(setId)
  const sourceId = typeof value === 'string' ? fieldSourceColumnIdOf(value) : null
  if (sourceId !== null) return isSafeId(sourceId)
  const id = typeof value === 'string' ? customColumnIdOf(value) : null
  return id !== null && customIds.has(id)
}
const FILTER_KEYS = keysOf<PdfMarkupsListFilter>()([
  'kinds',
  'subjects',
  'typeIds',
  'pageIds',
  'statusIds',
  'layerIds',
  'authors',
  'zones',
  'overriddenText',
  'text',
])

/** The errors of `records.markupsList`; empty when valid. Stale ids in the filter are allowed. */
export function markupsListSetupErrors(value: unknown): string[] {
  const where = 'The Markups List setup'
  if (!isPlainObject(value)) return ['A PDF document needs its Markups List setup.']
  const errors = unsupported(where, value, SETUP_KEYS)
  errors.push(...customColumnListErrors(value.customColumns, where))
  const customIds = new Set(customColumnsById(value).keys())
  if (!Array.isArray(value.columns) || !value.columns.length)
    errors.push(`${where} needs at least one column.`)
  else {
    const seen = new Set<string>()
    for (const column of value.columns as unknown[]) {
      if (!isPlainObject(column) || !isListColumnKey(column.id, customIds)) {
        errors.push(`${where} has an unknown column.`)
        continue
      }
      errors.push(...unsupported(`A Markups List column`, column, ['id', 'widthPx']))
      const key = column.id as string
      if (seen.has(key)) errors.push(`${where} repeats the column "${key}".`)
      seen.add(key)
      if (column.widthPx !== null && !isPositive(column.widthPx))
        errors.push(`${where} needs a positive column width or none.`)
    }
  }
  if (!isPlainObject(value.filter)) errors.push(`${where} needs its filter.`)
  else {
    const filter = value.filter
    errors.push(...unsupported(`The filter of the Markups List`, filter, FILTER_KEYS))
    for (const key of FILTER_KEYS) {
      if (key === 'text') continue
      if (key === 'overriddenText') {
        if (filter.overriddenText !== undefined && filter.overriddenText !== true)
          errors.push(`${where} needs an Overridden text filter that is on, or none.`)
        continue
      }
      if (key === 'zones') {
        const zones = filter.zones
        if (
          zones !== undefined &&
          (!Array.isArray(zones) ||
            !zones.every(
              (zone) =>
                isPlainObject(zone) &&
                !unsupportedKeys(zone, ['fieldId', 'name']).length &&
                isSafeId(zone.fieldId) &&
                typeof zone.name === 'string',
            ))
        )
          errors.push(`${where} needs a zone filter of fields and names.`)
        continue
      }
      const list = filter[key]
      if (!Array.isArray(list) || !list.every((item) => typeof item === 'string'))
        errors.push(`${where} needs a ${key} filter list.`)
      else if (key === 'kinds' && !list.every((kind) => isOneOf(PDF_MARKUP_KINDS, kind)))
        errors.push(`${where} filters by an unknown kind.`)
    }
    if (typeof filter.text !== 'string') errors.push(`${where} needs a text filter.`)
  }
  if (value.sort !== null) {
    const sort = value.sort
    if (
      !isPlainObject(sort) ||
      unsupportedKeys(sort, ['columnId', 'direction']).length ||
      !isListColumnKey(sort.columnId, customIds) ||
      !isOneOf(PDF_MARKUPS_LIST_SORT_DIRECTIONS, sort.direction)
    )
      errors.push(`${where} needs a sort by a known column or none.`)
  }
  const groupColumn = typeof value.groupBy === 'string' ? customColumnIdOf(value.groupBy) : null
  if (
    !isOneOf(PDF_MARKUPS_LIST_GROUPINGS, value.groupBy) &&
    !(groupColumn !== null && customIds.has(groupColumn))
  )
    errors.push(`${where} needs a known grouping.`)
  return errors
}
