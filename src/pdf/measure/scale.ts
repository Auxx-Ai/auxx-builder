/**
 * Resolving a scale and a measurement's value (brief decisions 2 to 4). Nothing here is saved:
 * `measureValue` is the one function the label, the Inspector, the Markups List and the export
 * call, evaluated live on every draw.
 */
import { type FractionSpan, fractionSpansIn } from '../../geometry/dimension-label-layout'
import type { Point2 } from '../../geometry/vec2'
import type { FractionFormat } from '../../units/length'
import type { PdfCalibration, PdfMeasureFormat } from '../model/calibration'
import { countItemPieces, countRecordOf } from '../model/count-geometry'
import { type PdfDocument, pageRotationOf } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import {
  isMeasurementKind,
  PDF_DIMENSION_MEASUREMENT_KINDS,
  type PdfMeasurementKind,
} from '../model/measurement'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { scaledBandMeasuredLine } from './band'
import {
  bandSpecOf,
  measurementFormat,
  ownValuesOf,
  type PdfMeasurementSettings,
  levelSizeValues,
  resolveMeasurementSettings,
} from './chain'
import { conditionTypeQuantityDef } from './condition-quantities'
import { gridRoundedFormat } from './coordinate-grid'
import { pageCoordinateGridMm } from './page-grids'
import { countFootprintMeasure } from './count-footprint'
import {
  dimensionReferenceQuantities,
  type PdfDimensionTextState,
  dimensionTextState,
} from './dimension-text'
import {
  fieldRefText,
  labelOneLine,
  labelRefFieldId,
  markupRefText,
  type PdfLabelSpan,
  resolveLabel,
} from './label'
import {
  formatMeasureAngle,
  formatMeasureArea,
  formatMeasureLength,
  formatMeasureQuantity,
  formatMeasureSlope,
  formatMeasureVolume,
  formatScaleName,
  formatWaste,
  MEASURE_VALUE_PREFIXES,
  measureLengthFormat,
  NOT_CALIBRATED,
} from './format'
import {
  defaultPerimeterFrom,
  type PdfFormulaQuantity,
  type PdfPerimeterFrom,
} from '../model/measurement-type'
import { applyConditionFormulas, type FormulaScope } from './condition-formulas'
import type { CountFootprintMeasure } from './count-footprint'
import { defaultMeasureFormat } from '../model/factory'
import {
  countedQuantities,
  type MeasuredPolylengthGeometry,
  type PaperMeasure,
  paperMeasure,
  polylengthSteps,
  quantityApplies,
  type RealQuantities,
  realQuantities,
  regionPaperMeasure,
  slopeFactor,
} from './quantities'
import {
  varyingFieldIdsOf,
  varyingIssueText,
  varyingLengthRatio,
  varyingRangesOf,
  varyingRead,
  varyingValuesOf,
  withVaryingMeasures,
} from './varying-read'
import { holesAtRatio, ratioApplied, regionScaledParts } from './region-scale'
import { calibrationsOnPage } from './calibrations-on-page'
import { sideSlopeIssues, sideSlopeOfMarkup } from './side-slope'
import { measureBasis, storedMeasuresOf } from './stored-measures'
import { COUNTS_AS_NAMES } from '../../project-records/fixed-fields'
import { countsAsOf } from '../takeoff/counts-as'
import { volumeOnlyOverlaps } from '../takeoff/volume-overlaps'
import { edgeLengthOfChoice, markupEdgeLengths } from '../takeoff/edge-lengths'
import { firstLevelShare } from '../takeoff/repeat'
import { copiedOf } from '../model/field-copy'

/**
 * The scale at a point of a page: the scale region whose outline contains it (on the edge counts
 * as inside; regions never overlap, so the first in record order wins a shared edge), else the
 * page scale, else `null`.
 */
export function scaleAt(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
  point: Point2,
): PdfCalibration | null {
  let pageScale: PdfCalibration | null = null
  for (const calibration of calibrationsOnPage(document.records.calibrations, pageId)) {
    if (!calibration.region) pageScale ??= calibration
    else if (pointInPolygon(point, calibration.region.outline) !== 'outside') return calibration
  }
  return pageScale
}

/** The calibration id a measurement's own scale reads as (`measurementScale`). */
export const ownScaleCalibrationId = (markupId: string): string => `own:${markupId}`

/**
 * The scale a measurement is measured at: its own scale from an imported file when it carries one
 * (it wins), as a page-wide calibration of its page with the id `ownScaleCalibrationId`; else the
 * scale at its first point (`scaleAt`).
 */
