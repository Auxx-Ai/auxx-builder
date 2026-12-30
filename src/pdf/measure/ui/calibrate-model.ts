/**
 * The Calibrate and Scales dialogs as pure functions: what a request calibrates, the dialog's first
 * values, the units and precision choices (M3), the scale presets with the current unit family
 * first, and the one command a submit runs. The dialogs only hold the values and show these.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { HistoryMutation } from '../../../shell/history/document-history'
import {
  LENGTH_UNITS,
  LENGTH_UNITS_LABELS,
  DECIMAL_PLACES_MAX,
  isDecimalUnits,
  isFractionUnits,
  type LengthUnits,
  type UnitFamily,
  unitFamily,
} from '../../../units/length'
import { LENGTH_ROUNDING, roundingLabel } from '../../../units/format-options'
import { DEFAULT_SCALE, parseScale, type ScalePreset, scalePresetsFor } from '../../../units/scale'

import { AREA_UNIT_LABELS } from '../../../units/area'
import { VOLUME_UNIT_LABELS } from '../../../units/volume'
import {
  addScaleRegionMutation,
  applyToPageIds,
  type PdfApplyTo,
  type PdfScaleInput,
  type PdfScaleTarget,
  pointsScaleInput,
  RATIO_RANGE_MESSAGE,
  setCalibrationFormatMutation,
  setScaleMutation,
} from '../../commands/calibrations'
import { savedScaleMatching } from '../../commands/saved-scales'
import {
  PDF_AREA_UNITS,
  PDF_VOLUME_UNITS,
  type PdfAreaUnit,
  type PdfCalibration,
  type PdfMeasureFormat,
  type PdfVolumeUnit,
} from '../../model/calibration'
import type { PdfDocument } from '../../model/document'
import { defaultMeasureFormat } from '../../model/factory'
import { isCalibrationRatio } from '../../model/measure-validation'
import { pointInPolygon } from '../../model/polygon'
import type { PdfCalibrationRequest } from '../../tools/calibrate/requests'
import { measureLengthFormat, pdfScaleLabel, pdfScalePreset } from '../format'
import { pageRegions, pageScaleOf } from '../regions'
import {
  type PdfScaleListEntry,
  type PdfScaleListSection,
  type PdfScaleSuggestion,
  pdfScaleList,
  ratioScaleInput,
  scaleOfEntry,
} from '../scale-list'

// ── Requests ─────────────────────────────────────────────────────────────────────────────────

/**
 * What opens the Calibrate dialog: the tools' requests (two points, a new region), Choose a scale
 * (the status bar's scale item and the Inspector's page section: `point` picks the region under
 * it) and Recalibrate (the Scales dialog).
 */
export type PdfCalibrateDialogRequest =
  | PdfCalibrationRequest
  | {
      kind: 'choose-scale'
      pageId: string
      point?: Point2
      /** Custom… of Calibrate's bar: the dialog opens on a typed scale. */
      custom?: boolean
      /**
       * The scale found on the page, which the dialog starts on where there is none to replace
       * (Calibrate in the touch bar); absent: the family's default.
       */
      found?: Pick<PdfScaleSuggestion, 'ratio' | 'family' | 'label'>
      /** Apply to as Calibrate's bar holds it, or as a Pages panel command presets it. */
      applyTo?: PdfApplyTo
      /**
       * The pages Selected pages names for this dialog (a Pages panel command on a row outside
       * the panel's selection); absent: the panel's selection.
       */
      selectedPageIds?: readonly string[]
    }
  | { kind: 'recalibrate'; calibrationId: string }

/** Two points, a listed scale, or a typed one (Custom…, S2). */
export type CalibrateMethod = 'points' | 'preset' | 'custom'

/** What the dialog writes to. */
export type CalibrateDialogTarget =
  | { kind: 'page' }
  | { kind: 'region'; calibrationId: string; name: string }
  | { kind: 'new-region'; outline: Point2[] }

