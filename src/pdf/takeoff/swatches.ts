/**
 * Condition swatches: a fixed set of border, fill and text colors that look right together on a
 * drawing. Picking one in the condition dialog sets the condition's three colors once, and its two
 * opacities when it has a fill (`SWATCH_OPACITY`); nothing links them afterwards, so the Color,
 * Fill and Text color fields still edit each on its own. A new condition starts with the first
 * swatch no condition of the document uses.
 *
 * Six rows of the same twelve hues, each row a variation: Base (open-color shade 7), Dark (shade
 * 9), Light (shade 5), then the three again Muted (OKLCH chroma × 0.4). The fill is a light color
 * of the swatch's hue at its own lower opacity, so it reads as a soft wash under a solid border; a
 * swatch is its colors alone, so changing an opacity keeps it picked. The text is a bit darker than
 * the border (OKLCH lightness − 0.08 in the generated rows), darker still until it is 4.5:1 against
 * white. The first two rows take open-color's own fills and shade 8 or 9 for the text.
 *
 * TD19: the same swatches on markup type pages and on the pages of measurement types of the other
 * kinds, and a new type of those starts on the first swatch no type of its kind uses
 * (`nextMarkupTypeSwatch`, `nextMeasurementTypeSwatch`).
 */
import { FILLED_MARKUP_KINDS } from '../inspector/markup-fields'
import type { PdfDocument } from '../model/document'
import type { PdfFillPattern, PdfMarkupFont, PdfMarkupStyle } from '../model/markup'
import {
  isTypedMarkupKind,
  markupTypeFieldApplies,
  markupTypeValue,
  type PdfMarkupType,
  type PdfTypedMarkupKind,
} from '../model/markup-type'
import type { PdfMeasurementKind } from '../model/measurement'
import type { PdfMeasurementType } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { CONDITION_SWATCHES, type ConditionSwatch } from '../../config/swatches'

export { CONDITION_SWATCHES, type ConditionSwatch }

/** Swatches per row of the dialog's grid. */
export const SWATCH_COLUMNS = 12

/**
 * The opacities a swatch sets with its colors on a type with a fill: a full line over a soft fill.
 * A type with no fill keeps its opacity (a highlighter's 50 %). The grid draws every swatch's fill
 * at `fill`, so it shows what a pick gives; a Linear band takes the same look, its line the border.
 */
export const SWATCH_OPACITY = Object.freeze({ line: 1, fill: 0.4 })

const same = (a: string | null | undefined, b: string) => a?.toLowerCase() === b

/**
 * The colors a swatch is compared with and sets on one type (TD19: conditions, markup types and
 * measurement types alike). `fill` null: the type has no fill (a count, an unfilled rectangle),
 * which a swatch leaves alone; `text` null: the kind has no text (a line markup).
 */
export interface SwatchColors {
  stroke: string | null
  fill: string | null
  text: string | null
}

/** The swatch `colors` are, if any: the border always, the fill and text where the type has them. */
export const swatchOfColors = (colors: SwatchColors): ConditionSwatch | undefined =>
  CONDITION_SWATCHES.find(
    (swatch) =>
      same(colors.stroke, swatch.stroke) &&
      (colors.text === null || same(colors.text, swatch.text)) &&
      (colors.fill === null || same(colors.fill, swatch.fill)),
  )

/** The lowercase border colors of `strokes` (the swatches others use, dimmed in the grid). */
export const usedSwatchStrokes = (strokes: Iterable<string | null | undefined>): Set<string> => {
  const used = new Set<string>()
  for (const stroke of strokes) if (stroke) used.add(stroke.toLowerCase())
  return used
}

/**
 * The swatch a new type takes: the first whose border is not in `used`, else the next in turn
 * after `count` types (when every swatch is taken).
 */
export function nextSwatch(used: ReadonlySet<string>, count: number): ConditionSwatch {
  const free = CONDITION_SWATCHES.find((swatch) => !used.has(swatch.stroke))
  return free ?? CONDITION_SWATCHES[count % CONDITION_SWATCHES.length]
}

/** A measurement type's (a condition's) swatch colors: the fill when it has one, its text color. */
export const measurementTypeSwatchColors = (type: PdfMeasurementType): SwatchColors => ({
  stroke: type.style.strokeColor,
  fill: type.style.fillColor,
  text: type.textColor,
})

