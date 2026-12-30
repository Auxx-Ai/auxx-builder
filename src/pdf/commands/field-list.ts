/**
 * Commands on the project's field list and on defaults (stream H): add, edit, move and delete a
 * field, add a choice from a picker, set a condition's or a family's default and its zone opt-out,
 * and the family's side of Used by. Each is one undo step.
 *
 * A field's values are held by name for a choice (`PdfFieldValue`), so the list's edits reach every
 * holder in the same step, as renaming and deleting a category value did (TK15, TK16): objects
 * (`fields`), count item groups and edges (`fields` in the geometry), zones (`zoneFields`), the
 * defaults of conditions, families and the field itself, and what other choices bring (F7).
 *
 * - **Renaming a choice** renames every value held of it; renaming a field renames `[Name]` in every
 *   formula default that reads it.
 * - **Deleting a choice or a field** cascades, as deleting a category set did: every value held of it
 *   goes, and a zone left setting nothing goes with it (Undo brings it back). A field another
 *   field's formula reads is refused, naming the formula, so no formula is silently broken.
 * - **Kind, several values and Applies to** keep what still fits and drop the rest: a number held of
 *   a field made yes/no goes, a single value of a field made "several" becomes a list of one, and a
 *   field made edges-only keeps its edges' values and drops its objects'. Zones give values to
 *   objects, so making a field that zones set edges-only is refused, naming the zones, as a set's
 *   Applies to was (`fieldEdgesOnlyRefusal`). A field the drawing reads drops its zones' values
 *   (F8).
 * - **Read-only** (F23): turning it on clears every value held by hand, on items and edges, on zones,
 *   by view and in what choices bring, in the one step, the defaults kept (`setFieldReadOnlyMutation`,
 *   `readOnlyClearCount`); a project's copy of a book field cannot turn it off. A rename rewrites the
 *   formulas of zones and of what choices bring as well as defaults' (F24, F25).
 * - **A choice from a picker** (F16) gets no Used by of its own, so it reaches every family the field
 *   reaches and never vanishes from the list it was made in.
 *
 * Phase 0 contract: `addFieldMutation`, `editFieldMutation`, `deleteFieldMutation`,
 * `addFieldChoiceMutation` and `setFieldDefaultMutation` are the signatures the pickers (D, E, C)
 * call.
 */
