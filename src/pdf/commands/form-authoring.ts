/**
 * Form authoring commands (`FA-a`): create, change and delete fields and widgets of the document's
 * owned form (`records.form`, `model/owned-form.ts`), each one command of the PDF funnel (one undo
 * step).
 *
 * - **Adoption (FA17):** while the form is the file's, the first command adopts it in the same
 *   step (`adoptFileForm`, from the field cache's reading of the source, passed in as
 *   `context.fileFields`); undoing that step returns the document to the file's form. Ids that
 *   `documentForm` gave the file's fields and widgets are accepted and resolved to the new
 *   records.
 * - **Names** are trimmed and checked (unique, not the parent or child of another). Renaming moves
 *   the field's value in `records.formValues` and rewrites calculations that read it. Renaming to
 *   an existing field's name joins it only when asked (`join`; the UI confirms first, FA20).
 * - **Values** of fields that are gone are removed; a value that no longer suits a changed kind is
 *   removed too. `records.formValues` is never left empty (absent means none).
 * - **Locked widgets** refuse every change but their lock, as locked markups do.
 * - **Tab order (FA33):** after every command each page lists exactly its widgets: kept ones in
 *   their order, new ones at the end.
 */
import type { PdfFormFields } from '../../integrations/pdf'
import { formatFormula, type FormulaNode, formulaDependencies } from '../../formula/formula'
import type { HistoryMutation } from '../../shell/history/document-history'
import { adoptFileForm } from '../forms/adopt'
import { newPdfId, type PdfDocument } from '../model/document'
import type { PdfFormValue } from '../model/form'
import {
  FORM_FIELD_NAME_STEMS,
  formFieldNameClash,
  formFieldNameError,
  formValueFitsKind,
  numberedFormFieldName,
  normalizedTabOrder,
  parseFormCalculation,
  type PdfFormFieldKind,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfFormWidgetStyle,
  type PdfOwnedForm,
  uniqueFormFieldName,
} from '../model/owned-form'
import { refuse } from './markups'

export const FORM_FIELD_GONE_MESSAGE = 'This form field is no longer in the document.'
export const FORM_WIDGET_GONE_MESSAGE = 'This form field box is no longer in the document.'
export const FORM_WIDGET_LOCKED_MESSAGE = 'A locked form field cannot be changed. Unlock it first.'
export const FORM_PAGE_GONE_MESSAGE = 'This page is no longer in the document.'
export const FORM_NAME_TAKEN_MESSAGE = 'Another form field has this name.'
export const FORM_SPLIT_ALL_MESSAGE = 'Select some of the field’s boxes, not all of them, to split.'
export const FORM_GROUP_KIND_MESSAGE = 'Only checkboxes and radio buttons can be grouped.'
export const FORM_GROUP_VALUES_MESSAGE =
  'These radio buttons belong to groups that hold values. Grouping them clears those values.'
export const FORM_UNGROUP_KIND_MESSAGE = 'Only radio buttons can be ungrouped.'
export const FORM_TAB_ORDER_MESSAGE = 'The Tab order must list each field box of the page once.'
export const formFieldReadMessage = (name: string, reader: string): string =>
  `The field "${name}" is used in the calculation of "${reader}".`

/** What a form authoring command needs besides the document. */
export interface FormAuthoringContext {
  /** The source's fields from the field cache, for adoption (null: the source has none). */
  fileFields?: PdfFormFields | null
  /** Gives record ids (default `newPdfId`). */
  newId?: () => string
}

// ---------------------------------------------------------------------------------------------
// Adoption and helpers

/** The candidate's owned form, adopting the file's first (FA17); and the id resolver. */
function own(
  candidate: PdfDocument,
  context: FormAuthoringContext,
): { form: PdfOwnedForm; resolve: (id: string) => string } {
  const existing = candidate.records.form
  if (existing) return { form: existing, resolve: (id) => id }
  const adoption = adoptFileForm(candidate, context.fileFields, context.newId ?? newPdfId)
  candidate.records.form = adoption.form
  if (Object.keys(adoption.values).length)
    candidate.records.formValues = { ...candidate.records.formValues, ...adoption.values }
  return { form: adoption.form, resolve: (id) => adoption.ids.get(id) ?? id }
}