/** The style values of `swatch`: the border, with `filled` the fill and both opacities. */
export const swatchStyle = (
  swatch: ConditionSwatch,
  filled: boolean,
): Pick<PdfMarkupStyle, 'strokeColor'> &
  Partial<Pick<PdfMarkupStyle, 'fillColor' | 'opacity' | 'fillOpacity'>> => ({
  strokeColor: swatch.stroke,
  ...(filled
    ? {
        fillColor: swatch.fill,
        opacity: SWATCH_OPACITY.line,
        fillOpacity: SWATCH_OPACITY.fill,
      }
    : {}),
})

/** What a swatch reads of a measurement type. */
type SwatchedType = Pick<PdfMeasurementType, 'kind' | 'drawAs'> & {
  style: Pick<PdfMarkupStyle, 'fillColor'>
}

/**
 * Whether a swatch sets `type`'s fill: every Linear, drawn as a band or not, so Draw as › Band
 * finds its fill; otherwise a type that has one (an area, a filled count).
 */
export const measurementTypeSwatchFills = (type: SwatchedType): boolean =>
  type.kind === 'measure-polylength' || type.style.fillColor !== null

/**
 * The style values that set `type` to `swatch`: border, fill and both opacities where
 * `measurementTypeSwatchFills`, the border alone otherwise. A Linear drawn as a line draws no fill,
 * so its line keeps its opacity.
 */
export function measurementTypeSwatchStyle(
  type: SwatchedType,
  swatch: ConditionSwatch,
): ReturnType<typeof swatchStyle> {
  const { opacity, ...rest } = swatchStyle(swatch, measurementTypeSwatchFills(type))
  return type.kind === 'measure-polylength' && type.drawAs !== 'band'
    ? rest
    : { ...rest, ...(opacity !== undefined ? { opacity } : {}) }
}

/**
 * Sets `type` to `swatch` (in place): border and text; the fill and opacities as
 * `measurementTypeSwatchStyle`, so a count symbol stays unfilled at its opacity.
 */
export function applyConditionSwatch(type: PdfMeasurementType, swatch: ConditionSwatch): void {
  Object.assign(type.style, measurementTypeSwatchStyle(type, swatch))
  type.textColor = swatch.text
}

/**
 * `applyConditionSwatch` for a copy: colors of its own, its opacities as they were copied. A copy
 * that had no fill keeps the swatch's soft fill: its old value said nothing about one.
 */
export function applySwatchColors(type: PdfMeasurementType, swatch: ConditionSwatch): void {
  const { opacity, fillOpacity, fillColor } = type.style
  applyConditionSwatch(type, swatch)
  Object.assign(type.style, { opacity, ...(fillColor !== null ? { fillOpacity } : {}) })
}

/**
 * Gives a Linear turned into a band the fill it lacks (in place): its swatch's when its colors are
 * one, else its line color, soft either way, so its line reads as the band's border.
 */
export function giveBandFill(type: PdfMeasurementType): void {
  if (type.style.fillColor !== null) return
  type.style.fillColor = conditionSwatchOf(type)?.fill ?? type.style.strokeColor
  type.style.fillOpacity = Math.min(type.style.fillOpacity, SWATCH_OPACITY.fill)
}

/** The swatch `type`'s colors are, if any (an unfilled type matches on border and text). */
export const conditionSwatchOf = (type: PdfMeasurementType): ConditionSwatch | undefined =>
  swatchOfColors(measurementTypeSwatchColors(type))

/** The border colors the document's conditions use. */
export const usedConditionColors = (document: Pick<PdfDocument, 'records'>): Set<string> =>
  usedSwatchStrokes(
    document.records.measurementTypes.flatMap((type) =>
      isTakeoffKind(type.kind) ? [type.style.strokeColor] : [],
    ),
  )

/**
 * A new condition's swatch: the first whose border no condition of `document` uses, else the
 * next in turn after as many conditions as there are.
 */
export const nextConditionSwatch = (document: Pick<PdfDocument, 'records'>): ConditionSwatch =>
  nextSwatch(
    usedConditionColors(document),
    document.records.measurementTypes.filter((type) => isTakeoffKind(type.kind)).length,
  )

// ── Measurement types of the other kinds (TD19) ──────────────────────────────────────────────