export interface CalibrateDialogValues {
  method: CalibrateMethod
  /** The typed real length between the two points, mm; null until typed. */
  realMm: number | null
  presetId: string
  /** The typed scale of Custom… ("1″ = 15′", "1:75"). */
  customText: string
  format: PdfMeasureFormat
  applyTo: PdfApplyTo
  /** A new region's name. */
  regionName: string
}

export interface CalibrateDialogSetup {
  title: string
  description: string
  pageId: string
  target: CalibrateDialogTarget
  /** The scale being replaced, or null. */
  current: PdfCalibration | null
  /** The two points of a two-point calibration, or null (preset only). */
  points: { a: Point2; b: Point2 } | null
  /** Apply to other pages (not for a new region). */
  canApplyToPages: boolean
  /** Selected pages of this dialog when the request named them, else null (the panel's). */
  selectedPageIds: string[] | null
  /** The Scale list: Suggested, Recent, the presets, Custom… (S2, S3). */
  scaleList: PdfScaleListSection[]
  initial: CalibrateDialogValues
}

/** The region of the page that holds `point` (on the edge counts), or null. */
function regionAt(document: PdfDocument, pageId: string, point: Point2) {
  return (
    pageRegions(document, pageId).find(
      (region) => pointInPolygon(point, region.region.outline) !== 'outside',
    ) ?? null
  )
}

const familyOfFormat = (format: PdfMeasureFormat): UnitFamily =>
  unitFamily(measureLengthFormat(format).displayUnits)

/** The preset a dialog starts on: the scale's own, else the family's default (1/4″ or 1:50). */
function initialPresetId(current: PdfCalibration | null, family: UnitFamily): string {
  if (current?.source.kind === 'preset') return current.source.presetId
  const own = current ? pdfScalePreset(current.ratio, familyOfFormat(current.format)) : undefined
  return own?.id ?? pdfScalePreset(DEFAULT_SCALE[family], family)!.id
}

/**
 * The dialog for `request`, or the refusal when what it names is gone. `defaultFamily`: the unit
 * family of a first scale when the page has none (the PDF app's display units).
 */
