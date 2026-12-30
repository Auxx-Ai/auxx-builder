/**
 * The Inspector's Measurement section over one or several measurements (PDF-3 brief, P3-n): the
 * type, the label, every quantity with where its setting comes from (the type, or an own value),
 * the scale used, the outside-region warning and Mixed where the measurements differ. Values are
 * never saved: they come from `wholeMeasureValue` (brief decision 2). Edits of own values are
 * `setMeasurementOverridesMutation`, Reset to type is `resetMeasurementsToTypeMutation`, the Type
 * field `setMeasurementsTypeMutation` (P3-k). Height is a field (`input-height`): the Fields
 * section's row reads and writes it, a count item's included (F17).
 *
 * Also the page section's scale (`pageScaleState`): the page scale and the page's scale regions.
 */
import type { OverrideState } from '../../ui/components/override-dot'
import { isTakeoffKind } from '../model/takeoff'
import { MM_PER_POINT } from '../../units/paper'
import { endMarkArrowMm } from '../markups/render/measure-drawing'
import {
  type FractionFormat,
  type ImperialNotation,
  isFractionUnits,
  type LengthUnits,
} from '../../units/length'
import type { PdfLinePattern } from '../../model/sketch'
import {
  isBandMeasurement,
  measurementTypesOfKind,
  type PdfMeasurementValuesPatch,
} from '../commands/measurement-types'
import type { PdfLabelFontPatch } from '../model/label-font'
import { FOLLOW_LINE_LABEL } from '../markup-types/label-font-fields'
import type { PdfLabelLook } from './label-row'
import { dimensionStaleMessage } from '../measure/dimension-text'
import { hasSegmentJustifications } from '../measure/band-sides'
import {
  bandSegmentJustifications,
  bandSpecOf,
  isDimensionMeasurementKind,
  type PdfMeasurementField,
  type PdfMeasurementSettings,
  typeQuantityFields,
} from '../measure/chain'
import { formatScaleName, measureLengthFormat, NOT_CALIBRATED } from '../measure/format'
import { precisionField, precisionValue } from '../measure/length-format-rows'
import { isMeasurementMarkup, type PdfMeasureValue, wholeMeasureValue } from '../measure/scale'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfFontFamily, PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfCountSymbol, PdfMeasureEndMark, PdfMeasurementKind } from '../model/measurement'
import {
  defaultPerimeterFrom,
  isSizedCountType,
  LENGTH_FORMAT_KINDS,
  type PdfBandJustification,
  type PdfMeasurementQuantity,
  type PdfPerimeterFrom,
} from '../model/measurement-type'
import type { PdfFieldState } from './markup-fields'
import { fillPatternFieldState, type PdfFillPatternFieldState } from '../model/fill-pattern-edit'

/** A chain value over the measurements it applies to, with how many set it themselves. */
export interface PdfChainFieldState<V> extends PdfFieldState<V> {
  field: PdfMeasurementField
  /** `all`: every one sets its own value; `some`: some do; `none`: all follow their type. */
  overridden: OverrideState
}

/** The Pattern row of measurements: its parts and how many set the pattern themselves. */
export interface PdfFillPatternChainState {
  field: PdfMeasurementField
  overridden: OverrideState
  state: PdfFillPatternFieldState
}

/** Whether a measurement draws a fill pattern: an Area, or a count with a sized shape. */
export const measurementTakesFillPattern = (
  kind: PdfMeasurementKind,
  settings: PdfMeasurementSettings,
): boolean =>
  kind === 'measure-area' || (kind === 'measure-count' && isSizedCountType(settings.type))

/** The Suffix and Replace of the selected dimensions. */
export interface PdfDimensionTextFieldStates {
  /** The selected dimensions (the commands' ids). */
  ids: string[]
  /** DE12 (LB4): the stale guard's message over the dimensions whose value changed; null: none. */
  stale: string | null
}

/** One computed quantity row (read-only). */
export interface PdfQuantityRow {
  key: PdfQuantityRowKey
  label: string
  /** The written value, `Mixed` when the measurements differ. */
  value: string
  mixed: boolean
}
export type PdfQuantityRowKey =
  | 'length'
  | 'area'
  | 'wallArea'
  | 'planArea'
  | 'volume'
  | 'footprintArea'
  | 'footprintPerimeter'
  | 'contactArea'
  | 'wallDeduct'
  | 'count'
  | 'angle'
  | 'slope'
  | 'waste'