/** The border colors the measurement types of `kind` use, but `exceptId`. */
export const usedMeasurementTypeColors = (
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
  exceptId?: string,
): Set<string> =>
  usedSwatchStrokes(
    document.records.measurementTypes
      .filter((type) => type.kind === kind && type.id !== exceptId)
      .map((type) => type.style.strokeColor),
  )

/** A new measurement type's swatch: the first no type of its kind uses (TD19). */
export const nextMeasurementTypeSwatch = (
  document: Pick<PdfDocument, 'records'>,
  kind: PdfMeasurementKind,
): ConditionSwatch =>
  nextSwatch(
    usedMeasurementTypeColors(document, kind),
    document.records.measurementTypes.filter((type) => type.kind === kind).length,
  )

// ── Markup types (TD19) ──────────────────────────────────────────────────────────────────────

/**
 * A markup type's swatch colors, as in force on its followers: the border, the fill when the type
 * has one (an unfilled rectangle stays unfilled), the font color of a text box or callout.
 */
export function markupTypeSwatchColors(type: PdfMarkupType): SwatchColors {
  const fill = markupTypeValue(type, type.kind, 'fillColor') as string | null
  const font = markupTypeFieldApplies(type.kind, 'font')
    ? (markupTypeValue(type, type.kind, 'font') as PdfMarkupFont)
    : null
  return {
    stroke: markupTypeValue(type, type.kind, 'strokeColor') as string | null,
    fill: fill ?? null,
    text: font?.color ?? null,
  }
}

/**
 * The fill pattern a type's swatch draws over its fill: a markup type's in force on the kinds that
 * take one, a measurement type's (a condition's) own; undefined for none.
 */
export function typeSwatchPattern(
  type: PdfMarkupType | PdfMeasurementType,
): PdfFillPattern | undefined {
  if (!isTypedMarkupKind(type.kind)) return (type as PdfMeasurementType).style.fillPattern
  const markup = type as PdfMarkupType
  return markupTypeFieldApplies(markup.kind, 'fillPattern')
    ? (markupTypeValue(markup, markup.kind, 'fillPattern') as PdfFillPattern | undefined)
    : undefined
}

/** The swatch `type`'s colors are, if any. */
export const markupTypeSwatchOf = (type: PdfMarkupType): ConditionSwatch | undefined =>
  swatchOfColors(markupTypeSwatchColors(type))

/** Whether `type`'s kind has a fill a swatch sets (a polygon, rectangle, cloud, text box…). */
export const markupTypeSwatchFills = (type: Pick<PdfMarkupType, 'kind'>): boolean =>
  FILLED_MARKUP_KINDS.has(type.kind)

/**
 * The style values that set `type` to `swatch` (one edit of the type, or a new type's style):
 * the border; the fill and both opacities when `fill` (by default whenever the kind has one, so a
 * pick fills an unfilled polygon); the font's color for text kinds.
 */
export function markupTypeSwatchStyle(
  type: PdfMarkupType,
  swatch: ConditionSwatch,
  fill = markupTypeSwatchFills(type),
): Partial<PdfMarkupStyle> {
  const style: Partial<PdfMarkupStyle> = swatchStyle(swatch, fill)
  if (markupTypeFieldApplies(type.kind, 'font'))
    style.font = {
      ...(markupTypeValue(type, type.kind, 'font') as PdfMarkupFont),
      color: swatch.text,
    }
  return style
}

/** The border colors the markup types of `kind` use, but `exceptId`. */
export const usedMarkupTypeColors = (
  records: { markupTypes?: readonly PdfMarkupType[] },
  kind: PdfTypedMarkupKind,
  exceptId?: string,
): Set<string> =>
  usedSwatchStrokes(
    (records.markupTypes ?? [])
      .filter((type) => type.kind === kind && type.id !== exceptId)
      .map((type) => markupTypeSwatchColors(type).stroke),
  )

/** A new markup type's swatch: the first no type of its kind uses (TD19). */
export const nextMarkupTypeSwatch = (
  records: { markupTypes?: readonly PdfMarkupType[] },
  kind: PdfTypedMarkupKind,
): ConditionSwatch =>
  nextSwatch(
    usedMarkupTypeColors(records, kind),
    (records.markupTypes ?? []).filter((type) => type.kind === kind).length,
  )