import { renameFormulaReference, scanFormula } from '../../formula/formula'
import { measureNameRenames } from '../../project-records/hole-measures'
import { parseTotalRead } from '../../project-records/total-formula'
import {
  formulaReadsRowsTotal,
  withRowsReadsRenamed,
} from '../../project-records/rows-variable-edits'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  COUNTS_AS_FIELD_ID,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  isLevelsField,
} from '../../project-records/fixed-fields'
import { placeOfLevelName } from '../../persistence/project-levels-field'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import {
  countsAsFieldOf,
  ensureViewingFields,
  fixedFieldOf,
  offsetFieldOf,
  placementFieldOf,
  type PdfSizeRecords,
} from '../model/condition-inputs'
import { folderChain } from '../model/condition-family'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  fittedFieldRows,
  ROWS_TOTAL_MARK,
  rowsChoiceNamed,
  rowsTotalName,
  rowsVariableNamed,
  rowsVariableNameRefusal,
} from '../model/rows-field'
import {
  fieldOnObjects,
  fieldReadOnlyBookMessage,
  fieldReadOnlyMessage,
  holeFieldRefusal,
  isBuiltInFieldId,
  isFieldFormula,
  isFieldNames,
  isFieldRowsValue,
  isHoleField,
  isMeasureFieldId,
  DRAWN_AS_FIELD_NAME,
  MEASURE_FIELD_NAMES,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldDefault,
  type PdfFieldDefaults,
  type PdfFieldPlaceValue,
  type PdfFieldPlaceValues,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import type { PdfConditionFamily, PdfTakeoffFolder, PdfTakeoffSummarySetup } from '../model/takeoff'
import { fieldColumnIdOf } from '../list/columns'
import { fieldFormulaRefusal, rowsVariableFormulaRefusal } from '../takeoff/field-values'
import { fieldNameKey, projectFieldsOf } from '../takeoff/field-list'
import { markupWithNormalizedSegments } from '../model/linear-segments'
import { isMarkupColor } from '../model/markup-validation'
import { isZoneMarkup, zoneGives } from '../model/zone'
import { findOrRefuse, LOCKED_MARKUP_MESSAGE, refuse } from './markups'
import { mapZoneFieldValues } from './zones'
import { fieldZones, zoneFieldsLabel } from '../takeoff/zones'

// ── Messages ─────────────────────────────────────────────────────────────────────────────────

export const FIELD_NAME_BLANK_MESSAGE = 'A field needs a name.'
export const FIELD_GONE_MESSAGE = 'The field no longer exists.'
export const FIELD_BUILT_IN_MESSAGE = 'Repeat and the measures are built in and cannot be changed.'
export const CHOICE_NAME_BLANK_MESSAGE = 'A choice needs a name.'
export const CHOICE_COLOR_MESSAGE = 'A choice needs a #rrggbb color.'
export const USED_BY_GONE_MESSAGE = 'A family of Used by no longer exists.'
export const fieldNameTakenMessage = (name: string): string => `There is already a field "${name}".`
export const choiceNameTakenMessage = (name: string, field: string): string =>
  `${field} already has a choice "${name}".`
export const notChoiceFieldMessage = (field: string): string =>
  `${field} is not a choice field, so it has no choices.`
export const fieldReadByMessage = (field: string, readers: readonly string[]): string =>
  `${readers.join(', ')} ${readers.length === 1 ? 'reads' : 'read'} ${field} in a formula. Change ${readers.length === 1 ? 'that formula' : 'those formulas'} first.`
export const FIELD_DEFAULT_TARGET_GONE_MESSAGE = 'The condition or family no longer exists.'

// ── Reading the list ─────────────────────────────────────────────────────────────────────────

/** The project's list in `candidate`, made when absent (before stream B's upgrade). */
function fieldsList(candidate: PdfDocument): PdfField[] {
  candidate.records.fields ??= []
  return candidate.records.fields
}

/** Field `fieldId` in `candidate`, refusing a built-in or a field that is gone. */
function ownField(candidate: PdfDocument, fieldId: string): PdfField {
  if (isBuiltInFieldId(fieldId)) refuse(FIELD_BUILT_IN_MESSAGE)
  return findOrRefuse(candidate.records.fields ?? [], fieldId, FIELD_GONE_MESSAGE)
}

/** Refuses a blank name or one another field (measures and Repeat included) has. */
function checkFieldName(candidate: PdfDocument, name: string, exceptId?: string): string {
  const tidy = name.trim()
  if (!tidy) refuse(FIELD_NAME_BLANK_MESSAGE)
  const key = fieldNameKey(tidy)
  const builtIn = [REPEAT_FIELD.name, DRAWN_AS_FIELD_NAME, ...Object.values(MEASURE_FIELD_NAMES)]
  if (
    builtIn.some((other) => fieldNameKey(other) === key) ||
    (candidate.records.fields ?? []).some(
      (field) => field.id !== exceptId && fieldNameKey(field.name) === key,
    )
  )
    refuse(fieldNameTakenMessage(tidy))
  return tidy
}

/** Refuses blank, repeated names or repeated ids among `choices`; returns them trimmed. */
function checkChoices(field: Pick<PdfField, 'name'>, choices: readonly PdfFieldChoice[]) {
  const names = new Set<string>()
  const ids = new Set<string>()
  return choices.map((choice) => {
    const name = choice.name.trim()
    if (!name) refuse(CHOICE_NAME_BLANK_MESSAGE)
    if (names.has(fieldNameKey(name))) refuse(choiceNameTakenMessage(name, field.name))
    if (ids.has(choice.id)) refuse(`${field.name} has two choices with one id.`)
    names.add(fieldNameKey(name))
    ids.add(choice.id)
    const out: PdfFieldChoice = { ...choice, name }
    if (!out.usedBy?.length) delete out.usedBy
    else out.usedBy = [...new Set(out.usedBy)]
    if (out.brings && !Object.keys(out.brings).length) delete out.brings
    return out
  })
}

/** The choice of `field` named `name` (trimmed, case-insensitive). */
const choiceNamed = (field: Pick<PdfField, 'choices'>, name: string) =>
  field.choices?.find((choice) => fieldNameKey(choice.name) === fieldNameKey(name))

/**
 * `value` as `field` holds it, or undefined when it does not fit (a choice it lacks, a number on a
 * yes/no). A choice's name takes the choice's own spelling; a field of several values holds a list,
 * one of one value its first.
 */
export function fittedFieldValue(
  field: Pick<PdfField, 'kind' | 'choices' | 'several'> & Partial<Pick<PdfField, 'variables'>>,
  value: PdfFieldValue,
): PdfFieldValue | undefined {
  switch (field.kind) {
    case 'rows':
      return isFieldRowsValue(value) ? fittedFieldRows(field.variables ?? [], value) : undefined
    case 'number':
    case 'length':
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined
    case 'choice': {
      const names = (isFieldNames(value) ? value : typeof value === 'string' ? [value] : [])
        .map((name) => choiceNamed(field, name)?.name)
        .filter((name): name is string => !!name)
      const unique = [...new Set(names)]
      if (!unique.length) return undefined
      return field.several ? unique : unique[0]
    }
  }
}

// ── Every holder of a field's values ─────────────────────────────────────────────────────────

/**
 * Where a value is held: by hand on an object, a count's items, an edge, a hole, a zone, a default, a
 * choice.
 */
export type Holder = 'object' | 'item' | 'segment' | 'edge' | 'hole' | 'zone' | 'default' | 'brings'

/**
 * Rewrites every value held of field `fieldId` through `map` (undefined: the value goes), emptied
 * records removed. Zones go through stream C's `mapZoneFieldValues` (their subjects follow their
 * labels; a zone left setting nothing is deleted), once per zone.
 */
export function mapHeldValues(
  candidate: PdfDocument,
  fieldId: string,
  map: (value: PdfFieldPlaceValue, holder: Holder) => PdfFieldPlaceValue | undefined,
): void {
  const inRecord = (owner: Record<string, unknown>, key: string, holder: Holder) => {
    const values = owner[key] as PdfFieldPlaceValues | undefined
    if (!values || !(fieldId in values)) return false
    const next = map(values[fieldId], holder)
    if (next === undefined) delete values[fieldId]
    else values[fieldId] = next
    if (!Object.keys(values).length) {
      delete owner[key]
      return true
    }
    return false
  }
  // The geometry's holders: count item groups (`itemGroups`), edges (vertices) and a Linear's
  // segments (a vertex's `segment`).
  const walk = (node: unknown, holder: Holder) => {
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, holder)
      return
    }
    if (!node || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    if ('fields' in record) inRecord(record, 'fields', holder)
    // HF6: a hole's values, one entry per loop; the reconcile step drops an emptied list.
    if (Array.isArray(record.holeFields))
      record.holeFields = (record.holeFields as (PdfFieldValues | null)[]).map((entry) => {
        if (!entry) return entry
        const box: Record<string, unknown> = { fields: entry }
        inRecord(box, 'fields', 'hole')
        return (box.fields as PdfFieldValues | undefined) ?? null
      })
    for (const [key, child] of Object.entries(record))
      if (key !== 'fields' && key !== 'holeFields' && child && typeof child === 'object')
        walk(
          child,
          key === 'itemGroups'
            ? 'item'
            : key === 'segment'
              ? 'segment'
              : key === 'seamHole'
                ? 'hole'
                : holder,
        )
  }
  for (const markup of candidate.records.markups) {
    if (markup.kind === 'zone') continue
    const record = markup as unknown as Record<string, unknown>
    inRecord(record, 'fields', 'object')
    walk(record.geometry, 'edge')
  }
  // A value renamed or gone may leave segments empty, equal, or all one set.
  candidate.records.markups = candidate.records.markups.map(markupWithNormalizedSegments)
  mapZoneFieldValues(candidate, fieldId, (value) => map(value, 'zone'))
  const inDefaults = (owner: { fieldDefaults?: PdfFieldDefaults }) => {
    const held = owner.fieldDefaults?.[fieldId]
    if (!held || held.kind !== 'constant') return
    const next = map(held.value, 'default') as PdfFieldValue | undefined
    if (next === undefined) delete owner.fieldDefaults![fieldId]
    else owner.fieldDefaults![fieldId] = { kind: 'constant', value: next }
    if (!Object.keys(owner.fieldDefaults!).length) delete owner.fieldDefaults
  }
  for (const type of candidate.records.measurementTypes) inDefaults(type)
  for (const folder of candidate.records.takeoffFolders)
    if (folder.family) inDefaults(folder.family)
  for (const field of candidate.records.fields ?? []) {
    if (field.id === fieldId && field.default?.kind === 'constant') {
      const next = map(field.default.value, 'default') as PdfFieldValue | undefined
      if (next === undefined) delete field.default
      else field.default = { kind: 'constant', value: next }
    }
    for (const choice of field.choices ?? [])
      if (choice.brings) inRecord(choice as unknown as Record<string, unknown>, 'brings', 'brings')
  }
}

