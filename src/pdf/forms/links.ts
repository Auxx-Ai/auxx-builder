/**
 * Data links of form fields (`FA-j`): what a field with a **Value from** other than Typed shows,
 * resolved from the document, its takeoff and its Set. Pure: everything outside the document
 * (today, the signed-in person, the project, the drawing index's sheets, the Set) comes in a
 * `FormLinkContext`, which `useFormLinks` gathers.
 *
 * - **Live:** the resolution is a function of the document object, which no command changes in
 *   place, and of the context; the takeoff totals are `SheetQuery.totals` and `summaryTable`, the
 *   functions the Conditions panel and the Summary show, memoized per document revision. A new
 *   document after any command resolves again, so a linked field follows its quantities at once.
 * - **Per widget (FA35):** Page label, Sheet number, Sheet name and Page number take the widget's
 *   page, so each widget has its own value (`widgetValues`); the field's value is that of its
 *   first widget in page order (export writes it as `/V`, the others only as appearances: the
 *   known limit in the plan's Risks). Other sources give every widget the field's value.
 * - **Read-only (FA35):** a field linked to the document or the takeoff cannot be filled
 *   (`writesTo` null). A field linked to the Set writes the Set's value while the document is
 *   shown in its Set (`writesTo` `set`, FA36); outside it the field shows and writes the member's
 *   own value (`writesTo` `document`), which is the value last exported or typed there.
 * - **Values as the kind takes them:** sources give text, turned into the field's value shape
 *   (`linkTextAsValue`): text and dropdowns the text, a list box one choice, a checkbox on unless
 *   the text is empty, `0`, `no`, `off` or `false`, a radio group the choice of that export value.
 * - **Takeoff units (FA35):** a condition's quantity is written in its own format (the units and
 *   decimals the Conditions panel shows, `24 ft 6 in`, `1,250 sq ft`); a field with a Number or
 *   Percent format (FA27) gets the plain number in that unit instead (`1250`), which its format
 *   writes. A Summary view's total is its Total line; a view totalling several units gives them
 *   joined with `; ` (and no number for a Number format).
 * - **Unresolved links** (a deleted condition, zone or view; an empty sheet index) keep the field's
 *   own value and say why (`unresolved`), for the Inspector.
 */
import { categoryKey } from '../model/zone'
import { zoneFirstChoice } from '../takeoff/zone-choices'
import { zoneFieldsLabel } from '../takeoff/zones'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument, PdfPage } from '../model/document'
import { type PdfFormValue, sameFormValue } from '../model/form'
import {
  type PdfFieldDocumentItem,
  type PdfFieldFormat,
  type PdfFieldLink,
  type PdfFormFieldKind,
  formValueFitsKind,
} from '../model/owned-form'
import { formatFieldDate } from '../model/header-footer'
import type { PdfTakeoffZoneRef } from '../model/takeoff'
import { measureQuantityInUnit } from '../measure/format'
import { fileSheetQuery } from '../store/file-query'
import { type SummaryQuantity, summaryQuantityText, summaryTable } from '../takeoff/summary'
import {
  documentFieldValue,
  type PdfDocumentForm,
  type PdfDocumentFormField,
} from './document-form'

// ---------------------------------------------------------------------------------------------
// Context

/** A page's sheet as the drawing index read it. */
export interface FormLinkSheet {
  number: string | null
  title: string | null
}

/** The Set a document is shown in, as its links read it. */
export interface FormLinkSet {
  /** The Set's form values by field name (`ProjectDocument.formValues`). */
  formValues?: { readonly [name: string]: PdfFormValue }
}

/** What links read outside the document. */
export interface FormLinkContext {
  /** Today (the viewer's now; the export instant on export). */
  now: Date
  /** The signed-in person's name (cloud), else the PDF author; null: none. */
  user?: string | null
  /** The project: the name of the Set the document belongs to; null: none. */
  project?: string | null
  /** The document's title when another than its name (a file's `/Title`); default its name. */
  documentTitle?: string | null
  /** Sheets by page id (the drawing index); absent: not read (Sheet number reads the page label). */
  sheets?: ReadonlyMap<string, FormLinkSheet>
  /** The Set the document is shown in (FA36); null or absent: outside its Set. */
  set?: FormLinkSet | null
}

