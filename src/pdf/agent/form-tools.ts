/**
 * Form field tools of a PDF (`FA-l`) on the agent control v2 registry: `list_form_fields`,
 * `create_form_fields`, `update_form_fields`, `delete_form_fields`, `detect_form_fields`,
 * `set_form_values` and `reset_form`. Each edit is one undo step "Agent: …" with `dryRun`, through
 * the authoring commands (`../commands/form-authoring.ts`) and the value commands
 * (`../commands/form.ts`), so the agent's fields are validated and adopted (FA17) exactly as the
 * user's.
 *
 * - **Boxes** are PDF points from the lower-left corner of the unrotated page (`x`, `y`, `width`,
 *   `height`), as every PDF tool's frame.
 * - **A file's form** (not yet adopted) is read through `services().formFields()`; without it the
 *   tools that need the fields refuse rather than adopt a form they cannot read.
 * - **Injected:** Detect (`FA-i`) and the value check of formats and ranges (`FA-f`) are passed to
 *   `createPdfFormTools`; without a detector `detect_form_fields` refuses.
 * - **Values** are given as the model writes them: text, true or false for a checkbox, the chosen
 *   button's value for a radio group, a list for a list box; null resets a field. They are checked
 *   as File › Import › Form data checks them (`planFormDataImport`): read-only, linked and
 *   calculated fields and values a field cannot take are reported, not set.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, withInputAliases } from '../../agent/core/define'
import type { AgentResult } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { PdfFormFields } from '../../integrations/pdf'
import { resetFormFieldsMutation, resetFormMutation, setFormValuesMutation } from '../commands/form'
import {
  addFormWidgetMutation,
  createFormFieldMutation,
  DEFAULT_FORM_WIDGET_STYLE,
  deleteFormFieldsMutation,
  deleteFormWidgetsMutation,
  type FormAuthoringContext,
  type FormFieldPatch,
  type FormWidgetPatch,
  newFormField,
  ownFormIn,
  renameFormFieldMutation,
  updateFormFieldsMutation,
  updateFormWidgetsMutation,
} from '../commands/form-authoring'
import { refuse } from '../commands/markups'
import { type FormDataItem, type FormValueValidator, planFormDataImport } from '../forms/data-io'
import {
  documentFieldValue,
  documentForm,
  type PdfDocumentForm,
  type PdfDocumentFormField,
} from '../forms/document-form'
import type { PdfDocument } from '../model/document'
import type { PdfFormValue } from '../model/form'
import {
  PDF_FIELD_DOCUMENT_ITEMS,
  PDF_FIELD_NEGATIVE_STYLES,
  PDF_FIELD_NUMBER_SEPARATORS,
  PDF_FIELD_SPECIAL_FORMATS,
  PDF_FORM_BORDER_STYLES,
  PDF_FORM_CHECK_STYLES,
  PDF_FORM_FIELD_KINDS,
  PDF_FORM_FONTS,
  PDF_FORM_TEXT_ALIGNS,
  type PdfFieldFormat,
  type PdfFieldLink,
  type PdfFormBox,
  type PdfFormButton,
  type PdfFormFieldKind,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfFormWidgetStyle,
  type PdfOwnedForm,
} from '../model/owned-form'
import {
  definePdfEditTool,
  definePdfTool,
  mmToPt,
  type PdfEditPlan,
  type PdfEditTool,
  ptToMm,
} from './define'
import type { PdfAgentHost } from './host'
import { isFieldRefRefusal, pdfFieldChoiceName, pdfFieldOf } from './field-refs'
import {
  colorInput,
  definePdfAsyncEditTool,
  pageRef,
  pageRefs,
  resolvePage,
  resolvePages,
} from './tool-helpers'

/** The form tools need the file's form: a project's sheets have none, refused up front. */
const FORM_CAPABILITY = { needs: 'forms', what: 'Form fields' } as const

export const FORM_TOOL_MESSAGES = Object.freeze({
  unreadable:
    'The form fields of this PDF could not be read here. Open the PDF in the PDF app and try again.',
  noDetector: 'Detect form fields is not available in this build.',
  noField: (ref: string) => `There is no form field "${ref}". List them with list_form_fields.`,
  noWidget: (id: string) => `There is no form field box "${id}". List them with list_form_fields.`,
  nothing: 'Name the fields or boxes to change.',
})

// ---------------------------------------------------------------------------------------------
// Inputs

const enumOf = <T extends string>(values: readonly T[]) => z.enum(values as unknown as [T, ...T[]])

/** A box in PDF points, lower-left corner and size. */
const ptRect = z.strictObject({
  x: z.number().finite().describe('Lower-left corner, PDF points'),
  y: z.number().finite().describe('Lower-left corner, PDF points'),
  width: z.number().positive().describe('PDF points'),
  height: z.number().positive().describe('PDF points'),
})