/** Removes field `fieldId` from every opt-out list (F9) and every tab's hidden columns (F20). */
function forgetFieldIds(candidate: PdfDocument, fieldId: string): void {
  const without = <T extends { fieldZoneOptOut?: string[] }>(owner: T) => {
    if (!owner.fieldZoneOptOut) return
    const rest = owner.fieldZoneOptOut.filter((id) => id !== fieldId)
    if (rest.length) owner.fieldZoneOptOut = rest
    else delete owner.fieldZoneOptOut
  }
  // VF28: and from every list of what starts on Varies.
  const notVarying = <T extends { fieldVaryingDefaults?: string[] }>(owner: T) => {
    if (!owner.fieldVaryingDefaults) return
    const rest = owner.fieldVaryingDefaults.filter((id) => id !== fieldId)
    if (rest.length) owner.fieldVaryingDefaults = rest
    else delete owner.fieldVaryingDefaults
  }
  for (const folder of candidate.records.takeoffFolders)
    if (folder.family) notVarying(folder.family)
  for (const type of candidate.records.measurementTypes) {
    without(type)
    notVarying(type)
    if (type.fieldDefaults?.[fieldId]) {
      delete type.fieldDefaults[fieldId]
      if (!Object.keys(type.fieldDefaults).length) delete type.fieldDefaults
    }
  }
  for (const folder of candidate.records.takeoffFolders) {
    if (folder.family) {
      without(folder.family)
      if (folder.family.fieldDefaults?.[fieldId]) {
        delete folder.family.fieldDefaults[fieldId]
        if (!Object.keys(folder.family.fieldDefaults).length) delete folder.family.fieldDefaults
      }
    }
    if (folder.hiddenFields) {
      const rest = folder.hiddenFields.filter((id) => id !== fieldId)
      if (rest.length) folder.hiddenFields = rest
      else delete folder.hiddenFields
    }
  }
}

// ── Formulas that read a field by name (F4) ──────────────────────────────────────────────────

/**
 * Every formula of the project with a name for a message: the defaults of a field, a condition and a
 * family, a zone's values and what a choice brings (F24).
 */
function formulaDefaults(candidate: PdfDocument): {
  owner: string
  fieldId: string
  /** A formula of a Rows field's variable: it reads that field's variables first (OP22). */
  rows?: PdfField
  slot: { fieldDefault: PdfFieldDefault; set: (next: PdfFieldDefault) => void }
}[] {
  const out: ReturnType<typeof formulaDefaults> = []
  const fieldName = (id: string) =>
    candidate.records.fields?.find((field) => field.id === id)?.name ?? id
  for (const field of candidate.records.fields ?? [])
    if (field.default?.kind === 'formula')
      out.push({
        owner: field.name,
        fieldId: field.id,
        slot: { fieldDefault: field.default, set: (next) => (field.default = next) },
      })
  const fromDefaults = (defaults: PdfFieldDefaults | undefined, where: string) => {
    for (const [id, value] of Object.entries(defaults ?? {}))
      if (value.kind === 'formula')
        out.push({
          owner: `${fieldName(id)} (${where})`,
          fieldId: id,
          slot: { fieldDefault: value, set: (next) => (defaults![id] = next) },
        })
  }
  for (const type of candidate.records.measurementTypes) fromDefaults(type.fieldDefaults, type.name)
  for (const folder of candidate.records.takeoffFolders)
    fromDefaults(folder.family?.fieldDefaults, folder.name)
  const fromPlace = (values: PdfFieldPlaceValues | undefined, where: string) => {
    for (const [id, value] of Object.entries(values ?? {}))
      if (isFieldFormula(value))
        out.push({
          owner: `${fieldName(id)} (${where})`,
          fieldId: id,
          slot: { fieldDefault: value, set: (next) => (values![id] = next as PdfFieldPlaceValue) },
        })
  }
  for (const markup of candidate.records.markups)
    if (isZoneMarkup(markup)) fromPlace(markup.zoneFields, zoneFieldsLabel(candidate, markup))
  for (const field of candidate.records.fields ?? [])
    for (const choice of field.choices ?? []) fromPlace(choice.brings, choice.name)
  // OP21: a Rows field's own, its variables' defaults and what their choices bring.
  for (const rows of candidate.records.fields ?? [])
    for (const variable of rows.variables ?? []) {
      const owner = rowsTotalName(rows, variable.name)
      if (variable.default?.kind === 'formula')
        out.push({
          owner,
          fieldId: rows.id,
          rows,
          slot: { fieldDefault: variable.default, set: (next) => (variable.default = next) },
        })
      for (const choice of variable.choices ?? [])
        for (const [id, value] of Object.entries(choice.brings ?? {}))
          if (isFieldFormula(value))
            out.push({
              owner,
              fieldId: rows.id,
              rows,
              slot: {
                fieldDefault: value,
                set: (next) => (choice.brings![id] = next as PdfFieldPlaceValue),
              },
            })
    }
  return out
}

/** `[Name]` in `text`, matched case-insensitively and with spaces trimmed. */
const namePattern = (name: string) =>
  new RegExp(`\\[\\s*${name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\]`, 'gi')

/** The formulas, but those of field `fieldId` itself, that read `name`. */
function formulasReading(candidate: PdfDocument, fieldId: string, name: string): string[] {
  return formulaDefaults(candidate)
    .filter(
      (entry) =>
        entry.fieldId !== fieldId &&
        entry.slot.fieldDefault.kind === 'formula' &&
        // OP22: a variable of the name hides it in its own field's formulas.
        !(entry.rows && rowsVariableNamed(entry.rows, name)) &&
        namePattern(name).test(entry.slot.fieldDefault.text),
    )
    .map((entry) => entry.owner)
}

/** Renames `[from]` to `[to]` in every formula of every level (a field renamed; F24, F25). */
function renameInFormulas(candidate: PdfDocument, from: string, to: string): void {
  for (const { slot, rows } of formulaDefaults(candidate)) {
    if (slot.fieldDefault.kind !== 'formula') continue
    // OP22: there `[from]` is the variable, and stays.
    if (rows && rowsVariableNamed(rows, from)) continue
    const text = renameFormulaReference(slot.fieldDefault.text, FIELD_FORMULA_SYNTAX, from, to)
    if (text !== slot.fieldDefault.text) slot.set({ kind: 'formula', text })
  }
}

