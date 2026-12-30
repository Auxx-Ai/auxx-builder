/**
 * An owned form reopened from a PDF saved with Auxx data (Auxx data; `FA-c`), reconciled with the
 * file's widgets as `auxx-data.ts` reconciles markups with their annotations:
 *
 * - **Matched by `/AuxxId`**, the widget record's id export writes on every widget.
 * - **The file wins for geometry, new fields and deletions:** a found widget takes the file's page,
 *   box and rotation; a field another app renamed takes the file's name (its value moves); a widget
 *   not found is gone, and a field left without widgets with it (and its value); widgets without
 *   a known `/AuxxId` join the field of their name (same kind) or are adopted as new fields (FA17).
 * - **Auxx keeps what only it knows** of the fields it still finds: kind, style, options, format,
 *   calculation, link, button, Tab order (new widgets go to the end of their page).
 * - **Values:** a found field's file value replaces the document's when it differs (filled in
 *   another app).
 * - **File objects (FA19):** the saved file becomes the source (D4), so every found field points at
 *   its object in it; it stays `unchanged` (written back byte for byte by the next export) when the
 *   file has it as Auxx wrote it (same name, the same widgets, same geometry); else Export writes
 *   it anew.
 *
 * A form the reconcile cannot make valid is adopted from the file afresh (FA17), losing what only
 * Auxx knew; a file whose fields cannot be read keeps the saved form, written anew by the next
 * export.
 */
import type { PdfFormField, PdfFormFields, PdfFormWidget } from '../../integrations/pdf/form-fields'
import { adoptFileForm } from '../forms/adopt'
import { fileFormValue } from '../forms/field-values'
import type { PdfDocument } from '../model/document'
import { type PdfFormValue, type PdfFormValues, sameFormValue } from '../model/form'
import {
  emptyFormValue,
  formFieldHasValue,
  formFieldNameClash,
  formFieldNameError,
  formValueFitsKind,
  normalizedTabOrder,
  ownedFormErrors,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfOwnedForm,
  uniqueFormFieldName,
} from '../model/owned-form'

const plural = (count: number) => `${count} form field${count === 1 ? '' : 's'}`

/** "2 form fields were changed in another app and were read from the file." */
export const changedFormFieldsMessage = (count: number): string =>
  `${plural(count)} ${count === 1 ? 'was' : 'were'} changed in another app and ${count === 1 ? 'was' : 'were'} read from the file.`
/** "1 form field was deleted in another app." */
export const deletedFormFieldsMessage = (count: number): string =>
  `${plural(count)} ${count === 1 ? 'was' : 'were'} deleted in another app.`
/** "3 form fields were added in another app." */
export const addedFormFieldsMessage = (count: number): string =>
  `${plural(count)} ${count === 1 ? 'was' : 'were'} added in another app.`

export interface OwnedFormReconcileInput {
  /** The reconciled document (pages as the file has them), with the saved form and values. */
  document: Pick<PdfDocument, 'pages' | 'source' | 'records'>
  /** The file's fields; null when they cannot be read. */
  file: PdfFormFields | null
  newId: () => string
}

export interface OwnedFormReconcileResult {
  form: PdfOwnedForm
  /** Absent when there is none. */
  values: PdfFormValues | undefined
  /** Fields another app changed (moved, renamed, boxes added or removed). */
  changed: number
  deleted: number
  added: number
}

/** Boxes compare to a hundredth of a millimetre (written in points, read back in mm). */
const GEOMETRY_TOLERANCE_MM = 0.01

const sameGeometry = (a: PdfFormWidgetRecord, b: PdfFormWidgetRecord): boolean =>
  a.pageId === b.pageId &&
  a.rotation === b.rotation &&
  Math.abs(a.box.minX - b.box.minX) <= GEOMETRY_TOLERANCE_MM &&
  Math.abs(a.box.minY - b.box.minY) <= GEOMETRY_TOLERANCE_MM &&
  Math.abs(a.box.maxX - b.box.maxX) <= GEOMETRY_TOLERANCE_MM &&
  Math.abs(a.box.maxY - b.box.maxY) <= GEOMETRY_TOLERANCE_MM

/** The record without what tied it to the old source's objects. */
function withoutFileRefs(field: PdfFormFieldRecord): PdfFormFieldRecord {
  const { fileRef: _f, ...rest } = field
  return {
    ...rest,
    widgets: field.widgets.map(({ fileRef: _w, ...widget }) => widget),
  }
}

/** The value export writes for `field` (the document's, else its default, else empty). */
const exportedValue = (field: PdfFormFieldRecord, values: PdfFormValues): PdfFormValue | null =>
  Object.hasOwn(values, field.name)
    ? values[field.name]
    : (field.defaultValue ?? emptyFormValue(field.kind))

/** A file value the record can hold (a radio choice must name one of its buttons). */
function keepableValue(record: PdfFormFieldRecord, file: PdfFormField): PdfFormValue | null {
  if (!formFieldHasValue(record.kind)) return null
  const value = fileFormValue({ ...file, kind: record.kind })
  if (value === null || !formValueFitsKind(record.kind, value)) return null
  if (record.kind === 'radio' && typeof value === 'object' && !Array.isArray(value))
    return record.widgets.some((widget) => widget.onValue === value.radio) ? value : null
  return value
}

