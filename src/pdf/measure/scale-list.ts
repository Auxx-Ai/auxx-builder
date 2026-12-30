/**
 * The Scale list of the PDF app (PDF-3 plan): what Calibrate's action bar and the Calibrate dialog
 * offer, top to bottom:
 *
 * 1. **Suggested**: the scales the page names, in its text (`scale-text.ts`) or in the PDF's own
 *    scale data (`/VP` viewports, `src/integrations/pdf/viewports.ts`), once each, with where each
 *    was found. Never applied by themselves.
 * 2. **Recent**: the scales this PDF's page scales and regions use, newest first.
 * 3. **Saved**: the PDF's saved scales (`records.savedScales`), in the order they were saved; each
 *    row can be removed.
 * 4. The shared presets (`SCALE_PRESETS`), the groups of the current unit family first.
 * 5. **Custom…**: the dialog, to type a scale such as 1″ = 15′ or 1:75.
 *
 * Choosing an entry gives a `PdfScaleInput` (`scaleOfEntry`); `scaleChoiceMutation`
 * (`./ui/calibrate-model`) sets it on the page scale or the region under a point as one undo step.
 */
import { PDF_SCALE_LIST } from '../../config/pdf-policy'
import type { PdfSourceViewport } from '../../integrations/pdf/viewports'
import { unitMm } from '../../integrations/pdf/viewports'
import type { UnitFamily } from '../../units/length'
import { unitFamily } from '../../units/length'
import { SCALE_PRESETS, type ScalePreset, type ScalePresetGroup } from '../../units/scale'
import type { PdfScaleInput } from '../commands/calibrations'
import type { PdfCalibration, PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfSavedScale } from '../model/saved-scale'
import { defaultMeasureFormat } from '../model/factory'
import { measureLengthFormat, pdfScaleLabel, pdfScalePreset } from './format'
import { type PdfScaleTextMatch, scalesInLine } from './scale-text'

/** Where a suggested scale was found. */
export type PdfScaleSuggestionSource = 'text' | 'pdf-data'

/** How a Suggested row names where it was found (S3). */
export const SCALE_SUGGESTION_SOURCE_NOTES: Readonly<Record<PdfScaleSuggestionSource, string>> = {
  text: 'text on this sheet',
  'pdf-data': 'PDF scale data',
}

/** A scale the page names (S3). */
export interface PdfScaleSuggestion {
  ratio: number
  family: UnitFamily
  label: string
  sources: PdfScaleSuggestionSource[]
}

/** Ratios this close (relative) are one scale. */
const SAME_RATIO = 1e-5
const sameRatio = (a: number, b: number) => Math.abs(a - b) <= SAME_RATIO * Math.max(a, b)

const METRIC_UNIT_MM = new Set([1, 10, 1000, 1_000_000])

/** One `/VP` viewport as a scale the page names, or null when it has none to read. */
export function viewportScale(viewport: PdfSourceViewport): PdfScaleTextMatch | null {
  const fromText = viewport.ratioText ? scalesInLine(`SCALE ${viewport.ratioText}`)[0] : undefined
  if (viewport.ratio === null) return fromText ?? null
  const mm = unitMm(viewport.unit)
  const family: UnitFamily = mm !== null && METRIC_UNIT_MM.has(mm) ? 'metric' : 'imperial'
  const preset = pdfScalePreset(viewport.ratio, family)
  const label =
    preset?.label ??
    (fromText && sameRatio(fromText.ratio, viewport.ratio)
      ? fromText.label
      : pdfScaleLabel(viewport.ratio, family))
  return { ratio: viewport.ratio, family, label }
}

/**
 * The Suggested rows of a page: its text's scales in reading order, then its viewports', each
 * scale once with every place it was found.
 */
