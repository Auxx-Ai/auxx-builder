/**
 * A selection bar field's new value as the Inspector's markup patch: the style, line end, text
 * markup variant and font fields `pdfSelectionBarWrite` writes over the markups in scope. Pure: no
 * React, no three.js.
 */
import type { PdfMarkupPatch } from '../commands/markups'
import {
  fillOpacityPatch,
  lineOpacityPatch,
  lineWidthPatch,
  opacityPatch,
} from '../inspector/markup-fields'
import { fillPatternBarPatch } from '../model/fill-pattern-edit'
import { PDF_LINE_ENDS, PDF_TEXT_MARKUP_VARIANTS } from '../model/markup'
import { PDF_LINE_PATTERNS } from '../../model/sketch'
import {
  endSizeOfBarValue,
  FILL_OPACITY_FIELD,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  LINE_OPACITY_FIELD,
  LINE_START_FIELD,
  LINE_START_SIZE_FIELD,
} from '../tools/common'
import { noteFieldPatch } from '../tools/note-bar-fields'

/** The field name of a text markup's variant (highlight, underline or strikeout). */
export const VARIANT_FIELD = 'geometry.variant'

const HEX = /^#[0-9a-f]{6}$/

/** A bar color: `none`, or `#rrggbb`; undefined when it is neither. */
function barColor(value: number | string | boolean): string | null | undefined {
  const text = String(value).toLowerCase()
  return text === 'none' ? null : HEX.test(text) ? text : undefined
}
/** The value when it is one of `values`, else undefined. */
export const oneOf = <V extends string>(values: readonly V[], value: unknown): V | undefined =>
  values.find((candidate) => candidate === value)

/** The Inspector's patch for a bar field's new value, or null when it is not one or not valid. */
export function markupFieldPatch(
  field: string,
  value: number | string | boolean,
): PdfMarkupPatch | null {
  if (field.startsWith('style.fillPattern.')) {
    const fillPattern = fillPatternBarPatch(field, value)
    return fillPattern ? { style: { fillPattern } } : null
  }
  const note = noteFieldPatch(field, value)
  if (note) return { style: note }
  const number = Number(value)
  switch (field) {
    case 'style.lineWidthPt':
      return Number.isFinite(number) && number >= 0 ? lineWidthPatch(number) : null
    case 'style.linePattern': {
      const linePattern = oneOf(PDF_LINE_PATTERNS, value)
      return linePattern ? { style: { linePattern } } : null
    }
    case 'style.strokeColor': {
      const strokeColor = barColor(value)
      return strokeColor === undefined ? null : { style: { strokeColor } }
    }
    case 'style.fillColor': {
      const fillColor = barColor(value)
      return fillColor === undefined ? null : { style: { fillColor } }
    }
    case 'style.opacityPct':
      return Number.isFinite(number) ? opacityPatch(number) : null
    case LINE_OPACITY_FIELD:
      return Number.isFinite(number) ? lineOpacityPatch(number) : null
    case FILL_OPACITY_FIELD:
      return Number.isFinite(number) ? fillOpacityPatch(number) : null
    case LINE_START_FIELD: {
      const lineStart = oneOf(PDF_LINE_ENDS, value)
      return lineStart ? { geometry: { lineStart } } : null
    }
    case LINE_END_FIELD: {
      const lineEnd = oneOf(PDF_LINE_ENDS, value)
      return lineEnd ? { geometry: { lineEnd } } : null
    }
    // A size, or `END_SIZE_AUTO` to clear it (ES7).
    case LINE_START_SIZE_FIELD: {
      const startSizeMm = endSizeOfBarValue(value)
      return startSizeMm === undefined ? null : { geometry: { startSizeMm } }
    }
    case LINE_END_SIZE_FIELD: {
      const endSizeMm = endSizeOfBarValue(value)
      return endSizeMm === undefined ? null : { geometry: { endSizeMm } }
    }
    case VARIANT_FIELD: {
      const variant = oneOf(PDF_TEXT_MARKUP_VARIANTS, value)
      return variant ? { geometry: { variant } } : null
    }
    case 'font.sizePt':
      return Number.isFinite(number) && number > 0 ? { style: { font: { sizePt: number } } } : null
    case 'font.color': {
      const color = barColor(value)
      return color ? { style: { font: { color } } } : null
    }
    case 'font.bold':
    case 'font.italic':
    case 'font.underline':
    case 'font.strike':
      return typeof value === 'boolean'
        ? ({
            style: { font: { [field.slice('font.'.length)]: value } },
          } as PdfMarkupPatch)
        : null
    default:
      return null
  }
}
