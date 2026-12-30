/**
 * What the field layer (`FORM-e`) knows of a field's value: which widgets can be filled (F1, F11,
 * F12), the value a field shows (the document's override, else the file's `/V`, F3), the next value
 * of a tick, a radio choice or a step through a choice list, and the commit that makes one undo
 * step only when the shown value changes (F2).
 *
 * Also the editor's font size (`/DA`, auto size fitted to the box, 12 pt at most) and the Signature
 * tool's fit into a signature field (F12).
 */
import type { PdfBox } from '../../integrations/pdf'
import { setFormValueMutation } from '../commands/form'
import type { PdfRunCommand } from '../inspector/run-command'
import { formWidgetAt } from '../interaction/form-picking'
import { type PdfFormValue, type PdfFormValues, sameFormValue } from '../model/form'
import type { PdfMarkupBox } from '../model/markup'
import { fileFieldCalculated } from './calculations'
import type { PdfFormField, PdfFormFieldIndex, PdfFormWidget } from './field-cache'

/** The tooltip of a signature field (F12). */
export const SIGNATURE_FIELD_TOOLTIP = 'Digital signature field. Place a visual signature with SI.'

/** The largest font size of an auto-sized field (pt). */
export const AUTO_FONT_MAX_PT = 12
/** The smallest font size the editor draws (pt). */
const AUTO_FONT_MIN_PT = 4
/** Line height of field text, in font sizes. */
export const FIELD_LINE_HEIGHT = 1.15
/** Padding inside a field's box, pt (pdf-lib's and Acrobat's 2 pt). */
export const FIELD_PADDING_PT = 2
const PT_PER_MM = 72 / 25.4

/** Kinds whose value the field layer edits. */
const VALUE_KINDS: ReadonlySet<PdfFormField['kind']> = new Set([
  'text',
  'checkbox',
  'radio',
  'dropdown',
  'listbox',
])

/**
 * The field's value can be changed (F1: not read-only; F11, F12: not a button or signature; FA26:
 * not calculated in Auxx).
 */
export function formFieldEditable(field: PdfFormField): boolean {
  return !field.readOnly && VALUE_KINDS.has(field.kind) && !fileFieldCalculated(field)
}

/** The widget fills its field: an editable field's widget that pdf.js draws. */
export function formWidgetFillable(field: PdfFormField, widget: PdfFormWidget): boolean {
  return formFieldEditable(field) && !widget.hidden
}

/** The file's own value (`/V`) as a form value, or null where the file has none to show. */
export function fileFormValue(field: PdfFormField): PdfFormValue | null {
  const value = field.value
  switch (field.kind) {
    case 'checkbox':
      return value === true
    case 'radio':
      return typeof value === 'string' && value ? { radio: value } : null
    case 'listbox':
      return Array.isArray(value) ? [...value] : typeof value === 'string' && value ? [value] : []
    case 'text':
    case 'dropdown':
      return typeof value === 'string' ? value : Array.isArray(value) ? (value[0] ?? '') : ''
    default:
      return null
  }
}

/** The value a field shows: the document's override (F3), else the file's. */
export function shownFormValue(
  field: PdfFormField,
  values: PdfFormValues | undefined,
): PdfFormValue | null {
  if (values && Object.hasOwn(values, field.name)) return values[field.name]
  return fileFormValue(field)
}

/** A value as text (text fields, dropdowns): '' for anything else. */
export const formValueText = (value: PdfFormValue | null): string =>
  typeof value === 'string' ? value : Array.isArray(value) ? (value[0] ?? '') : ''

/** Whether a checkbox's value is ticked. */
export const formValueChecked = (value: PdfFormValue | null): boolean => value === true

/** The export value of the chosen radio button, or null. */
export const formValueRadio = (value: PdfFormValue | null): string | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value.radio
    : typeof value === 'string' && value
      ? value
      : null

/** The chosen export values of a list box. */
export const formValueChoices = (value: PdfFormValue | null): string[] =>
  Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []

/** Whether the radio button `widget` is the chosen one. */
export function radioWidgetOn(widget: PdfFormWidget, value: PdfFormValue | null): boolean {
  const chosen = formValueRadio(value)
  return chosen !== null && widget.onValue === chosen
}

/** What a click on a widget sets (a checkbox's tick, a radio's choice); null for other kinds. */
export function clickedFormValue(
  field: PdfFormField,
  widget: PdfFormWidget,
  values: PdfFormValues | undefined,
): PdfFormValue | null {
  if (field.kind === 'checkbox') return !formValueChecked(shownFormValue(field, values))
  if (field.kind === 'radio' && widget.onValue) return { radio: widget.onValue }
  return null
}

