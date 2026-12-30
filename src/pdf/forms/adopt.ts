/**
 * Adoption of the file's form (`FA-a`): the fields the B2 reader found in the source
 * (`PdfFormFields`, from the field cache) turned into records of `records.form`. Run by the
 * authoring commands (`commands/form-authoring.ts`) inside the first change's own command, so the
 * adoption and that change are one undo step and undoing it returns the document to the file's
 * form.
 *
 * - **Widgets** land on every document page showing their source page (`sourceIndex`); a widget
 *   whose page the document no longer has is left out, and so is a field left with none. Hidden
 *   widgets (`/F` Hidden or NoView) are left out too: pdf.js does not draw them and B2 does not
 *   fill them.
 * - **Style** (`FA-b`): `/DA`'s font, size and color, `/Q`, `/MK` border and fill colors, `/BS`
 *   (or `/Border`) width and style, and a checkbox's or radio button's mark (`/MK /CA`, a
 *   ZapfDingbats character); a push button's caption becomes its label. Auxx draws adopted
 *   fields with these (`appearance.ts`); while a field is untouched, Export writes the file's own
 *   widget (FA19, `fileRef`), so any difference shows only in Auxx.
 * - **Values:** the file's `/V` of every adopted field without an override is written into
 *   `records.formValues`, so the field keeps showing it; an owned field without a value shows its
 *   default (`/DV`), as Reset form gives in Acrobat.
 * - **Names** the model cannot keep (an empty part, `a.` or `a..b`; a name beside its own parent)
 *   are cleaned and numbered (`uniqueFormFieldName`), and an override moves with the name.
 * - **Formats:** a text field's `/AA` format, keystroke and validate scripts with Acrobat's calls
 *   (`AFNumber_Format`, `AFDate_FormatEx`, `AFRange_Validate` …) become its `format` (FA27).
 * - **Calculations** Auxx recognizes in the file's `/AA /C` (FA26, `calculations.ts`) become the
 *   records' formulas; other scripts are not kept on the records (FA19 writes an untouched field
 *   as the file had it).
 * - **Radio buttons** without an export value get `Choice1`, `Choice2` …; a value two buttons share
 *   is numbered on the second (`yes_2`), so each button can be chosen alone.
 */
import { FORM_AUTHORING } from '../../config/form-authoring-policy'
import type { PdfFormField, PdfFormFields, PdfFormWidget } from '../../integrations/pdf'
import type { PdfDocument } from '../model/document'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import {
  type PdfFormFieldRecord,
  type PdfFormFont,
  type PdfFormWidgetRecord,
  type PdfOwnedForm,
  PDF_FORM_FONT_SIZE_MAX_PT,
  PDF_FORM_FONT_SIZE_MIN_PT,
  formCalculationCycle,
  formCalculationError,
  formFieldNameError,
  normalizedTabOrder,
  uniqueFormFieldName,
} from '../model/owned-form'
import { ZAPF_CHECK_STYLES } from './appearance'
import { fileButtonAction } from './buttons'
import { fileFormCalculations } from './calculations'
import { fileFormValue } from './field-values'
import { fieldFormat } from './formats'

/** The font of a `/DA` font resource name (`Helv`, `TiRo`, `Cour`, or a base font name). */
export function adoptedFont(fontName: string | null): PdfFormFont {
  const name = (fontName ?? '').toLowerCase()
  if (name.startsWith('tiro') || name.startsWith('times')) return 'times'
  if (name.startsWith('cour')) return 'courier'
  if (name.startsWith('inter')) return 'inter'
  return 'helvetica'
}

function adoptedWidget(
  widget: PdfFormWidget,
  pageId: string,
  id: string,
  onValue: string | undefined,
  kind: PdfFormField['kind'],
): PdfFormWidgetRecord {
  const size = widget.fontSizePt
  const record: PdfFormWidgetRecord = {
    id,
    pageId,
    box: { ...widget.rectMm },
    rotation: widget.rotation,
    style: {
      font: adoptedFont(widget.fontName),
      fontSize:
        size > 0
          ? Math.min(PDF_FORM_FONT_SIZE_MAX_PT, Math.max(PDF_FORM_FONT_SIZE_MIN_PT, size))
          : 'auto',
      textColor: widget.textColor ?? '#000000',
      borderWidth: widget.borderWidthPt ?? FORM_AUTHORING.defaultBorderWidthPt,
      borderStyle: widget.borderStyle ?? 'solid',
    },
  }
  if (widget.borderColor) record.style.borderColor = widget.borderColor
  if (widget.fillColor) record.style.fillColor = widget.fillColor
  if ((kind === 'checkbox' || kind === 'radio') && widget.caption) {
    const mark = ZAPF_CHECK_STYLES[widget.caption.trim()]
    if (mark) record.style.checkStyle = mark
  }
  if (onValue !== undefined) record.onValue = onValue
  if (widget.ref) record.fileRef = { ...widget.ref }
  return record
}

