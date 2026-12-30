/**
 * The Form fields section's rows and edits as pure functions (`FA-h`): pages with their widgets in
 * Tab order, filtered by name, the open pages' widgets shown; the selection a click makes; and the
 * Tab order a drag drops.
 */
import type { PdfDocumentForm, PdfDocumentFormField } from '../forms/document-form'
import type { PdfPage } from '../model/document'
import type { PdfFormFieldKind } from '../model/owned-form'
import { foldQuery } from './panel-model'

/** What the row's icon shows: the PDF kind, or Date and Number for text with that format. */
export type FormFieldRowKind = PdfFormFieldKind | 'date' | 'number'

export interface FormFieldPageRow {
  kind: 'page'
  pageId: string
  label: string
  /** The page's widgets shown under it (with a filter, the matching ones). */
  count: number
}

export interface FormFieldWidgetRow {
  kind: 'widget'
  /** The widget's id (rows are widgets: a field with two boxes has two rows). */
  id: string
  pageId: string
  fieldId: string
  name: string
  fieldKind: FormFieldRowKind
  required: boolean
  /** Its value comes from a link (FA35) or a calculation (FA26). */
  source: 'link' | 'calculation' | null
  /** Its place in the page's Tab order, from 1. */
  number: number
  /** Locked: no rename, drag or delete for it. */
  locked: boolean
}

export type FormFieldRow = FormFieldPageRow | FormFieldWidgetRow

/** The row's icon kind of a field. */
export function formFieldRowKind(field: Pick<PdfDocumentFormField, 'kind' | 'format'>) {
  if (field.kind !== 'text') return field.kind
  const format = field.format?.kind
  if (format === 'date' || format === 'time') return 'date'
  if (format === 'number' || format === 'percent') return 'number'
  return 'text'
}

/**
 * A page's widgets in Tab order as the section lists them: a file's hidden widgets (`/F` Hidden or
 * NoView) are left out, as fill and adoption leave them out (FA17).
 */
const shownPageWidgets = (form: Pick<PdfDocumentForm, 'pageWidgets'>, pageId: string) =>
  form.pageWidgets(pageId).filter((entry) => !entry.widget.hidden)

/**
 * The section's rows: each page of the document with widgets (in page order), then its widgets in
 * Tab order; with a query, only widgets whose field name holds it and the pages they are on.
 */
export function formFieldRows(
  form: Pick<PdfDocumentForm, 'pageWidgets'>,
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
  query: string,
): FormFieldRow[] {
  const folded = foldQuery(query)
  const rows: FormFieldRow[] = []
  for (const page of pages) {
    const widgets: FormFieldWidgetRow[] = []
    shownPageWidgets(form, page.id).forEach(({ field, widget }, index) => {
      if (folded && !field.name.toLowerCase().includes(folded)) return
      widgets.push({
        kind: 'widget',
        id: widget.id,
        pageId: page.id,
        fieldId: field.id,
        name: field.name,
        fieldKind: formFieldRowKind(field),
        required: field.required,
        source: field.link ? 'link' : field.calculate ? 'calculation' : null,
        number: index + 1,
        locked: widget.locked,
      })
    })
    if (!widgets.length) continue
    rows.push({ kind: 'page', pageId: page.id, label: page.label, count: widgets.length })
    rows.push(...widgets)
  }
  return rows
}

/**
 * The rows the list shows: every page, and the widgets of the open ones (`openPageIds`; pages are
 * collapsed by default). A filter shows every match, open or not.
 */
export function shownFormFieldRows(
  rows: readonly FormFieldRow[],
  openPageIds: ReadonlySet<string>,
  filtering: boolean,
): FormFieldRow[] {
  if (filtering) return [...rows]
  return rows.filter((row) => row.kind === 'page' || openPageIds.has(row.pageId))
}

/** The widget ids of `rows` on page `pageId`, in order. */
export const formFieldPageIds = (rows: readonly FormFieldRow[], pageId: string): string[] =>
  rows.flatMap((row) => (row.kind === 'widget' && row.pageId === pageId ? [row.id] : []))

/** The widget ids of `rows`, in order. */
export const formFieldRowIds = (rows: readonly FormFieldRow[]): string[] =>
  rows.flatMap((row) => (row.kind === 'widget' ? [row.id] : []))

/**
 * The selection after a click on widget `id` (in the session): alone; ⌘/Ctrl adds or removes it;
 * Shift takes the rows from `anchor` (else `id`) to it, in `ids` order.
 */
export function formFieldClickSelection(
  ids: readonly string[],
  selected: readonly string[],
  id: string,
  anchor: string | null,
  modifiers: { toggle: boolean; range: boolean },
): string[] {
  if (modifiers.range) {
    const from = ids.indexOf(anchor ?? id)
    const to = ids.indexOf(id)
    if (from < 0 || to < 0) return [id]
    const [start, end] = from < to ? [from, to] : [to, from]
    return ids.slice(start, end + 1)
  }
  if (modifiers.toggle)
    return selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]
  return [id]
}

/**
 * The page's new Tab order when `movingIds` are dropped at `slot` of `ids` (the shown widget
 * ids, every page's in a row; slot 0 before the first); null when the drop cannot go there (the
 * widgets come from several pages, the slot is outside their page) or changes nothing.
 */
export function formFieldDropOrder(
  form: Pick<PdfDocumentForm, 'pageWidgets' | 'widgetById'>,
  ids: readonly string[],
  movingIds: readonly string[],
  slot: number,
): { pageId: string; widgetIds: string[] } | null {
  const pageIds = new Set(movingIds.map((id) => form.widgetById(id)?.widget.pageId))
  if (pageIds.size !== 1) return null
  const [pageId] = pageIds
  if (!pageId) return null
  const order = shownPageWidgets(form, pageId).map((entry) => entry.widget.id)
  const onPage = new Set(order)
  // The slot must fall among the page's rows: after one of them or before one of them.
  const before = slot > 0 ? ids[slot - 1] : undefined
  const after = slot < ids.length ? ids[slot] : undefined
  if (!(before !== undefined && onPage.has(before)) && !(after !== undefined && onPage.has(after)))
    return null
  const moving = new Set(movingIds)
  // The first widget after the slot that stays: the moved ones go before it (or to the end).
  let beforeId: string | undefined
  for (let i = slot; i < ids.length; i++)
    if (onPage.has(ids[i]) && !moving.has(ids[i])) {
      beforeId = ids[i]
      break
    }
  const rest = order.filter((id) => !moving.has(id))
  const moved = order.filter((id) => moving.has(id))
  const at = beforeId === undefined ? rest.length : rest.indexOf(beforeId)
  const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)]
  return next.some((id, index) => id !== order[index]) ? { pageId, widgetIds: next } : null
}