export function measurementScale(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): PdfCalibration | null {
  const own = markup.ownScale
  if (own)
    return {
      id: ownScaleCalibrationId(markup.id),
      pageId: markup.pageId,
      region: null,
      ratio: own.ratio,
      source: own.source,
      format: own.format,
    }
  return scaleAt(document, markup.pageId, measurementFirstPoint(markup))
}

const polar = (center: Point2, radius: number, degrees: number): Point2 => {
  const t = (degrees * Math.PI) / 180
  return {
    x: center.x + radius * Math.cos(t),
    y: center.y + radius * Math.sin(t),
  }
}

/**
 * The point a measurement takes its scale from (M4: its first point). For radius, diameter and
 * arc length, whose center may lie far from the drawing, it is the point on the measured curve:
 * the leader's point, or the arc's start.
 */
export function measurementFirstPoint(markup: PdfMeasurementMarkup): Point2 {
  switch (markup.kind) {
    case 'measure-length':
      return markup.geometry.a
    case 'measure-polylength':
    case 'measure-count':
      return markup.geometry.points[0]
    case 'measure-area':
    case 'measure-perimeter':
      return markup.geometry.loops[0][0]
    case 'measure-angle':
      return markup.geometry.vertex
    case 'measure-radius':
    case 'measure-diameter':
      return polar(markup.geometry.center, markup.geometry.radiusMm, markup.geometry.angleDeg)
    case 'measure-arc-length':
      return polar(markup.geometry.center, markup.geometry.radiusMm, markup.geometry.startDeg)
  }
}

const ARC_SAMPLES = 16

/** The points of the measured geometry that must lie in a measurement's region. */
function measuredPoints(markup: PdfMeasurementMarkup): Point2[] {
  switch (markup.kind) {
    case 'measure-length':
      return [markup.geometry.a, markup.geometry.b]
    case 'measure-polylength':
      return flattenVertices(markup.geometry.points, false)
    case 'measure-area':
    case 'measure-perimeter':
      return markup.geometry.loops.flatMap((loop) => flattenVertices(loop, true))
    case 'measure-count':
      return markup.geometry.points
    case 'measure-angle':
      return [markup.geometry.vertex, markup.geometry.a, markup.geometry.b]
    case 'measure-radius':
      return [markup.geometry.center, measurementFirstPoint(markup)]
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      return [polar(center, radiusMm, angleDeg), polar(center, radiusMm, angleDeg + 180)]
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg } = markup.geometry
      return Array.from({ length: ARC_SAMPLES + 1 }, (_, i) =>
        polar(center, radiusMm, startDeg + (sweepDeg * i) / ARC_SAMPLES),
      )
    }
  }
}

/** A computed issue of a measurement (never saved). */
export interface PdfMeasureIssue {
  code:
    | 'outside-region'
    | 'count-no-scale'
    | 'side-slope-varying'
    | 'varying-incomplete'
    | 'counts-as-no-volume'
    | 'volume-overlap'
  message: string
}

export const OUTSIDE_REGION_MESSAGE = 'Reaches outside its scale region'

/** A sized count with a point on no scale: drawn as its symbol. */
export const COUNT_NO_SCALE_MESSAGE = 'No scale: drawn as a symbol'

/** VF4, VF29: each varying field of an area with no value yet, by name. */
function varyingIssues(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMeasurementMarkup,
): PdfMeasureIssue[] {
  if (markup.kind !== 'measure-area') return []
  const fields = document.records.fields
  return varyingFieldIdsOf(markup, fields).flatMap((id) => {
    const { state } = varyingRead(markup.geometry, id)
    if (state === 'complete') return []
    const name = fields?.find((field) => field.id === id)?.name ?? id
    return [{ code: 'varying-incomplete' as const, message: varyingIssueText(name, state) }]
  })
}

/** VF3: a formula reading `[Area]`, or no depth, under Volume only or Void (case 12). */
export const COUNTS_AS_NO_VOLUME_MESSAGE = (countsAs: string) =>
  `${countsAs} has no volume here. Give it a size, and have a formula read [Solid area], not [Area].`

/** VF6's warning, with the amount; the estimator adjusts with an add or deduct. */
export const VOLUME_OVERLAP_MESSAGE = (shapes: number, area: string, volume: string) =>
  `Overlaps ${shapes === 1 ? 'a Volume only shape' : `${shapes} Volume only shapes`} by ${area}: ${volume} counted twice`