/** The formulas that read `[Field · Variable]` of `variable`, for what Total off leaves (test case 18). */
export function formulasReadingRowsTotal(
  document: PdfDocument,
  field: Pick<PdfField, 'name'>,
  variable: Pick<PdfRowsVariable, 'name'>,
): string[] {
  return formulaDefaults(document).flatMap((entry) =>
    entry.slot.fieldDefault.kind === 'formula' &&
    formulaReadsRowsTotal(entry.slot.fieldDefault.text, field, variable)
      ? [entry.owner]
      : [],
  )
}

/** The formulas that read a total of Rows field `field` or `variable` of it, for a message. */
function formulasReadingRows(
  candidate: PdfDocument,
  field: PdfField,
  variable?: PdfRowsVariable,
): string[] {
  return formulaDefaults(candidate).flatMap((entry) => {
    if (entry.slot.fieldDefault.kind !== 'formula') return []
    const { text } = entry.slot.fieldDefault
    const reads = scanFormula(text, FIELD_FORMULA_SYNTAX).some((token) => {
      if (token.kind !== 'name' || !token.name) return false
      // A variable another of its field's formulas reads by its own name.
      if (variable && entry.rows?.id === field.id)
        return fieldNameKey(token.name) === fieldNameKey(variable.name)
      const read = parseTotalRead(token.name)
      if ('error' in read) return false
      const [head, ...rest] = read.measure.split(ROWS_TOTAL_MARK)
      if (!rest.length || fieldNameKey(head) !== fieldNameKey(field.name)) return false
      return (
        !variable ||
        fieldNameKey(rest.join(ROWS_TOTAL_MARK)) === fieldNameKey(variable.name) ||
        read.filters.some((filter) => fieldNameKey(filter.name) === fieldNameKey(variable.name))
      )
    })
    return reads ? [entry.owner] : []
  })
}

/** Every formula's reads of Rows field `before` following its edit to `after` (test case 19). */
function renameRowsReads(candidate: PdfDocument, before: PdfField, after: PdfField): void {
  // A variable's own name in its field's formulas (OP22): row values and brings hold ids and stay.
  const renamed = (before.variables ?? []).flatMap((was) => {
    const now = after.variables?.find((entry) => entry.id === was.id)
    return now && now.name !== was.name ? [{ from: was.name, to: now.name }] : []
  })
  for (const { slot, rows } of formulaDefaults(candidate)) {
    if (slot.fieldDefault.kind !== 'formula') continue
    let text = withRowsReadsRenamed(slot.fieldDefault.text, before, after)
    if (rows?.id === after.id)
      for (const { from, to } of renamed)
        text = renameFormulaReference(text, FIELD_FORMULA_SYNTAX, from, to)
    if (text !== slot.fieldDefault.text) slot.set({ kind: 'formula', text })
  }
}

/** Refuses what the variables of `after` newly hold, and a name, a choice or a formula that cannot be. */
function checkVariables(
  candidate: PdfDocument,
  before: PdfField | undefined,
  after: PdfField,
): void {
  const list = after.variables ?? []
  const ids = new Set<string>()
  list.forEach((variable, index) => {
    if (!variable.id || ids.has(variable.id) || variable.id === REPEAT_FIELD_ID)
      refuse(`${after.name} has two variables with one id.`)
    ids.add(variable.id)
    const refusal = rowsVariableNameRefusal(
      { name: after.name, variables: list.slice(0, index) },
      variable.name,
    )
    if (refusal) refuse(refusal)
    if (variable.kind === 'choice')
      variable.choices = checkChoices(variable, variable.choices ?? [])
  })
  const prior = new Map((before?.variables ?? []).map((variable) => [variable.id, variable]))
  for (const variable of list) {
    const was = prior.get(variable.id)
    if (variable.default) {
      const same = JSON.stringify(was?.default) === JSON.stringify(variable.default)
      if (variable.default.kind === 'constant') {
        const fitted = fittedFieldValue(variable, variable.default.value)
        if (fitted === undefined) refuse(`That is not a value of ${variable.name}.`)
        variable.default = { kind: 'constant', value: fitted }
      } else if (!same) {
        const text = variable.default.text.trim()
        if (!text) refuse(`The formula of ${variable.name} is blank.`)
        const problem = rowsVariableFormulaRefusal(candidate, after.id, variable.id, text)
        if (problem) refuse(problem)
        variable.default = { kind: 'formula', text }
      }
    }
    for (const choice of variable.choices ?? [])
      for (const [id, value] of Object.entries(choice.brings ?? {})) {
        const target = id === REPEAT_FIELD_ID ? REPEAT_FIELD : list.find((entry) => entry.id === id)
        if (!target) refuse(`${choice.name} brings a value of a variable that is gone.`)
        if (target.readOnly) refuse(fieldReadOnlyMessage(target.name))
        if (isFieldFormula(value)) {
          // OP46: Qty takes values only.
          if (id === REPEAT_FIELD_ID) refuse('Qty takes values only.')
          const problem = rowsVariableFormulaRefusal(candidate, after.id, id, value.text)
          if (problem) refuse(problem)
        }
      }
  }
}

// ── Defaults (F4) ────────────────────────────────────────────────────────────────────────────

/**
 * `value` checked as a default of `field`: a constant that fits it, or a formula the resolver takes
 * (`fieldFormulaRefusal`, a cycle naming its fields). `typeId` scopes a condition's formula; `held`
 * is what the place holds now, whose text the unit rule lets stand.
 */
function checkedDefault(
  candidate: PdfDocument,
  field: PdfField,
  value: PdfFieldDefault,
  typeId?: string,
  held?: PdfFieldDefault,
): PdfFieldDefault {
  if (value.kind === 'formula') {
    const text = value.text.trim()
    if (!text) refuse(`The formula of ${field.name} is blank.`)
    const refusal = fieldFormulaRefusal(candidate, field.id, text, typeId, {
      ...(held?.kind === 'formula' ? { saved: held.text } : {}),
    })
    if (refusal) refuse(refusal)
    return { kind: 'formula', text }
  }
  const fitted = fittedFieldValue(field, value.value)
  if (fitted === undefined) refuse(`That is not a value of ${field.name}.`)
  return { kind: 'constant', value: fitted }
}

/**
 * Refuses what the choices of `after` newly bring (one `before` did not): a read-only field (F23) and
 * a formula the field takes none of, that reads its own field or closes a cycle (F24, F25). Run with
 * `after` in the list.
 */