const boxOf = (rect: z.output<typeof ptRect>): PdfFormBox => ({
  minX: ptToMm(rect.x),
  minY: ptToMm(rect.y),
  maxX: ptToMm(rect.x + rect.width),
  maxY: ptToMm(rect.y + rect.height),
})

const rectOf = (box: PdfFormBox) => ({
  x: mmToPt(box.minX),
  y: mmToPt(box.minY),
  width: mmToPt(box.maxX - box.minX),
  height: mmToPt(box.maxY - box.minY),
})

const range = z.strictObject({ min: z.number().optional(), max: z.number().optional() })
const separator = enumOf(PDF_FIELD_NUMBER_SEPARATORS).default('comma-dot')
const decimals = z.number().int().min(0).max(10).default(2)

const formatInput = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('number'),
      decimals,
      separator,
      negative: enumOf(PDF_FIELD_NEGATIVE_STYLES).default('minus'),
      currency: z
        .strictObject({ symbol: z.string().min(1), position: z.enum(['before', 'after']) })
        .optional(),
      range: range.optional(),
    }),
    z.strictObject({ kind: z.literal('percent'), decimals, separator, range: range.optional() }),
    z.strictObject({ kind: z.literal('date'), pattern: z.string().min(1).default('mm/dd/yyyy') }),
    z.strictObject({ kind: z.literal('time'), pattern: z.string().min(1).default('HH:MM') }),
    z.strictObject({ kind: z.literal('special'), special: enumOf(PDF_FIELD_SPECIAL_FORMATS) }),
  ])
  .describe('Acrobat’s standard formats (text fields only)')

const linkInput = z
  .discriminatedUnion('source', [
    z.strictObject({ source: z.literal('document'), item: enumOf(PDF_FIELD_DOCUMENT_ITEMS) }),
    z.strictObject({
      source: z.literal('takeoff'),
      measurementTypeId: z.string().min(1).describe('A condition (list_conditions)'),
      quantity: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      zoneId: z.string().min(1).optional(),
      // takeoff-fields.md F12: the parts inside zones giving a choice field this value;
      // `categorySetId` and `zoneSetId` are the old names of `fieldId`.
      zoneField: withInputAliases(
        z.strictObject({
          fieldId: z.string().min(1).describe('A choice field: id, name or id prefix'),
          value: z.string().describe('A choice of the field: its id or name'),
        }),
        { categorySetId: 'fieldId', zoneSetId: 'fieldId' },
      ).optional(),
    }),
    z.strictObject({ source: z.literal('summary-view'), viewId: z.string().min(1) }),
    z.strictObject({ source: z.literal('set') }),
  ])
  .describe('Value from: document data, a takeoff quantity, a Summary view or the project')

const buttonInput = z.strictObject({
  label: z.string(),
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('reset') }),
    z.strictObject({ kind: z.literal('print') }),
    z.strictObject({ kind: z.literal('uri'), uri: z.string().min(1) }),
    z.strictObject({ kind: z.literal('goto'), page: pageRef }),
  ]),
})

const valueInput = z.union([z.string(), z.boolean(), z.array(z.string())])

const optionInput = z.union([
  z.string(),
  z.strictObject({ value: z.string(), label: z.string().optional() }),
])

const styleInput = z
  .strictObject({
    font: enumOf(PDF_FORM_FONTS).optional(),
    fontSize: z.union([z.literal('auto'), z.number().min(1).max(144)]).optional(),
    textColor: colorInput.optional(),
    borderColor: z.union([colorInput, z.null()]).optional().describe('null: no border'),
    borderWidth: z.number().min(0).max(12).optional().describe('Points'),
    borderStyle: enumOf(PDF_FORM_BORDER_STYLES).optional(),
    fillColor: z.union([colorInput, z.null()]).optional().describe('null: transparent'),
    checkStyle: enumOf(PDF_FORM_CHECK_STYLES).optional(),
  })
  .describe('The box’s look')

/** Field properties shared by create and update; null removes an optional one. */
const fieldProperties = {
  tooltip: z.union([z.string(), z.null()]).optional(),
  required: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  noExport: z.boolean().optional().describe('Exclude from export'),
  multiline: z.boolean().optional(),
  maxLength: z.union([z.number().int().min(1), z.null()]).optional(),
  comb: z.boolean().optional(),
  password: z.boolean().optional(),
  align: enumOf(PDF_FORM_TEXT_ALIGNS).optional(),
  options: z
    .array(optionInput)
    .max(AGENT_LIMITS.maxRecordsPerEdit)
    .optional()
    .describe('Dropdown and list box choices: a value, or a value and its label'),
  editable: z.boolean().optional().describe('Dropdowns: also take typed text'),
  multiSelect: z.boolean().optional().describe('List boxes: several choices'),
  format: z.union([formatInput, z.null()]).optional(),
  calculate: z
    .union([z.string().min(1), z.null()])
    .optional()
    .describe('A formula of field names: qty * price, sum(a, b), round(x, 2), if(c, a, b)'),
  link: z.union([linkInput, z.null()]).optional(),
  button: buttonInput.optional(),
  defaultValue: z.union([valueInput, z.null()]).optional().describe('What Reset form gives'),
}

