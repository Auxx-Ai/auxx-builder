/**
 * Form fields tools of the Tool Chest (`FA-l`): selected form field boxes (one or several, e.g. a
 * signature block with signature, printed name and date) captured with their fields' properties,
 * then used in the item views' two modes:
 *
 * - **Place** puts the whole group at a point, every field with a numbered name (`qty` → `qty_1`,
 *   `qty_2` …, as Copy's Numbered names, FA22), calculations among the group following the new
 *   names (`placeFormFieldsToolMutation`).
 * - **Draw** draws one field with the captured kind, properties and style into a box the Edit form
 *   session's placing gives (`drawFormFieldFromToolMutation`; the session of `FA-d` calls it, and
 *   `formFieldsToolTemplate` gives its insertion bar the tool's values).
 *
 * Capture (`toolFromFormWidgets`) keeps what travels between documents: takeoff and Summary view
 * links, a button's Go to page and a calculation reading a field outside the selection are left
 * out (each names one document's records); file objects and locks are dropped. A file's form is
 * read through adoption (FA17) without changing the document. Both modes adopt the document's
 * form in their step, as every authoring command does.
 */
import type { PdfFormFields } from '../../integrations/pdf'
import {
  createFormFieldMutation,
  type FormAuthoringContext,
  ownFormIn,
  renamedFormula,
} from '../commands/form-authoring'
import { refuse } from '../commands/markups'
import { formulaDependencies, parseFormula } from '../../formula/formula'
import { adoptFileForm } from '../forms/adopt'
import type { HistoryMutation } from '../../shell/history/document-history'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  formFieldNameClash,
  type PdfFormBox,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfFormWidgetStyle,
} from '../model/owned-form'
import { type PdfChestTool, TOOL_PAGE_ID } from './model'

export const FORM_FIELDS_TOOL_MESSAGES = Object.freeze({
  noWidgets: 'Select form fields to add to the Tool Chest.',
  onePage: 'Select form fields on one page to add them to the Tool Chest.',
  gone: 'This form field is no longer in the document.',
  notFormFields: 'This tool holds markups, not form fields.',
  cannotDraw: 'This tool holds several form fields or boxes: it is placed.',
  page: 'This page is no longer in the document.',
  inSession: 'Form field tools are placed in Edit form.',
})

/** Whether `tool` is a form fields tool (FA37). */
export const isFormFieldsTool = (
  tool: Pick<PdfChestTool, 'formFields'>,
): tool is PdfChestTool & { formFields: PdfFormFieldRecord[] } => !!tool.formFields?.length

const shifted = (box: PdfFormBox, dx: number, dy: number): PdfFormBox => ({
  minX: box.minX + dx,
  minY: box.minY + dy,
  maxX: box.maxX + dx,
  maxY: box.maxY + dy,
})

/** The field names a calculation reads; none when it does not parse. */
function reads(formula: string): string[] {
  const parsed = parseFormula(formula)
  return parsed.ok ? formulaDependencies(parsed.ast) : []
}

/** A field as a tool keeps it: tool-local ids, no file object, nothing tied to one document. */
function toolField(
  record: PdfFormFieldRecord,
  widgets: readonly PdfFormWidgetRecord[],
  index: number,
  offset: { dx: number; dy: number },
  names: ReadonlySet<string>,
): PdfFormFieldRecord {
  const { fileRef: _fileRef, widgets: _widgets, ...rest } = structuredClone(record)
  const field: PdfFormFieldRecord = {
    ...rest,
    id: `field-${index + 1}`,
    widgets: widgets.map((widget, j) => {
      const box: PdfFormWidgetRecord = {
        id: `field-${index + 1}-box-${j + 1}`,
        pageId: TOOL_PAGE_ID,
        box: shifted(widget.box, offset.dx, offset.dy),
        rotation: widget.rotation,
        style: structuredClone(widget.style),
      }
      if (widget.onValue !== undefined) box.onValue = widget.onValue
      return box
    }),
  }
  if (field.link && field.link.source !== 'document' && field.link.source !== 'set')
    delete field.link
  if (field.button?.action.kind === 'goto') field.button.action = { kind: 'print' }
  if (field.calculate !== undefined && reads(field.calculate).some((name) => !names.has(name)))
    delete field.calculate
  const fallback = field.defaultValue
  if (
    field.kind === 'radio' &&
    fallback &&
    typeof fallback === 'object' &&
    !Array.isArray(fallback) &&
    !field.widgets.some((widget) => widget.onValue === fallback.radio)
  )
    delete field.defaultValue
  return field
}