/** The choice `step` places from the current one in a dropdown's options, or null at an end. */
export function steppedOption(
  field: PdfFormField,
  values: PdfFormValues | undefined,
  step: number,
): string | null {
  const options = field.options ?? []
  if (!options.length) return null
  const current = formValueText(shownFormValue(field, values))
  const at = options.findIndex((option) => option.exportValue === current)
  const next = at < 0 ? (step > 0 ? 0 : options.length - 1) : at + step
  if (next < 0 || next >= options.length) return null
  return options[next].exportValue
}

/**
 * The radio widget `step` buttons after `widget` among the field's fillable widgets (wrapping), in
 * page then widget order; null without another.
 */
export function steppedRadioWidget(
  field: PdfFormField,
  widget: PdfFormWidget,
  step: number,
): PdfFormWidget | null {
  const buttons = field.widgets
    .filter((w) => !w.hidden && w.onValue)
    .sort((a, b) => a.sourceIndex - b.sourceIndex || a.annotIndex - b.annotIndex)
  if (buttons.length < 2) return null
  const at = buttons.findIndex(
    (w) => w.sourceIndex === widget.sourceIndex && w.annotIndex === widget.annotIndex,
  )
  if (at < 0) return buttons[0]
  return buttons[(((at + step) % buttons.length) + buttons.length) % buttons.length]
}

/** Whether setting `next` changes what the field shows. */
export function formValueChanges(
  field: PdfFormField,
  values: PdfFormValues | undefined,
  next: PdfFormValue,
): boolean {
  const shown = shownFormValue(field, values)
  return shown === null || !sameFormValue(shown, next)
}

/**
 * Commits `next` as the field's value: one undo step through `run`, nothing when the field already
 * shows it or cannot be filled. Answers the refusal text, or null.
 */
export function commitFormValue(
  run: PdfRunCommand,
  field: PdfFormField,
  values: PdfFormValues | undefined,
  next: PdfFormValue,
): string | null {
  if (!formFieldEditable(field) || !formValueChanges(field, values, next)) return null
  return run(setFormValueMutation(field.name, next))
}

/** A widget's box along its text: width and height in mm (`/MK /R` turns them a quarter). */
export function widgetTextSize(widget: Pick<PdfFormWidget, 'rectMm' | 'rotation'>): {
  widthMm: number
  heightMm: number
} {
  const w = widget.rectMm.maxX - widget.rectMm.minX
  const h = widget.rectMm.maxY - widget.rectMm.minY
  return widget.rotation === 90 || widget.rotation === 270
    ? { widthMm: h, heightMm: w }
    : { widthMm: w, heightMm: h }
}

/**
 * The editor's font size in pt: the widget's `/DA` size, or for auto size (0) the size that fits
 * one line in the box, at most `AUTO_FONT_MAX_PT` (a multiline field: the largest size up to that).
 */
export function fieldFontSizePt(field: PdfFormField, widget: PdfFormWidget): number {
  if (widget.fontSizePt > 0) return widget.fontSizePt
  const heightPt = widgetTextSize(widget).heightMm * PT_PER_MM
  const fit = (heightPt - 2 * FIELD_PADDING_PT) / FIELD_LINE_HEIGHT
  const size = field.multiline ? Math.min(AUTO_FONT_MAX_PT, fit) : fit
  return Math.max(AUTO_FONT_MIN_PT, Math.min(AUTO_FONT_MAX_PT, size))
}

/**
 * The Signature tool's box in a signature field (F12): the mark's aspect (`width ÷ height`) kept,
 * as large as fits in `rect` (page mm), centered in it, upright.
 */
export function fitBoxInRect(aspect: number, rect: PdfBox): PdfMarkupBox {
  const width = rect.maxX - rect.minX
  const height = rect.maxY - rect.minY
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : 1
  const fitted =
    width / height > ratio ? { w: height * ratio, h: height } : { w: width, h: width / ratio }
  return {
    center: { x: (rect.minX + rect.maxX) / 2, y: (rect.minY + rect.maxY) / 2 },
    widthMm: fitted.w,
    heightMm: fitted.h,
    rotationDeg: 0,
  }
}

/**
 * The box (page mm) of the signature field's widget under `point` of page `pageId`, or null: the
 * Signature tool's `signatureFieldAt` (F12). Only the topmost drawn widget counts.
 */
export function signatureFieldBoxAt(
  fields: Pick<PdfFormFieldIndex, 'pageWidgets'>,
  pages: readonly { id: string; sourceIndex: number }[],
  pageId: string,
  point: { x: number; y: number },
): PdfBox | null {
  const page = pages.find((entry) => entry.id === pageId)
  if (!page) return null
  const hit = formWidgetAt(fields.pageWidgets(page.sourceIndex, page.id), point)
  return hit?.field.kind === 'signature' ? hit.widget.rectMm : null
}