type FieldProperties = {
  [K in keyof typeof fieldProperties]?: z.output<(typeof fieldProperties)[K]>
}

// ---------------------------------------------------------------------------------------------
// Reading the document's form

/** The document's form and the file fields adoption needs, or why they cannot be read. */
async function formOf(
  host: PdfAgentHost,
): Promise<{ form: PdfDocumentForm; fileFields: PdfFormFields | null } | { refusal: string }> {
  const document = host.document()
  if (document.records.form) return { form: documentForm(document, null), fileFields: null }
  const load = host.services()?.formFields
  if (!load) return { refusal: FORM_TOOL_MESSAGES.unreadable }
  try {
    const index = await load()
    return { form: documentForm(document, index), fileFields: index?.form ?? null }
  } catch {
    return { refusal: FORM_TOOL_MESSAGES.unreadable }
  }
}

/** A value as the agent reads it: a radio's choice as its text. */
const agentValue = (value: PdfFormValue | null): string | boolean | string[] | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value.radio : value

/** A saved value of `kind` from the agent's (refused when it does not suit). */
function savedValue(kind: PdfFormFieldKind, value: z.output<typeof valueInput>): PdfFormValue {
  switch (kind) {
    case 'checkbox':
      if (typeof value === 'boolean') return value
      break
    case 'radio':
      if (typeof value === 'string') return { radio: value }
      break
    case 'listbox':
      return Array.isArray(value) ? value : typeof value === 'string' ? [value] : refuse(bad(kind))
    case 'text':
    case 'dropdown':
      if (typeof value === 'string') return value
      break
  }
  refuse(bad(kind))
}

const bad = (kind: PdfFormFieldKind) => `This value does not suit a ${kind} field.`

/** The page number of a page id (from 1), or 0. */
const pageNumber = (document: PdfDocument, pageId: string): number =>
  document.pages.findIndex((page) => page.id === pageId) + 1

/** One field as `list_form_fields` gives it. */
function fieldSummary(
  document: PdfDocument,
  form: PdfDocumentForm,
  field: PdfDocumentFormField,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: field.id,
    name: field.name,
    kind: field.kind,
    value: agentValue(documentFieldValue(field, document.records.formValues)),
    required: field.required,
    readOnly: field.readOnly,
  }
  if (field.defaultValue !== null) out.defaultValue = agentValue(field.defaultValue)
  if (field.tooltip !== undefined) out.tooltip = field.tooltip
  if (field.options) out.options = field.options
  for (const key of [
    'multiline',
    'maxLength',
    'comb',
    'password',
    'editable',
    'multiSelect',
  ] as const)
    if (field[key]) out[key] = field[key]
  if (field.format) out.format = field.format
  if (field.calculate !== undefined) out.calculate = field.calculate
  if (field.link) out.link = field.link
  if (field.record?.noExport) out.noExport = true
  if (field.record?.button) out.button = field.record.button
  out.widgets = field.widgets.map((widget) => {
    const tabIndex = form.pageWidgets(widget.pageId).findIndex((w) => w.widget.id === widget.id)
    const item: Record<string, unknown> = {
      id: widget.id,
      page: pageNumber(document, widget.pageId),
      pageId: widget.pageId,
      box: rectOf(widget.box),
      rotation: widget.rotation,
      tabIndex: tabIndex + 1,
    }
    if (widget.onValue !== undefined) item.onValue = widget.onValue
    if (widget.record) item.style = widget.record.style
    if (widget.locked) item.locked = true
    if (widget.hidden) item.hidden = true
    return item
  })
  return out
}

// ---------------------------------------------------------------------------------------------
// list_form_fields