// ---------------------------------------------------------------------------------------------
// Labels (the picker and the Inspector)

export const FORM_LINK_DOCUMENT_LABELS: Readonly<Record<PdfFieldDocumentItem, string>> =
  Object.freeze({
    'page-label': 'Page label',
    'sheet-name': 'Sheet name',
    'sheet-number': 'Sheet number',
    'file-name': 'File name',
    'document-title': 'Document title',
    'page-number': 'Page number',
    'page-count': 'Page count',
    date: 'Today’s date',
    project: 'Project',
    user: 'Signed-in user',
  })

/** The document items whose value depends on the widget's page (FA35). */
export const PAGE_DEPENDENT_ITEMS: ReadonlySet<PdfFieldDocumentItem> = new Set([
  'page-label',
  'sheet-name',
  'sheet-number',
  'page-number',
])

/** Whether a link gives each widget its own page's value. */
export const linkIsPageDependent = (link: PdfFieldLink): boolean =>
  link.source === 'document' && PAGE_DEPENDENT_ITEMS.has(link.item)

/** A link's words: "Document · Page label", "Takeoff · Slab · Quantity 1", "Set". */
export function formLinkLabel(document: Pick<PdfDocument, 'records'>, link: PdfFieldLink): string {
  switch (link.source) {
    case 'document':
      return `Document · ${FORM_LINK_DOCUMENT_LABELS[link.item]}`
    case 'takeoff': {
      const type = document.records.measurementTypes.find((t) => t.id === link.measurementTypeId)
      const valueRef = linkZoneField(link)
      const zone = valueRef
        ? ` · ${valueRef.value}`
        : link.zoneId
          ? ` · ${zoneNameOf(document, link.zoneId) ?? 'missing zone'}`
          : ''
      return `Takeoff · ${type?.name ?? 'missing condition'} · Quantity ${link.quantity}${zone}`
    }
    case 'summary-view': {
      const view = document.records.takeoffViews.find((v) => v.id === link.viewId)
      return `Summary · ${view?.name ?? 'missing view'}`
    }
    case 'set':
      return 'Project'
  }
}

// ---------------------------------------------------------------------------------------------
// Values

const FALSE_TEXTS = new Set(['', '0', 'no', 'off', 'false'])