/** What Counts as warns of (VF3, VF6), for a value with `quantities`. */
function countsAsIssues(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  quantities: RealQuantities | null,
  format: PdfMeasureFormat | null,
): PdfMeasureIssue[] {
  const countsAs = quantities?.countsAs
  if (!countsAs) return []
  const out: PdfMeasureIssue[] = []
  if (!quantities.volumeMm3)
    out.push({
      code: 'counts-as-no-volume',
      message: COUNTS_AS_NO_VOLUME_MESSAGE(COUNTS_AS_NAMES[countsAs]),
    })
  const overlaps = countsAs === 'volumeOnly' ? volumeOnlyOverlaps(document, markup.id) : []
  if (overlaps.length && format)
    out.push({
      code: 'volume-overlap',
      message: VOLUME_OVERLAP_MESSAGE(
        overlaps.length,
        formatMeasureArea(
          overlaps.reduce((sum, overlap) => sum + overlap.areaMm2, 0),
          format,
        ),
        formatMeasureVolume(
          overlaps.reduce((sum, overlap) => sum + overlap.volumeMm3, 0),
          format,
        ),
      ),
    })
  return out
}

/** The no-scale warning of a sized count (`footprint`) with a point that has no scale under it. */
function countScaleIssues(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  footprint: unknown,
): PdfMeasureIssue[] {
  if (markup.kind !== 'measure-count' || !footprint || markup.ownScale) return []
  return markup.geometry.points.some((p) => !scaleAt(document, markup.pageId, p))
    ? [{ code: 'count-no-scale', message: COUNT_NO_SCALE_MESSAGE }]
    : []
}

/** The written values of a measurement in its scale's format; absent where the kind has none. */
export interface PdfMeasureText {
  /** The main value (`24′-0″`, `576.00 ft²`, `12`, `45.0°`, `R 2′-0″`), or `Not calibrated`. */
  main: string
  /**
   * The label as shown on one line (`Wall: 24′-0″`), else the main value when it shows nothing:
   * the Inspector's, the list's and `/Contents`.
   */
  label: string
  /**
   * The lines the label draws (`resolveLabel`): none for an empty label.
   */
  lines: string[]
  /** How many of `lines` stand above a dimension's dimension line (LB11); all for other kinds. */
  above: number
  /** The line of `lines` holding the value (`[value]`); -1 without one. */
  valueLine: number
  /**
   * The fractions of the label's lengths drawn stacked (the length format's Fractions `diagonal` or
   * `horizontal`): where they stand in `lines`. Absent when inline, or no length has a fraction.
   */
  fractions?: StackedFractions
  length?: string
  area?: string
  wallArea?: string
  /** A Linear band's plan area. */
  planArea?: string
  volume?: string
  /** A sized count: footprint area, perimeter and contact area. */
  footprintArea?: string
  footprintPerimeter?: string
  contactArea?: string
  /** A sized count with attached faces (TF3): the area to deduct on the wall. */
  wallDeduct?: string
  count?: string
  angle?: string
  slope?: string
  waste?: string
  /** The scale used (`1/4″ = 1′-0″ · Detail 5`, `Not calibrated`). */
  scale: string
}

/** Everything known about one measurement's value. */
export interface PdfMeasureValue {
  kind: PdfMeasurementKind
  /**
   * Its own scale (`ownScale`) when it has one, else the scale at its first point; `null`: not
   * calibrated.
   */
  scale: PdfCalibration | null
  /** Whether `scale` is the measurement's own scale from an imported file. */
  ownScale: boolean
  /**
   * The format values are written in (the scale's, its length fields overridden by the type's and
   * the measurement's own, `measurementFormat`), `null` without a scale; a sized count without a
   * scale writes its real quantities in `fallbackMeasureFormat`.
   */
  format: PdfMeasureFormat | null
  /** Count and angle need no scale and always have values. */
  scaled: boolean
  settings: PdfMeasurementSettings
  paper: PaperMeasure
  /**
   * The paper measure with the scales applied (real mm and mm², before slope and waste): one ratio,
   * or for a chain across scale regions the scale under each part (`scaledMeasure`). Equal to
   * `paper` without a scale.
   */
  measured: PaperMeasure
  /** Real quantities with slope and waste; `null` when the kind needs a scale and has none. */
  quantities: RealQuantities | null
  issues: PdfMeasureIssue[]
  text: PdfMeasureText
  /** A dimension's text beyond its label; absent otherwise. */
  dimensionText?: PdfDimensionTextState
  /** The clockwise rotation its page is shown at, which its label reads against (LB28). */
  pageRotationDeg: number
}

const UNSCALED_KINDS: readonly PdfMeasurementKind[] = ['measure-count', 'measure-angle']

const isDimensionKind = (kind: PdfMeasurementKind): boolean =>
  (PDF_DIMENSION_MEASUREMENT_KINDS as readonly string[]).includes(kind)

/** The format of an unscaled value with no scale (only the angle's decimals are read). */
const UNSCALED_ANGLE_DECIMALS = 1

