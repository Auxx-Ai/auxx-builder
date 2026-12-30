/**
 * Validation of `records.markupTypes` (schema 43): absent, or a non-empty list of types with unique
 * ids, names unique within their kind, and only the style fields their kind takes. Also a
 * template's Markup types section.
 */
import { PDF_LINE_PATTERNS } from '../../model/sketch'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import { labelFontErrors } from './label-font'
import { PDF_LABEL_LEADERS } from './label-text'
import {
  isPdfEndSizeMm,
  PDF_LINE_ENDS,
  PDF_TEXT_MARKUP_VARIANTS,
  PDF_TEXT_VERTICAL_ALIGNMENTS,
} from './markup'
import {
  isTypedMarkupKind,
  MARKUP_TYPE_STYLE_FIELDS,
  markupTypeFieldApplies,
  type PdfMarkupType,
  type PdfMarkupTypeKindStyle,
} from './markup-type'
import {
  END_SIZE_RANGE,
  fillPatternErrors,
  fontErrors,
  lineEndSizesErrors,
  isMarkupColor,
  pictureColorsErrors,
} from './markup-validation'
import { isPdfNoteIconValue } from './note'

const TYPE_KEYS = keysOf<PdfMarkupType>()([
  'id',
  'kind',
  'name',
  'subject',
  'style',
  'kindStyle',
  'labelText',
  'labelLeader',
  'pictureColors',
  'labelFont',
])
const KIND_STYLE_KEYS = keysOf<PdfMarkupTypeKindStyle>()([
  'variant',
  'lineEnds',
  'endSizesMm',
  'cloudy',
  'arcLengthMm',
  'leaderEnd',
  'leaderEndSizeMm',
  'paddingMm',
  'verticalAlign',
])

