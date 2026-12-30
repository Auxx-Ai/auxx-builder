/**
 * Paper units: the one place that converts paper mm to CSS pixels and PDF points, and looks up a
 * pen or a text height preset in `config/drafting.ts`. Each conversion keeps the exact arithmetic
 * of the site it replaces, so results stay identical to the last bit. Frozen upgrades
 * (`upgrade-v13.ts`) keep their own literals.
 */
import type { TextFamily } from '../geometry/text-fonts'
import { capHeightRatio } from '../geometry/text-cap-height'
import {
  FIXED_TEXT_HEIGHTS_MM,
  type FixedTextHeight,
  type Pen,
  PEN_MM,
  PEN_ROLES,
  PEN_TABLE,
  type PenId,
  type PenRole,
  TEXT_HEIGHT_PRESETS_MM,
  type TextHeightPreset,
} from '../config/drafting'
import {
  type ImperialNotation,
  LENGTH_FORMAT_ERROR,
  type LengthUnits,
  MM_PER_INCH,
  type ParseLengthResult,
  parseLength,
  unitFamily,
} from './length'

/** Pens and on-screen sizes use the 96 dpi CSS reference. */
export const CSS_DPI = 96
/** PDF points per inch. */
export const POINTS_PER_INCH = 72
/** Width of one CSS pixel in paper mm (`MM_PER_INCH / CSS_DPI`). */
export const PAPER_MM_PER_CSS_PX = MM_PER_INCH / CSS_DPI
/** CSS pixels per paper mm (`CSS_DPI / MM_PER_INCH`). */
export const CSS_PX_PER_PAPER_MM = CSS_DPI / MM_PER_INCH
/** Paper mm per PDF point (`MM_PER_INCH / 72`). */
export const MM_PER_POINT = MM_PER_INCH / POINTS_PER_INCH
/** PDF points per paper mm (`72 / MM_PER_INCH`). */
export const POINTS_PER_MM = POINTS_PER_INCH / MM_PER_INCH

/** CSS pixels of `mm` paper mm at the 96 dpi reference: `(mm / 25.4) × 96`. */
export function paperMmToCssPx(mm: number): number {
  return (mm / MM_PER_INCH) * CSS_DPI
}

/** Paper mm of `px` CSS pixels at the 96 dpi reference: `(px / 96) × 25.4`. */
export function cssPxToPaperMm(px: number): number {
  return (px / CSS_DPI) * MM_PER_INCH
}

/** The table pen with `id`. */
export function penById(id: PenId): Pen {
  return PEN_TABLE.find((pen) => pen.id === id)!
}

/** Paper-mm width of the pen a role draws with. */
export function penMm(role: PenRole): number {
  return PEN_MM[PEN_ROLES[role]]
}

/** Nominal paper capital height of a preset in a design's (or a unit family's) units. */
export function presetTextHeightMm(preset: TextHeightPreset, units: LengthUnits): number {
  return TEXT_HEIGHT_PRESETS_MM[unitFamily(units)][preset]
}

/** Native presets specify printed capitals. Layout and explicit stored heights use the em. */
export function nativePresetTextHeightMm(
  preset: TextHeightPreset,
  units: LengthUnits,
  family: TextFamily = 'inter',
): number {
  return presetTextHeightMm(preset, units) / capHeightRatio(family)
}

/** A fixed paper text height (symbols, title blocks). */
export function fixedTextHeightMm(name: FixedTextHeight): number {
  return FIXED_TEXT_HEIGHTS_MM[name]
}

// --- Annotation sizing --------------------------------

/**
 * Where annotations are drawn: `screen` (the editor), `png` (PNG export) or `print` (sheets on
 * paper, PDF). Every mode draws annotations at their true scaled size; only drafting patterns
 * differ (a flat tint when too dense on screen, `patternSpacingDrawn`).
 */
export type AnnotationSizingMode = 'screen' | 'png' | 'print'

/**
 * True scaled size: paper mm × the view's scale (model mm). Annotations draw at this size at every
 * zoom, so they keep their size relative to the model (no on-screen minimum).
 */
export function annotationSizeMm(paperMm: number, scale: number): number {
  return paperMm * scale
}

/**
 * On-screen width in CSS pixels of a `penMm` pen: its width at the 96 dpi reference, at least one
 * device pixel, at every zoom (a 0.5 mm pen is about 2 px). Print draws the pen exactly.
 */
export function penScreenPx(penMm: number, pixelRatio = 1): number {
  return Math.max(1 / Math.max(pixelRatio, 1e-6), paperMmToCssPx(penMm))
}

// --- Paper lengths in the design's units ---------------

/**
 * The unit a paper length is shown and bare-typed in: inches in an imperial-family design, mm in
 * a metric one (PU1); `pt` only for PDF markup font sizes (PU18).
 */
export type PaperUnits = 'mm' | 'in' | 'pt'