/** Kinds measured at the scale under each part (`scaledMeasure`). */
const PER_PART_KINDS: readonly PdfMeasurementKind[] = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
]

const isPerPart = (markup: PdfMeasurementMarkup) =>
  !markup.ownScale && PER_PART_KINDS.includes(markup.kind)

/**
 * Whether the measured geometry leaves the region the scale came from (M4 warning). A chain
 * measured per part (`scaledMeasure`) warns only where a part has no scale under it at all (it is
 * then measured at the scale under the first point).
 */
function outsideIssues(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  scale: PdfCalibration | null,
) {
  const issue = [{ code: 'outside-region' as const, message: OUTSIDE_REGION_MESSAGE }]
  if (isPerPart(markup)) {
    if (!scale?.region) return []
    return measuredPoints(markup).some((p) => !scaleAt(document, markup.pageId, p)) ? issue : []
  }
  const outline = scale?.region?.outline
  if (!outline) return []
  const outside = measuredPoints(markup).some((p) => pointInPolygon(p, outline) === 'outside')
  return outside ? issue : []
}

/**
 * The paper measure with the scales applied (real mm and mm²): `scale.ratio` throughout, except for
 * a polylength, area or perimeter without a scale of its own on a page with scale regions, whose
 * segments are measured at the scale under their midpoints and whose filled area is clipped by the
 * regions (`region-scale.ts`; A1 follow-up).
 */
export function scaledMeasure(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  scale: PdfCalibration,
  paper: PaperMeasure,
  perimeterFrom: PdfPerimeterFrom,
): PaperMeasure {
  const uniform = ratioApplied(paper, scale.ratio)
  if (!isPerPart(markup)) return uniform
  const calibrations = document.records.calibrations
  const onPage = [...calibrationsOnPage(calibrations, markup.pageId)]
  if (!onPage.some((c) => c.region)) return uniform
  const at = (point: Point2) => scaleAt(document, markup.pageId, point)
  switch (markup.kind) {
    case 'measure-polylength': {
      const parts = regionScaledParts(markup.geometry, onPage, calibrations, scale, at)
      return { ...uniform, lengthMm: parts.chainMm ?? uniform.lengthMm }
    }
    case 'measure-area':
    case 'measure-perimeter': {
      const parts = regionScaledParts(markup.geometry, onPage, calibrations, scale, at)
      const area = paper.areaMm2 ?? paper.enclosedAreaMm2 ?? 0
      if (!parts.lengths || parts.areaRatio2 === null) return uniform
      const measured = regionPaperMeasure(
        markup.kind,
        area * parts.areaRatio2,
        parts.lengths,
        perimeterFrom,
      )
      // An area's holes: each at the scale under its center.
      if (paper.holes)
        measured.holes = holesAtRatio(paper.holes, (point) => (at(point) ?? scale).ratio)
      return measured
    }
    default:
      return uniform
  }
}

/**
 * The markup a value is measured on: for a Linear drawn as a band, the band's centerline in place
 * of its path, so its justification never changes a quantity; else `markup` itself. Segments of
 * different justification (B15) are measured each on its own centerline: the square steps between
 * them are named in the geometry's `steps` (`MeasuredPolylengthGeometry`).
 */
export function bandMeasuredMarkup(
  markup: PdfMeasurementMarkup,
  settings: Pick<PdfMeasurementSettings, 'type'>,
  scale: Pick<PdfCalibration, 'ratio'>,
): PdfMeasurementMarkup {
  if (markup.kind !== 'measure-polylength') return markup
  const points = markup.geometry.points
  const line = scaledBandMeasuredLine(points, settings.type, scale.ratio, markup.overrides)
  if (!line) return markup
  const geometry: MeasuredPolylengthGeometry = {
    ...markup.geometry,
    points: line.points,
  }
  // A Linear's piece names the path's segments of the other value sets: they are left out at the
  // segments the band measures them on, beside the band's own joint steps.
  const others = polylengthSteps(markup.geometry).flatMap((index) => {
    const start = line.segmentStarts[index]
    return start === undefined ? [] : [start]
  })
  const steps = [...new Set([...line.steps, ...others])].sort((a, b) => a - b)
  if (steps.length) geometry.steps = steps
  else delete geometry.steps
  return { ...markup, geometry }
}

