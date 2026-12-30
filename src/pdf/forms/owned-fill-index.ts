/**
 * B2's fill layer over an owned form (`FA-b`): the field layer, its picking, Tab order and the
 * Signature tool's field fit read a field index (`PdfFormFieldIndex`, the reader's shapes). An
 * owned form (`records.form`) is given to them as such an index, built from `documentForm`'s
 * fields, so filling is the same whichever form a document has (FA25).
 *
 * - **Pages:** owned widgets belong to a document page, not a source page; `pageWidgets` and
 *   `pageFields` read the page id (two pages of one source page may hold different fields), and
 *   `ownedFillWidgetPageId` names a widget's page.
 * - **Widget identity:** `annotIndex` is a number unique in the document, rising in page order and
 *   then in the page's Tab order (FA33), so Tab and the focus work as with a file's `/Annots`.
 * - **Values:** a field's `value` is its base value (the default, FA17); the document's values in
 *   `records.formValues` win as in B2.
 * - **Behaviour of later packages:** a field keeps its format (FA27, read by fill's `fieldFormat`);
 *   calculated fields (FA26) and fields linked to the document or the takeoff (FA35) are read-only.
 * - The index is kept per form object and pages list.
 */
import type { PdfFormFieldValue, PdfFormWidget } from '../../integrations/pdf'
import type { PdfPage } from '../model/document'
import type { PdfFormValue } from '../model/form'
import type { PdfFieldFormat, PdfOwnedForm } from '../model/owned-form'
import { FORM_FONT_RESOURCES } from './appearance'
import { setOwnedFillButton } from './buttons'
import { documentForm } from './document-form'
import type { PdfFormField, PdfFormFieldIndex, PdfPageFormWidget } from './field-cache'

const EMPTY: readonly never[] = Object.freeze([])

/** An owned field as fill reads it: the reader's shape with the field's own format (FA27). */
type OwnedFillField = PdfFormField & { format?: PdfFieldFormat }

/** A form value in the reader's shape (`/V`): a radio's choice as its export value. */
function fieldValue(value: PdfFormValue | null): PdfFormFieldValue {
  if (value === null) return null
  if (typeof value === 'object' && !Array.isArray(value)) return value.radio
  return Array.isArray(value) ? [...value] : value
}

const widgetPages = new WeakMap<PdfFormWidget, string>()

/** The document page of an owned form's widget in its fill index; undefined for a file's. */
export const ownedFillWidgetPageId = (widget: PdfFormWidget): string | undefined =>
  widgetPages.get(widget)

const kept = new WeakMap<
  PdfOwnedForm,
  {
    pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[]
    encrypted: boolean
    index: PdfFormFieldIndex
  }
>()

/**
 * The fill index of `form` on `pages`; `encrypted` from the file's fields (an encrypted file's
 * form is filled read-only, B2's F11).
 */
export function ownedFormFieldIndex(
  form: PdfOwnedForm,
  pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[],
  encrypted = false,
): PdfFormFieldIndex {
  const cached = kept.get(form)
  if (cached && cached.pages === pages && cached.encrypted === encrypted) return cached.index
  const shown = documentForm({ pages, records: { form } }, null)
  const fieldsByPage = new Map<string, PdfFormField[]>()
  const widgetsByPage = new Map<string, PdfPageFormWidget[]>()
  const fields: PdfFormField[] = []
  const byName = new Map<string, PdfFormField>()
  const synthesized = new Map<string, PdfFormField>()
  for (const field of shown.fields) {
    // A calculated field (FA26) and one linked to the document or its takeoff (FA35) cannot be
    // filled; a Set-linked one can (it writes the Set's value, FA36). The format (FA27) is read
    // by fill as a file field's `/AA` scripts are (`fieldFormat`).
    const out: OwnedFillField = {
      name: field.name,
      kind: field.kind,
      readOnly:
        field.readOnly ||
        field.calculate !== undefined ||
        (!!field.link && field.link.source !== 'set'),
      required: field.required,
      value: fieldValue(field.baseValue),
      defaultValue: fieldValue(field.defaultValue),
      widgets: [],
    }
    if (field.options)
      out.options = field.options.map((o) => ({ exportValue: o.value, label: o.label }))
    if (field.multiline !== undefined) out.multiline = field.multiline
    if (field.maxLength !== undefined) out.maxLength = field.maxLength
    if (field.comb !== undefined) out.comb = field.comb
    if (field.password !== undefined) out.password = field.password
    if (field.editable !== undefined) out.editable = field.editable
    if (field.multiSelect !== undefined) out.multiSelect = field.multiSelect
    if (field.format) out.format = field.format
    fields.push(out)
    byName.set(out.name, out)
    synthesized.set(field.id, out)
  }
  // Widgets per page in Tab order, numbered through the document.
  let ordinal = 0
  for (const page of pages) {
    const list: PdfPageFormWidget[] = []
    const pageFields: PdfFormField[] = []
    for (const entry of shown.pageWidgets(page.id)) {
      const field = synthesized.get(entry.field.id)
      const record = entry.widget.record
      if (!field || !record) continue
      const widget: PdfFormWidget = {
        sourceIndex: page.sourceIndex,
        annotIndex: ordinal++,
        rectMm: { ...record.box },
        rotation: record.rotation,
        fontSizePt: entry.widget.fontSizePt,
        fontName: FORM_FONT_RESOURCES[record.style.font],
        align: entry.widget.align,
        hidden: false,
      }
      if (record.onValue !== undefined) widget.onValue = record.onValue
      widgetPages.set(widget, page.id)
      // FA28 (`FA-k`): fill runs the button's own action.
      const button = entry.field.record?.button
      if (entry.field.kind === 'button' && button) setOwnedFillButton(widget, button)
      field.widgets.push(widget)
      list.push({ field, widget })
      if (!pageFields.includes(field)) pageFields.push(field)
    }
    if (list.length) {
      widgetsByPage.set(page.id, list)
      fieldsByPage.set(
        page.id,
        fields.filter((field) => pageFields.includes(field)),
      )
    }
  }
  const index: PdfFormFieldIndex = {
    form: { pageCount: pages.length, fields, hasScripts: false, isXfa: false, encrypted },
    hasFields: fields.length > 0,
    byName,
    pageFields: (_sourceIndex, pageId) => (pageId ? fieldsByPage.get(pageId) : undefined) ?? EMPTY,
    pageWidgets: (_sourceIndex, pageId) =>
      (pageId ? widgetsByPage.get(pageId) : undefined) ?? EMPTY,
  }
  kept.set(form, { pages, encrypted, index })
  return index
}

/**
 * The index the fill layer reads for a document: its owned form's (`ownedFormFieldIndex`), else
 * the file's (`file`, the source's index in the field cache).
 */
export function documentFillIndex(
  document: {
    pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[]
    records: { form?: PdfOwnedForm }
  },
  file: PdfFormFieldIndex | null,
): PdfFormFieldIndex | null {
  const form = document.records.form
  if (!form) return file
  return ownedFormFieldIndex(form, document.pages, !!file?.form.encrypted)
}