/** A default value of the file's `/DV`, or undefined when it has none worth keeping. */
function adoptedDefault(field: PdfFormField): PdfFormValue | undefined {
  if (field.defaultValue === null) return undefined
  const value = fileFormValue({ ...field, value: field.defaultValue })
  return value ?? undefined
}

function adoptedField(
  field: PdfFormField,
  widgets: PdfFormWidgetRecord[],
  id: string,
): PdfFormFieldRecord {
  const record: PdfFormFieldRecord = { id, name: field.name, kind: field.kind, widgets }
  if (field.readOnly) record.readOnly = true
  if (field.required) record.required = true
  if (field.kind === 'text') {
    const align = field.widgets.find((w) => !w.hidden)?.align ?? 'left'
    record.text = { align }
    if (field.multiline) record.text.multiline = true
    if (field.password) record.text.password = true
    if (field.maxLength) record.text.maxLength = field.maxLength
    if (field.comb && field.maxLength) record.text.comb = true
    // The file's `/AA` format calls (FA27) become the field's format.
    const format = fieldFormat(field)
    if (format) record.format = structuredClone(format)
  }
  if (field.kind === 'dropdown' || field.kind === 'listbox') {
    const seen = new Set<string>()
    record.choice = {
      options: (field.options ?? [])
        .filter((option) => !seen.has(option.exportValue) && seen.add(option.exportValue))
        .map((option) => ({ value: option.exportValue, label: option.label })),
    }
    if (field.kind === 'dropdown' && field.editable) record.choice.editable = true
    if (field.kind === 'listbox' && field.multiSelect) record.choice.multiSelect = true
  }
  if (field.kind === 'button')
    record.button = {
      label: field.widgets.find((w) => !w.hidden && w.caption)?.caption ?? '',
      action: { kind: 'print' },
    }
  if (field.ref) record.fileRef = { ...field.ref, unchanged: true }
  const defaultValue = adoptedDefault(field)
  if (defaultValue !== undefined && fitsDefault(record, defaultValue))
    record.defaultValue = defaultValue
  return record
}

/** A default the record can keep (a radio's default must name one of its buttons). */
function fitsDefault(record: PdfFormFieldRecord, value: PdfFormValue): boolean {
  if (record.kind === 'signature' || record.kind === 'button') return false
  if (record.kind === 'radio')
    return (
      typeof value === 'object' &&
      !Array.isArray(value) &&
      record.widgets.some((widget) => widget.onValue === value.radio)
    )
  return true
}

/** `name`, or a cleaned and numbered name when the model cannot keep it beside `records`. */
function keepableName(name: string, records: readonly PdfFormFieldRecord[]): string {
  const taken = records.map((record) => record.name)
  const cleaned = formFieldNameError(name)
    ? name
        .split('.')
        .map((part) => part.trim())
        .filter((part) => part && part !== '__proto__')
        .join('.') || 'Field'
    : name
  return uniqueFormFieldName(cleaned, taken)
}

/** What adoption gives: the owned form and the values to write for fields without an override. */
export interface PdfFormAdoption {
  form: PdfOwnedForm
  /** The file's values of adopted fields the document had no override for. */
  values: PdfFormValues
  /** The new record ids by the ids `documentForm` gave the file's fields and widgets. */
  ids: ReadonlyMap<string, string>
}

/** The id `documentForm` gives a file's field (its name: a file's fields have no saved id). */
export const fileFieldId = (name: string): string => name

/** The id `documentForm` gives a file's widget: its page, field and place in the field. */
export const fileWidgetId = (pageId: string, name: string, index: number): string =>
  `file:${pageId}:${name}#${index}`