export interface PdfMeasurementFieldStates {
  /** The selected measurements. */
  count: number
  /** Every selected markup is a measurement (the generic Appearance section is not shown). */
  onlyMeasurements: boolean
  /** The kind, when every measurement is of one kind; null for several kinds. */
  kind: PdfMeasurementKind | null
  anyLocked: boolean
  /** The Type field (one kind only), with its options (Default first, then by name). */
  typeId: PdfFieldState<string> | null
  typeOptions: { value: string; label: string }[]
  /** The main value as the label writes it without the prefix (`24′-0″`, `Not calibrated`). */
  value: PdfFieldState<string>
  /**
   * What the label shows (`Wall: 24′-0″`); a dimension with Replace on adds its measured value (`EQ
   * (measured 12′-3″)`).
   */
  labelText: PdfFieldState<string>
  quantities: PdfQuantityRow[]
  /** The scale used (`1/4″ = 1′-0″ · Detail 5`, `Not calibrated`). */
  scale: PdfFieldState<string>
  /**
   * Where the scale comes from: `Page scale`, `Scale region`, `None`, or `Own scale (from file)`
   * for an imported measurement that keeps its file's scale (`PdfMeasureValue.ownScale`).
   */
  scaleSource: PdfFieldState<string>
  /** Some measurement needs a scale and has none (offer Calibrate). */
  notCalibrated: boolean
  /** The outside-region warning, or null. */
  warning: string | null
  /**
   * The format typed real lengths and slopes use: the measurements' (`PdfMeasureValue.format`, the
   * scale's with the type's and own length format) when all share one, else null.
   */
  format: PdfMeasureFormat | null
  /**
   * The Format rows (schema 37) over the measurements that write real lengths (a kind of
   * `LENGTH_FORMAT_KINDS` with a scale; a count only with a size); null when none does. Precision
   * only when they share their units, Fractions and Notation only in feet and inches.
   */
  lengthFormat: PdfLengthFormatStates | null
  // The chain values (each with its override mark).
  subject: PdfChainFieldState<string>
  strokeColor: PdfChainFieldState<string | null>
  fillColor: PdfChainFieldState<string | null> | null
  /**
   * The fill pattern of Areas and sized counts: the Pattern row's parts, with one mark over the
   * whole pattern; null when none of them draws one.
   */
  fillPattern: PdfFillPatternChainState | null
  opacity: PdfChainFieldState<number>
  /** The fill color's; null where `fillColor` is. */
  fillOpacity: PdfChainFieldState<number> | null
  lineWidthMm: PdfChainFieldState<number>
  linePattern: PdfChainFieldState<PdfLinePattern>
  lineEnds: PdfChainFieldState<PdfMeasureEndMark> | null
  /**
   * The dimensions' end mark size, paper mm (null: Auto), with what Auto draws now (`autoMm`, the
   * first dimension's text height × `MEASURE_DRAWING.arrow`, where the slider rests). Null when no
   * dimension is selected.
   */
  endMarkSize: PdfEndMarkSizeState | null
  textSizePt: PdfChainFieldState<number>
  /** Null: the label follows the line (schema 56). */
  textColor: PdfChainFieldState<string | null>
  textBold: PdfChainFieldState<boolean>
  textItalic: PdfChainFieldState<boolean>
  /** Schema 56. */
  textFamily: PdfChainFieldState<PdfFontFamily>
  /** Null: none. */
  textBackground: PdfChainFieldState<string | null>
  /**
   * The label's text in force, with its override mark (the Label field reads `labelFieldState`).
   */
  label: PdfChainFieldState<string>
  /** The stale guard over the selected dimensions (LB4); null when none is one. */
  dimensionText: PdfDimensionTextFieldStates | null
  countSymbol: PdfChainFieldState<PdfCountSymbol> | null
  countSizeMm: PdfChainFieldState<number> | null
  /**
   * The Justification of the selected Linear measurements whose condition draws a band, or null
   * when none does; Mixed too for one band whose segments differ (B16). `bandIds` are theirs (the
   * command's ids).
   */
  justification: PdfChainFieldState<PdfBandJustification> | null
  bandIds: string[]
  depthMm: PdfChainFieldState<number | null> | null
  deductMm: PdfChainFieldState<number | null> | null
  slopeRad: PdfChainFieldState<number | null> | null
  wastePercent: PdfChainFieldState<number> | null
  perimeterFrom: PdfChainFieldState<PdfPerimeterFrom> | null
  /** Some measurement sets an own value (Reset to type is offered). */
  anyOverridden: boolean
  /** How many measurements set an own value: the Type row's override mark (Reset to type). */
  ownValues: 'none' | 'some' | 'all'
  /** How many values the measurements set themselves, each counted once (the Type picker's badge). */
  ownFieldCount: number
}