/**
 * Add to Tool Chest for form field boxes (FA37): the boxes `widgetIds` (ids `documentForm` gives,
 * owned or the file's) with their fields, in form order, relative to the center of their bounding
 * box. Refused for no boxes, boxes gone, or boxes on several pages.
 */
export function toolFromFormWidgets(
  document: Pick<PdfDocument, 'pages' | 'source' | 'records'>,
  widgetIds: readonly string[],
  options: { fileFields?: PdfFormFields | null; id?: string; name?: string } = {},
): PdfChestTool | { refusal: string } {
  if (!widgetIds.length) return { refusal: FORM_FIELDS_TOOL_MESSAGES.noWidgets }
  let fields = document.records.form?.fields
  let resolve = (id: string) => id
  if (!fields) {
    let n = 0
    const adoption = adoptFileForm(document, options.fileFields, () => `adopted-${++n}`)
    fields = adoption.form.fields
    resolve = (id) => adoption.ids.get(id) ?? id
  }
  const wanted = new Set(widgetIds.map(resolve))
  const picked: { record: PdfFormFieldRecord; widgets: PdfFormWidgetRecord[] }[] = []
  let found = 0
  for (const record of fields) {
    const widgets = record.widgets.filter((widget) => wanted.has(widget.id))
    found += widgets.length
    if (widgets.length) picked.push({ record, widgets })
  }
  if (found !== wanted.size) return { refusal: FORM_FIELDS_TOOL_MESSAGES.gone }
  const all = picked.flatMap((entry) => entry.widgets)
  if (new Set(all.map((widget) => widget.pageId)).size > 1)
    return { refusal: FORM_FIELDS_TOOL_MESSAGES.onePage }
  const minX = Math.min(...all.map((w) => w.box.minX))
  const minY = Math.min(...all.map((w) => w.box.minY))
  const maxX = Math.max(...all.map((w) => w.box.maxX))
  const maxY = Math.max(...all.map((w) => w.box.maxY))
  const offset = { dx: -(minX + maxX) / 2, dy: -(minY + maxY) / 2 }
  const names = new Set(picked.map((entry) => entry.record.name))
  const formFields = picked.map(({ record, widgets }, i) =>
    toolField(record, widgets, i, offset, names),
  )
  const tool: PdfChestTool = {
    id: options.id ?? newPdfId(),
    name:
      options.name ??
      (formFields.length === 1 ? formFields[0].name : `Form fields (${formFields.length})`),
    use: formFields.length === 1 && formFields[0].widgets.length === 1 ? 'draw' : 'place',
    markups: [],
    groups: [],
    measurementTypes: [],
    scale: null,
    formFields,
  }
  return tool
}

/**
 * The numbered name of a copy of `name` (FA22, FA37): `qty` → `qty_1`, or the next free number
 * when it already ends in `_n` (`qty_2` → `qty_3`), skipping names `taken` (or a parent or child
 * of one).
 */
export function numberedCopyFormFieldName(name: string, taken: Iterable<string>): string {
  const names = [...taken]
  const numbered = /^(.*)_(\d+)$/.exec(name)
  const stem = numbered ? numbered[1] : name
  let n = numbered ? Number(numbered[2]) + 1 : 1
  while (formFieldNameClash(`${stem}_${n}`, names)) n++
  return `${stem}_${n}`
}

/** Where a Place puts a tool: the page and the point (page mm) the group's center lands on. */
export interface FormFieldsToolTarget {
  pageId: string
  center: { x: number; y: number }
}

export interface FormFieldsToolOptions {
  context?: FormAuthoringContext
  /** The new boxes' ids (to select them) and fields' ids, once the step has run. */
  onPlaced?(placed: { widgetIds: string[]; fieldIds: string[] }): void
}

function checkPage(candidate: PdfDocument, pageId: string): void {
  if (!candidate.pages.some((page) => page.id === pageId)) refuse(FORM_FIELDS_TOOL_MESSAGES.page)
}