function mainText(
  kind: PdfMeasurementKind,
  q: RealQuantities,
  format: PdfMeasureFormat | null,
): string {
  // VF3: its Area, Length or Count reads 0, and it is there for its volume.
  if (q.countsAs && q.volumeMm3 !== undefined && format)
    return formatMeasureVolume(q.volumeMm3, format)
  if (kind === 'measure-count') return String(q.count ?? 0)
  if (kind === 'measure-angle')
    return formatMeasureAngle(q.angleRad ?? 0, format?.angleDecimals ?? UNSCALED_ANGLE_DECIMALS)
  if (!format) return NOT_CALIBRATED
  if (kind === 'measure-area') return formatMeasureArea(q.areaMm2 ?? 0, format)
  const length = formatMeasureLength(q.lengthMm ?? 0, format)
  if (kind === 'measure-radius' || kind === 'measure-diameter' || kind === 'measure-arc-length')
    return `${MEASURE_VALUE_PREFIXES[kind]} ${length}`
  return length
}

/** A label's stacked fractions: where they stand in its lines and how they are stacked. */
export interface StackedFractions {
  format: Exclude<FractionFormat, 'inline'>
  spans: FractionSpan[]
}

/**
 * The fractions of `lines` stacked as `format`'s length format asks: every `n/d` the lengths of
 * the label write (`lengths`: the value, a length quantity, a length input or formula), never one
 * of the label's own text or another reference (a type named `1/2 Gyp`). Null when inline or
 * without one.
 */
export function stackedFractionsOf(
  lines: readonly string[],
  lengths: readonly PdfLabelSpan[] | undefined,
  format: PdfMeasureFormat | null,
): StackedFractions | null {
  const stacking = (format && measureLengthFormat(format).fractionFormat) || 'inline'
  if (stacking === 'inline' || !lengths?.length) return null
  const spans = lengths.flatMap(({ line, start, end }) =>
    line < lines.length
      ? fractionSpansIn(lines[line], start, end).map((span) => ({ line, ...span }))
      : [],
  )
  return spans.length ? { format: stacking, spans } : null
}

/** `fractions` in a block of a label's lines from `first` on: their lines counted from there. */
export function fractionsFrom(
  fractions: StackedFractions | null | undefined,
  first: number,
): StackedFractions | null {
  const spans = (fractions?.spans ?? [])
    .filter((span) => span.line >= first)
    .map((span) => ({ ...span, line: span.line - first }))
  return fractions && spans.length ? { format: fractions.format, spans } : null
}

/** Kinds whose main value is no length (its text never stacks a fraction). */
const NON_LENGTH_MAIN_KINDS: readonly PdfMeasurementKind[] = [
  'measure-area',
  'measure-count',
  'measure-angle',
]

/**
 * A measurement's label resolved: `[value]` the main value, `[type]` and `[name]` the type's (the
 * condition's) name, `[q:n]` the condition's Quantity n (Quantity 1 the main value; one the object
 * has no value of the main value too), a takeoff field (`[field:<id>]`, and `[list:Name]` /
 * `[zone:…]` written before fields) by the one order, a length in the measurement's format, the
 * rest as every markup's.
 */
function measurementLabel(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  settings: PdfMeasurementSettings,
  main: string,
  quantities: RealQuantities | null,
  format: PdfMeasureFormat | null,
) {
  // The main value, marked a length where it is one (its fraction may stack).
  const mainRef = NON_LENGTH_MAIN_KINDS.includes(markup.kind) ? main : { length: main }
  return resolveLabel(
    settings.labelText,
    (ref) => {
      switch (ref.kind) {
        case 'value':
          return mainRef
        case 'type':
        case 'name':
          return settings.type.name
        case 'quantity': {
          if (ref.number === 1 || !quantities) return mainRef
          const def = conditionTypeQuantityDef(settings.type, ref.number)
          const picked = def?.pick(quantities)
          if (!def || picked === undefined) return mainRef
          if (def.quantity === 'count') return String(picked)
          if (!format) return mainRef
          const written = formatMeasureQuantity(picked, def.quantity, format)
          return def.quantity === 'length' ? { length: written } : written
        }
        case 'field':
        case 'list':
        case 'zone': {
          const fieldId = labelRefFieldId(document, ref)
          if (fieldId === undefined) return null
          return fieldRefText(
            document,
            markup,
            fieldId,
            format ? (mm) => formatMeasureLength(mm, format) : undefined,
          )
        }
        default:
          return markupRefText(document, markup, ref)
      }
    },
    isDimensionKind(markup.kind),
  )
}

/**
 * The format values without a scale of their own are written in (a sized count on an uncalibrated
 * page): the first page scale of the document in page order, else its first calibration, else feet
 * and inches.
 */
export function fallbackMeasureFormat(document: PdfDocument): PdfMeasureFormat {
  const calibrations = document.records.calibrations
  for (const page of document.pages) {
    const pageScale = calibrations.find((c) => c.pageId === page.id && !c.region)
    if (pageScale) return pageScale.format
  }
  return calibrations[0]?.format ?? defaultMeasureFormat('imperial')
}