export function calibrateDialogSetup(
  document: PdfDocument,
  request: PdfCalibrateDialogRequest,
  defaultFamily: UnitFamily = 'imperial',
  suggestions: readonly PdfScaleSuggestion[] = [],
): { ok: true; setup: CalibrateDialogSetup } | { ok: false; error: string } {
  let pageId: string
  let target: CalibrateDialogTarget
  let current: PdfCalibration | null
  let points: CalibrateDialogSetup['points'] = null
  let regionName = ''
  switch (request.kind) {
    case 'calibrate-points':
    case 'choose-scale': {
      pageId = request.pageId
      const at = request.kind === 'calibrate-points' ? request.a : request.point
      const region = at ? regionAt(document, pageId, at) : null
      target = region
        ? { kind: 'region', calibrationId: region.id, name: region.region.name }
        : { kind: 'page' }
      current = region ?? pageScaleOf(document, pageId)
      if (request.kind === 'calibrate-points') points = { a: request.a, b: request.b }
      break
    }
    case 'scale-region':
      pageId = request.pageId
      target = { kind: 'new-region', outline: request.outline.map((p) => ({ ...p })) }
      current = null
      regionName = request.name
      break
    case 'recalibrate': {
      const calibration = document.records.calibrations.find(
        (item) => item.id === request.calibrationId,
      )
      if (!calibration) return { ok: false, error: 'The scale no longer exists.' }
      pageId = calibration.pageId
      current = calibration
      target = calibration.region
        ? { kind: 'region', calibrationId: calibration.id, name: calibration.region.name }
        : { kind: 'page' }
      if (calibration.source.kind === 'points')
        points = { a: calibration.source.a, b: calibration.source.b }
      break
    }
  }
  if (!document.pages.some((page) => page.id === pageId))
    return { ok: false, error: 'The page is not in the document.' }
  const fallback = pageScaleOf(document, pageId)?.format
  const format = structuredClone(current?.format ?? fallback ?? defaultMeasureFormat(defaultFamily))
  const family = familyOfFormat(format)
  const method: CalibrateMethod =
    request.kind === 'calibrate-points' ||
    (request.kind === 'recalibrate' && current?.source.kind === 'points')
      ? 'points'
      : (request.kind === 'choose-scale' && request.custom) ||
          (current?.source.kind === 'preset' && current.source.presetId === CUSTOM_PRESET)
        ? 'custom'
        : 'preset'
  const customText =
    method === 'custom' && current
      ? pdfScaleLabel(current.ratio, familyOfFormat(current.format))
      : ''
  const found = request.kind === 'choose-scale' && !request.custom && !current && request.found
  const applyTo: PdfApplyTo =
    'applyTo' in request && request.applyTo ? structuredClone(request.applyTo) : { kind: 'this' }
  const realMm =
    request.kind === 'recalibrate' && current?.source.kind === 'points'
      ? current.source.realMm
      : null
  const title =
    target.kind === 'new-region'
      ? 'New scale region'
      : target.kind === 'region'
        ? `Calibrate ${target.name}`
        : 'Calibrate'
  const description =
    target.kind === 'page'
      ? 'The scale of the page: every measurement outside a scale region takes it.'
      : 'The scale of the region: measurements that start inside it take it.'
  const initial: CalibrateDialogValues = {
    method,
    realMm,
    presetId: initialPresetId(current, family),
    customText,
    format,
    applyTo,
    regionName,
  }
  return {
    ok: true,
    setup: {
      title,
      description,
      pageId,
      target,
      current,
      points,
      canApplyToPages: target.kind !== 'new-region',
      selectedPageIds:
        (request.kind === 'choose-scale' || request.kind === 'calibrate-points') &&
        request.selectedPageIds
          ? [...request.selectedPageIds]
          : null,
      scaleList: pdfScaleList(document, suggestions, found ? found.family : family),
      initial: found
        ? valuesForEntry(initial, { kind: 'suggested', key: '', note: '', ...found })
        : initial,
    },
  }
}

// ── Choices ──────────────────────────────────────────────────────────────────────────────────

export interface ChoiceOption<V extends string> {
  value: V
  label: string
}

/** The scale presets (`SCALE_PRESETS`), the groups of `family` first. */
export const presetOptions = (family: UnitFamily): ScalePreset[] => scalePresetsFor(family)

/** The source preset id of a typed scale (`CUSTOM_SCALE_PRESET_ID` of `../scale-list`). */
const CUSTOM_PRESET = 'custom'

/** The preset with `id`, in any group. */
export const presetById = (id: string): ScalePreset | undefined =>
  scalePresetsFor('imperial').find((preset) => preset.id === id)

/** The unit family of a format (the preset list's order follows it). */
export const formatFamily = familyOfFormat

/** The Units choices: every length unit by its label. */
export const unitsOptions = (): ChoiceOption<LengthUnits>[] =>
  LENGTH_UNITS.map((value) => ({ value, label: LENGTH_UNITS_LABELS[value] }))

export const areaUnitOptions = (): ChoiceOption<PdfAreaUnit>[] =>
  PDF_AREA_UNITS.map((value) => ({ value, label: AREA_UNIT_LABELS[value] }))

export const volumeUnitOptions = (): ChoiceOption<PdfVolumeUnit>[] =>
  PDF_VOLUME_UNITS.map((value) => ({ value, label: VOLUME_UNIT_LABELS[value] }))

/** Decimal places 0 to `DECIMAL_PLACES_MAX` (area, volume, decimal lengths). */
export const decimalsOptions = (): ChoiceOption<string>[] =>
  Array.from({ length: DECIMAL_PLACES_MAX + 1 }, (_, n) => ({
    value: String(n),
    label: n === 0 ? 'Whole numbers' : `${n} ${n === 1 ? 'decimal' : 'decimals'}`,
  }))

