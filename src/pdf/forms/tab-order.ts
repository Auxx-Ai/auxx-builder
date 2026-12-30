/**
 * Tab order of the field layer (`FORM-e`): Tab and Shift Tab go to the next and previous fillable
 * widget in the page's widget order (`/Annots`), then on to the next page of the document, wrapping
 * at the ends. A radio group is one stop per page (its first button there); the arrow keys move
 * within it.
 *
 * The document's form (`FA-h`): `documentFormTabStops` and `nextDocumentFormTabStop` read
 * `documentForm`, so an owned form follows its saved Tab order and a file's form its `/Annots`
 * order, as here.
 */
import { formFieldHasValue } from '../model/owned-form'
import type { PdfDocumentForm, PdfDocumentFormField, PdfDocumentFormWidget } from './document-form'
import type { PdfFormField, PdfFormFieldIndex, PdfFormWidget } from './field-cache'
import { formWidgetFillable } from './field-values'
import type { PdfFormWidgetRef } from './form-focus'

/** One stop of the Tab order. */
export interface PdfFormTabStop {
  pageId: string
  field: PdfFormField
  widget: PdfFormWidget
}

/** What the order needs of a page (`PdfPage`). */
export interface PdfFormTabPage {
  id: string
  sourceIndex: number
}

/** Every stop of the document's pages, in page then widget order. */
export function formTabStops(
  pages: readonly PdfFormTabPage[],
  fields: Pick<PdfFormFieldIndex, 'pageWidgets'>,
): PdfFormTabStop[] {
  const stops: PdfFormTabStop[] = []
  for (const page of pages) {
    const radios = new Set<string>()
    for (const { field, widget } of fields.pageWidgets(page.sourceIndex, page.id)) {
      if (!formWidgetFillable(field, widget)) continue
      if (field.kind === 'radio') {
        if (radios.has(field.name)) continue
        radios.add(field.name)
      }
      stops.push({ pageId: page.id, field, widget })
    }
  }
  return stops
}

/** A stop as a widget reference (the focus). */
export const tabStopRef = (stop: PdfFormTabStop): PdfFormWidgetRef => ({
  name: stop.field.name,
  pageId: stop.pageId,
  sourceIndex: stop.widget.sourceIndex,
  annotIndex: stop.widget.annotIndex,
})

/**
 * The stop after (`backwards`: before) `current`, wrapping; the first (last) stop without one.
 * A current widget that is no stop (a read-only field, another button of a radio group) counts at
 * its place in the order. Null without stops.
 */
export function nextFormTabStop(
  pages: readonly PdfFormTabPage[],
  fields: Pick<PdfFormFieldIndex, 'pageWidgets'>,
  current: PdfFormWidgetRef | null,
  backwards = false,
): PdfFormTabStop | null {
  const stops = formTabStops(pages, fields)
  if (!stops.length) return null
  if (!current) return backwards ? stops[stops.length - 1] : stops[0]
  const pageOrder = new Map(pages.map((page, index) => [page.id, index]))
  const at = stops.findIndex(
    (stop) =>
      stop.pageId === current.pageId &&
      (stop.widget.annotIndex === current.annotIndex ||
        (stop.field.kind === 'radio' && stop.field.name === current.name)),
  )
  const count = stops.length
  if (at >= 0) return stops[(at + (backwards ? -1 : 1) + count) % count]
  // Not a stop: the first stop past its place.
  const page = pageOrder.get(current.pageId) ?? -1
  const after = (stop: PdfFormTabStop) => {
    const p = pageOrder.get(stop.pageId) ?? -1
    return p > page || (p === page && stop.widget.annotIndex > current.annotIndex)
  }
  const next = stops.findIndex(after)
  if (!backwards) return stops[next < 0 ? 0 : next]
  const before = (next < 0 ? count : next) - 1
  return stops[(before + count) % count]
}

// ── The document's form (FA33, `FA-h`) ────────────────────────────────────────────────────

/** One stop of a document form's Tab order (`documentForm`: an owned form or the file's). */
export interface PdfDocumentFormTabStop {
  pageId: string
  field: PdfDocumentFormField
  widget: PdfDocumentFormWidget
}

/** Whether a document field's widget is a stop: a field with a value, not read-only, shown. */
export const documentWidgetFillable = (
  field: PdfDocumentFormField,
  widget: PdfDocumentFormWidget,
): boolean => !field.readOnly && formFieldHasValue(field.kind) && !widget.hidden

/**
 * Every stop of the document's pages in page order, each page's widgets in the form's Tab order:
 * an owned form's saved order (FA33), a file's form `/Annots` order (as `formTabStops`). A radio
 * group is one stop per page.
 */
export function documentFormTabStops(
  pages: readonly Pick<PdfFormTabPage, 'id'>[],
  form: Pick<PdfDocumentForm, 'pageWidgets'>,
): PdfDocumentFormTabStop[] {
  const stops: PdfDocumentFormTabStop[] = []
  for (const page of pages) {
    const radios = new Set<string>()
    for (const { field, widget } of form.pageWidgets(page.id)) {
      if (!documentWidgetFillable(field, widget)) continue
      if (field.kind === 'radio') {
        if (radios.has(field.id)) continue
        radios.add(field.id)
      }
      stops.push({ pageId: page.id, field, widget })
    }
  }
  return stops
}

/**
 * The stop after (`backwards`: before) the widget `currentId`, wrapping; the first (last) without
 * one. A widget that is no stop (read-only, another button of a radio group) counts at its place
 * in the page's order. Null without stops.
 */
export function nextDocumentFormTabStop(
  pages: readonly Pick<PdfFormTabPage, 'id'>[],
  form: Pick<PdfDocumentForm, 'pageWidgets' | 'widgetById'>,
  currentId: string | null,
  backwards = false,
): PdfDocumentFormTabStop | null {
  const stops = documentFormTabStops(pages, form)
  if (!stops.length) return null
  const current = currentId ? form.widgetById(currentId) : undefined
  if (!current) return backwards ? stops[stops.length - 1] : stops[0]
  const pageId = current.widget.pageId
  const count = stops.length
  const at = stops.findIndex(
    (stop) =>
      stop.pageId === pageId &&
      (stop.widget.id === current.widget.id ||
        (stop.field.kind === 'radio' && stop.field.id === current.field.id)),
  )
  if (at >= 0) return stops[(at + (backwards ? -1 : 1) + count) % count]
  // Not a stop: the first stop past its place.
  const pageOrder = new Map(pages.map((page, index) => [page.id, index]))
  const rank = new Map(form.pageWidgets(pageId).map((entry, index) => [entry.widget.id, index]))
  const page = pageOrder.get(pageId) ?? -1
  const place = rank.get(current.widget.id) ?? -1
  const next = stops.findIndex((stop) => {
    const p = pageOrder.get(stop.pageId) ?? -1
    return p > page || (p === page && (rank.get(stop.widget.id) ?? -1) > place)
  })
  if (!backwards) return stops[next < 0 ? 0 : next]
  const before = (next < 0 ? count : next) - 1
  return stops[(before + count) % count]
}