/**
 * The candidate's owned form, adopting the file's first, and the resolver of the ids
 * `documentForm` gave the file's fields and widgets: for commands made of several of the ones
 * below in one step (the Tool Chest's Place, form data import, the agent tools, `FA-l`), which
 * adopt once and then name records by their own ids.
 */
export const ownFormIn = own

/**
 * Adopts the file's form without another change (Detect's Accept and the session's first change
 * use the commands below, which adopt themselves). Nothing when the form is already owned.
 */
export function adoptFormMutation(
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    own(candidate, context)
  }
}

function fieldOf(form: PdfOwnedForm, id: string): PdfFormFieldRecord {
  return form.fields.find((field) => field.id === id) ?? refuse(FORM_FIELD_GONE_MESSAGE)
}

function widgetOf(
  form: PdfOwnedForm,
  id: string,
): { field: PdfFormFieldRecord; widget: PdfFormWidgetRecord } {
  for (const field of form.fields)
    for (const widget of field.widgets) if (widget.id === id) return { field, widget }
  refuse(FORM_WIDGET_GONE_MESSAGE)
}

function refuseLockedWidgets(widgets: readonly PdfFormWidgetRecord[]): void {
  if (widgets.some((widget) => widget.locked)) refuse(FORM_WIDGET_LOCKED_MESSAGE)
}

function checkedName(name: string, form: PdfOwnedForm, except?: string): string {
  const trimmed = name.trim()
  const error = formFieldNameError(trimmed)
  if (error) refuse(error)
  const clash = formFieldNameClash(
    trimmed,
    form.fields.filter((field) => field.id !== except).map((field) => field.name),
  )
  if (clash) refuse(clash)
  return trimmed
}

function checkPage(candidate: PdfDocument, pageId: string): void {
  if (!candidate.pages.some((page) => page.id === pageId)) refuse(FORM_PAGE_GONE_MESSAGE)
}

/** Sets or removes the value of `name`; `formValues` stays absent rather than empty. */
function setValue(candidate: PdfDocument, name: string, value: PdfFormValue | undefined): void {
  const values = { ...candidate.records.formValues }
  if (value === undefined) delete values[name]
  else values[name] = value
  if (Object.keys(values).length) candidate.records.formValues = values
  else delete candidate.records.formValues
}

const valueOf = (candidate: PdfDocument, name: string): PdfFormValue | undefined => {
  const values = candidate.records.formValues
  return values && Object.hasOwn(values, name) ? values[name] : undefined
}

/** The formula with the names `rename` maps changed; the text unchanged when none is. */
export function renamedFormula(formula: string, rename: (name: string) => string): string {
  const parsed = parseFormCalculation(formula)
  if (!parsed.ok) return formula
  let changed = false
  const map = (node: FormulaNode): FormulaNode => {
    switch (node.type) {
      case 'name': {
        const name = rename(node.name)
        if (name === node.name) return node
        changed = true
        return { type: 'name', name }
      }
      case 'unary':
        return { ...node, operand: map(node.operand) }
      case 'binary':
        return { ...node, left: map(node.left), right: map(node.right) }
      case 'call':
        return { ...node, args: node.args.map(map) }
      default:
        return node
    }
  }
  const ast = map(parsed.ast)
  return changed ? formatFormula(ast) : formula
}

/** The field names a calculation reads; none when it does not parse. */
function calculationReads(formula: string): string[] {
  const parsed = parseFormCalculation(formula)
  return parsed.ok ? formulaDependencies(parsed.ast) : []
}

/** Calculations reading `from` read `to` instead. */
function renameInCalculations(form: PdfOwnedForm, from: string, to: string): void {
  for (const field of form.fields)
    if (field.calculate !== undefined)
      field.calculate = renamedFormula(field.calculate, (name) => (name === from ? to : name))
}

/** Refuses removing the fields `names` while another field's calculation reads one of them. */
function refuseReadFields(form: PdfOwnedForm, names: ReadonlySet<string>): void {
  for (const field of form.fields) {
    if (field.calculate === undefined || names.has(field.name)) continue
    for (const name of calculationReads(field.calculate))
      if (names.has(name)) refuse(formFieldReadMessage(name, field.name))
  }
}