/** The units of a format's length. */
export const formatUnits = (format: PdfMeasureFormat): LengthUnits =>
  measureLengthFormat(format).displayUnits

/**
 * `format` with its length units set to `units`. A change of unit family starts from that family's
 * defaults (area, volume, slope and precision follow, as a new scale's would); within a family
 * only the units change.
 */
export function formatWithUnits(format: PdfMeasureFormat, units: LengthUnits): PdfMeasureFormat {
  const family = unitFamily(units)
  const base =
    familyOfFormat(format) === family ? structuredClone(format) : defaultMeasureFormat(family)
  return { ...base, length: { ...base.length, units } }
}

/** The Precision choices of the format's units: a rounding, or decimal places. */
export function precisionOptions(format: PdfMeasureFormat): ChoiceOption<string>[] {
  const units = formatUnits(format)
  if (isDecimalUnits(units)) return decimalsOptions()
  return LENGTH_ROUNDING[units].map((value) => ({
    value: String(value),
    label: roundingLabel(units, value),
  }))
}

/** The Precision value of a format (a `precisionOptions` value). */
export function precisionValue(format: PdfMeasureFormat): string {
  const preferences = measureLengthFormat(format)
  const units = preferences.displayUnits
  if (isDecimalUnits(units)) return String(preferences.decimalPlaces ?? 2)
  return String(
    isFractionUnits(units) ? preferences.imperialDenominator : preferences.metricIncrementMm,
  )
}

/** `format` with the Precision `value` of its units. */
export function formatWithPrecision(format: PdfMeasureFormat, value: string): PdfMeasureFormat {
  const n = Number(value)
  if (!Number.isFinite(n)) return format
  const units = formatUnits(format)
  const length = { ...format.length }
  if (isDecimalUnits(units)) length.decimalPlaces = n
  else if (isFractionUnits(units)) length.imperialDenominator = n
  else length.metricIncrementMm = n
  return { ...format, length }
}

/** `format` with the preset's unit family when it differs (a 1:50 preset shows millimeters). */
export function formatForPreset(format: PdfMeasureFormat, preset: ScalePreset): PdfMeasureFormat {
  const family: UnitFamily = preset.id.startsWith('metric-') ? 'metric' : 'imperial'
  return familyOfFormat(format) === family ? format : defaultMeasureFormat(family)
}

/**
 * The unit family a typed scale is written in: a ratio (`1:75`) metric, marks (`1″ = 15′`)
 * imperial, else `fallback`.
 */