/** A formula's value in the format of what it is; a number as it is. */
export function writtenFormula(
  value: number,
  quantity: PdfFormulaQuantity | undefined,
  format: PdfMeasureFormat | null,
): string {
  if (quantity === 'length' || quantity === 'area' || quantity === 'volume')
    return format ? formatMeasureQuantity(value, quantity, format) : ''
  return String(Math.round(value * 1000) / 1000)
}

/** `text`'s quantity values as `quantities` write them in `format`. */
function writeQuantityTexts(
  text: PdfMeasureText,
  quantities: RealQuantities | null,
  format: PdfMeasureFormat | null,
): void {
  if (quantities && format) {
    if (quantities.lengthMm !== undefined)
      text.length = formatMeasureLength(quantities.lengthMm, format)
    if (quantities.areaMm2 !== undefined) text.area = formatMeasureArea(quantities.areaMm2, format)
    if (quantities.wallAreaMm2 !== undefined)
      text.wallArea = formatMeasureArea(quantities.wallAreaMm2, format)
    if (quantities.planAreaMm2 !== undefined)
      text.planArea = formatMeasureArea(quantities.planAreaMm2, format)
    if (quantities.volumeMm3 !== undefined)
      text.volume = formatMeasureVolume(quantities.volumeMm3, format)
    if (quantities.footprintAreaMm2 !== undefined)
      text.footprintArea = formatMeasureArea(quantities.footprintAreaMm2, format)
    if (quantities.footprintPerimeterMm !== undefined)
      text.footprintPerimeter = formatMeasureLength(quantities.footprintPerimeterMm, format)
    if (quantities.contactAreaMm2 !== undefined)
      text.contactArea = formatMeasureArea(quantities.contactAreaMm2, format)
    if (quantities.wallDeductAreaMm2 !== undefined)
      text.wallDeduct = formatMeasureArea(quantities.wallDeductAreaMm2, format)
  }
  if (quantities?.count !== undefined) text.count = String(quantities.count)
}

/**
 * What a measurement's formula fields read beside its measures: the document's fields and folders,
 * the object's own values (`fields`) and the sizes in force.
 */
export const formulaScope = (
  document: Pick<PdfDocument, 'records'>,
  settings: PdfMeasurementSettings,
  markup: PdfMeasurementMarkup,
  footprint: CountFootprintMeasure | null,
): FormulaScope => ({
  type: settings.type,
  setup: document.records,
  own: ownValuesOf(markup),
  varying: {
    ...varyingValuesOf(markup, document.records.fields),
    // PLV21: a Height or Deduct given by a level reads as the geometry does.
    ...levelSizeValues(document, settings),
  },
  varyingRanges: varyingRangesOf(markup, document.records.fields),
  countsAs: countsAsOf(document, markup),
  depthMm: settings.quantities.depthMm,
  heightMm: settings.quantities.heightMm,
  deductMm: settings.quantities.deductMm,
  wastePercent: settings.quantities.wastePercent,
  band: bandSpecOf(settings.type, markup.overrides),
  footprint,
  rowsWhole: () => rowsWholeQuantities(document as PdfDocument, markup),
  // `[First level count]` and `[Edge length · F: C]`, as the port's measures give them.
  firstLevelShare: (edges) => {
    // A copy is read against the object it is a copy of, which holds every level (F11).
    const copied = copiedOf(markup)
    return firstLevelShare(
      document as PdfDocument,
      copied?.of ?? markup,
      undefined,
      copied?.copy,
      edges,
    )
  },
  edgeLengthByTag: (fieldId, choiceId) => {
    const lengths = markupEdgeLengths(document as PdfDocument, markup)
    return lengths ? edgeLengthOfChoice(document, lengths, fieldId, choiceId) : undefined
  },
})

/**
 * OP11, OP36: the drawing's quantities of the whole object `markup` is of, one per piece it is drawn
 * in: its record's pieces and, for a seam-linked item, every sheet's. No formula runs here, so a formula
 * that reads a Rows total can ask for them from inside `applyConditionFormulas`.
 */
function rowsWholeQuantities(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): RealQuantities[] {
  const record = countRecordOf(markup)
  const records = record.seamItemId
    ? document.records.markups.filter(
        (other) =>
          other.seamItemId === record.seamItemId &&
          other.kind === record.kind &&
          (other as { typeId?: string }).typeId === (record as { typeId?: string }).typeId,
      )
    : [record]
  return records
    .flatMap((each) => countItemPieces(each))
    .flatMap((piece) => drawnQuantitiesOf(document, piece as PdfMeasurementMarkup) ?? [])
}

