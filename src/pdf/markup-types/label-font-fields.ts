/**
 * What the label font rows and bar fields show and write: the parts of the label font in force over
 * the selected labelled plain markups (Mixed where they differ), and the bars' one Label button
 * (`labelStatusField`), whose popover emits `labelFont.family`, `.sizePt`, `.bold`, `.italic`,
 * `.color` (`none` following the line) and `.background` (`none`: no background), which
 * `labelFontBarPatch` reads back, and the label text (`LABEL_TEXT_BAR_FIELD`). The Inspector's and
 * the type page's Label row is `inspector/label-row.tsx` (the font in its editor's toolbar,
 * `labelFontLook`); the bar's button is `inspector/label-bar-field.tsx`.
 */
import type { PdfLabelLook } from '../inspector/label-row'
import { zoneOwnColor } from '../model/zone'
import type { PdfDocument } from '../model/document'
import { zoneDrawColor } from '../takeoff/zones'
import { fieldState, type PdfFieldState } from '../inspector/markup-fields'
import { labelFontInForce, type PdfLabelFontPatch, takesLabelFont } from '../model/label-font'
import {
  PDF_FONT_FAMILIES,
  type PdfFontFamily,
  type PdfLabelFont,
  type PdfMarkup,
} from '../model/markup'
import type { PdfBarOverride, PdfLabelStatusField } from '../tools/common'

/** The label color choice for no color of its own: the line's color (TF1). */
export const FOLLOW_LINE_LABEL = 'Follow line'

/** The font parts' prefix in the bars' Label popover: `labelFont.<part>`. */
export const LABEL_FONT_BAR_PREFIX = 'labelFont'
/** The bars' Label button (`PdfLabelStatusField`). */
export const LABEL_BAR_FIELD = 'label'
/** The label text written from the Label popover (a string, the saved bracket syntax). */
export const LABEL_TEXT_BAR_FIELD = 'label.text'
/** The label's turn written from the Label popover: degrees, or `LABEL_NONE_VALUE` for Auto. */
export const LABEL_ROTATION_BAR_FIELD = 'label.rotation'
/** The label's own leader written from the Label popover, or `LABEL_NONE_VALUE` for the type's. */
export const LABEL_LEADER_BAR_FIELD = 'label.leader'
/** The color and background parts' value for none (the color follows the line). */
export const LABEL_NONE_VALUE = 'none'
const FOLLOW_LINE_VALUE = LABEL_NONE_VALUE

/** Each part of the label font in force, Mixed where markups differ. */
export interface PdfLabelFontFieldStates {
  family: PdfFieldState<PdfFontFamily>
  sizePt: PdfFieldState<number>
  bold: PdfFieldState<boolean>
  italic: PdfFieldState<boolean>
  /** Null: follows the line. */
  color: PdfFieldState<string | null>
  /** Null: no background. */
  background: PdfFieldState<string | null>
}

/** The states over the labelled plain markups among `markups`, or null with none. */
export function labelFontFieldStates(
  markups: readonly PdfMarkup[],
): PdfLabelFontFieldStates | null {
  const labelled = markups.filter((markup) => takesLabelFont(markup.kind))
  if (!labelled.length) return null
  const part = <V>(read: (font: PdfLabelFont) => V) =>
    fieldState(labelled, (markup) =>
      read(labelFontInForce(markup.labelFont, markup.kind)),
    ) as PdfFieldState<V>
  return {
    family: part((font) => font.family),
    sizePt: part((font) => font.sizePt),
    bold: part((font) => font.bold),
    italic: part((font) => font.italic),
    color: part((font) => font.color ?? null),
    background: part((font) => font.background ?? null),
  }
}

/**
 * The Label row's look over `states` (`PdfLabelLook`): the color's none is Follow line, drawn in
 * the line color of `follower` (the first markup, a zone's color as drawn in `document`; absent on
 * a type's page).
 */
export function labelFontLook(
  states: PdfLabelFontFieldStates,
  follower?: PdfMarkup,
  document?: Pick<PdfDocument, 'records'>,
): PdfLabelLook {
  const line = !follower
    ? undefined
    : follower.kind === 'zone'
      ? document
        ? zoneDrawColor(document, follower)
        : (zoneOwnColor(follower) ?? undefined)
      : (follower.style.strokeColor ?? follower.style.fillColor)
  return { ...states, colorNone: FOLLOW_LINE_LABEL, ...(line ? { noneColor: line } : {}) }
}

/** The states of one label font (a type's, a tool's; absent: the default). */
export function labelFontStatesOf(saved: PdfLabelFont | undefined): PdfLabelFontFieldStates {
  const font = labelFontInForce(saved)
  const known = <V>(value: V): PdfFieldState<V> => ({ value, mixed: false })
  return {
    family: known(font.family),
    sizePt: known(font.sizePt),
    bold: known(font.bold),
    italic: known(font.italic),
    color: known(font.color ?? null),
    background: known(font.background ?? null),
  }
}

/**
 * The bars' Label button over `states` (`PdfLabelStatusField`): `override`, the mark of typed
 * markups' own `labelFont` (the selection bar's); `text`, the label text where the bar writes it;
 * `lineColor`, the color the button's "A" shows while the label follows the line.
 */
export function labelStatusField(
  states: PdfLabelFontFieldStates,
  extra: {
    override?: PdfBarOverride
    text?: PdfLabelStatusField['text']
    rotation?: PdfLabelStatusField['rotation']
    leader?: PdfLabelStatusField['leader']
    lineColor?: string | null
    disabled?: boolean
  } = {},
): PdfLabelStatusField {
  return {
    kind: 'label',
    field: LABEL_BAR_FIELD,
    label: 'Label',
    font: states,
    ...(extra.text ? { text: extra.text } : {}),
    ...(extra.rotation ? { rotation: extra.rotation } : {}),
    ...(extra.leader ? { leader: extra.leader } : {}),
    ...(extra.override ? { override: extra.override } : {}),
    ...(extra.lineColor ? { lineColor: extra.lineColor } : {}),
    ...(extra.disabled ? { disabled: true } : {}),
  }
}

const HEX = /^#[0-9a-f]{6}$/

/** The label font change a bar part names (`labelFont.<part>`), or null for another field. */
export function labelFontBarPatch(field: string | null, value: unknown): PdfLabelFontPatch | null {
  if (!field?.startsWith(`${LABEL_FONT_BAR_PREFIX}.`)) return null
  const part = field.slice(LABEL_FONT_BAR_PREFIX.length + 1)
  switch (part) {
    case 'family':
      return (PDF_FONT_FAMILIES as readonly unknown[]).includes(value)
        ? { family: value as PdfFontFamily }
        : null
    case 'sizePt': {
      const size = Number(value)
      return Number.isFinite(size) && size > 0 ? { sizePt: size } : null
    }
    case 'bold':
    case 'italic':
      return typeof value === 'boolean' ? { [part]: value } : null
    case 'color':
    case 'background': {
      const text = String(value).toLowerCase()
      if (text === FOLLOW_LINE_VALUE) return { [part]: null }
      return HEX.test(text) ? { [part]: text } : null
    }
    default:
      return null
  }
}