/**
 * The owned form of the file's `fields` on `document`'s pages (see the file's notes); `newId`
 * gives the record ids. A source without fields adopts an empty form.
 */
export function adoptFileForm(
  document: Pick<PdfDocument, 'pages' | 'source' | 'records'>,
  fields: PdfFormFields | null | undefined,
  newId: () => string,
): PdfFormAdoption {
  const pagesBySource = new Map<number, string[]>()
  for (const page of document.pages) {
    const list = pagesBySource.get(page.sourceIndex)
    if (list) list.push(page.id)
    else pagesBySource.set(page.sourceIndex, [page.id])
  }
  const records: PdfFormFieldRecord[] = []
  const values: PdfFormValues = {}
  const ids = new Map<string, string>()
  const overrides = document.records.formValues
  // Tab order as the file has it: per page, the widgets in `/Annots` order.
  const placed: { pageId: string; annotIndex: number; id: string }[] = []
  const fileNames = new Map<PdfFormFieldRecord, string>()
  for (const field of fields?.fields ?? []) {
    const widgets: PdfFormWidgetRecord[] = []
    const onValues = new Set<string>()
    let choice = 0
    field.widgets.forEach((widget, index) => {
      if (widget.hidden) return
      for (const pageId of pagesBySource.get(widget.sourceIndex) ?? []) {
        let onValue: string | undefined
        if (field.kind === 'radio') {
          let base = widget.onValue && widget.onValue !== 'Off' ? widget.onValue : ''
          if (!base)
            do base = `Choice${++choice}`
            while (onValues.has(base))
          onValue = base
          for (let n = 2; onValues.has(onValue); n++) onValue = `${base}_${n}`
          onValues.add(onValue)
        } else if (field.kind === 'checkbox')
          onValue = widget.onValue && widget.onValue !== 'Off' ? widget.onValue : 'Yes'
        const record = adoptedWidget(widget, pageId, newId(), onValue, field.kind)
        widgets.push(record)
        ids.set(fileWidgetId(pageId, field.name, index), record.id)
        placed.push({ pageId, annotIndex: widget.annotIndex, id: record.id })
      }
    })
    if (!widgets.length) continue
    const record = adoptedField(field, widgets, newId())
    // FA28: a push button keeps the action of its first widget that has one Auxx runs.
    if (record.button) {
      const pages = document.pages
      const action = field.widgets
        .map((widget) => (widget.hidden ? null : fileButtonAction(widget.action, pages)))
        .find((found) => !!found)
      if (action) record.button.action = action
    }
    ids.set(fileFieldId(field.name), record.id)
    const name = keepableName(field.name, records)
    const override = overrides && Object.hasOwn(overrides, field.name)
    if (name !== field.name) {
      record.name = name
      if (override) values[name] = overrides[field.name]
    }
    records.push(record)
    fileNames.set(record, field.name)
    if (field.value !== null && !override) {
      const value = fileFormValue(field)
      if (value !== null && fitsDefault(record, value)) values[name] = value
    }
  }
  // Calculations Auxx recognized in the file's scripts (FA26) become formulas, under the names
  // the records kept; one that no longer checks out (a renamed or left-out field) is dropped.
  const calculations = fields ? fileFormCalculations(fields) : new Map<string, string>()
  const kept = new Set(records.map((record) => record.name))
  for (const record of records) {
    const formula = calculations.get(fileNames.get(record) ?? '')
    if (formula === undefined || record.kind !== 'text') continue
    if (!formCalculationError(record.name, formula, kept)) record.calculate = formula
  }
  for (let cycle = formCalculationCycle(records); cycle; cycle = formCalculationCycle(records)) {
    const on = new Set(cycle)
    for (const record of records) if (on.has(record.name)) delete record.calculate
  }
  placed.sort((a, b) => a.annotIndex - b.annotIndex)
  const tabOrder: PdfOwnedForm['tabOrder'] = {}
  for (const { pageId, id } of placed) (tabOrder[pageId] ??= []).push(id)
  const form: PdfOwnedForm = { fields: records, tabOrder }
  if (records.length) form.adoptedFrom = document.source.assetId
  form.tabOrder = normalizedTabOrder(form)
  return { form, values, ids }
}