/** What `measureValue` measures, up to the quantities before any formula field. */
function measuredBase(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const settings = resolveMeasurementSettings(document, markup)
  const scale = measurementScale(document, markup)
  // A sized count: real sizes, so its quantities need no scale.
  const footprint = markup.kind === 'measure-count' ? countFootprintMeasure(settings.type) : null
  const scaled = !UNSCALED_KINDS.includes(markup.kind)
  const perimeterFrom = settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
  // A record read from a project sheet's index: its measures when they were taken under these
  // inputs (`stored-measures.ts`), else measured as always.
  const kept = storedMeasuresOf(markup)
  const reuse =
    kept?.basis === measureBasis(perimeterFrom, bandSpecOf(settings.type, markup.overrides), scale)
  const measuredMarkup = reuse || !scale ? markup : bandMeasuredMarkup(markup, settings, scale)
  const paper = reuse ? kept!.paper : paperMeasure(measuredMarkup, perimeterFrom)
  const measured = reuse
    ? kept!.measured
    : scale
      ? scaledMeasure(document, measuredMarkup, scale, paper, perimeterFrom)
      : paper
  return { settings, scale, footprint, scaled, paper, measured }
}

/** The quantities of `base`'s markup before any formula field; null with no scale it needs. */
function drawnQuantities(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  { settings, scale, footprint, scaled, paper, measured }: ReturnType<typeof measuredBase>,
): RealQuantities | null {
  if (scaled && !scale) return null
  return countedQuantities(
    withVaryingMeasures(
      realQuantities(
        markup.kind,
        measured,
        1,
        settings.quantities,
        bandSpecOf(settings.type, markup.overrides),
        footprint,
        sideSlopeOfMarkup(
          document,
          markup,
          settings.type,
          settings.quantities.depthMm,
          scale?.ratio,
        ),
      ),
      markup,
      document.records,
      settings.quantities.depthMm,
      varyingLengthRatio(paper, measured, scale?.ratio),
      quantityApplies('slopeRad', markup.kind) ? slopeFactor(settings.quantities.slopeRad) : 1,
    ),
    countsAsOf(document, markup),
  )
}

const drawnQuantitiesOf = (document: PdfDocument, markup: PdfMeasurementMarkup) =>
  drawnQuantities(document, markup, measuredBase(document, markup))

/**
 * What `measureValue` measures before any text: the chain's settings, the scale, the paper and real
 * measures and the quantities with the formula fields in. The field resolver reads it
 * (`field-values.ts`), so a label that reads a field never asks for the label again.
 */
export function measuredQuantities(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const base = measuredBase(document, markup)
  const drawn = drawnQuantities(document, markup, base)
  const quantities =
    drawn &&
    applyConditionFormulas(drawn, formulaScope(document, base.settings, markup, base.footprint))
  return { ...base, quantities }
}

/**
 * A measurement's value (brief decision 2): its own scale or the scale at its first point, the type chain's
 * settings, every quantity of the plan's table, the outside-region warning and the written values.
 */
export function measureValue(document: PdfDocument, markup: PdfMeasurementMarkup): PdfMeasureValue {
  const { settings, scale, footprint, scaled, paper, measured, quantities } = measuredQuantities(
    document,
    markup,
  )
  const scaleFormat = scale?.format ?? (footprint ? fallbackMeasureFormat(document) : null)
  const dimension = isDimensionKind(markup.kind)
  // A dimension is no finer than the page can hold ("Rounding to the sheet's grid"); the type's and
  // the measurement's own format go over the scale's (schemas 37 and 72).
  const format =
    scaleFormat &&
    measurementFormat(
      dimension && scale
        ? gridRoundedFormat(scaleFormat, pageCoordinateGridMm(markup.pageId), scale.ratio)
        : scaleFormat,
      settings,
    )
  const main = quantities ? mainText(markup.kind, quantities, format) : NOT_CALIBRATED
  const resolved = measurementLabel(document, markup, settings, main, quantities, format)
  const shown = labelOneLine(resolved.lines)
  // DE12 (LB4): the value a label without the value was written at, written as `main` is now (''
  // when it had a value and has none now, so it differs).
  const saved = dimension && resolved.valueLine < 0 ? markup.labelReference : undefined
  const reference = !saved
    ? null
    : saved.measuredMm === undefined
      ? NOT_CALIBRATED
      : quantities
        ? mainText(markup.kind, dimensionReferenceQuantities(markup.kind, saved.measuredMm), format)
        : ''
  const text: PdfMeasureText = {
    main,
    label: shown || main,
    lines: resolved.lines,
    above: resolved.above,
    valueLine: resolved.valueLine,
    scale: formatScaleName(scale),
  }
  const fractions = stackedFractionsOf(resolved.lines, resolved.lengths, format)
  if (fractions) text.fractions = fractions
  writeQuantityTexts(text, quantities, format)
  if (quantities?.angleRad !== undefined) text.angle = main
  const { slopeRad, wastePercent } = settings.quantities
  if (format && slopeRad && quantityApplies('slopeRad', markup.kind))
    text.slope = formatMeasureSlope(slopeRad, format)
  if (wastePercent && quantityApplies('wastePercent', markup.kind))
    text.waste = formatWaste(wastePercent)
  return {
    kind: markup.kind,
    scale,
    ownScale: !!markup.ownScale,
    format,
    scaled,
    settings,
    paper,
    measured,
    quantities,
    pageRotationDeg: pageRotationOf(document, markup.pageId),
    issues: scaled
      ? [
          ...outsideIssues(document, markup, scale),
          ...sideSlopeIssues(
            document,
            markup,
            settings.type,
            settings.quantities.depthMm,
            scale?.ratio,
          ),
          ...varyingIssues(document, markup),
          ...countsAsIssues(document, markup, quantities, format),
        ]
      : [
          ...countScaleIssues(document, markup, footprint),
          ...countsAsIssues(document, markup, quantities, format),
        ],
    text,
    ...(dimension
      ? {
          dimensionText: dimensionTextState(resolved.valueLine >= 0, shown, main, reference),
        }
      : {}),
  }
}