/** Removes fields left without widgets, and their values. */
function dropEmptyFields(candidate: PdfDocument, form: PdfOwnedForm): void {
  const empty = form.fields.filter((field) => !field.widgets.length)
  if (!empty.length) return
  refuseReadFields(form, new Set(empty.map((field) => field.name)))
  form.fields = form.fields.filter((field) => field.widgets.length)
  for (const field of empty) setValue(candidate, field.name, undefined)
}

/** Gives every radio button of `field` a value no other button of it has (`Choice1` …). */
function uniqueOnValues(field: PdfFormFieldRecord): void {
  const taken = new Set<string>()
  let choice = 0
  for (const widget of field.widgets) {
    let value = widget.onValue && widget.onValue !== 'Off' ? widget.onValue : ''
    if (!value)
      do value = `Choice${++choice}`
      while (taken.has(value))
    const base = value
    for (let n = 2; taken.has(value); n++) value = `${base}_${n}`
    taken.add(value)
    if (widget.onValue !== value) widget.onValue = value
  }
}

/** The widgets' on values made right for `kind` (FA20: a box joining another kind's field). */
function fitOnValues(field: PdfFormFieldRecord): void {
  if (field.kind === 'radio') uniqueOnValues(field)
  else if (field.kind === 'checkbox') {
    for (const widget of field.widgets) if (!widget.onValue) widget.onValue = 'Yes'
  } else for (const widget of field.widgets) delete widget.onValue
}

/** Keeps the field's saved value only if it still suits the field. */
function keepFittingValue(candidate: PdfDocument, field: PdfFormFieldRecord): void {
  const value = valueOf(candidate, field.name)
  if (value === undefined) return
  const fits =
    formValueFitsKind(field.kind, value) &&
    (field.kind !== 'radio' ||
      field.widgets.some((widget) => widget.onValue === (value as { radio: string }).radio))
  if (!fits) setValue(candidate, field.name, undefined)
}

/**
 * The command's last step: the Tab order in line with the widgets (FA33), and every value and
 * radio default that no longer suits its field (a chosen button deleted, a kind changed) removed.
 */
function finish(candidate: PdfDocument, form: PdfOwnedForm): void {
  for (const field of form.fields) {
    const fallback = field.defaultValue
    if (
      field.kind === 'radio' &&
      fallback &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback) &&
      !field.widgets.some((widget) => widget.onValue === fallback.radio)
    )
      delete field.defaultValue
    keepFittingValue(candidate, field)
  }
  form.tabOrder = normalizedTabOrder(form)
}

// ---------------------------------------------------------------------------------------------
// New fields

/** The parts of a new field the caller chooses; the rest comes from `newFormField`. */
export interface NewFormFieldInput {
  kind: PdfFormFieldKind
  pageId: string
  box: PdfFormWidgetRecord['box']
  /** Absent: `Text1`, `Check2` … (FA7); taken: numbered (`_2`). */
  name?: string
  style?: Partial<PdfFormWidgetStyle>
  /** Checkboxes and radio buttons. */
  onValue?: string
}

/** The style of a new widget (Helvetica, auto size, black text, a thin gray border). */
export const DEFAULT_FORM_WIDGET_STYLE: Readonly<PdfFormWidgetStyle> = Object.freeze({
  font: 'helvetica',
  fontSize: 'auto',
  textColor: '#000000',
  borderColor: '#808080',
  borderWidth: 1,
  borderStyle: 'solid',
})