export function scaleSuggestions(
  text: readonly PdfScaleTextMatch[],
  viewports: readonly PdfSourceViewport[],
): PdfScaleSuggestion[] {
  const out: PdfScaleSuggestion[] = []
  const add = (match: PdfScaleTextMatch, source: PdfScaleSuggestionSource) => {
    const kept = out.find((entry) => sameRatio(entry.ratio, match.ratio))
    if (!kept) out.push({ ...match, sources: [source] })
    else if (!kept.sources.includes(source)) kept.sources.push(source)
  }
  for (const match of text) add(match, 'text')
  for (const viewport of viewports) {
    const match = viewportScale(viewport)
    if (match) add(match, 'pdf-data')
  }
  return out
}

/** "text on this sheet · PDF scale data". */
export const suggestionNote = (suggestion: PdfScaleSuggestion): string =>
  suggestion.sources.map((source) => SCALE_SUGGESTION_SOURCE_NOTES[source]).join(' · ')

// ── The list ─────────────────────────────────────────────────────────────────────────────────

export type PdfScaleListEntry =
  | {
      kind: 'suggested'
      key: string
      label: string
      /** Where it was found ("text on this sheet"). */
      note: string
      ratio: number
      family: UnitFamily
    }
  | {
      kind: 'recent'
      key: string
      label: string
      ratio: number
      /** The units of the scale it repeats (M3). */
      format: PdfMeasureFormat
    }
  | {
      kind: 'saved'
      key: string
      /** The saved scale's name, else its label ("1/4″ = 1′-0″"). */
      label: string
      ratio: number
      /** The units saved with it. */
      format: PdfMeasureFormat
      savedScaleId: string
    }
  | { kind: 'preset'; key: string; label: string; ratio: number; preset: ScalePreset }
  | { kind: 'custom'; key: string; label: string }

export const SCALE_GROUP_LABELS: Readonly<Record<ScalePresetGroup, string>> = {
  architectural: 'Architectural',
  engineering: 'Engineering',
  metric: 'Metric',
}

export interface PdfScaleListSection {
  /** "Suggested", "Recent", "Architectural"; null for the last row (Custom…). */
  label: string | null
  entries: PdfScaleListEntry[]
}

/** The key of the Custom… row. */
export const CUSTOM_SCALE_KEY = 'custom'
export const presetKey = (id: string): string => `preset:${id}`
export const savedScaleKey = (id: string): string => `saved:${id}`

const familyOf = (format: PdfMeasureFormat): UnitFamily =>
  unitFamily(measureLengthFormat(format).displayUnits)

/** The scales the PDF uses, newest first, once each (at most `PDF_SCALE_LIST.recentCount`). */
export function recentScales(document: PdfDocument): PdfCalibration[] {
  const out: PdfCalibration[] = []
  for (const calibration of [...document.records.calibrations].reverse()) {
    if (out.length >= PDF_SCALE_LIST.recentCount) break
    if (!out.some((kept) => sameRatio(kept.ratio, calibration.ratio))) out.push(calibration)
  }
  return out
}

const GROUP_ORDER: Readonly<Record<UnitFamily, ScalePresetGroup[]>> = {
  imperial: ['architectural', 'engineering', 'metric'],
  metric: ['metric', 'architectural', 'engineering'],
}

/** The Saved group's label of a saved scale: its name, else the scale ("1/4″ = 1′-0″"). */
export const savedScaleLabel = (scale: PdfSavedScale): string =>
  scale.name ?? pdfScaleLabel(scale.ratio, familyOf(scale.format))

/**
 * The Scale list's sections: Suggested, Recent, Saved, the preset groups (`family`'s first),
 * Custom….
 */