/** The End marks row's size: the chain value and what Auto draws (`endMarkArrowMm`). */
export interface PdfEndMarkSizeState extends PdfChainFieldState<number | null> {
  autoMm: number
}

/** The Format rows of measurements (each with its override mark). */
export interface PdfLengthFormatStates {
  units: PdfChainFieldState<LengthUnits>
  /** The shared units' precision (`precisionValue`); null when the units differ. */
  precision: PdfChainFieldState<string> | null
  fractionFormat: PdfChainFieldState<FractionFormat> | null
  imperialNotation: PdfChainFieldState<ImperialNotation> | null
}

/** The labels of the quantity rows; the length row is named after the kind. */
export const QUANTITY_ROW_LABELS: Readonly<Record<PdfQuantityRowKey, string>> = Object.freeze({
  length: 'Length',
  area: 'Area',
  wallArea: 'Wall area',
  planArea: 'Plan area',
  volume: 'Volume',
  footprintArea: 'Footprint area',
  footprintPerimeter: 'Perimeter',
  contactArea: 'Contact area',
  wallDeduct: 'Wall deduction',
  count: 'Count',
  angle: 'Angle',
  slope: 'Slope',
  waste: 'Waste',
})

const LENGTH_ROW_LABELS: Partial<Record<PdfMeasurementKind, string>> = {
  'measure-perimeter': 'Perimeter',
  'measure-radius': 'Radius',
  'measure-diameter': 'Diameter',
  'measure-arc-length': 'Arc length',
}

/** Names of end marks and count symbols in the Inspector. */
export const END_MARK_LABELS: Readonly<Record<PdfMeasureEndMark, string>> = Object.freeze({
  tick: 'Tick',
  arrow: 'Arrow',
  dot: 'Dot',
  none: 'None',
})
/** The name of a dimension's end mark size (the measurement type field). */
export const END_MARK_SIZE_LABEL = 'End mark size'
export const COUNT_SYMBOL_LABELS: Readonly<Record<PdfCountSymbol, string>> = Object.freeze({
  circle: 'Circle',
  square: 'Square',
  check: 'Check',
  cross: 'Cross',
  triangle: 'Triangle',
  diamond: 'Diamond',
})

/** The main quantity row of a kind (shown as `Not calibrated` without a scale). */
const MAIN_ROW: Readonly<Record<PdfMeasurementKind, PdfQuantityRowKey>> = Object.freeze({
  'measure-length': 'length',
  'measure-polylength': 'length',
  'measure-area': 'area',
  'measure-perimeter': 'length',
  'measure-count': 'count',
  'measure-angle': 'angle',
  'measure-radius': 'length',
  'measure-diameter': 'length',
  'measure-arc-length': 'length',
})

const ROW_ORDER: readonly PdfQuantityRowKey[] = [
  'length',
  'area',
  'wallArea',
  'planArea',
  'volume',
  'footprintArea',
  'footprintPerimeter',
  'contactArea',
  'wallDeduct',
  'count',
  'angle',
  'slope',
  'waste',
]

/** The written quantity rows of one value (`Not calibrated` for the main row without a scale). */
export function quantityTexts(value: PdfMeasureValue): Partial<Record<PdfQuantityRowKey, string>> {
  const { text } = value
  const out: Partial<Record<PdfQuantityRowKey, string>> = {}
  if (!value.quantities) {
    out[MAIN_ROW[value.kind]] = NOT_CALIBRATED
    return out
  }
  for (const key of ROW_ORDER) {
    const written = text[key]
    if (written !== undefined) out[key] = written
  }
  if (out[MAIN_ROW[value.kind]] === undefined) out[MAIN_ROW[value.kind]] = text.main
  return out
}