/** Paper units of a design's (or a PDF app's) length units: the unit family (PU1). */
export function paperUnitsFor(units: LengthUnits): 'mm' | 'in' {
  return unitFamily(units) === 'imperial' ? 'in' : 'mm'
}

/** Within this many paper mm a value is shown as its clean inch fraction (PU10). */
export const PAPER_FRACTION_TOLERANCE_MM = 0.0005
/** Largest denominator of a clean inch fraction (PU10). */
export const PAPER_FRACTION_MAX_DENOMINATOR = 256
/** Decimal places of a decimal-inch, mm or pt paper length, trailing zeros dropped (PU2, PU3). */
export const PAPER_DECIMAL_PLACES = 3

export interface PaperFormatOptions {
  /** How inches are written (the design's `imperialNotation`): `3/32″` (marks, default) or `3/32 in`. */
  notation?: ImperialNotation
}

/** A paper unit with its inch writing: what a text summary of a paper length needs (PU14). */
export interface PaperFormat extends PaperFormatOptions {
  units: PaperUnits
}

/** Millimeters: the format of a summary with no design at hand. */
export const PAPER_MM: PaperFormat = { units: 'mm' }

/** The paper format of a design's preferences: its unit family and feet-and-inches writing. */
export function paperFormatOf(preferences: {
  displayUnits: LengthUnits
  imperialNotation?: ImperialNotation
}): PaperFormat {
  const units = paperUnitsFor(preferences.displayUnits)
  return units === 'in' && preferences.imperialNotation
    ? { units, notation: preferences.imperialNotation }
    : { units }
}

const trimmedDecimal = (value: number): string => {
  const text = Number(value.toFixed(PAPER_DECIMAL_PLACES)).toString()
  return text === '-0' ? '0' : text
}

/**
 * A paper length as text (PU2, PU3, PU11): inches as a clean fraction when within
 * `PAPER_FRACTION_TOLERANCE_MM` of one (`3/32″`, `1 1/2″`), otherwise decimal inches (`0.075″`);
 * mm and pt to three decimals with trailing zeros dropped (`2.5 mm`, `10 pt`). Never feet.
 */
export function formatPaperLength(
  mm: number,
  units: PaperUnits,
  options: PaperFormatOptions = {},
): string {
  if (units === 'mm') return `${trimmedDecimal(mm)} mm`
  if (units === 'pt') return `${trimmedDecimal(mm * POINTS_PER_MM)} pt`
  const mark = options.notation === 'words' ? ' in' : '″'
  const inches = Math.abs(mm) / MM_PER_INCH
  const sign = mm < 0 ? '-' : ''
  for (let denominator = 1; denominator <= PAPER_FRACTION_MAX_DENOMINATOR; denominator *= 2) {
    const numerator = Math.round(inches * denominator)
    if (Math.abs(numerator / denominator - inches) * MM_PER_INCH > PAPER_FRACTION_TOLERANCE_MM)
      continue
    if (numerator === 0) return `0${mark}`
    const whole = Math.floor(numerator / denominator)
    const rest = numerator % denominator
    const fraction = rest ? `${rest}/${denominator}` : ''
    const number = whole && fraction ? `${whole} ${fraction}` : whole ? `${whole}` : fraction
    return `${sign}${number}${mark}`
  }
  const decimal = trimmedDecimal(inches)
  return `${decimal === '0' ? '' : sign}${decimal}${mark}`
}

const POINTS = /^\s*([+-]?)\s*(\d+(?:\.\d*)?|\.\d+)\s*(?:pt|pts|points?)\s*$/i

/**
 * Parses a typed paper length (PU4, PU5): any unit `parseLength` reads, plus points (`10 pt`). A
 * bare number is inches (`in`), mm (`mm`) or points (`pt`), never feet.
 */
export function parsePaperLength(text: string, units: PaperUnits): ParseLengthResult {
  const points = POINTS.exec(text)
  if (points) {
    const value = Number(points[2]) * (points[1] === '-' ? -1 : 1) * MM_PER_POINT
    return Number.isFinite(value)
      ? { ok: true, millimeters: value === 0 ? 0 : value }
      : { ok: false, error: LENGTH_FORMAT_ERROR }
  }
  if (units === 'pt' && /^\s*[+-]?\s*(\d+(?:\.\d*)?|\.\d+)\s*$/.test(text))
    return parsePaperLength(`${text.trim()} pt`, 'pt')
  return parseLength(text, units === 'in' ? 'in' : 'mm')
}

/**
 * Label of a pen width (PU6, PU17): the pen's name and its width in the paper format
 * (`Thin · 0.25 mm`, `Thin · 0.01″`), or the width alone for one outside the pen table.
 */
export function penLabel(mm: number, format: PaperFormat = PAPER_MM): string {
  const pen = PEN_TABLE.find((p) => Math.abs(p.mm - mm) < 1e-9)
  const value = formatPaperLength(mm, format.units, format)
  return pen ? `${pen.name} · ${value}` : value
}