const listFormFields = definePdfTool({
  name: 'list_form_fields',
  capability: FORM_CAPABILITY,
  title: 'List form fields',
  description:
    'The form fields of the PDF on screen with their values, properties (options, format, calculation, Value from link) and boxes (page, box in PDF points, rotation, Tab position, on value of a checkbox or radio button), and the Tab order per page. `owned` is false while the form is still the file’s (the first form edit adopts it). Filter by pageIds or names.',
  effect: 'read',
  input: z.strictObject({
    pageIds: pageRefs.optional().describe('Only fields with a box on these pages'),
    names: z.array(z.string()).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  }),
  async run(host, input) {
    const read = await formOf(host)
    if ('refusal' in read) return agentRefusal(read.refusal)
    const document = host.document()
    let pageIds: Set<string> | null = null
    if (input.pageIds) {
      const ids = resolvePages(document, input.pageIds)
      if (!Array.isArray(ids)) return agentRefusal(ids.refusal)
      pageIds = new Set(ids)
    }
    const names = input.names ? new Set(input.names) : null
    const fields = read.form.fields.filter(
      (field) =>
        (!names || names.has(field.name)) &&
        (!pageIds || field.widgets.some((widget) => pageIds.has(widget.pageId))),
    )
    const tabOrder: Record<string, string[]> = {}
    for (const page of document.pages) {
      if (pageIds && !pageIds.has(page.id)) continue
      const widgets = read.form.pageWidgets(page.id)
      if (widgets.length) tabOrder[page.id] = widgets.map((entry) => entry.widget.id)
    }
    return agentOk({
      owned: read.form.owned,
      fields: fields.map((field) => fieldSummary(document, read.form, field)),
      tabOrder,
    })
  },
})

// ---------------------------------------------------------------------------------------------
// Field properties as a patch

/**
 * The saved link of a field's Value from (`link`), null removing it: a takeoff link's zone field
 * and choice resolved against `document` (C1: by id, name or id prefix; a choice by id keeps its
 * name), refused when the field is not there, is no choice field, or the reference is ambiguous.
 */
function linkOf(
  document: PdfDocument,
  link: NonNullable<FieldProperties['link']> | null,
): PdfFieldLink | undefined {
  if (!link) return undefined
  if (link.source !== 'takeoff' || !link.zoneField) return link as PdfFieldLink
  const field = pdfFieldOf(document, link.zoneField.fieldId)
  if (isFieldRefRefusal(field)) refuse(field.refusal)
  if (field.kind !== 'choice')
    refuse(`${field.name} is a ${field.kind} field; zones link by a choice field.`)
  const value = pdfFieldChoiceName(field, link.zoneField.value)
  if (isFieldRefRefusal(value)) refuse(value.refusal)
  const { zoneField: _zoneField, ...rest } = link
  return { ...rest, zoneField: { fieldId: field.id, value } } as PdfFieldLink
}

/** The patch `props` makes to `record` (`kind` the field's kind after the change). */
function propertiesPatch(
  props: FieldProperties,
  record: PdfFormFieldRecord,
  kind: PdfFormFieldKind,
  document: PdfDocument,
): FormFieldPatch {
  const patch: FormFieldPatch = {}
  if (props.tooltip !== undefined) patch.tooltip = props.tooltip ?? undefined
  for (const flag of ['required', 'readOnly', 'noExport'] as const)
    if (props[flag] !== undefined) patch[flag] = props[flag] || undefined
  const textKeys = ['multiline', 'maxLength', 'comb', 'password', 'align'] as const
  if (textKeys.some((key) => props[key] !== undefined)) {
    const text: Record<string, unknown> = { ...(record.text ?? { align: 'left' }) }
    for (const key of textKeys) {
      const value = props[key]
      if (value === undefined) continue
      if (value === null || value === false) delete text[key]
      else text[key] = value
    }
    patch.text = text as unknown as PdfFormFieldRecord['text']
  }
  if (
    props.options !== undefined ||
    props.editable !== undefined ||
    props.multiSelect !== undefined
  ) {
    const choice: Record<string, unknown> = { ...(record.choice ?? { options: [] }) }
    if (props.options)
      choice.options = props.options.map((option) =>
        typeof option === 'string'
          ? { value: option, label: option }
          : { value: option.value, label: option.label ?? option.value },
      )
    for (const key of ['editable', 'multiSelect'] as const)
      if (props[key] !== undefined) {
        if (props[key]) choice[key] = true
        else delete choice[key]
      }
    patch.choice = choice as unknown as PdfFormFieldRecord['choice']
  }
  if (props.format !== undefined) patch.format = (props.format ?? undefined) as PdfFieldFormat
  if (props.calculate !== undefined) patch.calculate = props.calculate ?? undefined
  if (props.link !== undefined) patch.link = linkOf(document, props.link)
  if (props.button) {
    const action = props.button.action
    let resolved: PdfFormButton['action']
    if (action.kind === 'goto') {
      const pageId = resolvePage(document, action.page)
      if (typeof pageId !== 'string') refuse(pageId.refusal)
      resolved = { kind: 'goto', pageId }
    } else resolved = action
    patch.button = { ...(record.button ?? {}), label: props.button.label, action: resolved }
  }
  if (props.defaultValue !== undefined)
    patch.defaultValue =
      props.defaultValue === null ? undefined : savedValue(kind, props.defaultValue)
  return patch
}

/** `patch` applied to `record` (undefined removes), for a record not yet in the form. */
function applyPatch(record: PdfFormFieldRecord, patch: FormFieldPatch): void {
  const target = record as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch))
    if (value === undefined) delete target[key]
    else target[key] = structuredClone(value)
}