/** Reconciles the saved owned form with the reopened file (module notes). */
export function reconcileOwnedForm(input: OwnedFormReconcileInput): OwnedFormReconcileResult {
  const { document, file, newId } = input
  const saved = document.records.form as PdfOwnedForm
  const values: PdfFormValues = { ...(document.records.formValues ?? {}) }
  const valuesOut = () => (Object.keys(values).length ? values : undefined)
  if (!file)
    return {
      form: { ...saved, fields: saved.fields.map(withoutFileRefs) },
      values: valuesOut(),
      changed: 0,
      deleted: 0,
      added: 0,
    }

  const pageOf = new Map<number, string>()
  for (const page of document.pages)
    if (!pageOf.has(page.sourceIndex)) pageOf.set(page.sourceIndex, page.id)
  const byAuxx = new Map<string, { field: PdfFormField; widget: PdfFormWidget }>()
  for (const field of file.fields)
    for (const widget of field.widgets)
      if (!widget.hidden && widget.auxxId && !byAuxx.has(widget.auxxId))
        byAuxx.set(widget.auxxId, { field, widget })

  const consumed = new Set<PdfFormWidget>()
  const out: PdfFormFieldRecord[] = []
  let changed = 0
  let deleted = 0
  let added = 0
  for (const field of saved.fields) {
    const found = field.widgets.flatMap((widget) => {
      const hit = byAuxx.get(widget.id)
      return hit && hit.field.kind === field.kind && pageOf.has(hit.widget.sourceIndex)
        ? [{ widget, hit }]
        : []
    })
    if (!found.length) {
      deleted++
      delete values[field.name]
      continue
    }
    const fileField = found[0].hit.field
    const mine = found.filter(({ hit }) => hit.field === fileField)
    const widgets = mine.map(({ widget, hit }) => {
      consumed.add(hit.widget)
      const { fileRef: _ref, ...rest } = widget
      const record: PdfFormWidgetRecord = {
        ...rest,
        pageId: pageOf.get(hit.widget.sourceIndex) as string,
        box: { ...hit.widget.rectMm },
        rotation: hit.widget.rotation,
      }
      if (hit.widget.ref) record.fileRef = { ...hit.widget.ref }
      return record
    })
    let name = field.name
    if (fileField.name !== field.name) {
      const taken = [
        ...out.map((record) => record.name),
        ...saved.fields.filter((other) => other !== field).map((other) => other.name),
      ]
      if (!formFieldNameError(fileField.name) && !formFieldNameClash(fileField.name, taken))
        name = fileField.name
    }
    const same =
      name === field.name &&
      fileField.name === field.name &&
      mine.length === field.widgets.length &&
      fileField.widgets.filter((widget) => !widget.hidden).length === mine.length &&
      widgets.every((widget, i) => sameGeometry(widget, mine[i].widget)) &&
      !!fileField.ref &&
      widgets.every((widget) => widget.fileRef)
    const { fileRef: _ref, ...rest } = field
    const record: PdfFormFieldRecord = { ...rest, name, widgets }
    if (fileField.ref) record.fileRef = { ...fileField.ref, unchanged: same }
    if (!same) changed++
    if (name !== field.name && Object.hasOwn(values, field.name)) {
      values[name] = values[field.name]
      delete values[field.name]
    }
    // A calculated field and one linked to the document or its takeoff were written with the
    // value Auxx gives them (FA26, FA35): the file's is no edit to keep. A Set-linked field's is
    // the member's own value (FA36).
    const derived =
      record.calculate !== undefined || (!!record.link && record.link.source !== 'set')
    const fileValue = derived ? null : keepableValue(record, fileField)
    const current = exportedValue(record, values)
    if (fileValue !== null && (current === null || !sameFormValue(fileValue, current)))
      values[name] = fileValue
    out.push(record)
  }

  // Widgets the file has that Auxx did not write (or no longer finds).
  const extra: PdfFormField[] = []
  for (const field of file.fields) {
    const widgets = field.widgets.filter(
      (widget) => !widget.hidden && !consumed.has(widget) && pageOf.has(widget.sourceIndex),
    )
    if (widgets.length) extra.push({ ...field, widgets })
  }
  if (extra.length) {
    const adoption = adoptFileForm(
      { ...document, records: { ...document.records, formValues: undefined } },
      { ...file, fields: extra },
      newId,
    )
    const touched = new Set<PdfFormFieldRecord>()
    for (const record of adoption.form.fields) {
      const value = Object.hasOwn(adoption.values, record.name)
        ? adoption.values[record.name]
        : undefined
      const host = out.find((other) => other.name === record.name && other.kind === record.kind)
      if (host && host.kind !== 'radio') {
        host.widgets.push(...record.widgets)
        if (host.fileRef) host.fileRef = { ...host.fileRef, unchanged: false }
        if (!touched.has(host)) {
          touched.add(host)
          changed++
        }
        continue
      }
      const name = uniqueFormFieldName(
        record.name,
        out.map((other) => other.name),
      )
      out.push({ ...record, name })
      if (value !== undefined) values[name] = value
      added++
    }
  }

  const form: PdfOwnedForm = { fields: out, tabOrder: saved.tabOrder }
  if (out.length) form.adoptedFrom = document.source.assetId
  form.tabOrder = normalizedTabOrder(form)
  const pageIds = new Set(document.pages.map((page) => page.id))
  if (!ownedFormErrors(form, pageIds).length)
    return { form, values: valuesOut(), changed, deleted, added }

  // Not valid (an odd file): the file's form adopted afresh.
  const fresh = adoptFileForm(
    { ...document, records: { ...document.records, formValues: undefined } },
    file,
    newId,
  )
  return {
    form: fresh.form,
    values: Object.keys(fresh.values).length ? fresh.values : undefined,
    changed: fresh.form.fields.length,
    deleted: 0,
    added: 0,
  }
}