/** A new field record with one widget, named against `taken` (no command; see `createFormField`). */
export function newFormField(
  input: NewFormFieldInput,
  taken: Iterable<string>,
  newId: () => string = newPdfId,
): PdfFormFieldRecord {
  const names = [...taken]
  const name = input.name?.trim()
    ? uniqueFormFieldName(input.name.trim(), names)
    : numberedFormFieldName(FORM_FIELD_NAME_STEMS[input.kind], names)
  const widget: PdfFormWidgetRecord = {
    id: newId(),
    pageId: input.pageId,
    box: { ...input.box },
    rotation: 0,
    style: { ...DEFAULT_FORM_WIDGET_STYLE, ...input.style },
  }
  if (input.kind === 'checkbox') widget.onValue = input.onValue?.trim() || 'Yes'
  if (input.kind === 'radio') widget.onValue = input.onValue?.trim() || 'Choice1'
  const field: PdfFormFieldRecord = { id: newId(), name, kind: input.kind, widgets: [widget] }
  if (input.kind === 'text') field.text = { align: 'left' }
  if (input.kind === 'dropdown' || input.kind === 'listbox') field.choice = { options: [] }
  if (input.kind === 'button') field.button = { label: name, action: { kind: 'print' } }
  return field
}

/**
 * Adds `field` (with its widgets) to the form, adopting the file's first (FA17). Its name must be
 * free (`newFormField` numbers it); joining a field is `addFormWidgetMutation`.
 */
export function createFormFieldMutation(
  field: PdfFormFieldRecord,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form } = own(candidate, context)
    const record = structuredClone(field)
    record.name = checkedName(record.name, form)
    for (const widget of record.widgets) checkPage(candidate, widget.pageId)
    form.fields.push(record)
    finish(candidate, form)
  }
}

/**
 * Adds `widget` to the field `fieldId` (a radio button placed into its group, FA32; a second box
 * of one value, F4). A radio button's value is numbered when another button has it.
 */
export function addFormWidgetMutation(
  fieldId: string,
  widget: PdfFormWidgetRecord,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const field = fieldOf(form, resolve(fieldId))
    checkPage(candidate, widget.pageId)
    field.widgets.push(structuredClone(widget))
    fitOnValues(field)
    finish(candidate, form)
  }
}

// ---------------------------------------------------------------------------------------------
// Changing fields and widgets

/** Field properties a patch may set; `undefined` removes an optional one. */
export type FormFieldPatch = Partial<
  Omit<PdfFormFieldRecord, 'id' | 'name' | 'widgets' | 'fileRef'>
>

const KIND_PARTS = ['text', 'choice', 'format', 'calculate', 'button', 'defaultValue'] as const

/** Defaults a field of `kind` needs that `field` lacks. */
function addKindDefaults(field: PdfFormFieldRecord): void {
  if (field.kind === 'text') field.text ??= { align: 'left' }
  if (field.kind === 'dropdown' || field.kind === 'listbox') field.choice ??= { options: [] }
  if (field.kind === 'button') field.button ??= { label: field.name, action: { kind: 'print' } }
  if (field.kind === 'signature' || field.kind === 'button') delete field.link
}

/**
 * Changes the properties of the fields `fieldIds` by `patch`, one step (the Inspector, a
 * multi-selection's shared values). A kind change (text ↔ date ↔ number are formats; checkbox ↔
 * radio, FA20) drops the parts the new kind cannot have unless the patch gives them, adds what it
 * needs, fits the boxes' on values and removes a value that no longer suits.
 */
export function updateFormFieldsMutation(
  fieldIds: readonly string[],
  patch: FormFieldPatch,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    for (const id of fieldIds) {
      const field = fieldOf(form, resolve(id))
      const record = field as unknown as Record<string, unknown>
      const kindChanged = patch.kind !== undefined && patch.kind !== field.kind
      if (kindChanged)
        for (const key of KIND_PARTS) if (!Object.hasOwn(patch, key)) delete record[key]
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete record[key]
        else record[key] = structuredClone(value)
      }
      if (kindChanged) {
        addKindDefaults(field)
        fitOnValues(field)
      }
    }
    finish(candidate, form)
  }
}

/** Widget properties a patch may set; `style` merges into the widget's. */
export interface FormWidgetPatch {
  pageId?: string
  box?: PdfFormWidgetRecord['box']
  rotation?: PdfFormWidgetRecord['rotation']
  style?: Partial<PdfFormWidgetStyle>
  onValue?: string
  locked?: boolean
}

/**
 * Changes widgets, one step for all (a move of several boxes, a style for a selection). A locked
 * widget takes only an unlock. Changing a radio button's value moves the group's choice and
 * default with it.
 */