export function pdfScaleList(
  document: PdfDocument,
  suggestions: readonly PdfScaleSuggestion[],
  family: UnitFamily,
): PdfScaleListSection[] {
  const sections: PdfScaleListSection[] = []
  if (suggestions.length)
    sections.push({
      label: 'Suggested',
      entries: suggestions.map((suggestion, index) => ({
        kind: 'suggested',
        key: `suggested:${index}`,
        label: suggestion.label,
        note: suggestionNote(suggestion),
        ratio: suggestion.ratio,
        family: suggestion.family,
      })),
    })
  const recent = recentScales(document)
  if (recent.length)
    sections.push({
      label: 'Recent',
      entries: recent.map((calibration) => ({
        kind: 'recent',
        key: `recent:${calibration.id}`,
        label: pdfScaleLabel(calibration.ratio, familyOf(calibration.format)),
        ratio: calibration.ratio,
        format: structuredClone(calibration.format),
      })),
    })
  const saved = document.records.savedScales
  if (saved.length)
    sections.push({
      label: 'Saved',
      entries: saved.map((scale) => ({
        kind: 'saved',
        key: savedScaleKey(scale.id),
        label: savedScaleLabel(scale),
        ratio: scale.ratio,
        format: structuredClone(scale.format),
        savedScaleId: scale.id,
      })),
    })
  for (const group of GROUP_ORDER[family])
    sections.push({
      label: SCALE_GROUP_LABELS[group],
      entries: SCALE_PRESETS[group].map((preset) => ({
        kind: 'preset',
        key: presetKey(preset.id),
        label: preset.label,
        ratio: preset.ratio,
        preset,
      })),
    })
  sections.push({
    label: null,
    entries: [{ kind: 'custom', key: CUSTOM_SCALE_KEY, label: 'Custom…' }],
  })
  return sections
}

/** The entry with `key`, or undefined. */
export const scaleListEntry = (
  sections: readonly PdfScaleListSection[],
  key: string,
): PdfScaleListEntry | undefined =>
  sections.flatMap((section) => section.entries).find((entry) => entry.key === key)

// ── Choosing ─────────────────────────────────────────────────────────────────────────────────

/** The source preset id of a typed or suggested scale that is no listed preset. */
export const CUSTOM_SCALE_PRESET_ID = 'custom'

/** `format` in `family`: kept when it is already of that family, else the family's defaults. */
export const formatInFamily = (format: PdfMeasureFormat, family: UnitFamily): PdfMeasureFormat =>
  familyOf(format) === family ? structuredClone(format) : defaultMeasureFormat(family)

const presetFamily = (preset: ScalePreset): UnitFamily =>
  preset.id.startsWith('metric-') ? 'metric' : 'imperial'

/**
 * The scale of a ratio in `family`, as a calibration saves it: the preset it rounds to (its id as
 * the source), else the `custom` source; `format` in the family's units.
 */
export function ratioScaleInput(
  ratio: number,
  family: UnitFamily,
  format: PdfMeasureFormat,
): PdfScaleInput {
  const preset = pdfScalePreset(ratio, family)
  return {
    ratio: preset?.ratio ?? ratio,
    source: { kind: 'preset', presetId: preset?.id ?? CUSTOM_SCALE_PRESET_ID },
    format: formatInFamily(format, preset ? presetFamily(preset) : family),
  }
}

/**
 * What an entry sets, `base` being the format of the scale it replaces (or the page's): a
 * preset's units follow its family, a recent or saved scale brings its own units. Null for Custom….
 */
export function scaleOfEntry(
  entry: PdfScaleListEntry,
  base: PdfMeasureFormat,
): PdfScaleInput | null {
  switch (entry.kind) {
    case 'preset':
      return {
        ratio: entry.preset.ratio,
        source: { kind: 'preset', presetId: entry.preset.id },
        format: formatInFamily(base, presetFamily(entry.preset)),
      }
    case 'suggested':
      return ratioScaleInput(entry.ratio, entry.family, base)
    case 'recent':
    case 'saved': {
      const scale = ratioScaleInput(entry.ratio, familyOf(entry.format), entry.format)
      return { ...scale, format: structuredClone(entry.format) }
    }
    case 'custom':
      return null
  }
}