/** The common value of `values` (`Object.is`), or Mixed; null when empty. */
function common<V>(values: readonly V[]): PdfFieldState<V> | null {
  if (!values.length) return null
  const first = values[0]
  return values.every((value) => Object.is(value, first))
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

interface Entry {
  markup: PdfMeasurementMarkup
  value: PdfMeasureValue
  settings: PdfMeasurementSettings
}

/**
 * The Justification of the Linear bands among `entries`: the value every segment of every band has,
 * Mixed where bands or the segments of one band differ; null without a band. A band with a value of
 * its own, or one saved on a segment, counts as overridden (Reset to type clears both).
 */
function bandJustification(
  entries: readonly Entry[],
): PdfChainFieldState<PdfBandJustification> | null {
  const sides: PdfBandJustification[] = []
  let bands = 0
  let own = 0
  for (const { markup, settings } of entries) {
    if (markup.kind !== 'measure-polylength' || !bandSpecOf(settings.type)) continue
    const points = markup.geometry.points
    const segments = bandSegmentJustifications(points, settings.justification)
    sides.push(...(segments.length ? segments : [settings.justification]))
    bands += 1
    if (settings.overridden.has('justification') || hasSegmentJustifications(points.slice(0, -1)))
      own += 1
  }
  const state = common(sides)
  if (!state) return null
  return {
    ...state,
    field: 'justification',
    overridden: own === 0 ? 'none' : own === bands ? 'all' : 'some',
  }
}

/** The Format rows over the entries that write real lengths; null when none does. */
function lengthFormatStates(entries: readonly Entry[]): PdfLengthFormatStates | null {
  const relevant = entries.filter(
    ({ markup, value, settings }) =>
      !!value.format &&
      LENGTH_FORMAT_KINDS.includes(markup.kind) &&
      (markup.kind !== 'measure-count' || isSizedCountType(settings.type)),
  )
  if (!relevant.length) return null
  const shown = relevant.map((entry) => ({
    entry,
    format: measureLengthFormat(entry.value.format!),
  }))
  const row = <V>(
    field: `length.${string}` & PdfMeasurementField,
    items: typeof shown,
    read: (format: ReturnType<typeof measureLengthFormat>) => V,
  ): PdfChainFieldState<V> | null => {
    const state = common(items.map((item) => read(item.format)))
    if (!state) return null
    const own = items.filter((item) => item.entry.settings.overridden.has(field)).length
    return {
      ...state,
      field,
      overridden: own === 0 ? 'none' : own === items.length ? 'all' : 'some',
    }
  }
  const units = row('length.units', shown, (format) => format.displayUnits)!
  const shared = units.mixed ? null : (units.value ?? null)
  const imperial = shown.filter((item) => item.format.displayUnits === 'imperial')
  const notated = shown.filter((item) => isFractionUnits(item.format.displayUnits))
  return {
    units,
    precision: shared
      ? row(`length.${precisionField(shared)}`, shown, (format) => precisionValue(format, shared))
      : null,
    fractionFormat: row(
      'length.fractionFormat',
      imperial,
      (format) => format.fractionFormat ?? 'inline',
    ),
    imperialNotation: row(
      'length.imperialNotation',
      notated,
      (format) => format.imperialNotation ?? 'marks',
    ),
  }
}

/** The scale source of one value. */
const scaleSourceOf = (value: PdfMeasureValue): string =>
  !value.scaled
    ? 'Not needed'
    : value.ownScale
      ? 'Own scale (from file)'
      : !value.scale
        ? 'None'
        : value.scale.region
          ? 'Scale region'
          : 'Page scale'

/** The Measurement section's fields over the selected markups; null when none is a measurement. */
/**
 * The Measurement rows blank: while Edit sketch's sketch is invalid there is no value to show, nor
 * a last valid one. The values typed by hand are other rows'.
 */
export function blankMeasurementFieldStates(
  fields: PdfMeasurementFieldStates,
): PdfMeasurementFieldStates {
  const blank: PdfFieldState<string> = { value: '', mixed: false }
  return {
    ...fields,
    value: blank,
    labelText: blank,
    quantities: fields.quantities.map((row) => ({ ...row, value: '', mixed: false })),
    scale: blank,
    scaleSource: blank,
    notCalibrated: false,
    warning: null,
  }
}

export function measurementFieldStates(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
): PdfMeasurementFieldStates | null {
  const measurements = markups.filter(isMeasurementMarkup)
  if (!measurements.length) return null
  const entries: Entry[] = measurements.map((markup) => {
    const value = wholeMeasureValue(document, markup)
    return { markup, value, settings: value.settings }
  })
  const kinds = [...new Set(measurements.map((markup) => markup.kind))]
  const kind = kinds.length === 1 ? kinds[0] : null

  /** A chain field over the entries it applies to (`applies` by kind); null when none. */
  const hasFill = (kind: PdfMeasurementKind, settings: PdfMeasurementSettings): boolean =>
    kind === 'measure-area' ||
    (kind === 'measure-polylength' && settings.type.drawAs === 'band') ||
    (kind === 'measure-count' && isSizedCountType(settings.type))
  const chain = <V>(
    field: PdfMeasurementField,
    read: (settings: PdfMeasurementSettings) => V,
    applies: (kind: PdfMeasurementKind, settings: PdfMeasurementSettings) => boolean = () => true,
  ): PdfChainFieldState<V> | null => {
    const relevant = entries.filter((entry) => applies(entry.markup.kind, entry.settings))
    const state = common(relevant.map((entry) => read(entry.settings)))
    if (!state) return null
    const own = relevant.filter((entry) => entry.settings.overridden.has(field)).length
    return {
      ...state,
      field,
      overridden: own === 0 ? 'none' : own === relevant.length ? 'all' : 'some',
    }
  }
  const quantity = <K extends PdfMeasurementQuantity, V>(
    key: K,
    read: (settings: PdfMeasurementSettings) => V,
  ) =>
    chain(
      `quantities.${key}`,
      read,
      (_k, s) =>
        // takeoff-fields.md M5: a condition's size is a field row; only what stayed saved keeps a row.
        // F63: Waste is always the field's one row, also where an old value stayed saved.
        (typeQuantityFields(s.type) as readonly string[]).includes(key) &&
        (!isTakeoffKind(s.type.kind) ||
          key === 'slopeRad' ||
          (key !== 'wastePercent' && s.type.quantities[key] !== undefined)),
    )

  /** The Pattern row over the measurements that draw one (`measurementTakesFillPattern`). */
  const fillPatternChain = (): PdfFillPatternChainState | null => {
    const relevant = entries.filter((entry) =>
      measurementTakesFillPattern(entry.markup.kind, entry.settings),
    )
    const state = fillPatternFieldState(relevant.map((entry) => entry.settings.style.fillPattern))
    if (!state) return null
    const own = relevant.filter((entry) =>
      entry.settings.overridden.has('style.fillPattern'),
    ).length
    return {
      field: 'style.fillPattern',
      overridden: own === 0 ? 'none' : own === relevant.length ? 'all' : 'some',
      state,
    }
  }

  // Quantity rows: a row is shown when some measurement has it; Mixed when they differ.
  const texts = entries.map((entry) => quantityTexts(entry.value))
  const quantities: PdfQuantityRow[] = []
  // F63: a takeoff object's Waste is a field, whose row is in Fields, not a line of what it measures.
  const allTakeoff = entries.every((entry) => isTakeoffKind(entry.markup.kind))
  for (const key of ROW_ORDER) {
    if (key === 'waste' && allTakeoff) continue
    const values = texts.map((t) => t[key]).filter((v): v is string => v !== undefined)
    const state = common(values)
    if (!state) continue
    const label =
      key === 'length' && kind
        ? (LENGTH_ROW_LABELS[kind] ?? QUANTITY_ROW_LABELS.length)
        : QUANTITY_ROW_LABELS[key]
    quantities.push({
      key,
      label,
      value: state.mixed ? 'Mixed' : (state.value ?? ''),
      mixed: state.mixed,
    })
  }

  const warned = entries.filter((entry) => entry.value.issues.length)
  const outside = warned.length
  const onlyOutside = warned.every((entry) =>
    entry.value.issues.every((issue) => issue.code === 'outside-region'),
  )
  const warning =
    outside === 0
      ? null
      : entries.length === 1
        ? entries[0].value.issues[0].message
        : onlyOutside
          ? `${outside} of ${entries.length} measurements reach outside their scale region`
          : `${outside} of ${entries.length} measurements have a warning`

  const formats = common(
    entries.filter((e) => e.value.format).map((e) => JSON.stringify(e.value.format)),
  )
  const sharedFormat =
    formats && !formats.mixed ? (entries.find((e) => e.value.format)?.value.format ?? null) : null

  const subject = chain('subject', (s) => s.subject)!
  const justification = bandJustification(entries)
  const anyOverridden =
    entries.some((entry) => entry.settings.overridden.size > 0) ||
    (!!justification && justification.overridden !== 'none')
  const ownCount = entries.filter((entry) => entry.settings.overridden.size > 0).length
  const ownFields = new Set(entries.flatMap((entry) => [...entry.settings.overridden]))
  if (justification && justification.overridden !== 'none') ownFields.add('justification')
  const ownValues: PdfMeasurementFieldStates['ownValues'] =
    (entries.length > 0 && ownCount === entries.length) || justification?.overridden === 'all'
      ? 'all'
      : anyOverridden
        ? 'some'
        : 'none'
  return {
    count: measurements.length,
    onlyMeasurements: measurements.length === markups.length,
    kind,
    anyLocked: measurements.some((markup) => markup.locked),
    typeId: kind ? common(entries.map((entry) => entry.settings.type.id)) : null,
    typeOptions: kind
      ? measurementTypesOfKind(document, kind).map((type) => ({ value: type.id, label: type.name }))
      : [],
    value: common(entries.map((entry) => entry.value.text.main))!,
    labelText: common(
      entries.map((entry) => entry.value.dimensionText?.flagged ?? entry.value.text.label),
    )!,
    quantities,
    scale: common(
      entries.filter((e) => e.value.scaled).map((e) => formatScaleName(e.value.scale)),
    ) ?? { value: 'Not needed', mixed: false },
    scaleSource: common(entries.map((e) => scaleSourceOf(e.value)))!,
    notCalibrated: entries.some((entry) => entry.value.scaled && !entry.value.scale),
    warning,
    format: sharedFormat,
    lengthFormat: lengthFormatStates(entries),
    subject,
    strokeColor: chain('style.strokeColor', (s) => s.style.strokeColor)!,
    fillColor: chain('style.fillColor', (s) => s.style.fillColor, hasFill),
    fillPattern: fillPatternChain(),
    opacity: chain('style.opacity', (s) => s.style.opacity)!,
    fillOpacity: chain('style.fillOpacity', (s) => s.style.fillOpacity, hasFill),
    lineWidthMm: chain('style.lineWidthMm', (s) => s.style.lineWidthMm)!,
    linePattern: chain('style.linePattern', (s) => s.style.linePattern)!,
    lineEnds: chain('lineEnds', (s) => s.lineEnds, isDimensionMeasurementKind),
    endMarkSize: endMarkSizeState(
      chain('endMarkSizeMm', (s) => s.endMarkSizeMm, isDimensionMeasurementKind),
      entries,
    ),
    textSizePt: chain('textSizePt', (s) => s.textSizePt)!,
    textColor: chain('textColor', (s) => (s.textFollowsLine ? null : s.textColor))!,
    textBold: chain('textBold', (s) => s.textBold)!,
    textItalic: chain('textItalic', (s) => s.textItalic)!,
    textFamily: chain('textFamily', (s) => s.textFamily)!,
    textBackground: chain('textBackground', (s) => s.textBackground)!,
    label: chain('labelText', (s) => s.labelText)!,
    dimensionText: dimensionTextStates(entries),
    countSymbol: chain(
      'countSymbol',
      (s) => s.countSymbol,
      (k) => k === 'measure-count',
    ),
    countSizeMm: chain(
      'countSizeMm',
      (s) => s.countSizeMm,
      (k) => k === 'measure-count',
    ),
    justification,
    bandIds: measurements
      .filter((markup) => isBandMeasurement(document, markup))
      .map((markup) => markup.id),
    depthMm: quantity('depthMm', (s) => s.quantities.depthMm ?? null),
    deductMm: quantity('deductMm', (s) => s.quantities.deductMm ?? null),
    slopeRad: quantity('slopeRad', (s) => s.quantities.slopeRad ?? null),
    wastePercent: quantity('wastePercent', (s) => s.quantities.wastePercent ?? 0),
    perimeterFrom: quantity(
      'perimeterFrom',
      (s) => s.quantities.perimeterFrom ?? defaultPerimeterFrom(s.type.kind),
    ),
    anyOverridden,
    ownValues,
    ownFieldCount: ownFields.size,
  }
}

/** The End marks size with what Auto draws for the first dimension; null without one. */
function endMarkSizeState(
  state: PdfChainFieldState<number | null> | null,
  entries: readonly Entry[],
): PdfEndMarkSizeState | null {
  const first = entries.find((entry) => isDimensionMeasurementKind(entry.markup.kind))
  if (!state || !first) return null
  return {
    ...state,
    autoMm: endMarkArrowMm({
      endMarkSizeMm: null,
      textHeightMm: first.settings.textSizePt * MM_PER_POINT,
    }),
  }
}

/** The Dimension text group over the dimensions among `entries` (DE10, DE12); null: none. */
function dimensionTextStates(entries: readonly Entry[]): PdfDimensionTextFieldStates | null {
  const dimensions = entries.filter((entry) => isDimensionMeasurementKind(entry.markup.kind))
  if (!dimensions.length) return null
  const stale = dimensions.flatMap((entry) => entry.value.dimensionText?.stale ?? [])
  return {
    ids: dimensions.map((entry) => entry.markup.id),
    stale: !stale.length
      ? null
      : dimensions.length === 1
        ? dimensionStaleMessage(stale[0])
        : `${stale.length} of ${dimensions.length} dimensions measure another value since their text was set`,
  }
}

/** The measurements among `markups` (ids for the measurement commands). */
export const measurementIds = (markups: readonly PdfMarkup[]): string[] =>
  markups.filter(isMeasurementMarkup).map((markup) => markup.id)

// ── The page section's scale ─────────────────────────────────────────────────────────────────

export interface PdfPageScaleState {
  /** The page scale's name, or `Not calibrated`. */
  pageScale: string
  calibrated: boolean
  /** The page's scale regions, in record order, each with its scale (`1″ = 1′-0″`). */
  regions: { id: string; name: string; scale: string }[]
}

/** The page scale and scale regions of `pageId`. */
export function pageScaleState(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
): PdfPageScaleState {
  const own = document.records.calibrations.filter((c) => c.pageId === pageId)
  const page = own.find((c) => !c.region) ?? null
  return {
    pageScale: formatScaleName(page),
    calibrated: !!page,
    regions: own
      .filter((c) => c.region)
      .map((c) => ({
        id: c.id,
        name: c.region!.name,
        scale: formatScaleName({ ...c, region: null }),
      })),
  }
}

/**
 * A change of the Label row's look as a measurement's (or its type's) text fields: a color stops
 * following the line, none (Follow line) follows it.
 */
export function measurementLabelLookPatch(patch: PdfLabelFontPatch): PdfMeasurementValuesPatch {
  return {
    ...(patch.family !== undefined ? { textFamily: patch.family } : {}),
    ...(patch.sizePt !== undefined ? { textSizePt: patch.sizePt } : {}),
    ...(patch.bold !== undefined ? { textBold: patch.bold } : {}),
    ...(patch.italic !== undefined ? { textItalic: patch.italic } : {}),
    ...(patch.color === null ? { textFollowsLine: true } : {}),
    ...(patch.color ? { textColor: patch.color, textFollowsLine: false } : {}),
    ...(patch.background !== undefined ? { textBackground: patch.background } : {}),
  }
}

/** A measurement type's label look on its page (its chain, `measurementTypeSettings`). */
export function measurementTypeLabelLook(chain: PdfMeasurementSettings): PdfLabelLook {
  const known = <V>(value: V) => ({ value, mixed: false })
  const line = chain.style.strokeColor ?? chain.style.fillColor
  return {
    family: known(chain.textFamily),
    sizePt: known(chain.textSizePt),
    bold: known(chain.textBold),
    italic: known(chain.textItalic),
    color: known(chain.textFollowsLine ? null : chain.textColor),
    colorNone: FOLLOW_LINE_LABEL,
    ...(line ? { noneColor: line } : {}),
    background: known(chain.textBackground),
  }
}