/** The errors of one markup type; empty when valid. */
export function markupTypeErrors(type: unknown, where = 'A markup type'): string[] {
  if (!isPlainObject(type)) return [`${where} must be an object.`]
  const errors = unsupportedKeys(type, TYPE_KEYS).map(
    (key) => `${where} has an unsupported field "${key}".`,
  )
  if (!isSafeId(type.id)) errors.push(`${where} needs a valid id.`)
  if (!isNonBlankText(type.name)) errors.push(`${where} needs a name.`)
  if (typeof type.kind !== 'string' || !isTypedMarkupKind(type.kind)) {
    errors.push(`${where} needs a kind of plain markup that takes types.`)
    return errors
  }
  const kind = type.kind
  if (type.subject !== undefined && !isNonBlankText(type.subject))
    errors.push(`${where} needs a subject that is not blank, or none.`)
  const style = type.style
  if (!isPlainObject(style)) errors.push(`${where} needs a style.`)
  else {
    for (const key of Object.keys(style))
      if (
        !(MARKUP_TYPE_STYLE_FIELDS as readonly string[]).includes(key) ||
        !markupTypeFieldApplies(kind, key as (typeof MARKUP_TYPE_STYLE_FIELDS)[number])
      )
        errors.push(`${where} of kind ${kind} saves no style field "${key}".`)
    if ('strokeColor' in style && style.strokeColor !== null && !isMarkupColor(style.strokeColor))
      errors.push(`${where} needs a stroke color as #rrggbb or none.`)
    if ('fillColor' in style && style.fillColor !== null && !isMarkupColor(style.fillColor))
      errors.push(`${where} needs a fill color as #rrggbb or none.`)
    if (
      'opacity' in style &&
      (!isFiniteNumber(style.opacity) || style.opacity < 0 || style.opacity > 1)
    )
      errors.push(`${where} needs an opacity from 0 to 1.`)
    if (
      'fillOpacity' in style &&
      (!isFiniteNumber(style.fillOpacity) || style.fillOpacity < 0 || style.fillOpacity > 1)
    )
      errors.push(`${where} needs a fill opacity from 0 to 1.`)
    if ('lineWidthMm' in style && (!isFiniteNumber(style.lineWidthMm) || style.lineWidthMm < 0))
      errors.push(`${where} needs a line width of zero or more.`)
    if ('linePattern' in style && !isOneOf(PDF_LINE_PATTERNS, style.linePattern))
      errors.push(`${where} needs a line pattern.`)
    if ('font' in style && !markupTypeFieldApplies(kind, 'font'))
      errors.push(`${where} of kind ${kind} saves no font.`)
    else if ('font' in style) errors.push(...fontErrors(style.font, where))
    // Notes: their icon and popup color.
    if ('noteIcon' in style && !isPdfNoteIconValue(style.noteIcon))
      errors.push(`${where} needs a note icon.`)
    if ('popupColor' in style && !isMarkupColor(style.popupColor))
      errors.push(`${where} needs a popup color as #rrggbb.`)
    if (style.fillPattern !== undefined) errors.push(...fillPatternErrors(style.fillPattern, where))
  }
  // pdf-labels.md (LB8, LB19; schema 48): the labelled kinds only.
  if (type.labelText !== undefined || type.labelLeader !== undefined) {
    if (!markupTypeFieldApplies(kind, 'labelText'))
      errors.push(`${where} of kind ${kind} saves no label.`)
    if (type.labelText !== undefined && typeof type.labelText !== 'string')
      errors.push(`${where} needs its label as text, or none.`)
    if (type.labelLeader !== undefined && !isOneOf(PDF_LABEL_LEADERS, type.labelLeader))
      errors.push(`${where} needs a label leader of away, arc, elbow or never, or none.`)
  }
  // pdf-snapshot-appearance.md (schema 52): the color mode of the snapshots it styles.
  if (type.pictureColors !== undefined) {
    if (kind !== 'stamp') errors.push(`${where} of kind ${kind} saves no color mode.`)
    else errors.push(...pictureColorsErrors(type.pictureColors, where))
  }
  // pdf-markup-type-fonts.md (TF1; schema 53): the labelled kinds only.
  if (type.labelFont !== undefined) {
    if (!markupTypeFieldApplies(kind, 'labelFont'))
      errors.push(`${where} of kind ${kind} saves no label font.`)
    else errors.push(...labelFontErrors(type.labelFont, where))
  }
  const kindStyle = type.kindStyle
  if (kindStyle !== undefined) {
    if (!isPlainObject(kindStyle) || !Object.keys(kindStyle).length)
      errors.push(`${where} needs its kind's style as a non-empty object, or none.`)
    else {
      for (const key of unsupportedKeys(kindStyle, KIND_STYLE_KEYS))
        errors.push(`${where} has an unsupported kind style "${key}".`)
      for (const key of KIND_STYLE_KEYS)
        if (kindStyle[key] !== undefined && !markupTypeFieldApplies(kind, key))
          errors.push(`${where} of kind ${kind} saves no "${key}".`)
      const ends = kindStyle.lineEnds
      if (
        ends !== undefined &&
        !(
          Array.isArray(ends) &&
          ends.length === 2 &&
          ends.every((end) => isOneOf(PDF_LINE_ENDS, end))
        )
      )
        errors.push(`${where} needs two line ends.`)
      const arc = kindStyle.arcLengthMm
      if (arc !== undefined && (!isFiniteNumber(arc) || arc <= 0))
        errors.push(`${where} needs an arc size above zero.`)
      if (kindStyle.leaderEnd !== undefined && !isOneOf(PDF_LINE_ENDS, kindStyle.leaderEnd))
        errors.push(`${where} needs a leader end.`)
      // pdf-line-end-size.md (ES10; schema 93): the ends' sizes, Auto when absent.
      errors.push(...lineEndSizesErrors(kindStyle.endSizesMm, where))
      if (kindStyle.leaderEndSizeMm !== undefined && !isPdfEndSizeMm(kindStyle.leaderEndSizeMm))
        errors.push(`${where} needs a leader end size of ${END_SIZE_RANGE}, or none.`)
      // pdf-markup-type-fonts.md (schema 53).
      if (kindStyle.variant !== undefined && !isOneOf(PDF_TEXT_MARKUP_VARIANTS, kindStyle.variant))
        errors.push(`${where} needs a text markup variant.`)
      if (kindStyle.cloudy !== undefined && typeof kindStyle.cloudy !== 'boolean')
        errors.push(`${where} needs cloudy as true or false.`)
      const padding = kindStyle.paddingMm
      if (padding !== undefined && (!isFiniteNumber(padding) || padding < 0))
        errors.push(`${where} needs a padding of zero or more.`)
      if (
        kindStyle.verticalAlign !== undefined &&
        !isOneOf(PDF_TEXT_VERTICAL_ALIGNMENTS, kindStyle.verticalAlign)
      )
        errors.push(`${where} needs a vertical alignment of top, middle or bottom.`)
    }
  }
  return errors
}

/** The errors of `records.markupTypes`; empty when valid (absent is valid). */
export function markupTypeListErrors(list: unknown, where = 'The markup types'): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list) || !list.length) return [`${where} must be a non-empty list, or absent.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((type: unknown, index) => {
    const at = `Markup type ${index + 1}`
    errors.push(...markupTypeErrors(type, at))
    if (!isPlainObject(type)) return
    if (isSafeId(type.id)) {
      if (ids.has(type.id)) errors.push(`${at} repeats the id "${type.id}".`)
      ids.add(type.id)
    }
    if (typeof type.name === 'string' && typeof type.kind === 'string') {
      const key = `${type.kind}\u0000${type.name.trim().toLowerCase()}`
      if (names.has(key)) errors.push(`${at} repeats the name "${type.name}" within its kind.`)
      names.add(key)
    }
  })
  return errors
}

/** The kind of each markup type id (for the markups' references). */
export function markupTypeKinds(list: unknown): Map<string, string> {
  const kinds = new Map<string, string>()
  if (Array.isArray(list))
    for (const type of list as unknown[])
      if (isPlainObject(type) && isSafeId(type.id) && typeof type.kind === 'string')
        kinds.set(type.id, type.kind)
  return kinds
}