/** The tool's fields as new records on `pageId` shifted by `offset`, named `names`. */
function placedFields(
  fields: readonly PdfFormFieldRecord[],
  pageId: string,
  offset: { dx: number; dy: number },
  names: ReadonlyMap<string, string>,
  newId: () => string,
): PdfFormFieldRecord[] {
  return fields.map((field) => {
    const record: PdfFormFieldRecord = structuredClone(field)
    record.id = newId()
    record.name = names.get(field.name) ?? field.name
    if (record.calculate !== undefined)
      record.calculate = renamedFormula(record.calculate, (name) => names.get(name) ?? name)
    record.widgets = record.widgets.map((widget) => ({
      ...widget,
      id: newId(),
      pageId,
      box: shifted(widget.box, offset.dx, offset.dy),
    }))
    return record
  })
}

/**
 * Place of a form fields tool (FA37): every field of the tool on `target.pageId` around
 * `target.center`, with numbered names, as one step that adopts the form first (FA17).
 */
export function placeFormFieldsToolMutation(
  tool: PdfChestTool,
  target: FormFieldsToolTarget,
  options: FormFieldsToolOptions = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!isFormFieldsTool(tool)) refuse(FORM_FIELDS_TOOL_MESSAGES.notFormFields)
    checkPage(candidate, target.pageId)
    const context = options.context ?? {}
    const { form } = ownFormIn(candidate, context)
    const taken = form.fields.map((field) => field.name)
    const names = new Map<string, string>()
    for (const field of tool.formFields) {
      const name = numberedCopyFormFieldName(field.name, taken)
      taken.push(name)
      names.set(field.name, name)
    }
    const records = placedFields(
      tool.formFields,
      target.pageId,
      { dx: target.center.x, dy: target.center.y },
      names,
      context.newId ?? newPdfId,
    )
    for (const record of records) createFormFieldMutation(record, context)(candidate, base)
    options.onPlaced?.({
      widgetIds: records.flatMap((record) => record.widgets.map((widget) => widget.id)),
      fieldIds: records.map((record) => record.id),
    })
  }
}

/** What Draw starts the session's field tool with (FA37): the kind, style and field properties. */
export interface FormFieldsToolTemplate {
  kind: PdfFormFieldRecord['kind']
  style: PdfFormWidgetStyle
  onValue?: string
  /** The field as captured (tool page, tool-local ids): its properties for the new field. */
  field: PdfFormFieldRecord
}

/** The Draw template of a tool that can draw (one field with one box), else null. */
export function formFieldsToolTemplate(tool: PdfChestTool): FormFieldsToolTemplate | null {
  const field = tool.formFields?.length === 1 ? tool.formFields[0] : null
  if (!field || field.widgets.length !== 1) return null
  const [widget] = field.widgets
  const template: FormFieldsToolTemplate = {
    kind: field.kind,
    style: structuredClone(widget.style),
    field: structuredClone(field),
  }
  if (widget.onValue !== undefined) template.onValue = widget.onValue
  return template
}

/** Where Draw puts its one field: the page, the box the session's placing gave and a name. */
export interface FormFieldDrawTarget {
  pageId: string
  box: PdfFormBox
  /** The name (the label-text name or the badge's, FA24); absent: the tool's, numbered. */
  name?: string
  rotation?: PdfFormWidgetRecord['rotation']
}

/**
 * Draw with a form fields tool (FA37): one new field with the tool's kind, properties and style
 * in `target.box`, one step that adopts the form first. For the Edit form session (`FA-d`).
 */
export function drawFormFieldFromToolMutation(
  tool: PdfChestTool,
  target: FormFieldDrawTarget,
  options: FormFieldsToolOptions = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!isFormFieldsTool(tool)) refuse(FORM_FIELDS_TOOL_MESSAGES.notFormFields)
    const template = formFieldsToolTemplate(tool)
    if (!template) refuse(FORM_FIELDS_TOOL_MESSAGES.cannotDraw)
    checkPage(candidate, target.pageId)
    const context = options.context ?? {}
    const { form } = ownFormIn(candidate, context)
    const taken = form.fields.map((field) => field.name)
    const name = target.name?.trim() || numberedCopyFormFieldName(template.field.name, taken)
    const [record] = placedFields(
      [template.field],
      target.pageId,
      { dx: 0, dy: 0 },
      new Map([[template.field.name, name]]),
      context.newId ?? newPdfId,
    )
    record.widgets[0].box = { ...target.box }
    if (target.rotation !== undefined) record.widgets[0].rotation = target.rotation
    // One field alone reads no other field.
    delete record.calculate
    createFormFieldMutation(record, context)(candidate, base)
    options.onPlaced?.({ widgetIds: [record.widgets[0].id], fieldIds: [record.id] })
  }
}