/** A style patch: null removes the color (no border, transparent). */
function stylePatch(style: z.output<typeof styleInput> | undefined): Partial<PdfFormWidgetStyle> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(style ?? {}))
    out[key] = value === null ? undefined : value
  return out as Partial<PdfFormWidgetStyle>
}

const ownedForm = (candidate: PdfDocument): PdfOwnedForm =>
  candidate.records.form ?? refuse(FORM_TOOL_MESSAGES.unreadable)

/** A field of the candidate's owned form by name, else by id (a file id resolved). */
function fieldIn(
  candidate: PdfDocument,
  ref: string,
  resolve: (id: string) => string,
): PdfFormFieldRecord {
  const form = ownedForm(candidate)
  return (
    form.fields.find((field) => field.name === ref) ??
    form.fields.find((field) => field.id === resolve(ref)) ??
    refuse(FORM_TOOL_MESSAGES.noField(ref))
  )
}

function widgetIn(candidate: PdfDocument, id: string, resolve: (id: string) => string): string {
  const wanted = resolve(id)
  for (const field of ownedForm(candidate).fields)
    if (field.widgets.some((widget) => widget.id === wanted)) return wanted
  refuse(FORM_TOOL_MESSAGES.noWidget(id))
}

// ---------------------------------------------------------------------------------------------
// create_form_fields (and Detect's Accept)

const kindInput = enumOf(PDF_FORM_FIELD_KINDS)

const newFieldInput = z.strictObject({
  kind: kindInput,
  name: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Absent: Text1, Check2 …; taken: numbered. Radio buttons with the same name (or an existing radio group’s) form one group.',
    ),
  page: pageRef,
  box: ptRect,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  onValue: z.string().min(1).optional().describe('A checkbox’s or radio button’s export value'),
  style: styleInput.optional(),
  ...fieldProperties,
})

type NewFieldInput = z.output<typeof newFieldInput>

/** The fields a create made, by the order asked: name and ids. */
interface Created {
  name: string
  fieldId: string
  widgetId: string
}

/**
 * The mutation creating `entries` (pages resolved), adopting the form first; radio buttons of one
 * name join one group. `created` is filled as it runs (cleared first: a dry run and the commit
 * each run it once).
 */
function createMutation(
  entries: readonly (NewFieldInput & { pageId: string })[],
  context: FormAuthoringContext,
  created: Created[],
) {
  return (candidate: PdfDocument, base: PdfDocument) => {
    created.length = 0
    ownFormIn(candidate, context)
    for (const entry of entries) {
      const form = ownedForm(candidate)
      const box = boxOf(entry.box)
      const style = stylePatch(entry.style)
      const group =
        entry.kind === 'radio' && entry.name
          ? form.fields.find((field) => field.name === entry.name?.trim() && field.kind === 'radio')
          : undefined
      if (group) {
        const widget: PdfFormWidgetRecord = {
          id: (context.newId ?? defaultId)(),
          pageId: entry.pageId,
          box,
          rotation: entry.rotation ?? 0,
          style: definedStyle({
            ...DEFAULT_FORM_WIDGET_STYLE,
            ...group.widgets[0]?.style,
            ...style,
          }),
          onValue: entry.onValue ?? '',
        }
        addFormWidgetMutation(group.id, widget, context)(candidate, base)
        const props = propertiesPatch(entry, group, 'radio', candidate)
        if (Object.keys(props).length)
          updateFormFieldsMutation([group.id], props, context)(candidate, base)
        created.push({ name: group.name, fieldId: group.id, widgetId: widget.id })
        continue
      }
      const record = newFormField(
        {
          kind: entry.kind,
          pageId: entry.pageId,
          box,
          name: entry.name,
          style: definedStyle({ ...DEFAULT_FORM_WIDGET_STYLE, ...style }),
          onValue: entry.onValue,
        },
        form.fields.map((field) => field.name),
        context.newId,
      )
      if (entry.rotation) record.widgets[0].rotation = entry.rotation
      applyPatch(record, propertiesPatch(entry, record, entry.kind, candidate))
      createFormFieldMutation(record, context)(candidate, base)
      created.push({ name: record.name, fieldId: record.id, widgetId: record.widgets[0].id })
    }
  }
}

let agentIds = 0
const defaultId = () => `agent-form-${Date.now().toString(36)}-${++agentIds}`

/** A style without keys set to undefined (a removed color). */
function definedStyle(style: Record<string, unknown>): PdfFormWidgetStyle {
  for (const key of Object.keys(style)) if (style[key] === undefined) delete style[key]
  return style as unknown as PdfFormWidgetStyle
}