function checkBrings(candidate: PdfDocument, before: PdfField | undefined, after: PdfField): void {
  for (const choice of after.choices ?? []) {
    const prior = before?.choices?.find((entry) => entry.id === choice.id)?.brings
    for (const [id, value] of Object.entries(choice.brings ?? {})) {
      if (JSON.stringify(prior?.[id]) === JSON.stringify(value)) continue
      const target =
        id === REPEAT_FIELD_ID ? REPEAT_FIELD : candidate.records.fields?.find((f) => f.id === id)
      if (!target) continue
      if (target.readOnly) refuse(fieldReadOnlyMessage(target.name))
      // HF7: a hole's value comes from the hole and its defaults.
      if (isHoleField(target)) refuse(`${target.name} applies to holes, so no choice brings it.`)
      if (!isFieldFormula(value)) continue
      const refusal = fieldFormulaRefusal(candidate, id, value.text, undefined, {
        everywhere: true,
      })
      if (refusal) refuse(refusal)
    }
  }
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────

/** A variable as saved: settings that do not apply to its kind left out. */
function tidyVariable(variable: PdfRowsVariable): PdfRowsVariable {
  const out: PdfRowsVariable = { ...variable, name: variable.name.trim() }
  if (out.kind !== 'number') {
    delete out.quantity
    delete out.unit
  }
  if (out.kind !== 'choice') delete out.choices
  if (out.kind !== 'number' && out.kind !== 'length') delete out.total
  if (!out.readOnly) delete out.readOnly
  if (!out.showInRow) delete out.showInRow
  if (!out.total) delete out.total
  if (out.unit !== undefined && !out.unit.trim()) delete out.unit
  return out
}

/** A field as saved: settings that do not apply to its kind left out, lists tidied. */
function tidyField(field: PdfField): PdfField {
  const out = { ...field }
  if (out.kind !== 'number') {
    delete out.quantity
    delete out.unit
  }
  if (out.kind !== 'rows') delete out.variables
  else {
    // OP14: on objects, whose whole table it is; no drawing reads it.
    delete out.appliesTo
    delete out.drawingReads
    delete out.required
    out.variables = (out.variables ?? []).map(tidyVariable)
  }
  if (out.kind !== 'choice') {
    delete out.choices
    delete out.several
    delete out.byView
    delete out.splitRows // F21: number fields never split rows.
  }
  if (!out.usedBy?.length) delete out.usedBy
  else out.usedBy = [...new Set(out.usedBy)]
  if (!out.appliesTo || out.appliesTo === 'objects') delete out.appliesTo
  if (out.kind !== 'length' || !out.canVary) delete out.canVary
  if (!out.drawingReads) delete out.drawingReads
  if (!out.readOnly) delete out.readOnly
  if (!out.splitRows) delete out.splitRows
  if (!out.required) delete out.required
  if (out.unit !== undefined && !out.unit.trim()) delete out.unit
  return out
}

/**
 * Adds a field to the list (F16: from a picker, `usedBy` is the selection's families). `field.id`
 * absent: a new id. Refuses a blank or taken name (measures included). The field goes last.
 * `onAdded` hears its id.
 */
export function addFieldMutation(
  field: Omit<PdfField, 'id' | 'order'> & { id?: string },
  options?: { onAdded?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const list = fieldsList(candidate)
    const id = field.id ?? newPdfId()
    if (isBuiltInFieldId(id) || list.some((entry) => entry.id === id))
      refuse('That field id is taken.')
    const name = checkFieldName(candidate, field.name)
    const order = list.reduce((max, entry) => Math.max(max, entry.order + 1), 0)
    const added = tidyField({ ...field, id, name, order } as PdfField)
    const holeRefusal = holeFieldRefusal(added)
    if (holeRefusal) refuse(holeRefusal)
    if (added.kind === 'choice') added.choices = checkChoices(added, added.choices ?? [])
    if (added.default) added.default = checkedDefault(candidate, added, added.default)
    list.push(added)
    checkBrings(candidate, undefined, added)
    if (added.kind === 'rows') checkVariables(candidate, undefined, added)
    options?.onAdded?.(id)
  }
}

/** Whether `patch` names `key`, an `undefined` value included (it clears the setting). */
const patchNames = (patch: object, key: keyof PdfField) => key in patch

/** `before` with `patch` applied (a key given as `undefined` clears it); nothing checked. */
function patchedField(before: PdfField, patch: Partial<Omit<PdfField, 'id'>>): PdfField {
  const next: PdfField = { ...before }
  for (const [key, value] of Object.entries(patch) as [keyof PdfField, unknown][]) {
    if (value === undefined) delete (next as unknown as Record<string, unknown>)[key]
    else (next as unknown as Record<string, unknown>)[key] = value
  }
  next.id = before.id
  return next
}

/**
 * What field `before` edited into `after` makes of a value held by `holder`: a renamed choice
 * renamed, what no longer fits undefined (it goes). Objects', items', segments' and zones' values go
 * from a field made edges-only, edges' from one no longer on edges, zones' and segments' from one the drawing reads (F8),
 * everything but defaults from one made read-only (F23). A formula stays as it is (F24); it answers
 * for what it gives when it runs.
 */
function editedValueMap(
  before: PdfField,
  after: PdfField,
): (value: PdfFieldPlaceValue, holder: Holder) => PdfFieldPlaceValue | undefined {
  // Choices renamed (same id, new name), before the values are fitted to the new field.
  const renamed = new Map<string, string>()
  for (const choice of before.choices ?? []) {
    const now = after.choices?.find((entry) => entry.id === choice.id)
    if (now && now.name !== choice.name) renamed.set(fieldNameKey(choice.name), now.name)
  }
  const rename = (name: string) => renamed.get(fieldNameKey(name)) ?? name
  const holes = isHoleField(after)
  const objects = fieldOnObjects(after)
  const edges = (after.appliesTo ?? 'objects') !== 'objects' && !holes
  return (value, holder) => {
    if (after.readOnly && holder !== 'default') return undefined
    // HF7: only a hole and a default hold a holes field's value.
    if (holder === 'hole' ? !holes : holes && holder === 'brings') return undefined
    // OP20: each value of a row by its variable's id; a choice renamed there follows.
    if (after.kind === 'rows')
      return isFieldRowsValue(value) && (holder === 'object' || holder === 'default')
        ? fittedFieldRows(after.variables ?? [], renamedRowChoices(before, after, value))
        : undefined
    if (
      (holder === 'object' || holder === 'item' || holder === 'segment' || holder === 'zone') &&
      !objects
    )
      return undefined
    if (holder === 'edge' && !edges) return undefined
    if ((holder === 'zone' || holder === 'segment') && after.drawingReads) return undefined
    if (isFieldFormula(value)) return value
    const named = isFieldNames(value)
      ? value.map(rename)
      : typeof value === 'string'
        ? rename(value)
        : value
    // A zone gives one value of a field (F12), a field of several values too.
    return holder === 'zone'
      ? fittedFieldValue({ kind: after.kind, choices: after.choices }, named)
      : fittedFieldValue(after, named)
  }
}

/** `rows` with each value of a variable's choice renamed in the edit (same ids, new name). */
function renamedRowChoices(
  before: PdfField,
  after: PdfField,
  rows: readonly PdfFieldRow[],
): PdfFieldRow[] {
  return rows.map((row) => {
    const values: PdfFieldValues = { ...row.values }
    for (const variable of before.variables ?? []) {
      const held = values[variable.id]
      if (typeof held !== 'string') continue
      const choice = rowsChoiceNamed(variable, held)
      const now = after.variables
        ?.find((entry) => entry.id === variable.id)
        ?.choices?.find((entry) => entry.id === choice?.id)
      if (now) values[variable.id] = now.name
    }
    return { id: row.id, values }
  })
}

/** Whether an edit leaves zone value `held` as it was (`next` undefined: the value goes). */
const zoneValueKept = (held: PdfFieldPlaceValue, next: PdfFieldPlaceValue | undefined): boolean =>
  next !== undefined && JSON.stringify(next) === JSON.stringify(held)

/**
 * Owner decision 5 (as the category cascades did, TK15, TK16): whether editing field `before` by
 * `patch` would change zone value `held` (rename it, or remove it). A store asks this of the locked
 * zones of sheets that are not loaded, as `editFieldMutation` refuses the loaded ones.
 */
export function fieldEditChangesZoneValue(
  before: PdfField,
  patch: Partial<Omit<PdfField, 'id'>>,
  held: PdfFieldPlaceValue,
): boolean {
  const after = tidyField(patchedField(before, patch))
  return !zoneValueKept(held, editedValueMap(before, after)(held, 'zone'))
}

const LEVELS_FIELD_MESSAGE =
  'Levels is the system field: it stays a choice of copies, and its levels are the project’s.'

/**
 * Edits field `fieldId` (name, kind, unit, choices, several values, Applies to, the drawing reads,
 * split rows, Used by, the default). A key given as `undefined` clears that setting. What the edit
 * leaves no longer fitting goes from every holder, in the same step (the file's header). A locked
 * zone whose value the edit would rename or remove refuses it (owner decision 5, as renaming and
 * deleting a category value did).
 */
export function editFieldMutation(
  fieldId: string,
  patch: Partial<Omit<PdfField, 'id'>>,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const list = fieldsList(candidate)
    const before = ownField(candidate, fieldId)
    const next = patchedField(before, patch)
    if (patchNames(patch, 'name')) next.name = checkFieldName(candidate, patch.name ?? '', fieldId)
    if (next.kind === 'choice') next.choices = checkChoices(next, next.choices ?? [])
    // A table's rows are what its variables make of them: a kind cannot leave them behind quietly.
    if (before.kind === 'rows' && next.kind !== 'rows') {
      const readers = formulasReadingRows(candidate, before)
      if (readers.length) refuse(fieldReadByMessage(before.name, readers))
    }
    // U1: a family newly named must exist (one a member PDF does not show may stay, as it was).
    if (patch.usedBy?.length) {
      const known = new Set(candidate.records.takeoffFolders.map((folder) => folder.id))
      if (patch.usedBy.some((id) => !known.has(id) && !before.usedBy?.includes(id)))
        refuse(USED_BY_GONE_MESSAGE)
    }
    const after = tidyField(next)
    // F23: changed in the book, not on the project's copy.
    if (before.readOnly && !after.readOnly && before.templateLink)
      refuse(fieldReadOnlyBookMessage(before.name))
    // F23: no value by view stays on a read-only field.
    if (after.readOnly) delete after.byView
    // PLV1: the system Levels field stays a copies choice that splits rows.
    if (isLevelsField(before)) {
      if (after.kind !== 'choice') refuse(LEVELS_FIELD_MESSAGE)
      after.several = 'copies'
      after.splitRows = true
    }
    // PLV18: a renamed choice renames what its views hold.
    if (after.byView) {
      const renames = new Map(
        (before.choices ?? []).flatMap((choice) => {
          const now = after.choices?.find((each) => each.id === choice.id)
          return now && now.name !== choice.name
            ? [[fieldNameKey(choice.name), now.name] as const]
            : []
        }),
      )
      if (renames.size)
        after.byView = {
          ...after.byView,
          views: after.byView.views.map((view) => {
            const named = (name: string) => renames.get(fieldNameKey(name)) ?? name
            return {
              ...view,
              name: named(view.name),
              ...(view.names ? { names: view.names.map(named) } : {}),
            }
          }),
        }
    }
    const map = editedValueMap(before, after)
    for (const markup of candidate.records.markups)
      if (
        isZoneMarkup(markup) &&
        markup.locked &&
        zoneGives(markup, fieldId) &&
        !zoneValueKept(markup.zoneFields[fieldId], map(markup.zoneFields[fieldId], 'zone'))
      )
        refuse(LOCKED_MARKUP_MESSAGE)
    const holeRefusal = holeFieldRefusal(after)
    if (holeRefusal) refuse(holeRefusal)
    if (
      (after.appliesTo === 'edges' && before.appliesTo !== 'edges') ||
      (isHoleField(after) && !isHoleField(before))
    ) {
      const refusal = fieldEdgesOnlyRefusal(candidate, after)
      if (refusal) refuse(refusal)
    }
    // A variable a formula reads stays until that formula changes (F4).
    if (before.kind === 'rows' && after.kind === 'rows')
      for (const variable of before.variables ?? []) {
        if (after.variables?.some((entry) => entry.id === variable.id)) continue
        const readers = formulasReadingRows(candidate, before, variable)
        if (readers.length)
          refuse(fieldReadByMessage(rowsTotalName(before, variable.name), readers))
      }
    const index = list.findIndex((field) => field.id === fieldId)
    list[index] = after
    // A default given is checked against the field as edited; one kept is fitted with the holders.
    if (after.default && patchNames(patch, 'default'))
      after.default = checkedDefault(candidate, after, after.default, undefined, before.default)
    mapHeldValues(candidate, fieldId, map)
    if (before.name !== after.name) renameInFormulas(candidate, before.name, after.name)
    // A read of a measure by value follows its field and its choice.
    for (const { from, to } of measureNameRenames(before, after))
      renameInFormulas(candidate, from, to)
    if (before.kind === 'rows' && after.kind === 'rows') {
      renameRowsReads(candidate, before, after)
      checkVariables(candidate, before, after)
    }
    if (patchNames(patch, 'choices')) checkBrings(candidate, before, after)
  }
}

