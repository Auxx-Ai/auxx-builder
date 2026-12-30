/**
 * The look of links in a bar: Appearance, the Line row for Outline and Underline, Fill for
 * Highlight, Opacity, and Hover. The Link tool's bar shows them for the links it draws
 * (`linkToolLookFields`, remembered per browser); the selection bar shows them over selected links
 * (`linkLookStatusFields` from the Inspector's field states). `applyLinkLookField` reads a tool
 * bar's change back into a link style.
 */
import type { PdfLinePattern } from '../../../model/sketch'
import type { TypedInput } from '../../../shell/tools/hosted-tool-traits'
import { MM_PER_POINT } from '../../../units/paper'
import {
  LINK_APPEARANCE_LABELS,
  LINK_HOVER_LABELS,
  linkAppearanceLined,
  withLinkAppearance,
} from '../../commands/link-look'
import {
  PDF_LINK_APPEARANCES,
  PDF_LINK_HOVERS,
  type PdfLinkAppearance,
  type PdfLinkHover,
  type PdfLinkStyle,
} from '../../model/link'
import {
  applyStyleField,
  barOpacityPart,
  barValue,
  FILL_OPACITY_FIELD,
  fillStatusField,
  LINE_OPACITY_FIELD,
  opacityStatusField,
  type PdfBarValue,
  type PdfToolStatusField,
} from '../common'

/** The bar fields of a link's look (the style parts are `style.*`, as every markup's). */
export const LINK_APPEARANCE_FIELD = 'link.appearance'
export const LINK_HOVER_FIELD = 'link.hover'

/** What a bar shows of some links' look: one value or Mixed per part. */
export interface PdfLinkBarLook {
  appearance: PdfBarValue<PdfLinkAppearance>
  hover: PdfBarValue<PdfLinkHover>
  /** Some link draws with its line (Outline, Underline). */
  lined: boolean
  /** Some link is a Highlight. */
  filled: boolean
  widthPt: PdfBarValue<number>
  pattern: PdfBarValue<PdfLinePattern>
  color: PdfBarValue<string | null>
  fill: PdfBarValue<string | null>
  opacityPct: PdfBarValue<number>
  /** Each color's own opacity, a whole percentage. */
  lineOpacity: PdfBarValue<number>
  fillOpacity: PdfBarValue<number>
}

function choice<V extends string>(
  field: string,
  label: string,
  state: PdfBarValue<V>,
  values: readonly V[],
  labels: Readonly<Record<V, string>>,
  disabled: boolean,
): PdfToolStatusField {
  return {
    kind: 'choice',
    field,
    label,
    as: 'select',
    value: state.mixed ? '' : (state.value ?? ''),
    options: values.map((value) => ({ value, label: labels[value], tooltip: labels[value] })),
    ...(state.mixed ? { mixed: true } : {}),
    ...(disabled ? { disabled } : {}),
  }
}

/** Appearance, the style parts it draws with, and Hover; `min`: the opacities' lowest (BP1). */
export function linkLookStatusFields(
  look: PdfLinkBarLook,
  disabled = false,
  min = 0,
): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = [
    choice(
      LINK_APPEARANCE_FIELD,
      'Appearance',
      look.appearance,
      PDF_LINK_APPEARANCES,
      LINK_APPEARANCE_LABELS,
      disabled,
    ),
  ]
  if (look.lined)
    fields.push({
      kind: 'line-style',
      field: 'style.line',
      widthPt: look.widthPt,
      pattern: look.pattern,
      color: look.color,
      colorLabel: look.filled ? 'Line color' : 'Color',
      allowNone: true,
      opacity: barOpacityPart(LINE_OPACITY_FIELD, look.lineOpacity, min),
      ...(disabled ? { disabled } : {}),
    })
  if (look.filled)
    fields.push(
      fillStatusField(
        look.fill,
        disabled,
        barOpacityPart(FILL_OPACITY_FIELD, look.fillOpacity, min),
      ),
    )
  if (look.lined || look.filled) fields.push(opacityStatusField(look.opacityPct, { min, disabled }))
  fields.push(
    choice(LINK_HOVER_FIELD, 'Hover', look.hover, PDF_LINK_HOVERS, LINK_HOVER_LABELS, disabled),
  )
  return fields
}

const roundPt = (mm: number) => Math.round((mm / MM_PER_POINT) * 100) / 100

/** One link style as a bar's look (the Link tool's own). */
export function linkStyleBarLook(look: PdfLinkStyle): PdfLinkBarLook {
  const { style } = look
  return {
    appearance: barValue(look.appearance),
    hover: barValue(look.hover),
    lined: linkAppearanceLined(look.appearance),
    filled: look.appearance === 'highlight',
    widthPt: barValue(roundPt(style.lineWidthMm)),
    pattern: barValue(style.linePattern),
    color: barValue(style.strokeColor),
    fill: barValue(style.fillColor),
    opacityPct: barValue(
      Math.round((look.appearance === 'highlight' ? style.fillOpacity : style.opacity) * 100),
    ),
    lineOpacity: barValue(Math.round(style.opacity * 100)),
    fillOpacity: barValue(Math.round(style.fillOpacity * 100)),
  }
}

/** The Link tool's look fields for the style it draws with. */
export const linkToolLookFields = (look: PdfLinkStyle): PdfToolStatusField[] =>
  linkLookStatusFields(linkStyleBarLook(look), false, 1)

/**
 * `look` with the bar field `field` set to `value`, or null when it is not a look field or not a
 * valid value. Appearance gives the style the line or fill it needs (`withLinkAppearance`).
 */
export function applyLinkLookField(
  look: PdfLinkStyle,
  field: string | null,
  value: TypedInput['value'],
): PdfLinkStyle | null {
  if (field === LINK_APPEARANCE_FIELD) {
    const appearance = PDF_LINK_APPEARANCES.find((candidate) => candidate === value)
    return appearance ? withLinkAppearance(look, appearance) : null
  }
  if (field === LINK_HOVER_FIELD) {
    const hover = PDF_LINK_HOVERS.find((candidate) => candidate === value)
    return hover ? { ...look, hover } : null
  }
  const style = applyStyleField(look.style, field, value)
  return style ? { ...look, style } : null
}
