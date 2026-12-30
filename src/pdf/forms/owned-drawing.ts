/**
 * What Auxx draws of an owned form (`FA-b`): per page, every widget's appearance (`appearance.ts`)
 * placed on the page, with the field's value (`records.formValues`, else its default, as
 * `documentFieldValue`). The page images of an adopted document come from a drawing copy without
 * widgets (`import/drawing-copy.ts`), so these draws are the only picture of its fields; tiles,
 * thumbnails, the agent's page pictures and Compare paint them (`paintFormDraws`).
 *
 * Draw lists are kept per widget record while its field record, value and editing state are the
 * same, so a change rebuilds only the widgets it touches.
 */
import type { PdfFormValue, PdfFormValues } from '../model/form'
import {
  emptyFormValue,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfOwnedForm,
} from '../model/owned-form'
import { type FormValueFormatter, formWidgetAppearance, formWidgetToPage } from './appearance'
import type { PlacedFormDraw } from './appearance-paint'

/** A widget of a page with its field. */
export interface OwnedPageWidget {
  field: PdfFormFieldRecord
  widget: PdfFormWidgetRecord
}

export interface OwnedFormDrawOptions {
  /** The field being typed in (B2's rule: its value is left out under the editor). */
  editing?: string | null
  /** FA27 (`FA-f`). */
  formatValue?: FormValueFormatter
  /**
   * FA35 (`FA-j`): per widget id, the value a page-dependent link shows on that widget where it
   * differs from its field's (`linkedWidgetValues`).
   */
  widgetValues?: ReadonlyMap<string, PdfFormValue | null> | null
}

const pagesOf = new WeakMap<PdfOwnedForm, ReadonlyMap<string, readonly OwnedPageWidget[]>>()
const NONE: readonly OwnedPageWidget[] = Object.freeze([])

/** The widgets of `form` per page id, in field order (kept per form object). */
export function ownedFormPageWidgets(
  form: PdfOwnedForm,
): ReadonlyMap<string, readonly OwnedPageWidget[]> {
  let pages = pagesOf.get(form)
  if (!pages) {
    const map = new Map<string, OwnedPageWidget[]>()
    for (const field of form.fields)
      for (const widget of field.widgets) {
        const list = map.get(widget.pageId)
        if (list) list.push({ field, widget })
        else map.set(widget.pageId, [{ field, widget }])
      }
    pages = map
    pagesOf.set(form, pages)
  }
  return pages
}

/** The widgets of page `pageId`. */
export const ownedPageWidgets = (form: PdfOwnedForm, pageId: string): readonly OwnedPageWidget[] =>
  ownedFormPageWidgets(form).get(pageId) ?? NONE

/** The value an owned field shows: the document's, else its default, else its kind's empty. */
export function ownedFieldValue(
  field: PdfFormFieldRecord,
  values: PdfFormValues | undefined,
): PdfFormValue | null {
  if (values && Object.hasOwn(values, field.name)) return values[field.name]
  return field.defaultValue ?? emptyFormValue(field.kind)
}

interface CachedDraw {
  field: PdfFormFieldRecord
  value: PdfFormValue | null
  hidden: boolean
  formatValue: FormValueFormatter | undefined
  draw: PlacedFormDraw
}
const draws = new WeakMap<PdfFormWidgetRecord, CachedDraw>()

/** One widget's placed appearance (kept while its inputs are the same objects). */
export function ownedWidgetDraw(
  field: PdfFormFieldRecord,
  widget: PdfFormWidgetRecord,
  values: PdfFormValues | undefined,
  options: OwnedFormDrawOptions = {},
): PlacedFormDraw {
  const value = options.widgetValues?.has(widget.id)
    ? (options.widgetValues.get(widget.id) ?? null)
    : ownedFieldValue(field, values)
  const hidden = !!options.editing && options.editing === field.name
  const cached = draws.get(widget)
  if (
    cached &&
    cached.field === field &&
    cached.value === value &&
    cached.hidden === hidden &&
    cached.formatValue === options.formatValue
  )
    return cached.draw
  const list = formWidgetAppearance(field, widget, value, {
    hideValue: hidden,
    ...(options.formatValue ? { formatValue: options.formatValue } : {}),
  })
  const draw: PlacedFormDraw = { list, toPage: formWidgetToPage(widget, list) }
  draws.set(widget, { field, value, hidden, formatValue: options.formatValue, draw })
  return draw
}

/** The placed appearances of page `pageId`'s widgets, in field order. */
export function ownedFormPageDraws(
  form: PdfOwnedForm,
  pageId: string,
  values: PdfFormValues | undefined,
  options: OwnedFormDrawOptions = {},
): PlacedFormDraw[] {
  return ownedPageWidgets(form, pageId).map(({ field, widget }) =>
    ownedWidgetDraw(field, widget, values, options),
  )
}