/**
 * F23: turns Read-only on or off on field `fieldId` in one undo step. On clears what it no longer
 * takes (the file's header; `readOnlyClearCount` says how much first), refused while a locked zone
 * holds a value (owner decision 5). Off is refused on a project's copy of a book field. In a project
 * use the store's `editField(fieldId, { readOnly })`, which reaches the sheets not loaded.
 */
export function setFieldReadOnlyMutation(
  fieldId: string,
  on: boolean,
): HistoryMutation<PdfDocument> {
  return editFieldMutation(fieldId, { readOnly: on ? true : undefined })
}

/**
 * F23: how many values turning Read-only on would remove from `document`: by hand, on items and
 * edges, on zones, by view and in what choices bring. In a project, of the sheets loaded.
 */
export function readOnlyClearCount(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): number {
  // Identity writes on a copy: the one walk of every holder, never the document itself.
  const copy = { records: structuredClone(document.records) } as PdfDocument
  let count = 0
  mapHeldValues(copy, fieldId, (value, holder) => {
    if (holder !== 'default') count++
    return value
  })
  const field = document.records.fields?.find((entry) => entry.id === fieldId)
  return count + (field?.byView?.views.length ?? 0)
}

/**
 * The names (`fieldNameKey`) of the values held of field `fieldId` anywhere in `document`: by hand,
 * on items, edges and segments, by zones, as defaults and as what a choice brings. By view is not
 * counted: that is the field's own list. Nothing in `document` changes.
 */