/** `text` as a value of a field of `kind` (see the file's notes); null for kinds without values. */
export function linkTextAsValue(kind: PdfFormFieldKind, text: string): PdfFormValue | null {
  switch (kind) {
    case 'text':
    case 'dropdown':
      return text
    case 'listbox':
      return text ? [text] : []
    case 'checkbox':
      return !FALSE_TEXTS.has(text.trim().toLowerCase())
    case 'radio':
      return { radio: text }
    default:
      return null
  }
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * `date` (local) in an Acrobat date pattern (`mm/dd/yyyy`, `d-mmm-yy`, `mmmm d, yyyy`): `d` `dd`
 * `ddd` `dddd`, `m` `mm` `mmm` `mmmm`, `yy` `yyyy`; anything else is written as it is.
 */
export function formatAcrobatDate(date: Date, pattern: string): string {
  const day = date.getDate()
  const month = date.getMonth()
  const year = date.getFullYear()
  return pattern.replace(/d{1,4}|m{1,4}|y{4}|y{2}/g, (token) => {
    switch (token) {
      case 'd':
        return String(day)
      case 'dd':
        return String(day).padStart(2, '0')
      case 'ddd':
        return DAY_NAMES[date.getDay()].slice(0, 3)
      case 'dddd':
        return DAY_NAMES[date.getDay()]
      case 'm':
        return String(month + 1)
      case 'mm':
        return String(month + 1).padStart(2, '0')
      case 'mmm':
        return MONTH_NAMES[month].slice(0, 3)
      case 'mmmm':
        return MONTH_NAMES[month]
      case 'yy':
        return String(year % 100).padStart(2, '0')
      default:
        return String(year).padStart(4, '0')
    }
  })
}

/** Today in the field's Date format (FA27), else as headers and footers write a short date. */
export function formLinkDateText(now: Date, format: PdfFieldFormat | undefined): string {
  if (format?.kind === 'date') return formatAcrobatDate(now, format.pattern)
  return formatFieldDate(
    { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() },
    'short',
  )
}

/** A field formats numbers itself (Number or Percent, FA27): links give it plain numbers. */
const wantsNumber = (format: PdfFieldFormat | undefined): boolean =>
  format?.kind === 'number' || format?.kind === 'percent'

/** A plain number as a field value: no float noise, no exponent for ordinary sizes. */
const plainNumber = (value: number): string => String(Number(value.toFixed(9)))

/** The text one document item gives on `page` (null: the field's page is not in the document). */
export function documentItemText(
  document: Pick<PdfDocument, 'name' | 'source' | 'pages'>,
  item: PdfFieldDocumentItem,
  page: PdfPage | null,
  context: FormLinkContext,
  format?: PdfFieldFormat,
): string {
  switch (item) {
    case 'page-label':
      return page?.label ?? ''
    case 'page-number':
      return page ? String(document.pages.indexOf(page) + 1) : ''
    case 'sheet-number': {
      if (!page) return ''
      // Without an indexed sheet, the page label (labels are often read from the title block).
      return context.sheets?.get(page.id)?.number ?? page.label
    }
    case 'sheet-name':
      return (page && context.sheets?.get(page.id)?.title) ?? ''
    case 'file-name':
      return document.source.fileName
    case 'document-title':
      return context.documentTitle || document.name
    case 'page-count':
      return String(document.pages.length)
    case 'date':
      return formLinkDateText(context.now, format)
    case 'project':
      return context.project ?? ''
    case 'user':
      return context.user ?? ''
  }
}

const zoneOfId = (document: Pick<PdfDocument, 'records'>, zoneId: string) => {
  const markup = document.records.markups.find((m) => m.id === zoneId)
  return markup?.kind === 'zone' ? markup : undefined
}

/** A zone's label by id (its choice values in field order, F12), undefined when it is gone. */
const zoneNameOf = (document: Pick<PdfDocument, 'records'>, zoneId: string) => {
  const zone = zoneOfId(document, zoneId)
  return zone ? zoneFieldsLabel(document, zone) : undefined
}

/**
 * The zone value a takeoff link reads: its `zoneField`, or the set value it saved before fields
 * (`zone`, the set's id read as the field's); undefined for none.
 */
export function linkZoneField(
  link: Extract<PdfFieldLink, { source: 'takeoff' }>,
): { fieldId: string; value: string } | undefined {
  if (link.zoneField) return link.zoneField
  return link.zone ? { fieldId: link.zone.zoneSetId, value: link.zone.value } : undefined
}

/** A takeoff link's text, or why it cannot be resolved. */
export function takeoffLinkText(
  document: PdfDocument,
  link: Extract<PdfFieldLink, { source: 'takeoff' }>,
  format?: PdfFieldFormat,
): { text: string } | { unresolved: string } {
  const type = document.records.measurementTypes.find((t) => t.id === link.measurementTypeId)
  if (!type) return { unresolved: 'The condition this field reads is gone.' }
  let zone: PdfTakeoffZoneRef | undefined
  const valueRef = linkZoneField(link)
  if (link.zoneId !== undefined) {
    const markup = zoneOfId(document, link.zoneId)
    if (!markup) return { unresolved: 'The zone this field reads is gone.' }
    const first = zoneFirstChoice(document, markup)
    zone = { fieldId: first?.fieldId ?? '', name: first?.value ?? '' }
  } else if (valueRef) {
    const field = (document.records.fields ?? []).find((entry) => entry.id === valueRef.fieldId)
    if (field?.kind !== 'choice') return { unresolved: 'The field this field reads is gone.' }
    // The choice's own name, as the field spells it now.
    const choice = field.choices?.find(
      (entry) => categoryKey(entry.name) === categoryKey(valueRef.value),
    )
    zone = { fieldId: field.id, name: choice?.name ?? valueRef.value }
  }
  // The query's zone restriction names the field in `setId` (`restrictObjectToZones`).
  const totals = fileSheetQuery(document).totals(
    type.id,
    zone ? { zones: [{ setId: zone.fieldId, names: new Set([zone.name]) }] } : {},
  )
  if (!totals) return { unresolved: 'The condition is not a takeoff condition.' }
  const total = totals.quantities[link.quantity]
  if (!total) return { unresolved: `The condition has no Quantity ${link.quantity}.` }
  if (total.value === null) return { text: wantsNumber(format) ? '0' : '' }
  if (!wantsNumber(format)) return { text: total.text }
  const value =
    total.def.quantity === 'count' || !totals.format
      ? total.value
      : measureQuantityInUnit(total.value, total.def.quantity, totals.format as PdfMeasureFormat)
  return { text: plainNumber(value) }
}

/** A Summary view's total's text, or why it cannot be resolved. */
export function summaryViewLinkText(
  document: PdfDocument,
  viewId: string,
  format?: PdfFieldFormat,
): { text: string } | { unresolved: string } {
  const view = document.records.takeoffViews.find((v) => v.id === viewId)
  if (!view) return { unresolved: 'The Summary view this field reads is gone.' }
  const table = summaryTable(fileSheetQuery(document), document, view.setup)
  const totals = table.rows.filter((row) => row.kind === 'grand-total' && !row.totalWaste)
  if (!totals.length) return { text: wantsNumber(format) ? '0' : '' }
  // A total line holds its sum in one column (the first quantity column of its kind).
  const sumOf = (row: (typeof totals)[number]) =>
    Object.values(row.values).find(
      (value): value is SummaryQuantity => typeof value === 'object' && value !== null,
    )
  if (wantsNumber(format)) {
    if (totals.length > 1)
      return { unresolved: 'The view totals more than one unit; a Number format needs one.' }
    const sum = sumOf(totals[0])
    return { text: sum ? plainNumber(sum.amount) : '0' }
  }
  return {
    text: totals
      .map((row) => {
        const sum = sumOf(row)
        return sum ? summaryQuantityText(sum) : ''
      })
      .filter(Boolean)
      .join('; '),
  }
}

// ---------------------------------------------------------------------------------------------
// Resolution

/** Where typing into a linked field goes: the Set (FA36), the document, or nowhere (read-only). */
export type FormLinkWrite = 'set' | 'document' | null

/** One linked field, resolved. */
export interface ResolvedFormLink {
  fieldId: string
  name: string
  link: PdfFieldLink
  /** The field's value (its first widget's, for page-dependent links). */
  value: PdfFormValue | null
  /** Each widget's value, by widget id (the field's value unless page-dependent). */
  widgetValues: ReadonlyMap<string, PdfFormValue | null>
  writesTo: FormLinkWrite
  /** Why the link gives nothing: the field keeps its own value. */
  unresolved?: string
}

/** A document's linked fields, resolved (`resolveFormLinks`). */
export interface FormLinkResolution {
  /** By field name; only linked fields. */
  readonly byName: ReadonlyMap<string, ResolvedFormLink>
  /** The value a field shows: its link's, else its own (`documentFieldValue`). */
  fieldValue(field: PdfDocumentFormField): PdfFormValue | null
  /** The value one widget of a field shows. */
  widgetValue(field: PdfDocumentFormField, widgetId: string): PdfFormValue | null
  /** Whether a field can be filled (not linked, or linked to the Set). */
  fillable(field: PdfDocumentFormField): boolean
}

const EMPTY_RESOLUTION_MAP: ReadonlyMap<string, ResolvedFormLink> = new Map()

/** The fields of `form` with a link, resolved against `document` and `context`. */
export function resolveFormLinks(
  document: PdfDocument,
  form: PdfDocumentForm,
  context: FormLinkContext,
): FormLinkResolution {
  const values = document.records.formValues
  const pages = new Map(document.pages.map((page) => [page.id, page]))
  const pageRank = new Map(document.pages.map((page, i) => [page.id, i]))
  const byName = new Map<string, ResolvedFormLink>()
  for (const field of form.fields) {
    const link = field.link
    if (!link) continue
    byName.set(field.name, resolveField(document, field, link, values, pages, pageRank, context))
  }
  const map = byName.size ? byName : EMPTY_RESOLUTION_MAP
  return {
    byName: map,
    fieldValue: (field) => {
      const resolved = map.get(field.name)
      return resolved ? resolved.value : documentFieldValue(field, values)
    },
    widgetValue: (field, widgetId) => {
      const resolved = map.get(field.name)
      if (!resolved) return documentFieldValue(field, values)
      return resolved.widgetValues.has(widgetId)
        ? (resolved.widgetValues.get(widgetId) ?? null)
        : resolved.value
    },
    fillable: (field) => {
      const resolved = map.get(field.name)
      return !resolved || resolved.writesTo !== null
    },
  }
}

function resolveField(
  document: PdfDocument,
  field: PdfDocumentFormField,
  link: PdfFieldLink,
  values: PdfDocument['records']['formValues'],
  pages: ReadonlyMap<string, PdfPage>,
  pageRank: ReadonlyMap<string, number>,
  context: FormLinkContext,
): ResolvedFormLink {
  const own = documentFieldValue(field, values)
  const base = { fieldId: field.id, name: field.name, link }
  const same = (value: PdfFormValue | null) =>
    new Map(field.widgets.map((widget) => [widget.id, value]))
  const unresolved = (reason: string): ResolvedFormLink => ({
    ...base,
    value: own,
    widgetValues: same(own),
    writesTo: null,
    unresolved: reason,
  })
  switch (link.source) {
    case 'set': {
      if (!context.set)
        return { ...base, value: own, widgetValues: same(own), writesTo: 'document' }
      const shared = context.set.formValues
      const setValue =
        shared &&
        Object.hasOwn(shared, field.name) &&
        formValueFitsKind(field.kind, shared[field.name])
          ? shared[field.name]
          : own
      return { ...base, value: setValue, widgetValues: same(setValue), writesTo: 'set' }
    }
    case 'document': {
      if (!linkIsPageDependent(link)) {
        const value = linkTextAsValue(
          field.kind,
          documentItemText(document, link.item, null, context, field.format),
        )
        return { ...base, value, widgetValues: same(value), writesTo: null }
      }
      const widgetValues = new Map<string, PdfFormValue | null>()
      let first: { rank: number; value: PdfFormValue | null } | null = null
      for (const widget of field.widgets) {
        const page = pages.get(widget.pageId) ?? null
        const value = linkTextAsValue(
          field.kind,
          documentItemText(document, link.item, page, context, field.format),
        )
        widgetValues.set(widget.id, value)
        const rank = page ? (pageRank.get(page.id) ?? Infinity) : Infinity
        if (!first || rank < first.rank) first = { rank, value }
      }
      const value = first?.value ?? linkTextAsValue(field.kind, '')
      return { ...base, value, widgetValues, writesTo: null }
    }
    case 'takeoff':
    case 'summary-view': {
      const read =
        link.source === 'takeoff'
          ? takeoffLinkText(document, link, field.format)
          : summaryViewLinkText(document, link.viewId, field.format)
      if ('unresolved' in read) return unresolved(read.unresolved)
      const value = linkTextAsValue(field.kind, read.text)
      return { ...base, value, widgetValues: same(value), writesTo: null }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Export (FA35, FA42; `FA-c` calls it)

/** What export writes for linked fields. */
export interface FormLinkExport {
  /** Per field name, the value written as `/V` (the first widget's for page-dependent links). */
  values: ReadonlyMap<string, PdfFormValue>
  /**
   * Per widget id, the value its appearance shows where it differs from its field's `/V`
   * (page-dependent links only).
   */
  widgetAppearances: ReadonlyMap<string, PdfFormValue>
  /**
   * The member's own values of its Set-linked fields after this export (FA36: "a member opened
   * outside its Set shows its own last exported value"); empty outside the Set. The caller may
   * save them in `records.formValues` with the export.
   */
  exportedSetValues: ReadonlyMap<string, PdfFormValue>
}

/** The values export writes for the linked fields of a resolution (unresolved links: none). */
export function formLinkExport(resolution: FormLinkResolution): FormLinkExport {
  const values = new Map<string, PdfFormValue>()
  const widgetAppearances = new Map<string, PdfFormValue>()
  const exportedSetValues = new Map<string, PdfFormValue>()
  for (const resolved of resolution.byName.values()) {
    if (resolved.unresolved || resolved.value === null) continue
    values.set(resolved.name, resolved.value)
    if (resolved.writesTo === 'set') exportedSetValues.set(resolved.name, resolved.value)
    for (const [widgetId, value] of resolved.widgetValues)
      if (value !== null && !sameFormValue(value, resolved.value))
        widgetAppearances.set(widgetId, value)
  }
  return { values, widgetAppearances, exportedSetValues }
}