/** The plan creating `entries`, with pages resolved; or the refusal. */
function createPlan(
  host: PdfAgentHost,
  entries: readonly NewFieldInput[],
  fileFields: PdfFormFields | null,
  label: string,
): PdfEditPlan | string {
  const document = host.document()
  const resolved: (NewFieldInput & { pageId: string })[] = []
  for (const entry of entries) {
    const pageId = resolvePage(document, entry.page)
    if (typeof pageId !== 'string') return pageId.refusal
    resolved.push({ ...entry, pageId })
  }
  const created: Created[] = []
  return {
    label,
    mutate: createMutation(resolved, { fileFields }, created),
    result: () => ({ createdFields: created.map((item) => ({ ...item })) }),
  }
}

const createFormFields = definePdfAsyncEditTool({
  name: 'create_form_fields',
  capability: FORM_CAPABILITY,
  title: 'Create form fields',
  description:
    'Creates form fields on the PDF on screen, as Edit form’s field tools do: text, checkbox, radio, dropdown, listbox, signature or button, each with its page and box in PDF points, an optional name (absent: Text1, Check2 …; a taken name is numbered), style and properties (options, format, calculation, Value from link, default). Radio buttons with one name form a group. The first form edit adopts the file’s fields. One undo step. Returns the names and ids made.',
  input: z.strictObject({
    fields: z.array(newFieldInput).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
  }),
  async prepare(host, input) {
    const read = await formOf(host)
    if ('refusal' in read) return read.refusal
    const count = input.fields.length
    return createPlan(
      host,
      input.fields,
      read.fileFields,
      count === 1 ? 'Create form field' : `Create ${count} form fields`,
    )
  },
})

// ---------------------------------------------------------------------------------------------
// update_form_fields

const fieldUpdateInput = z.strictObject({
  field: z.string().min(1).describe('The field’s name or id'),
  name: z.string().min(1).optional().describe('Rename; its value moves with it'),
  join: z
    .boolean()
    .optional()
    .describe('Renaming to another field’s name: join that field (its kind and value win)'),
  kind: kindInput.optional().describe('Change the kind (checkbox ↔ radio; text ↔ others)'),
  ...fieldProperties,
})