export function updateFormWidgetsMutation(
  updates: readonly { id: string; patch: FormWidgetPatch }[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    for (const { id, patch } of updates) {
      const { field, widget } = widgetOf(form, resolve(id))
      const { locked, ...rest } = patch
      if (widget.locked && Object.keys(rest).length) refuse(FORM_WIDGET_LOCKED_MESSAGE)
      if (locked !== undefined) {
        if (locked) widget.locked = true
        else delete widget.locked
      }
      if (rest.pageId !== undefined) {
        checkPage(candidate, rest.pageId)
        widget.pageId = rest.pageId
      }
      if (rest.box) widget.box = { ...rest.box }
      if (rest.rotation !== undefined) widget.rotation = rest.rotation
      if (rest.style) {
        const style: Record<string, unknown> = { ...widget.style }
        for (const [key, value] of Object.entries(rest.style))
          if (value === undefined) delete style[key]
          else style[key] = value
        widget.style = style as unknown as PdfFormWidgetStyle
      }
      if (rest.onValue !== undefined && rest.onValue !== widget.onValue) {
        const before = widget.onValue
        widget.onValue = rest.onValue.trim()
        if (field.kind === 'radio' && before !== undefined) {
          const value = valueOf(candidate, field.name)
          if (value && typeof value === 'object' && !Array.isArray(value) && value.radio === before)
            setValue(candidate, field.name, { radio: widget.onValue })
          const fallback = field.defaultValue
          if (fallback && typeof fallback === 'object' && !Array.isArray(fallback))
            if (fallback.radio === before) field.defaultValue = { radio: widget.onValue }
        }
      }
    }
    finish(candidate, form)
  }
}

// ---------------------------------------------------------------------------------------------
// Deleting

/**
 * Deletes widgets; a field left without one is deleted with its value. Refused for a locked
 * widget, or when another field's calculation reads a field that would go.
 */
export function deleteFormWidgetsMutation(
  widgetIds: readonly string[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const ids = new Set(widgetIds.map(resolve))
    const found = [...ids].map((id) => widgetOf(form, id).widget)
    refuseLockedWidgets(found)
    for (const field of form.fields) field.widgets = field.widgets.filter((w) => !ids.has(w.id))
    dropEmptyFields(candidate, form)
    finish(candidate, form)
  }
}

/** Deletes whole fields (every widget) with their values; refused as `deleteFormWidgets`. */
export function deleteFormFieldsMutation(
  fieldIds: readonly string[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const fields = fieldIds.map((id) => fieldOf(form, resolve(id)))
    refuseLockedWidgets(fields.flatMap((field) => field.widgets))
    for (const field of fields) field.widgets = []
    dropEmptyFields(candidate, form)
    finish(candidate, form)
  }
}

/**
 * The widgets on the deleted pages `pageIds` removed with their fields when left empty (Delete
 * pages takes the boxes on its pages as it takes markups). Not a command of its own: called by
 * `deletePagesMutation` on its candidate. Calculations that read a removed field lose it.
 */
export function removeFormWidgetsOnPages(
  candidate: PdfDocument,
  pageIds: ReadonlySet<string>,
): void {
  const form = candidate.records.form
  if (!form) return
  for (const field of form.fields)
    field.widgets = field.widgets.filter((widget) => !pageIds.has(widget.pageId))
  const gone = new Set(form.fields.filter((field) => !field.widgets.length).map((f) => f.name))
  if (!gone.size) return
  for (const field of form.fields)
    if (
      field.calculate !== undefined &&
      !gone.has(field.name) &&
      calculationReads(field.calculate).some((name) => gone.has(name))
    )
      delete field.calculate
  dropEmptyFields(candidate, form)
  finish(candidate, form)
}

// ---------------------------------------------------------------------------------------------
// Names: rename, join, split

/**
 * Renames a field (FA20). Its value moves to the new name in the same step and calculations that
 * read it follow. A name another field has refuses with `FORM_NAME_TAKEN_MESSAGE` unless `join`:
 * then the field's boxes join that field (its kind, properties and value win; the joining
 * field's value is dropped), as two widgets of one name share one value (F4).
 */