export function fieldHeldValueNames(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): Set<string> {
  const copy = { records: structuredClone(document.records) } as PdfDocument
  const names = new Set<string>()
  mapHeldValues(copy, fieldId, (value) => {
    if (typeof value === 'string') names.add(fieldNameKey(value))
    else if (isFieldNames(value)) for (const name of value) names.add(fieldNameKey(name))
    return value
  })
  return names
}

/** How many zones a refusal names before "and N more". */
const ZONES_NAMED = 3

/**
 * Why field `field` cannot be made edges-only: zones set it, and a zone gives its values to objects
 * (as `ZONE_SET_APPLIES_TO_ZONES_MESSAGE` said of a set). Null when no zone does.
 */
export function fieldEdgesOnlyRefusal(
  document: Pick<PdfDocument, 'records'>,
  field: Pick<PdfField, 'id' | 'name'>,
): string | null {
  const zones = fieldZones(document, field.id)
  if (!zones.length) return null
  const names = zones.slice(0, ZONES_NAMED).map((zone) => `"${zoneFieldsLabel(document, zone)}"`)
  const more = zones.length - names.length
  const named = more ? `${names.join(', ')} and ${more} more` : names.join(' and ')
  return (
    `${field.name} is set by the zone${zones.length === 1 ? '' : 's'} ${named}, which give values ` +
    'to objects. Choose Objects and edges, or take it off those zones first.'
  )
}

/** Moves field `fieldId` to place `toIndex` of the list (the Fields dialog's moves, F20's columns). */
export function moveFieldMutation(fieldId: string, toIndex: number): HistoryMutation<PdfDocument> {
  return (candidate) => {
    ownField(candidate, fieldId)
    const ordered = projectFieldsOf(candidate)
    const from = ordered.findIndex((field) => field.id === fieldId)
    const [moved] = ordered.splice(from, 1)
    ordered.splice(Math.max(0, Math.min(ordered.length, Math.round(toIndex))), 0, moved)
    const orders = new Map(ordered.map((field, index) => [field.id, index]))
    for (const field of fieldsList(candidate)) field.order = orders.get(field.id) ?? field.order
  }
}

/**
 * Deletes field `fieldId` and every value held of it (objects, items, edges, zones, defaults, what
 * choices bring, opt-outs and hidden columns); a zone left setting nothing goes with it. Refused
 * while another field's formula reads it (F4).
 */
export function deleteFieldMutation(fieldId: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const field = ownField(candidate, fieldId)
    if (isLevelsField(field)) refuse(LEVELS_FIELD_MESSAGE)
    const readers = [
      ...formulasReading(candidate, fieldId, field.name),
      ...(field.kind === 'rows' ? formulasReadingRows(candidate, field) : []),
    ]
    if (readers.length) refuse(fieldReadByMessage(field.name, readers))
    mapHeldValues(candidate, fieldId, () => undefined)
    forgetFieldIds(candidate, fieldId)
    candidate.records.fields = fieldsList(candidate).filter((entry) => entry.id !== fieldId)
    forgetFieldViews(candidate, fieldId)
  }
}

/**
 * The Markups List's column and sort of field `fieldId` (`fieldColumnKey`), and the Summary's levels
 * by it and its zone filter, in the setup and every saved view (a field deleted, as a set's were).
 */
function forgetFieldViews(candidate: PdfDocument, fieldId: string): void {
  const list = candidate.records.markupsList
  const columns = list.columns.filter((column) => fieldColumnIdOf(column.id) !== fieldId)
  if (columns.length !== list.columns.length)
    list.columns = columns.length ? columns : [{ id: 'subject', widthPx: null }]
  if (list.sort && fieldColumnIdOf(list.sort.columnId) === fieldId) list.sort = null
  const scrub = (setup: PdfTakeoffSummarySetup) => {
    setup.breakdown = setup.breakdown.filter(
      (level) =>
        !(level.kind === 'field' && level.fieldId === fieldId) &&
        !(level.kind === 'zone-set' && level.setId === fieldId),
    )
    setup.filter.zoneIds = setup.filter.zoneIds.filter((ref) => ref.fieldId !== fieldId)
  }
  scrub(candidate.records.takeoffSummary)
  for (const view of candidate.records.takeoffViews) scrub(view.setup)
}

/**
 * Adds choice `name` to choice field `fieldId` (F16: no Used by of its own); a name the field has
 * already is a no-op. `onAdded` hears the choice's name as saved (the one it had, for a no-op).
 */
export function addFieldChoiceMutation(
  fieldId: string,
  name: string,
  options?: { onAdded?: (name: string) => void; color?: string },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const field = ownField(candidate, fieldId)
    if (field.kind !== 'choice') refuse(notChoiceFieldMessage(field.name))
    const tidy = name.trim()
    if (!tidy) refuse(CHOICE_NAME_BLANK_MESSAGE)
    const known = choiceNamed(field, tidy)
    if (known) {
      options?.onAdded?.(known.name)
      return
    }
    // A swatch is saved as every other is: `#rrggbb`, lower case.
    const color = options?.color?.trim().toLowerCase()
    if (color && !isMarkupColor(color)) refuse(CHOICE_COLOR_MESSAGE)
    const added = { id: newPdfId(), name: tidy, ...(color ? { color } : {}) }
    const choices = [...(field.choices ?? [])]
    // PLV3, WB53: a typed level takes its place, lowest first; any other choice goes last.
    choices.splice(
      isLevelsField(field) ? placeOfLevelName(choices, tidy) : choices.length,
      0,
      added,
    )
    field.choices = choices
    options?.onAdded?.(tidy)
  }
}