const widgetUpdateInput = z.strictObject({
  id: z.string().min(1).describe('A box id (list_form_fields)'),
  page: pageRef.optional(),
  box: ptRect.optional(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  style: styleInput.optional(),
  onValue: z.string().min(1).optional(),
  locked: z.boolean().optional(),
})

const updateFormFields = definePdfAsyncEditTool({
  name: 'update_form_fields',
  capability: FORM_CAPABILITY,
  title: 'Update form fields',
  description:
    'Changes form fields of the PDF on screen as the Inspector does: rename (the value moves; `join` to merge into a field of that name), kind, tooltip, required, read-only, exclude from export, text options, choices, format, calculation, Value from link, button, default (null removes an optional property); and boxes: page, box in PDF points, rotation (0, 90, 180, 270), style, on value, lock. One undo step.',
  input: z.strictObject({
    fields: z.array(fieldUpdateInput).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    widgets: z.array(widgetUpdateInput).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  }),
  async prepare(host, input) {
    if (!input.fields?.length && !input.widgets?.length) return FORM_TOOL_MESSAGES.nothing
    const read = await formOf(host)
    if ('refusal' in read) return read.refusal
    const context: FormAuthoringContext = { fileFields: read.fileFields }
    const changed = new Set<string>()
    return {
      label: 'Update form fields',
      mutate(candidate, base) {
        changed.clear()
        const { resolve } = ownFormIn(candidate, context)
        for (const update of input.fields ?? []) {
          const { field: ref, name, join, kind, ...props } = update
          const record = fieldIn(candidate, ref, resolve)
          const patch = propertiesPatch(props, record, kind ?? record.kind, candidate)
          if (kind) patch.kind = kind
          if (Object.keys(patch).length)
            updateFormFieldsMutation([record.id], patch, context)(candidate, base)
          if (name !== undefined)
            renameFormFieldMutation(record.id, name, { join }, context)(candidate, base)
          const after = ownedForm(candidate).fields.find((field) => field.id === record.id)
          changed.add(after?.name ?? (name ?? record.name).trim())
        }
        const updates: { id: string; patch: FormWidgetPatch }[] = []
        for (const update of input.widgets ?? []) {
          const id = widgetIn(candidate, update.id, resolve)
          const patch: FormWidgetPatch = {}
          if (update.page !== undefined) {
            const pageId = resolvePage(candidate, update.page)
            if (typeof pageId !== 'string') refuse(pageId.refusal)
            patch.pageId = pageId
          }
          if (update.box) patch.box = boxOf(update.box)
          if (update.rotation !== undefined) patch.rotation = update.rotation
          if (update.style) patch.style = stylePatch(update.style)
          if (update.onValue !== undefined) patch.onValue = update.onValue
          if (update.locked !== undefined) patch.locked = update.locked
          updates.push({ id, patch })
          const owner = ownedForm(candidate).fields.find((f) => f.widgets.some((w) => w.id === id))
          if (owner) changed.add(owner.name)
        }
        if (updates.length) updateFormWidgetsMutation(updates, context)(candidate, base)
      },
      result: (document) => {
        const form = documentForm(document, null)
        return {
          fields: [...changed].flatMap((name) => {
            const field = form.byName.get(name)
            return field ? [fieldSummary(document, form, field)] : []
          }),
        }
      },
    }
  },
})

// ---------------------------------------------------------------------------------------------
// delete_form_fields

const deleteFormFields = definePdfAsyncEditTool({
  name: 'delete_form_fields',
  capability: FORM_CAPABILITY,
  title: 'Delete form fields',
  description:
    'Deletes form fields (every box, by name or id) and single boxes (by id) of the PDF on screen, with their values; a field left without a box goes. Refused for a locked box or a field another field’s calculation reads. One undo step.',
  input: z.strictObject({
    fields: z.array(z.string().min(1)).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    widgets: z.array(z.string().min(1)).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
  }),
  async prepare(host, input) {
    if (!input.fields?.length && !input.widgets?.length) return FORM_TOOL_MESSAGES.nothing
    const read = await formOf(host)
    if ('refusal' in read) return read.refusal
    const context: FormAuthoringContext = { fileFields: read.fileFields }
    const deleted: string[] = []
    return {
      label: 'Delete form fields',
      mutate(candidate, base) {
        deleted.length = 0
        const { resolve } = ownFormIn(candidate, context)
        const before = new Set(ownedForm(candidate).fields.map((field) => field.name))
        const fieldIds = (input.fields ?? []).map((ref) => fieldIn(candidate, ref, resolve).id)
        const widgetIds = (input.widgets ?? []).map((id) => widgetIn(candidate, id, resolve))
        if (widgetIds.length) deleteFormWidgetsMutation(widgetIds, context)(candidate, base)
        const left = new Set(ownedForm(candidate).fields.map((field) => field.id))
        const fields = fieldIds.filter((id) => left.has(id))
        if (fields.length) deleteFormFieldsMutation(fields, context)(candidate, base)
        const after = new Set(ownedForm(candidate).fields.map((field) => field.name))
        for (const name of before) if (!after.has(name)) deleted.push(name)
      },
      result: () => ({ deletedFields: [...deleted] }),
    }
  },
})

// ---------------------------------------------------------------------------------------------
// detect_form_fields

/** A field Detect proposes (FA30): its kind, page and box (page mm), a name and a label. */
export interface PdfFormFieldProposal {
  kind: PdfFormFieldKind
  pageId: string
  box: PdfFormBox
  name?: string
  /** The label text the name came from (the tooltip of an accepted field). */
  label?: string
  /** A checkbox's or radio button's export value. */
  onValue?: string
  /** A text field of several lines. */
  multiline?: boolean
}

/** Detect (`FA-i`), injected: the proposals for `pageIds` of the open document. */
export type PdfFormFieldDetector = (request: {
  host: PdfAgentHost
  document: PdfDocument
  pageIds: readonly string[]
  form: PdfDocumentForm
}) => Promise<readonly PdfFormFieldProposal[]>

// ---------------------------------------------------------------------------------------------
// set_form_values and reset_form

/** The agent's values as form data items (a boolean as text the planning reads). */
function valueItems(values: Record<string, z.output<typeof valueInput> | null>): {
  items: FormDataItem[]
  resets: string[]
} {
  const items: FormDataItem[] = []
  const resets: string[] = []
  for (const [name, value] of Object.entries(values)) {
    if (value === null) resets.push(name)
    else items.push({ name, value: typeof value === 'boolean' ? String(value) : value })
  }
  return { items, resets }
}

const resetForm = definePdfEditTool({
  name: 'reset_form',
  capability: FORM_CAPABILITY,
  title: 'Reset form',
  description:
    'Reset form: removes the values filled in the PDF on screen, of every field or of the named ones, so they show the file’s value or the field’s default again. One undo step.',
  input: z.strictObject({
    fields: z
      .array(z.string().min(1))
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional()
      .describe('Field names; absent: every field'),
  }),
  plan(_host, input) {
    return {
      label: input.fields ? 'Reset form fields' : 'Reset form',
      mutate: input.fields ? resetFormFieldsMutation(input.fields) : resetFormMutation(),
      result: (document) => ({
        values: Object.keys(document.records.formValues ?? {}).length,
      }),
    }
  },
})

// ---------------------------------------------------------------------------------------------
// The tools

export interface PdfFormToolOptions {
  /** Detect (`FA-i`); absent: `detect_form_fields` refuses. */
  detect?: PdfFormFieldDetector
  /** The format and range check of text values (`FA-f`); absent: text is taken as given. */
  validateValue?: FormValueValidator
}

/**
 * The form tools with their injected parts: the read tool, the edit tools that read the file's
 * fields first (not in `apply_batch`), and `reset_form` (batchable).
 */
export function createPdfFormTools(options: PdfFormToolOptions = {}) {
  const detectFormFields = definePdfAsyncEditTool({
    name: 'detect_form_fields',
    capability: FORM_CAPABILITY,
    title: 'Detect form fields',
    description:
      'Detect: proposes form fields on a flat form (text fields on underscore runs and empty boxes with a label, checkboxes on small squares, radio buttons on small circles) on the given pages (absent: the page on screen). Returns the proposals (kind, page, box in PDF points, proposed name); with `accept: true` creates them as create_form_fields does, one undo step.',
    input: z.strictObject({
      pageIds: pageRefs.optional(),
      accept: z.boolean().optional().describe('true: create every proposal'),
    }),
    async prepare(host, input): Promise<PdfEditPlan | string | AgentResult> {
      if (!options.detect) return FORM_TOOL_MESSAGES.noDetector
      const read = await formOf(host)
      if ('refusal' in read) return read.refusal
      const document = host.document()
      let pageIds: string[]
      if (input.pageIds) {
        const ids = resolvePages(document, input.pageIds)
        if (!Array.isArray(ids)) return ids.refusal
        pageIds = ids
      } else pageIds = [host.activePageId() ?? document.pages[0]?.id].filter(Boolean) as string[]
      const proposals = await options.detect({ host, document, pageIds, form: read.form })
      const listed = proposals.map((proposal) => ({
        kind: proposal.kind,
        page: pageNumber(document, proposal.pageId),
        pageId: proposal.pageId,
        box: rectOf(proposal.box),
        ...(proposal.name ? { name: proposal.name } : {}),
        ...(proposal.label ? { label: proposal.label } : {}),
        ...(proposal.onValue ? { onValue: proposal.onValue } : {}),
        ...(proposal.multiline ? { multiline: true } : {}),
      }))
      if (!input.accept || !proposals.length) return agentOk({ proposals: listed })
      const entries: NewFieldInput[] = proposals.map((proposal) => ({
        kind: proposal.kind,
        page: proposal.pageId,
        box: rectOf(proposal.box),
        ...(proposal.name ? { name: proposal.name } : {}),
        ...(proposal.label ? { tooltip: proposal.label } : {}),
        ...(proposal.onValue ? { onValue: proposal.onValue } : {}),
        ...(proposal.multiline ? { multiline: true } : {}),
      }))
      const plan = createPlan(
        host,
        entries,
        read.fileFields,
        `Accept ${entries.length} detected fields`,
      )
      if (typeof plan === 'string') return plan
      return {
        ...plan,
        result: (doc, context) => ({ proposals: listed, ...asRecord(plan.result(doc, context)) }),
      }
    },
  })

  const setFormValues = definePdfAsyncEditTool({
    name: 'set_form_values',
    capability: FORM_CAPABILITY,
    title: 'Set form values',
    description:
      'Fills form fields of the PDF on screen by name, as typing in them does: text, true or false for a checkbox, the chosen button’s value for a radio group, a list for a list box, a choice’s value or label for a dropdown; null resets a field. Read-only, linked and calculated fields and values a field cannot take (format, range, not a choice) are reported in `refused`, names no field has in `unknown`. One undo step.',
    input: z.strictObject({
      values: z
        .record(z.string().min(1), z.union([valueInput, z.null()]))
        .describe('Field name → value'),
    }),
    async prepare(host, input) {
      const read = await formOf(host)
      if ('refusal' in read) return read.refusal
      const { items, resets } = valueItems(input.values)
      const plan = planFormDataImport(read.form, items, { validate: options.validateValue })
      const unknownResets = resets.filter((name) => !read.form.byName.has(name))
      const report = {
        set: plan.values.map((value) => value.name),
        reset: resets.filter((name) => read.form.byName.has(name)),
        unknown: [...plan.unknown, ...unknownResets],
        refused: plan.refused,
      }
      return {
        label: 'Set form values',
        mutate(candidate, base) {
          setFormValuesMutation(plan.values)(candidate, base)
          if (report.reset.length) resetFormFieldsMutation(report.reset)(candidate, base)
        },
        result: () => report,
      }
    },
  })

  return {
    read: [listFormFields],
    async: [createFormFields, updateFormFields, deleteFormFields, detectFormFields, setFormValues],
    batchable: [resetForm] as unknown as PdfEditTool[],
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** The form tools without Detect or a value check (tests); the registry (`tools.ts`) passes both. */
export const PDF_FORM_TOOLS = createPdfFormTools()