export function renameFormFieldMutation(
  fieldId: string,
  name: string,
  options: { join?: boolean } = {},
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const field = fieldOf(form, resolve(fieldId))
    const wanted = name.trim()
    if (wanted === field.name) return
    const target = form.fields.find((other) => other.name === wanted && other.id !== field.id)
    if (target) {
      if (!options.join) refuse(FORM_NAME_TAKEN_MESSAGE)
      target.widgets.push(...field.widgets)
      field.widgets = []
      fitOnValues(target)
      form.fields = form.fields.filter((other) => other.id !== field.id)
      setValue(candidate, field.name, undefined)
      renameInCalculations(form, field.name, target.name)
      finish(candidate, form)
      return
    }
    const next = checkedName(wanted, form, field.id)
    const value = valueOf(candidate, field.name)
    setValue(candidate, field.name, undefined)
    // A value saved under the new name for a field the file no longer has would suddenly apply.
    setValue(candidate, next, value)
    renameInCalculations(form, field.name, next)
    field.name = next
    finish(candidate, form)
  }
}

/**
 * Splits the boxes `widgetIds` of one field off into a new field of the same kind and properties
 * (FA20, by name), named `name` or numbered from the old name (`qty_2`). The new field starts with
 * the old field's value, so nothing on the page changes.
 */
export function splitFormWidgetsMutation(
  widgetIds: readonly string[],
  name?: string,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const ids = new Set(widgetIds.map(resolve))
    const owners = new Set([...ids].map((id) => widgetOf(form, id).field))
    if (owners.size !== 1) refuse(FORM_WIDGET_GONE_MESSAGE)
    const [field] = owners
    if (field.widgets.every((widget) => ids.has(widget.id))) refuse(FORM_SPLIT_ALL_MESSAGE)
    const taken = form.fields.map((other) => other.name)
    const newName = name?.trim() ? checkedName(name, form) : uniqueFormFieldName(field.name, taken)
    const { fileRef: _fileRef, ...rest } = field
    const split: PdfFormFieldRecord = {
      ...structuredClone(rest),
      id: (context.newId ?? newPdfId)(),
      name: newName,
      widgets: field.widgets.filter((widget) => ids.has(widget.id)),
    }
    field.widgets = field.widgets.filter((widget) => !ids.has(widget.id))
    form.fields.splice(form.fields.indexOf(field) + 1, 0, split)
    const value = valueOf(candidate, field.name)
    if (value !== undefined) setValue(candidate, newName, structuredClone(value))
    finish(candidate, form)
  }
}

// ---------------------------------------------------------------------------------------------
// Radio groups (FA32)

/**
 * Puts the checkboxes and radio buttons `widgetIds` into one new radio group, named `name` or
 * `Group1`, `Group2` … Fields left empty go. Refused with `FORM_GROUP_VALUES_MESSAGE` when the
 * buttons come from more than one group and any of those holds a value, unless `force` (the UI
 * confirms). Selecting exactly one whole radio group changes nothing.
 */
export function groupFormRadiosMutation(
  widgetIds: readonly string[],
  options: { name?: string; force?: boolean } = {},
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const ids = [...new Set(widgetIds.map(resolve))]
    const found = ids.map((id) => widgetOf(form, id))
    if (!found.length) refuse(FORM_WIDGET_GONE_MESSAGE)
    if (found.some(({ field }) => field.kind !== 'checkbox' && field.kind !== 'radio'))
      refuse(FORM_GROUP_KIND_MESSAGE)
    const sources = [...new Set(found.map(({ field }) => field))]
    if (
      sources.length === 1 &&
      sources[0].kind === 'radio' &&
      sources[0].widgets.length === found.length
    )
      return
    if (
      !options.force &&
      sources.length > 1 &&
      sources.some((field) => valueOf(candidate, field.name) !== undefined)
    )
      refuse(FORM_GROUP_VALUES_MESSAGE)
    const wanted = new Set(ids)
    const first = sources[0]
    const at = form.fields.indexOf(first)
    for (const field of sources) {
      field.widgets = field.widgets.filter((widget) => !wanted.has(widget.id))
      if (sources.length > 1 || field.kind !== 'radio') setValue(candidate, field.name, undefined)
    }
    const taken = form.fields.filter((f) => f.widgets.length).map((f) => f.name)
    const groupName = options.name?.trim()
      ? checkedName(options.name, { ...form, fields: form.fields.filter((f) => f.widgets.length) })
      : numberedFormFieldName(FORM_FIELD_NAME_STEMS.radio, taken)
    const group: PdfFormFieldRecord = {
      id: (context.newId ?? newPdfId)(),
      name: groupName,
      kind: 'radio',
      widgets: found.map(({ widget }) => widget),
    }
    if (first.kind === 'radio') {
      if (first.tooltip !== undefined) group.tooltip = first.tooltip
      if (first.required) group.required = true
      if (first.readOnly) group.readOnly = true
    }
    uniqueOnValues(group)
    form.fields.splice(at, 0, group)
    dropEmptyFields(candidate, form)
    finish(candidate, form)
  }
}