/** Where a default is set: a condition (F5 level 5) or a family (level 6). */
export type PdfFieldDefaultTarget = { typeId: string } | { folderId: string }

/** The owner of `target`'s defaults: the condition, or the folder's family (made when absent). */
function defaultsOwner(
  candidate: PdfDocument,
  target: PdfFieldDefaultTarget,
): { owner: { fieldDefaults?: PdfFieldDefaults; fieldZoneOptOut?: string[] }; typeId?: string } {
  if ('typeId' in target) {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === target.typeId)
    return type ? { owner: type, typeId: type.id } : refuse(FIELD_DEFAULT_TARGET_GONE_MESSAGE)
  }
  const folder = candidate.records.takeoffFolders.find((entry) => entry.id === target.folderId)
  if (!folder) refuse(FIELD_DEFAULT_TARGET_GONE_MESSAGE)
  folder.family ??= {} as PdfConditionFamily
  return { owner: folder.family }
}

/**
 * Sets (or with null clears) the default of field `fieldId` on a condition (`typeId`) or a family
 * (`folderId`), F5 levels 5 and 6. A constant must fit the field; a formula is refused with
 * `fieldFormulaRefusal`'s message. Measures are read-only (F3); Repeat takes a default like any
 * number field (F18). Clearing a default leaves its zone opt-out as it is.
 */
export function setFieldDefaultMutation(
  target: PdfFieldDefaultTarget,
  fieldId: string,
  value: PdfFieldDefault | null,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (isMeasureFieldId(fieldId)) refuse(FIELD_BUILT_IN_MESSAGE)
    // VF16: Counts as always exists, and joins the list when something first sets it.
    if (fieldId === COUNTS_AS_FIELD_ID && value)
      fixedFieldOf(candidate.records as PdfSizeRecords, 'countsAs')
    // TP1: as Counts as.
    if (fieldId === PLACEMENT_FIELD_ID && value)
      fixedFieldOf(candidate.records as PdfSizeRecords, 'placement')
    if (fieldId === OFFSET_FIELD_ID && value)
      fixedFieldOf(candidate.records as PdfSizeRecords, 'offset')
    const field =
      fieldId === COUNTS_AS_FIELD_ID && !value
        ? countsAsFieldOf(candidate.records.fields)
        : fieldId === PLACEMENT_FIELD_ID && !value
          ? placementFieldOf(candidate.records.fields)
          : fieldId === OFFSET_FIELD_ID && !value
            ? offsetFieldOf(candidate.records.fields)
            : fieldId === REPEAT_FIELD_ID
              ? ({ ...REPEAT_FIELD } as PdfField)
              : (candidate.records.fields?.find((entry) => entry.id === fieldId) ??
                refuse(FIELD_GONE_MESSAGE))
    const { owner, typeId } = defaultsOwner(candidate, target)
    if (value === null) {
      if (!owner.fieldDefaults?.[fieldId]) return
      delete owner.fieldDefaults[fieldId]
      if (!Object.keys(owner.fieldDefaults).length) delete owner.fieldDefaults
      return
    }
    owner.fieldDefaults = {
      ...owner.fieldDefaults,
      [fieldId]: checkedDefault(candidate, field, value, typeId, owner.fieldDefaults?.[fieldId]),
    }
  }
}

/**
 * F9: whether a condition or family ignores zones and views for field `fieldId` (its objects take
 * the default, whole, whatever zones they cross; a value by hand still wins).
 */
export function setFieldZoneOptOutMutation(
  target: PdfFieldDefaultTarget,
  fieldId: string,
  optOut: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (isMeasureFieldId(fieldId)) refuse(FIELD_BUILT_IN_MESSAGE)
    ensureViewingFields(candidate.records as PdfSizeRecords, optOut ? [fieldId] : [])
    if (fieldId !== REPEAT_FIELD_ID && !candidate.records.fields?.some((f) => f.id === fieldId))
      refuse(FIELD_GONE_MESSAGE)
    const { owner } = defaultsOwner(candidate, target)
    const rest = (owner.fieldZoneOptOut ?? []).filter((id) => id !== fieldId)
    const next = optOut ? [...rest, fieldId] : rest
    if (next.length) owner.fieldZoneOptOut = next
    else delete owner.fieldZoneOptOut
  }
}

/** The families a field could name: every folder that gives its conditions anything. */
const familyIdsOf = (folders: readonly PdfTakeoffFolder[]) =>
  folders.filter((folder) => !!folder.family).map((folder) => folder.id)

/**
 * U1 from the family's side: field `fieldId` used by family `folderId` or not, editing the field's
 * one list. On: the family joins the list (a field of no list reaches it already). Off: it leaves;
 * a field of no list then names every other family; a field reaching it only through a family
 * above, or naming only it, is refused with the reason, since the list would reach it still or
 * would mean every family.
 */
export function setFieldUsedByFamilyMutation(
  fieldId: string,
  folderId: string,
  used: boolean,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const field = ownField(candidate, fieldId)
    const folders = candidate.records.takeoffFolders
    const folder = folders.find((entry) => entry.id === folderId)
    if (!folder) refuse(FIELD_DEFAULT_TARGET_GONE_MESSAGE)
    const list = field.usedBy ?? []
    if (used) {
      if (!list.length || list.includes(folderId)) return
      field.usedBy = [...list, folderId]
      return
    }
    if (!list.length) {
      const chain = new Set(folderChain(folders, folderId).map((entry) => entry.id))
      const below = (id: string) => folderChain(folders, id).some((entry) => entry.id === folderId)
      const others = familyIdsOf(folders).filter((id) => !chain.has(id) && !below(id))
      if (!others.length)
        refuse(`${field.name} is used by every family. Delete it to use it nowhere.`)
      field.usedBy = others
      return
    }
    const above = folderChain(folders, folder.parentId).find((entry) => list.includes(entry.id))
    if (above) refuse(`${field.name} reaches ${folder.name} through ${above.name}.`)
    if (!list.includes(folderId)) return
    const rest = list.filter((id) => id !== folderId)
    if (!rest.length)
      refuse(
        `${field.name} is used by ${folder.name} only. Give it another family first, or delete it.`,
      )
    field.usedBy = rest
  }
}
