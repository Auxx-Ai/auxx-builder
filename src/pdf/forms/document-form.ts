/**
 * The fields of a document (`FA-a`): one shape for both kinds of form, so the field layer, the Form
 * fields section, export and the agent tools read fields one way. An owned form (`records.form`)
 * gives its records; a file's form (B2) gives the fields the reader found in the source (the field
 * cache's index), placed on the document's pages that show their source page.
 *
 * - **Ids:** owned fields and widgets keep their record ids. File fields have none saved, so their
 *   id is the field's name and a widget's is derived (`file:` page id, name, index), stable while
 *   the file and pages stay.
 * - **Values:** `baseValue` is what the field shows without an override in `records.formValues`:
 *   the file's `/V` for a file's form (B2, F3), the default value for an owned one (FA17).
 * - **Tab order:** per page, the owned form's saved order (FA33), or the file's `/Annots` order.
 * - **Calculations:** an owned field's formula, or the one Auxx recognized in a file field's
 *   `/AA /C` (FA26, `calculations.ts`); `computedFormValues` gives the values they compute.
 */
import type { PdfFormField, PdfFormWidget } from '../../integrations/pdf'
import type { PdfDocument } from '../model/document'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import {
  emptyFormValue,
  type PdfFieldFormat,
  type PdfFieldLink,
  type PdfFormBox,
  type PdfFormChoiceOption,
  type PdfFormFieldKind,
  type PdfFormFieldRecord,
  type PdfFormTextAlign,
  type PdfFormWidgetRecord,
  type PdfFormWidgetRotation,
} from '../model/owned-form'
import { fileFieldId, fileWidgetId } from './adopt'
import type { FormLinkResolution } from './links'
import { shownFormValues } from './shown-values'
import type { PdfFormFieldIndex } from './field-cache'
import { fileFormValue } from './field-values'
import { fieldFormat } from './formats'

/** One widget of a document's field. */
export interface PdfDocumentFormWidget {
  id: string
  pageId: string
  box: PdfFormBox
  rotation: PdfFormWidgetRotation
  /** A checkbox's or radio button's export value when on. */
  onValue?: string
  /** Not drawn and not filled (a file widget with `/F` Hidden or NoView). */
  hidden: boolean
  /** Font size, pt; 0 is auto. */
  fontSizePt: number
  align: PdfFormTextAlign
  locked: boolean
  /** The record, in an owned form. */
  record?: PdfFormWidgetRecord
  /** The reader's widget, in a file's form. */
  fileWidget?: PdfFormWidget
}

/** One field of a document, owned or the file's. */
export interface PdfDocumentFormField {
  id: string
  name: string
  kind: PdfFormFieldKind
  readOnly: boolean
  required: boolean
  /** What the field shows without an override (see the file's notes). */
  baseValue: PdfFormValue | null
  /** What Reset form returns to in another app (`/DV`), or null. */
  defaultValue: PdfFormValue | null
  options?: PdfFormChoiceOption[]
  multiline?: boolean
  maxLength?: number | null
  comb?: boolean
  password?: boolean
  editable?: boolean
  multiSelect?: boolean
  tooltip?: string
  format?: PdfFieldFormat
  calculate?: string
  link?: PdfFieldLink
  widgets: PdfDocumentFormWidget[]
  /** The record, in an owned form. */
  record?: PdfFormFieldRecord
  /** The reader's field, in a file's form. */
  fileField?: PdfFormField
}

export interface PdfDocumentPageWidget {
  field: PdfDocumentFormField
  widget: PdfDocumentFormWidget
}

/** A document's form, as `documentForm` gives it. */
export interface PdfDocumentForm {
  /** The form is the document's own (`records.form`), not the file's. */
  owned: boolean
  hasFields: boolean
  /** In field order. */
  fields: readonly PdfDocumentFormField[]
  byName: ReadonlyMap<string, PdfDocumentFormField>
  /** Field or widget by id. */
  fieldById(id: string): PdfDocumentFormField | undefined
  widgetById(id: string): PdfDocumentPageWidget | undefined
  /** The page's widgets in Tab order; empty for none. */
  pageWidgets(pageId: string): readonly PdfDocumentPageWidget[]
}

const EMPTY: readonly never[] = Object.freeze([])

function indexed(
  owned: boolean,
  fields: PdfDocumentFormField[],
  order: (pageId: string, widgets: PdfDocumentPageWidget[]) => PdfDocumentPageWidget[],
): PdfDocumentForm {
  const byName = new Map(fields.map((field) => [field.name, field]))
  const fieldsById = new Map(fields.map((field) => [field.id, field]))
  const widgetsById = new Map<string, PdfDocumentPageWidget>()
  const byPage = new Map<string, PdfDocumentPageWidget[]>()
  for (const field of fields)
    for (const widget of field.widgets) {
      const entry = { field, widget }
      widgetsById.set(widget.id, entry)
      const list = byPage.get(widget.pageId)
      if (list) list.push(entry)
      else byPage.set(widget.pageId, [entry])
    }
  for (const [pageId, list] of byPage) byPage.set(pageId, order(pageId, list))
  return {
    owned,
    hasFields: fields.length > 0,
    fields,
    byName,
    fieldById: (id) => fieldsById.get(id),
    widgetById: (id) => widgetsById.get(id),
    pageWidgets: (pageId) => byPage.get(pageId) ?? EMPTY,
  }
}