export function customFamily(text: string, fallback: UnitFamily): UnitFamily {
  if (/^\s*\d+(?:\.\d+)?\s*:/.test(text)) return 'metric'
  if (/["'″′”’]/.test(text)) return 'imperial'
  return fallback
}

/**
 * The dialog's values after picking `entry` of its Scale list: a preset (or a suggested or recent
 * scale that is one) selects it; another scale becomes the typed Custom… text; a recent scale
 * brings its units. Custom… keeps the typed text.
 */
export function valuesForEntry(
  values: CalibrateDialogValues,
  entry: PdfScaleListEntry,
): CalibrateDialogValues {
  if (entry.kind === 'custom') return { ...values, method: 'custom' }
  const scale = scaleOfEntry(entry, values.format)
  if (!scale) return values
  const presetId = scale.source.kind === 'preset' ? scale.source.presetId : ''
  if (presetById(presetId)) return { ...values, method: 'preset', presetId, format: scale.format }
  return {
    ...values,
    method: 'custom',
    customText: entry.label,
    format: scale.format,
  }
}

// ── Submit ───────────────────────────────────────────────────────────────────────────────────

/** The scale the values give, or the refusal. */
export function dialogScale(
  setup: CalibrateDialogSetup,
  values: CalibrateDialogValues,
): { ok: true; scale: PdfScaleInput } | { ok: false; error: string } {
  if (values.method === 'points') {
    if (!setup.points) return { ok: false, error: 'Pick two points with Calibrate first.' }
    if (values.realMm === null) return { ok: false, error: 'Enter the real length.' }
    return pointsScaleInput(setup.points.a, setup.points.b, values.realMm, values.format)
  }
  if (values.method === 'custom') {
    const parsed = parseScale(values.customText, familyOfFormat(values.format))
    if (!parsed.ok) return parsed
    if (!isCalibrationRatio(parsed.ratio)) return { ok: false, error: RATIO_RANGE_MESSAGE }
    const family = customFamily(values.customText, familyOfFormat(values.format))
    return { ok: true, scale: ratioScaleInput(parsed.ratio, family, values.format) }
  }
  const preset = presetById(values.presetId)
  if (!preset) return { ok: false, error: 'Choose a scale.' }
  return {
    ok: true,
    scale: {
      ratio: preset.ratio,
      source: { kind: 'preset', presetId: preset.id },
      format: structuredClone(values.format),
    },
  }
}

/**
 * The one command a submit runs, or the refusal of the values. `selectedPageIds`: the Pages
 * panel's selection, for Selected pages (the request's own pages win).
 */
export function calibrateDialogMutation(
  document: PdfDocument,
  setup: CalibrateDialogSetup,
  values: CalibrateDialogValues,
  selectedPageIds: readonly string[] = [],
): { ok: true; mutation: HistoryMutation<PdfDocument> } | { ok: false; error: string } {
  const scale = dialogScale(setup, values)
  if (!scale.ok) return scale
  if (setup.target.kind === 'new-region')
    return {
      ok: true,
      mutation: addScaleRegionMutation({
        pageId: setup.pageId,
        name: values.regionName,
        outline: setup.target.outline,
        scale: scale.scale,
      }),
    }
  const pages = dialogPageIds(document, setup, values, selectedPageIds)
  if (!pages.ok) return pages
  const target: PdfScaleTarget =
    setup.target.kind === 'region'
      ? { kind: 'region', calibrationId: setup.target.calibrationId }
      : { kind: 'page' }
  return { ok: true, mutation: setScaleMutation(target, pages.pageIds, scale.scale) }
}

/** The pages a submit sets the scale of (Apply to, or the page alone). */
export function dialogPageIds(
  document: PdfDocument,
  setup: CalibrateDialogSetup,
  values: CalibrateDialogValues,
  selectedPageIds: readonly string[] = [],
): { ok: true; pageIds: string[] } | { ok: false; error: string } {
  return applyToPageIds(
    document,
    setup.pageId,
    setup.canApplyToPages ? values.applyTo : { kind: 'this' },
    setup.selectedPageIds ?? selectedPageIds,
  )
}

/** What the dialog shows as the resulting scale ("1/4″ = 1′-0″", "1:47.932"), or null. */
export function dialogScalePreview(
  setup: CalibrateDialogSetup,
  values: CalibrateDialogValues,
): string | null {
  const scale = dialogScale(setup, values)
  return scale.ok ? pdfScaleLabel(scale.scale.ratio, familyOfFormat(values.format)) : null
}

// ── Save this scale ──────────────────────────────────────────────────

/**
 * What Save this scale saves: the dialog's scale with its units, and the saved scale it already
 * is (then the dialog offers Remove from saved instead). Null when the values give no scale yet.
 */
export function dialogSavedScale(
  document: PdfDocument,
  setup: CalibrateDialogSetup,
  values: CalibrateDialogValues,
): { ratio: number; format: PdfMeasureFormat; savedId: string | null } | null {
  const scale = dialogScale(setup, values)
  if (!scale.ok) return null
  const input = { ratio: scale.scale.ratio, format: scale.scale.format }
  return { ...input, savedId: savedScaleMatching(document, input)?.id ?? null }
}

// ── Choosing from Calibrate's bar (S1) ──────────────────────────────────────────────────────

/** Where a choice from the list goes: the region under `point` on the page, else its page scale. */
export interface PdfScaleChoiceTarget {
  pageId: string
  point?: Point2
}

/**
 * Sets the entry's scale on the region under the target's point (and the same-named regions of
 * the other pages of `applyTo`), else on the page scale of every page of `applyTo`: one undo step,
 * existing measurements update live (M2). Refuses Custom… and what the dialog would refuse.
 */
export function scaleChoiceMutation(
  document: PdfDocument,
  target: PdfScaleChoiceTarget,
  entry: PdfScaleListEntry,
  applyTo: PdfApplyTo,
  defaultFamily: UnitFamily = 'imperial',
  selectedPageIds: readonly string[] = [],
):
  | { ok: true; mutation: HistoryMutation<PdfDocument>; scale: PdfScaleInput; pageIds: string[] }
  | { ok: false; error: string } {
  const opened = calibrateDialogSetup(
    document,
    {
      kind: 'choose-scale',
      pageId: target.pageId,
      ...(target.point ? { point: target.point } : {}),
    },
    defaultFamily,
  )
  if (!opened.ok) return opened
  const { setup } = opened
  const scale = scaleOfEntry(entry, setup.initial.format)
  if (!scale) return { ok: false, error: 'Type the scale in the dialog.' }
  const pages = applyToPageIds(document, setup.pageId, applyTo, selectedPageIds)
  if (!pages.ok) return pages
  const scaleTarget =
    setup.target.kind === 'region'
      ? ({ kind: 'region', calibrationId: setup.target.calibrationId } as const)
      : ({ kind: 'page' } as const)
  return {
    ok: true,
    mutation: setScaleMutation(scaleTarget, pages.pageIds, scale),
    scale,
    pageIds: pages.pageIds,
  }
}

// ── Scales dialog ────────────────────────────────────────────────────────────────────────────

export interface ScalesTableRow {
  id: string
  pageId: string
  /** The page's label. */
  page: string
  /** "Page scale" or the region's name. */
  name: string
  isRegion: boolean
  /** "1/4″ = 1′-0″". */
  scale: string
  /** "Feet and inches". */
  units: string
  unitsValue: LengthUnits
}

/** Every page scale and region: by page order, the page scale first, then regions by name. */
export function scalesTableRows(document: PdfDocument): ScalesTableRow[] {
  const order = new Map(document.pages.map((page, index) => [page.id, index]))
  const labels = new Map(document.pages.map((page) => [page.id, page.label]))
  return document.records.calibrations
    .map((calibration) => {
      const units = formatUnits(calibration.format)
      return {
        id: calibration.id,
        pageId: calibration.pageId,
        page: labels.get(calibration.pageId) ?? '',
        name: calibration.region ? calibration.region.name : 'Page scale',
        isRegion: !!calibration.region,
        scale: pdfScaleLabel(calibration.ratio, unitFamily(units)),
        units: LENGTH_UNITS_LABELS[units],
        unitsValue: units,
      }
    })
    .sort(
      (a, b) =>
        (order.get(a.pageId) ?? 0) - (order.get(b.pageId) ?? 0) ||
        Number(a.isRegion) - Number(b.isRegion) ||
        a.name.localeCompare(b.name, 'en-US', { numeric: true }),
    )
}

/** Change units (Scales dialog): the scale's format with `units` (`formatWithUnits`). */
export function changeUnitsMutation(
  document: PdfDocument,
  id: string,
  units: LengthUnits,
): HistoryMutation<PdfDocument> {
  const calibration = document.records.calibrations.find((item) => item.id === id)
  const format = calibration
    ? formatWithUnits(calibration.format, units)
    : defaultMeasureFormat(unitFamily(units))
  return setCalibrationFormatMutation([id], format)
}