/**
 * Gives each radio button `widgetIds` its own group, named from its group (`kind_2`); when every
 * button of a group is chosen, the first stays in it. A button that was the chosen one keeps its
 * choice in its new group.
 */
export function ungroupFormRadiosMutation(
  widgetIds: readonly string[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const found = [...new Set(widgetIds.map(resolve))].map((id) => widgetOf(form, id))
    if (!found.length) refuse(FORM_WIDGET_GONE_MESSAGE)
    if (found.some(({ field }) => field.kind !== 'radio')) refuse(FORM_UNGROUP_KIND_MESSAGE)
    const newId = context.newId ?? newPdfId
    let changed = false
    for (const source of new Set(found.map(({ field }) => field))) {
      const leaving = found.filter(({ field }) => field === source).map(({ widget }) => widget)
      const moved = leaving.length === source.widgets.length ? leaving.slice(1) : leaving
      if (!moved.length) continue
      changed = true
      const value = valueOf(candidate, source.name)
      const chosen =
        value && typeof value === 'object' && !Array.isArray(value) ? value.radio : undefined
      source.widgets = source.widgets.filter((widget) => !moved.includes(widget))
      let at = form.fields.indexOf(source)
      for (const widget of moved) {
        const name = uniqueFormFieldName(
          source.name,
          form.fields.map((f) => f.name),
        )
        const group: PdfFormFieldRecord = { id: newId(), name, kind: 'radio', widgets: [widget] }
        if (source.tooltip !== undefined) group.tooltip = source.tooltip
        if (source.required) group.required = true
        if (source.readOnly) group.readOnly = true
        form.fields.splice(++at, 0, group)
        if (chosen !== undefined && widget.onValue === chosen) {
          setValue(candidate, name, { radio: chosen })
          setValue(candidate, source.name, undefined)
        }
      }
    }
    if (changed) finish(candidate, form)
  }
}

// ---------------------------------------------------------------------------------------------
// Tab order (FA33)

/** Sets the Tab order of the page `pageId`: `widgetIds` must be each of its boxes once. */
export function setFormTabOrderMutation(
  pageId: string,
  widgetIds: readonly string[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return setFormTabOrdersMutation([{ pageId, widgetIds }], context)
}

/**
 * Sets the Tab order of several pages in one step (Sort by rows or columns over a selection on
 * more than one page, `FA-h`): each `widgetIds` must be each of its page's boxes once. Ids of a
 * file's form are resolved after the adoption, so every page may name them.
 */
export function setFormTabOrdersMutation(
  orders: readonly { pageId: string; widgetIds: readonly string[] }[],
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const { form, resolve } = own(candidate, context)
    const tabOrder = { ...form.tabOrder }
    for (const { pageId, widgetIds } of orders) {
      const ids = widgetIds.map(resolve)
      const onPage = new Set(
        form.fields.flatMap((field) =>
          field.widgets.filter((widget) => widget.pageId === pageId).map((widget) => widget.id),
        ),
      )
      if (
        ids.length !== onPage.size ||
        new Set(ids).size !== ids.length ||
        !ids.every((id) => onPage.has(id))
      )
        refuse(FORM_TAB_ORDER_MESSAGE)
      tabOrder[pageId] = ids
    }
    form.tabOrder = tabOrder
    finish(candidate, form)
  }
}