/** A record as a document field. */
export function ownedDocumentField(record: PdfFormFieldRecord): PdfDocumentFormField {
  const field: PdfDocumentFormField = {
    id: record.id,
    name: record.name,
    kind: record.kind,
    readOnly: !!record.readOnly,
    required: !!record.required,
    baseValue: record.defaultValue ?? emptyFormValue(record.kind),
    defaultValue: record.defaultValue ?? null,
    widgets: [],
    record,
  }
  if (record.tooltip !== undefined) field.tooltip = record.tooltip
  if (record.format) field.format = record.format
  if (record.calculate !== undefined) field.calculate = record.calculate
  if (record.link) field.link = record.link
  if (record.text) {
    field.multiline = !!record.text.multiline
    field.maxLength = record.text.maxLength ?? null
    field.comb = !!record.text.comb
    field.password = !!record.text.password
  }
  if (record.choice) {
    field.options = record.choice.options
    if (record.kind === 'dropdown') field.editable = !!record.choice.editable
    if (record.kind === 'listbox') field.multiSelect = !!record.choice.multiSelect
  }
  const align = record.text?.align ?? 'left'
  field.widgets = record.widgets.map((widget) => {
    const out: PdfDocumentFormWidget = {
      id: widget.id,
      pageId: widget.pageId,
      box: widget.box,
      rotation: widget.rotation,
      hidden: false,
      fontSizePt: widget.style.fontSize === 'auto' ? 0 : widget.style.fontSize,
      align,
      locked: !!widget.locked,
      record: widget,
    }
    if (widget.onValue !== undefined) out.onValue = widget.onValue
    return out
  })
  return field
}

/** A file field as a document field, its widgets on `pagesOf(sourceIndex)`. */
function fileDocumentField(
  field: PdfFormField,
  pagesOf: (sourceIndex: number) => readonly string[],
  calculations: ReadonlyMap<string, string> | undefined,
): PdfDocumentFormField {
  const out: PdfDocumentFormField = {
    id: fileFieldId(field.name),
    name: field.name,
    kind: field.kind,
    readOnly: field.readOnly,
    required: field.required,
    baseValue: fileFormValue(field),
    defaultValue:
      field.defaultValue === null ? null : fileFormValue({ ...field, value: field.defaultValue }),
    widgets: [],
    fileField: field,
  }
  const format = field.kind === 'text' ? fieldFormat(field) : undefined
  if (format) out.format = format
  if (field.options)
    out.options = field.options.map((o) => ({ value: o.exportValue, label: o.label }))
  // A calculation Auxx recognized in the file's scripts (FA26, `calculations.ts`).
  const calculate = calculations?.get(field.name)
  if (calculate !== undefined) out.calculate = calculate
  for (const key of [
    'multiline',
    'maxLength',
    'comb',
    'password',
    'editable',
    'multiSelect',
  ] as const)
    if (field[key] !== undefined) (out as unknown as Record<string, unknown>)[key] = field[key]
  field.widgets.forEach((widget, i) => {
    for (const pageId of pagesOf(widget.sourceIndex)) {
      const item: PdfDocumentFormWidget = {
        id: fileWidgetId(pageId, field.name, i),
        pageId,
        box: widget.rectMm,
        rotation: widget.rotation,
        hidden: widget.hidden,
        fontSizePt: widget.fontSizePt,
        align: widget.align,
        locked: false,
        fileWidget: widget,
      }
      if (widget.onValue !== undefined) item.onValue = widget.onValue
      out.widgets.push(item)
    }
  })
  return out
}

/**
 * The fields of `document`: its owned form when it has one, else the file's fields from `file`
 * (the source's index in the field cache; null while it loads or without a form gives none).
 */
export function documentForm(
  document: {
    pages: readonly Pick<PdfDocument['pages'][number], 'id' | 'sourceIndex'>[]
    records: Pick<PdfDocument['records'], 'form'>
  },
  file: PdfFormFieldIndex | null | undefined,
): PdfDocumentForm {
  const owned = document.records.form
  if (owned) {
    const fields = owned.fields.map(ownedDocumentField)
    return indexed(true, fields, (pageId, widgets) => {
      const order = Object.hasOwn(owned.tabOrder, pageId) ? owned.tabOrder[pageId] : []
      const rank = new Map(order.map((id, i) => [id, i]))
      return widgets.sort(
        (a, b) => (rank.get(a.widget.id) ?? order.length) - (rank.get(b.widget.id) ?? order.length),
      )
    })
  }
  const pagesBySource = new Map<number, string[]>()
  for (const page of document.pages) {
    const list = pagesBySource.get(page.sourceIndex)
    if (list) list.push(page.id)
    else pagesBySource.set(page.sourceIndex, [page.id])
  }
  const pagesOf = (sourceIndex: number) => pagesBySource.get(sourceIndex) ?? EMPTY
  const fields = (file?.form.fields ?? []).map((field) =>
    fileDocumentField(field, pagesOf, file?.calculations),
  )
  return indexed(false, fields, (_pageId, widgets) =>
    widgets.sort(
      (a, b) => (a.widget.fileWidget?.annotIndex ?? 0) - (b.widget.fileWidget?.annotIndex ?? 0),
    ),
  )
}

/** The value `field` shows: the document's override (F3), else its base value. */
export function documentFieldValue(
  field: PdfDocumentFormField,
  values: PdfFormValues | undefined,
): PdfFormValue | null {
  if (values && Object.hasOwn(values, field.name)) return values[field.name]
  return field.baseValue
}

/**
 * The values the document's fields show and draw (FA26, FA35): `records.formValues` with the
 * resolved data links' values (`links`, `useFormLinks`) and every calculated field's value
 * computed (`shownFormValues`); the same object when none differs.
 */
export function documentFormValues(
  document: Pick<PdfDocument, 'pages' | 'records'>,
  file: PdfFormFieldIndex | null | undefined,
  links?: FormLinkResolution | null,
): PdfFormValues | undefined {
  const values = document.records.formValues
  if (!document.records.form && !file?.calculations?.size && !links?.byName.size) return values
  return shownFormValues(values, documentForm(document, file), links)
}