/**
 * The quantities of the pieces of one count or Linear, summed: their kinds' fields only (no hole, no
 * loop).
 */
export function summedPieceQuantities(
  list: readonly (RealQuantities | null)[],
): RealQuantities | null {
  const reals = list.filter((real): real is RealQuantities => !!real)
  if (!reals.length) return null
  const out: RealQuantities = {}
  const keys = [
    'count',
    'drawnCount',
    'solidAreaMm2',
    'footprintAreaMm2',
    'footprintPerimeterMm',
    'contactAreaMm2',
    'wallAreaMm2',
    'wallDeductAreaMm2',
    'volumeMm3',
    'lengthMm',
    'planAreaMm2',
    'segmentCount',
  ] as const
  for (const real of reals) {
    for (const key of keys)
      if (real[key] !== undefined) out[key] = (out[key] ?? 0) + (real[key] ?? 0)
    for (const [name, value] of Object.entries(real.formulas ?? {}))
      (out.formulas ??= {})[name] = (out.formulas[name] ?? 0) + value
    if (real.formulaQuantities)
      out.formulaQuantities = { ...out.formulaQuantities, ...real.formulaQuantities }
  }
  return out
}

/**
 * A measurement's value over all of it: `measureValue`, but for a count whose items, or a Linear
 * whose segments, hold their own values its quantities are its pieces' sum and its written values
 * follow, so what shows or sums one record is right. The rest is the record's: its settings, its
 * scale, its whole paper measure, and its label, which reads the record's own values ("Known
 * limits").
 */
export function wholeMeasureValue(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): PdfMeasureValue {
  const value = measureValue(document, markup)
  const pieces = countItemPieces(markup)
  if (pieces[0] === markup) return value
  const quantities = summedPieceQuantities(
    pieces.map((piece) => measureValue(document, piece).quantities),
  )
  const {
    length: _length,
    area: _area,
    wallArea: _wallArea,
    planArea: _planArea,
    volume: _volume,
    footprintArea: _footprintArea,
    footprintPerimeter: _footprintPerimeter,
    contactArea: _contactArea,
    wallDeduct: _wallDeduct,
    count: _count,
    ...written
  } = value.text
  const text: PdfMeasureText = written
  writeQuantityTexts(text, quantities, value.format)
  return { ...value, quantities, text }
}

/** A markup that is a measurement. */
export const isMeasurementMarkup = (markup: PdfMarkup): markup is PdfMeasurementMarkup =>
  isMeasurementKind(markup.kind)

/**
 * The format a group's total is written in (brief decision 4): that of the group's first
 * measurement by creation date (ties by id) that has a scale (its scale's, with its type's and own
 * format, `measurementFormat`), so a total does not change its units when the list is
 * re-sorted; `null` when no measurement in it is calibrated.
 */
export function totalFormat(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
): PdfMeasureFormat | null {
  const measurements = markups
    .filter(isMeasurementMarkup)
    .sort((a, b) =>
      a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? -1 : 1,
    )
  for (const markup of measurements) {
    const scale = measurementScale(document, markup)
    if (scale) return measurementFormat(scale.format, resolveMeasurementSettings(document, markup))
  }
  return null
}
