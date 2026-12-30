/**
 * The label font of labelled plain markups (PDF schema 50): size, bold, italic, family and a color
 * that, absent, follows the line. Saved as `labelFont` on the markup (beside `labelText`) and on
 * its markup type, one chain field as `font` is (one override mark, one Reset to type). Absent in
 * force: `DEFAULT_LABEL_FONT`, which is how labels looked before the field, so an older file draws
 * unchanged.
 *
 * A font equal to the default with no color is saved as absent (`normalLabelFont`), so a label
 * set back to the default reads as never set.
 *
 * From PDF schema 54 the font may hold a `background` color drawn behind the label's text; absent:
 * none, as labels drew before it.
 */
import { isFiniteNumber, isOneOf, isPlainObject, unsupportedKeys } from '../../model/validation'
import { PDF_LABELED_PLAIN_KINDS } from './label-text'
import {
  PDF_FONT_FAMILIES,
  type PdfFontFamily,
  type PdfLabelFont,
  type PdfMarkupKind,
} from './markup'
import { MEASUREMENT_SYSTEM_DEFAULTS } from './measurement-type'

/** The label font in force without one: Inter at the measurement label height, regular. */
export const DEFAULT_LABEL_FONT: Readonly<PdfLabelFont> = Object.freeze({
  family: 'inter',
  sizePt: MEASUREMENT_SYSTEM_DEFAULTS.textSizePt,
  bold: false,
  italic: false,
})

/**
 * A zone's label font without one (schema 56): Inter, bold, in the zone's color, at the measurement
 * label height as every label (schema 89). A zone without a font draws its name so (`ZONE_LOOK`);
 * this is the font the Label row shows and a first change starts from.
 */
export const ZONE_LABEL_FONT: Readonly<PdfLabelFont> = Object.freeze({
  family: 'inter',
  sizePt: MEASUREMENT_SYSTEM_DEFAULTS.textSizePt,
  bold: true,
  italic: false,
})

/** The label font a markup of `kind` has without one (absent: a plain markup's or a type's). */
export const defaultLabelFont = (kind?: PdfMarkupKind | string): Readonly<PdfLabelFont> =>
  kind === 'zone' ? ZONE_LABEL_FONT : DEFAULT_LABEL_FONT

/** The bounds of a label font's size, points (the text style fields' limits). */
export const LABEL_FONT_LIMITS = Object.freeze({ minSizePt: 1, maxSizePt: 400 })

/**
 * Whether markups of `kind` take a label font: `PDF_LABELED_PLAIN_KINDS`, and zones (schema 56).
 * Measurements keep theirs in their type's text fields.
 */
export const takesLabelFont = (kind: PdfMarkupKind | string): boolean =>
  kind === 'zone' || (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(kind)

/** The label font in force for a saved value (absent: the default of `kind`). */
export const labelFontInForce = (
  font: PdfLabelFont | undefined,
  kind?: PdfMarkupKind | string,
): PdfLabelFont => ({
  ...defaultLabelFont(kind),
  ...(font ? structuredClone(font) : {}),
})

/** `font` as saved: absent when it is `kind`'s default with no color or background of its own. */
export function normalLabelFont(
  font: PdfLabelFont | undefined,
  kind?: PdfMarkupKind | string,
): PdfLabelFont | undefined {
  if (!font) return undefined
  const { family, sizePt, bold, italic, color, background } = font
  const base = defaultLabelFont(kind)
  if (
    color === undefined &&
    background === undefined &&
    family === base.family &&
    sizePt === base.sizePt &&
    bold === base.bold &&
    italic === base.italic
  )
    return undefined
  return {
    family,
    sizePt,
    bold,
    italic,
    ...(color !== undefined ? { color } : {}),
    ...(background !== undefined ? { background } : {}),
  }
}

/**
 * A change of a label font: the parts given; `color: null` follows the line again, `background:
 * null` removes the background.
 */
export interface PdfLabelFontPatch {
  family?: PdfFontFamily
  sizePt?: number
  bold?: boolean
  italic?: boolean
  color?: string | null
  background?: string | null
}

/** `font` (absent: `kind`'s default) with `patch`, as saved (`normalLabelFont`). */
export function applyLabelFontPatch(
  font: PdfLabelFont | undefined,
  patch: PdfLabelFontPatch,
  kind?: PdfMarkupKind | string,
): PdfLabelFont | undefined {
  const next = labelFontInForce(font, kind)
  if (patch.family !== undefined) next.family = patch.family
  if (patch.sizePt !== undefined) next.sizePt = patch.sizePt
  if (patch.bold !== undefined) next.bold = patch.bold
  if (patch.italic !== undefined) next.italic = patch.italic
  if (patch.color === null) delete next.color
  else if (patch.color !== undefined) next.color = patch.color.toLowerCase()
  if (patch.background === null) delete next.background
  else if (patch.background !== undefined) next.background = patch.background.toLowerCase()
  return normalLabelFont(next, kind)
}

const LABEL_FONT_KEYS = ['family', 'sizePt', 'bold', 'italic', 'color', 'background'] as const
const HEX = /^#[0-9a-f]{6}$/

/** The errors of a saved label font; empty when valid (markups, types, remembered tool values). */
export function labelFontErrors(font: unknown, where: string): string[] {
  if (!isPlainObject(font)) return [`${where} needs its label font as an object, or none.`]
  const errors = unsupportedKeys(font, LABEL_FONT_KEYS).map(
    (key) => `The label font of ${where} has an unsupported field "${key}".`,
  )
  if (!isOneOf(PDF_FONT_FAMILIES, font.family))
    errors.push(`${where} needs a font family for its label.`)
  if (
    !isFiniteNumber(font.sizePt) ||
    font.sizePt < LABEL_FONT_LIMITS.minSizePt ||
    font.sizePt > LABEL_FONT_LIMITS.maxSizePt
  )
    errors.push(
      `${where} needs a label size from ${LABEL_FONT_LIMITS.minSizePt} to ${LABEL_FONT_LIMITS.maxSizePt} pt.`,
    )
  if (typeof font.bold !== 'boolean' || typeof font.italic !== 'boolean')
    errors.push(`${where} needs its label's bold and italic flags.`)
  if (font.color !== undefined && !(typeof font.color === 'string' && HEX.test(font.color)))
    errors.push(`${where} needs a label color as #rrggbb, or none to follow the line.`)
  if (
    font.background !== undefined &&
    !(typeof font.background === 'string' && HEX.test(font.background))
  )
    errors.push(`${where} needs a label background as #rrggbb, or none.`)
  return errors
}
