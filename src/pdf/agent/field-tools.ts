/**
 * The takeoff field tools (stream K): the agent's way to read and write fields, in place of the
 * category set, category value, input and edge tag tools.
 *
 * - `list_takeoff_fields` (read): the project's field list, Repeat and (asked for) the measures,
 *   each with its kind, settings, Used by and choices; narrowed to what a picker over some markups
 *   offers (`fieldsInContext`, U3) when `markupIds` are given.
 * - `get_takeoff_fields` (read): the values of markups' fields by the one order (F5), each with its
 *   origin, the value below it, its source mark and its chain (F26, F27), per part across zones (F6), for a count's point (F17) or an edge
 *   (F10); a zone's own values (F12).
 * - `set_takeoff_field` (edit): values by hand on objects, a count's points or edges
 *   (`setFieldValuesMutation`), a zone's values, constant or formula (`setZoneFieldMutation`), or a
 *   condition's or a family's defaults, constant or formula (`setFieldDefaultMutation`). A read-only
 *   field takes defaults only (F23). Null steps one level down (Reset). A choice not in the field yet is added first (F16). One undo step per call.
 * - `manage_takeoff_fields` (edit): add, edit and delete fields of the list and add choices
 *   (`commands/field-list.ts`). One undo step per call.
 *
 * Fields and choices are named as every tool names a set or value (`./field-refs.ts`): id, name or
 * an id prefix of 8+ characters. Lengths are real mm.
 */
import { fullAppText } from '../../config/app-edition'
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addFieldChoiceMutation,
  addFieldMutation,
  deleteFieldMutation,
  editFieldMutation,
  readOnlyClearCount,
  setFieldDefaultMutation,
} from '../commands/field-list'
import { type PdfFieldTarget, setFieldValuesMutation } from '../commands/fields'
import {
  clearVaryingMutation,
  neighbourValue,
  type PdfVaryingPoint,
  removeVaryingArrowMutation,
  setVaryingArrowMutation,
  setVaryingValuesMutation,
  VARYING_TEXTS,
} from '../commands/varying-fields'
import { setZoneFieldMutation } from '../commands/zones'
import { fieldCanVary, isDepthField } from '../../project-records/fixed-fields'
import { fieldMayVaryOn, varyingRead } from '../measure/varying-read'
import type { PdfVaryingValue } from '../model/measurement'
import type { PdfDocument } from '../model/document'
import { applyFillPatternPatch } from '../model/fill-pattern-edit'
import { edgeRefsOf, hasTaggableEdges, type PdfEdgeTagMarkup } from '../model/edge-tags'
import {
  fieldFormulaBlock,
  fieldReadOnlyBookMessage,
  fieldReadOnlyMessage,
  isBuiltInFieldId,
  isFieldFormula,
  PDF_FIELD_KINDS,
  PDF_FIELD_SEVERAL_MODES,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldDefault,
  type PdfFieldPart,
  type PdfFieldPlaceValues,
  type PdfFieldValue,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from '../model/field'
import { clearOfBuiltInName } from '../model/field-validation'
import { newPdfId } from '../model/document'
import {
  ROWS_QTY_NAME,
  rowsTotalName,
  rowsVariableNamed,
  rowsVariablesOf,
} from '../model/rows-field'
import type { PdfMarkup } from '../model/markup'
import { folderPathName } from '../model/condition-family'
import { isTakeoffKind } from '../model/takeoff'
import { fieldContextOf, fieldsInContext } from '../takeoff/field-list'
import {
  fieldSourceMark,
  fieldValue,
  fieldValueChain,
  fieldValuesOfPart,
  fieldValueText,
  mixedSourceMark,
} from '../takeoff/field-values'
import { zoneFieldsLabel } from '../takeoff/zones'
import { definePdfEditTool, definePdfTool, type PdfEditTool } from './define'
import {
  type AgentFieldInput,
  isFieldRefRefusal,
  MEASURE_FIELDS,
  namedFieldDefaults,
  namedFieldValues,
  newChoiceNames,
  pdfFieldOf,
  pdfFieldValueOf,
  projectFieldsOf,
} from './field-refs'
import { fieldValueSummary, markupFieldsSummary } from './summaries'
import { fillPatternInput } from './text-input'
import { colorInput } from './tool-helpers'

// ── Shared inputs ──────────────────────────────────────────────────────────────────────────────

const choiceName = z.string().min(1).max(200)

/** A row of a Rows field: `Qty` and each variable by name or id, `id` to keep a row read earlier. */
const rowInput = z.record(
  z.string().min(1),
  z.union([z.number(), z.string().max(200), z.boolean()]).nullable(),
)

/** A value as the tools take it: a number (lengths in real mm), a choice, yes/no, several choices, rows. */
const fieldValueInput = z.union([
  z.number(),
  choiceName,
  z.boolean(),
  z.array(choiceName).max(200),
  z.array(rowInput).max(AGENT_LIMITS.maxListedRecords),
])

/** A formula where one can be written (F24): a zone's value, what a choice brings, a default. */
const formulaInput = z.strictObject({ formula: z.string().min(1).max(2000) })

/** The formula text of a value as a tool took it, if it is one. */
const formulaOf = (raw: unknown): string | undefined => {
  const formula = (raw as { formula?: unknown } | null)?.formula
  return typeof formula === 'string' ? formula : undefined
}

const edgeRef = z.strictObject({
  loop: z.number().int().min(0).describe('The loop (an area’s outline or hole; 0 for a Linear)'),
  index: z.number().int().min(0).describe('The vertex the edge starts from'),
})

const FIELD_REF_TERMS =
  'A field by id, name or id prefix (Repeat is the built-in ×N; measures such as Area are read-only); a choice by id or name, a new name adds it to the field.'

// ── Results ────────────────────────────────────────────────────────────────────────────────────

/** Values at a place (a zone's, what a choice brings) by field name, a formula as `{ formula }`. */
export function namedPlaceValues(
  document: PdfDocument,
  values: Readonly<PdfFieldPlaceValues>,
): Record<string, PdfFieldValue | { formula: string }> {
  return Object.fromEntries(
    Object.entries(namedFieldValues(document, values)).map(([name, value]) => [
      name,
      isFieldFormula(value) ? { formula: value.text } : value,
    ]),
  )
}

/** A family list (Used by) as names, "every family" when empty. */
const familyNames = (document: PdfDocument, ids: readonly string[] | undefined) =>
  ids?.length
    ? ids.map((id) => folderPathName(document.records.takeoffFolders, id))
    : 'every family'

const defaultSummary = (value: PdfFieldDefault | undefined) =>
  !value ? null : value.kind === 'constant' ? value.value : { formula: value.text }

/** A variable of a Rows field as `manage_takeoff_fields` takes it (OP21, OP25). */
const variableInput = z.strictObject({
  id: z.string().min(1).optional().describe('An existing variable’s id, to rename it'),
  name: choiceName,
  kind: z.enum(['number', 'length', 'choice', 'boolean']),
  quantity: z.enum(['length', 'area', 'volume', 'count', 'number']).optional(),
  unit: z.string().max(40).optional(),
  readOnly: z.boolean().optional(),
  showInRow: z.boolean().optional(),
  total: z.boolean().optional(),
  default: z.union([z.number(), choiceName, z.boolean()]).optional(),
  defaultFormula: z.string().min(1).max(2000).optional(),
  choices: z
    .array(
      z.strictObject({
        name: choiceName,
        brings: z
          .record(
            z.string().min(1),
            z.union([
              z.number(),
              choiceName,
              z.boolean(),
              z.strictObject({ formula: z.string().min(1).max(2000) }),
            ]),
          )
          .optional(),
      }),
    )
    .max(500)
    .optional(),
})

/**
 * A Rows field's whole list of variables from a tool: a variable named as one it has, or by `id`, keeps
 * its id and so its rows' values and what reads it; a choice kept by name keeps its id. What a choice
 * brings names the other variables, or `Qty`. The refusal says which; the rest is the command's check.
 */
function rowsVariablesFromInput(
  field: PdfField | undefined,
  input: readonly z.output<typeof variableInput>[],
  newId: () => string = newPdfId,
): PdfRowsVariable[] | string {
  const held = field?.variables ?? []
  const made = input.map((draft) => ({
    draft,
    kept:
      held.find((each) => each.id === draft.id) ??
      (draft.id ? undefined : rowsVariableNamed<PdfRowsVariable>({ variables: held }, draft.name)),
  }))
  const missing = made.find(({ draft, kept }) => draft.id && !kept)
  if (missing) return `${field?.name ?? 'The field'} has no variable with id "${missing.draft.id}".`
  const ids = made.map(({ kept }) => kept?.id ?? newId())
  const idOfName = (name: string) => {
    if (name.trim().toLowerCase() === ROWS_QTY_NAME.toLowerCase()) return REPEAT_FIELD_ID
    const at = made.findIndex(
      ({ draft }) => draft.name.trim().toLowerCase() === name.trim().toLowerCase(),
    )
    return at < 0 ? null : ids[at]
  }
  const out: PdfRowsVariable[] = []
  for (const [at, { draft, kept }] of made.entries()) {
    if (draft.default !== undefined && draft.defaultFormula !== undefined)
      return `Give ${draft.name} a default or a defaultFormula, not both.`
    if (draft.choices && draft.kind !== 'choice')
      return `${draft.name} is no choice: it has no choices.`
    const choices: PdfFieldChoice[] = []
    for (const choice of draft.choices ?? []) {
      const brings: PdfFieldPlaceValues = {}
      for (const [ref, raw] of Object.entries(choice.brings ?? {})) {
        const id = idOfName(ref)
        if (!id) return `${choice.name} brings "${ref}", which is no variable of the field.`
        brings[id] =
          typeof raw === 'object' ? { kind: 'formula', text: raw.formula } : (raw as PdfFieldValue)
      }
      const same = kept?.choices?.find(
        (each) => each.name.trim().toLowerCase() === choice.name.trim().toLowerCase(),
      )
      choices.push({
        ...same,
        id: same?.id ?? newId(),
        name: choice.name.trim(),
        ...(choice.brings ? { brings } : {}),
      })
    }
    const { default: _default, quantity: _quantity, unit: _unit, ...rest } = kept ?? {}
    out.push({
      ...rest,
      id: ids[at],
      name: draft.name.trim(),
      kind: draft.kind,
      ...((draft.quantity ?? kept?.quantity) && draft.kind === 'number'
        ? { quantity: draft.quantity ?? kept!.quantity! }
        : {}),
      ...((draft.unit ?? kept?.unit) && draft.kind === 'number'
        ? { unit: draft.unit ?? kept!.unit! }
        : {}),
      ...(draft.kind === 'choice' && draft.choices
        ? { choices }
        : draft.kind === 'choice' && kept?.choices
          ? { choices: kept.choices }
          : {}),
      ...(draft.defaultFormula !== undefined
        ? { default: { kind: 'formula' as const, text: draft.defaultFormula } }
        : draft.default !== undefined
          ? { default: { kind: 'constant' as const, value: draft.default } }
          : kept?.default
            ? { default: kept.default }
            : {}),
      ...((draft.readOnly ?? kept?.readOnly) ? { readOnly: true as const } : {}),
      ...((draft.showInRow ?? kept?.showInRow) ? { showInRow: true as const } : {}),
      ...((draft.total ?? kept?.total) ? { total: true as const } : {}),
    })
    // A switch turned off in the draft: the spreads above keep a kept one only when not given.
    const last = out[out.length - 1]
    if (draft.readOnly === false) delete last.readOnly
    if (draft.showInRow === false) delete last.showInRow
    if (draft.total === false) delete last.total
  }
  return out
}

/** A choice as `list_takeoff_fields` lists it. */
function choiceSummary(document: PdfDocument, choice: PdfFieldChoice) {
  return {
    id: choice.id,
    name: choice.name,
    ...(choice.color ? { color: choice.color } : {}),
    ...(choice.fillPattern ? { fillPattern: choice.fillPattern } : {}),
    ...(choice.usedBy?.length ? { usedBy: familyNames(document, choice.usedBy) } : {}),
    ...(choice.brings && Object.keys(choice.brings).length
      ? { brings: namedPlaceValues(document, choice.brings) }
      : {}),
  }
}

/** A field as `list_takeoff_fields` lists it. */
export function fieldSummary(document: PdfDocument, field: PdfField) {
  return {
    id: field.id,
    name: field.name,
    kind: field.kind,
    ...(isBuiltInFieldId(field.id) ? { builtIn: true } : {}),
    ...(field.quantity ? { quantity: field.quantity } : {}),
    ...(field.unit ? { unit: field.unit } : {}),
    ...(field.several ? { several: field.several } : {}),
    appliesTo: field.appliesTo ?? 'objects',
    ...(field.drawingReads ? { drawingReads: true } : {}),
    ...(field.readOnly ? { readOnly: true } : {}),
    ...(fieldCanVary(document.records.fields, field) ? { canVary: true } : {}),
    ...(field.splitRows ? { splitRows: true } : {}),
    ...(field.required ? { required: true } : {}),
    usedBy: familyNames(document, field.usedBy),
    default: defaultSummary(field.default),
    ...(field.choices ? { choices: field.choices.map((c) => choiceSummary(document, c)) } : {}),
    ...(field.kind === 'rows'
      ? { variables: rowsVariablesOf(field).map((v) => variableSummary(document, field, v)) }
      : {}),
  }
}

/** A variable of a Rows field as `list_takeoff_fields` lists it (OP21). */
function variableSummary(document: PdfDocument, field: PdfField, variable: PdfRowsVariable) {
  const nameOf = (id: string) =>
    rowsVariablesOf(field).find((each) => each.id === id)?.name ??
    (id === REPEAT_FIELD_ID ? ROWS_QTY_NAME : id)
  return {
    id: variable.id,
    name: variable.name,
    kind: variable.kind,
    ...(variable.quantity ? { quantity: variable.quantity } : {}),
    ...(variable.unit ? { unit: variable.unit } : {}),
    ...(variable.readOnly ? { readOnly: true } : {}),
    ...(variable.showInRow ? { showInRow: true } : {}),
    ...(variable.total ? { total: true, reads: `[${rowsTotalName(field, variable.name)}]` } : {}),
    default: defaultSummary(variable.default),
    ...(variable.choices
      ? {
          choices: variable.choices.map((choice) => ({
            ...choiceSummary(document, choice),
            ...(choice.brings && Object.keys(choice.brings).length
              ? {
                  brings: Object.fromEntries(
                    Object.entries(choice.brings).map(([id, value]) => [
                      nameOf(id),
                      isFieldFormula(value) ? { formula: value.text } : value,
                    ]),
                  ),
                }
              : {}),
          })),
        }
      : {}),
  }
}

const markupOf = (document: PdfDocument, id: string): PdfMarkup | undefined =>
  document.records.markups.find((markup) => markup.id === id)

/**
 * A value's source mark (F26; F29's `{ count }` when its parts differ in source) and its chain (F27),
 * as `get_takeoff_fields` answers them: the levels that give something, strongest first, the one in
 * force `used`, formulas with their numbers filled in, and each part of a value split by zones.
 */
function fieldSourceSummary(
  document: PdfDocument,
  markup: PdfMarkup,
  fieldId: string,
  part: PdfFieldPart | undefined,
) {
  const chain = fieldValueChain(document, markup, fieldId, part)
  const field = document.records.fields?.find((item) => item.id === fieldId)
  const written = (entry: {
    value: PdfFieldValue | null
    formula?: string
    filled?: string
    error?: string
  }) => ({
    value: entry.value,
    text: fieldValueText(document, fieldId, entry.value),
    ...(entry.formula !== undefined ? { formula: entry.formula } : {}),
    ...(entry.filled !== undefined ? { filled: entry.filled } : {}),
    ...(entry.error ? { error: entry.error } : {}),
  })
  return {
    mark: chain.parts
      ? mixedSourceMark(
          chain.parts.map((item) => item.resolved),
          field,
        )
      : fieldSourceMark(chain.resolved, field),
    chain: {
      levels: chain.levels
        .filter((level) => level.given)
        .map((level) => ({
          origin: level.origin,
          ...written(level),
          ...(level.used ? { used: true } : {}),
          ...(level.broughtBy ? { broughtBy: level.broughtBy.choice } : {}),
          ...(level.zoneId ? { zoneId: level.zoneId, zoneName: level.zoneName } : {}),
        })),
      ...(chain.parts
        ? {
            parts: chain.parts.map((item) => ({
              share: item.share,
              origin: item.resolved.origin,
              ...written({
                ...item.resolved,
                ...(item.filled !== undefined ? { filled: item.filled } : {}),
              }),
              ...(item.zoneName ? { zoneName: item.zoneName } : {}),
            })),
          }
        : {}),
    },
  }
}

/** A markup's fields as `get_takeoff_fields` (`sources`: each with its mark and chain) and `set_takeoff_field` answer them. */
function markupFieldsResult(
  document: PdfDocument,
  markup: PdfMarkup,
  options: {
    fieldIds?: readonly string[]
    part?: PdfFieldPart
    byPart?: boolean
    sources?: boolean
  } = {},
) {
  const sourced = <T extends { fieldId: string }>(summary: T) =>
    options.sources
      ? { ...summary, ...fieldSourceSummary(document, markup, summary.fieldId, options.part) }
      : summary
  if (markup.kind === 'zone')
    return {
      markupId: markup.id,
      kind: markup.kind,
      zoneName: zoneFieldsLabel(document, markup),
      zoneFields: namedPlaceValues(document, markup.zoneFields ?? {}),
    }
  if (!isTakeoffKind(markup.kind))
    return { markupId: markup.id, kind: markup.kind, fields: [] as unknown[] }
  if (options.fieldIds?.length && !options.byPart)
    return {
      markupId: markup.id,
      kind: markup.kind,
      fields: options.fieldIds.map((id) =>
        sourced(fieldValueSummary(document, fieldValue(document, markup, id, options.part))),
      ),
    }
  if (options.part)
    return {
      markupId: markup.id,
      kind: markup.kind,
      fields: Object.values(fieldValuesOfPart(document, markup, options.part))
        .filter((value) => !value.notUsed)
        .filter((value) => !options.fieldIds?.length || options.fieldIds.includes(value.fieldId))
        .map((value) => sourced(fieldValueSummary(document, value))),
    }
  const summary = markupFieldsSummary(document, markup, { parts: options.byPart !== false })
  const fields = options.fieldIds?.length
    ? (summary.fields ?? []).filter((field) => options.fieldIds!.includes(field.fieldId))
    : (summary.fields ?? [])
  return {
    markupId: markup.id,
    kind: markup.kind,
    fields: fields.map(sourced),
    ...(summary.parts ? { parts: summary.parts } : {}),
  }
}

// ── list_takeoff_fields ────────────────────────────────────────────────────────────────────────

const listTakeoffFields = definePdfTool({
  name: 'list_takeoff_fields',
  title: 'List takeoff fields',
  description: `The project’s takeoff fields (takeoff-fields.md): one list in place of category sets, inputs and Formulas. Each field: id, name, kind (choice, number, length in real mm, boolean, rows: a list of rows on an object, with variables each row holds; a variable with total reads as [Field · Variable], and [Field · Qty] always), several (copies: each value a copy, as Levels; tags: all apply, as edge tags), appliesTo (objects, edges, both, holes: an area's holes, set with set_hole_fields), drawingReads (zones and views never set it), readOnly (only defaults count), canVary (a length field offered Varies across an object; the system Thickness always is), splitRows, usedBy (families; "every family" when empty), default (a constant or { formula }) and, for choice fields, choices with their color, usedBy and what each brings (other fields’ values, e.g. "Typical L3–L11" brings Repeat 9). Repeat (×N on every quantity) is listed as built in. measures: true adds the read-only measures (Area, Length, Perimeter, Count, Object Area…). markupIds narrows to the fields a picker over those markups offers (their families and kinds); target edges or zone narrows to the fields edges or zones take. Changes nothing.`,
  effect: 'read',
  input: z.strictObject({
    markupIds: z.array(z.string().min(1)).max(AGENT_LIMITS.maxReadIds).optional(),
    target: z.enum(['objects', 'edges', 'holes', 'zone']).optional(),
    measures: z.boolean().optional(),
  }),
  run(host, input) {
    const document = host.document()
    let fields: PdfField[]
    if (input.markupIds?.length) {
      const markups: PdfMarkup[] = []
      for (const id of input.markupIds) {
        const markup = markupOf(document, id)
        if (!markup) return agentRefusal(`There is no markup "${id}".`, [id])
        markups.push(markup)
      }
      fields = fieldsInContext(document, {
        ...fieldContextOf(document, markups, input.target ?? 'objects'),
        ...(input.measures ? { measures: true } : {}),
      })
    } else if (input.target) {
      fields = fieldsInContext(document, {
        familyIds: [],
        kinds: [],
        target: input.target,
        ...(input.measures ? { measures: true } : {}),
      })
    } else {
      const repeat = fieldsInContext(document, {
        familyIds: [],
        kinds: [],
        target: 'objects',
        measures: true,
      }).find((field) => field.id === REPEAT_FIELD_ID)
      fields = [
        ...projectFieldsOf(document),
        ...(repeat ? [repeat] : []),
        ...(input.measures ? MEASURE_FIELDS : []),
      ]
    }
    return agentOk({ fields: fields.map((field) => fieldSummary(document, field)) })
  },
})

// ── get_takeoff_fields ─────────────────────────────────────────────────────────────────────────

const getTakeoffFields = definePdfTool({
  name: 'get_takeoff_fields',
  title: 'Get takeoff fields',
  description: `The field values of takeoff markups by the one order (count item, by hand, zone, view, condition default, family default, field default): each { fieldId, name, value, text, origin, from (e.g. "From zone Podium", "From High bay (zone)"), below (what Reset would show), formula, error, mark, chain }. mark is the source mark: "lock" (read-only), "hand" (by hand or on the item), "place" (a zone or view, what its choice brings too), "formula", null (a plain default), or { count } when its parts have that many sources. chain lists the levels that give something, strongest first, the one in force used: true, a formula with its numbers filled in (filled), and parts for a value split by zones. Across zones that set different values the object is split into parts (parts: share, zoneIds, values). pointIndex reads one point of a count (its own values first); edge ({ loop, index }) reads one edge of an area, perimeter or Linear (its own values first, then a Linear's segment there). fields narrows to some fields (${FIELD_REF_TERMS}). A zone answers its own values (zoneFields) and its label. Changes nothing.`,
  effect: 'read',
  input: z.strictObject({
    markupIds: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxReadIds),
    fields: z.array(z.string().min(1)).max(100).optional(),
    pointIndex: z.number().int().min(0).optional(),
    edge: edgeRef.optional(),
    byPart: z
      .boolean()
      .optional()
      .describe('List the parts across zones (default true; false: the whole object only)'),
  }),
  run(host, input) {
    const document = host.document()
    const fieldIds: string[] = []
    for (const ref of input.fields ?? []) {
      const field = pdfFieldOf(document, ref)
      if (isFieldRefRefusal(field)) return agentRefusal(field.refusal)
      fieldIds.push(field.id)
    }
    if (input.pointIndex !== undefined && input.edge)
      return agentRefusal('Give pointIndex (a count’s point) or edge, not both.')
    const part: PdfFieldPart | undefined =
      input.pointIndex !== undefined
        ? { pointIndex: input.pointIndex }
        : input.edge
          ? { edge: { chain: input.edge.loop, segment: input.edge.index } }
          : undefined
    const markups = []
    for (const id of input.markupIds) {
      const markup = markupOf(document, id)
      if (!markup) return agentRefusal(`There is no markup "${id}".`, [id])
      if (input.pointIndex !== undefined) {
        if (markup.kind !== 'measure-count')
          return agentRefusal(`The markup "${id}" is a ${markup.kind}; only a count has points.`)
        if (input.pointIndex >= markup.geometry.points.length)
          return agentRefusal(
            `The count "${id}" has no point ${input.pointIndex}: its points are 0 to ${markup.geometry.points.length - 1}.`,
          )
      }
      if (input.edge) {
        if (!hasTaggableEdges(markup.kind))
          return agentRefusal(
            `The markup "${id}" is a ${markup.kind}; only Area, Perimeter and Linear have edges.`,
          )
        const known = edgeRefsOf(markup as PdfEdgeTagMarkup)
        if (!known.some((ref) => ref.loop === input.edge!.loop && ref.index === input.edge!.index))
          return agentRefusal(
            `The markup "${id}" has no edge { loop: ${input.edge.loop}, index: ${input.edge.index} }; get_markup_details lists its edges.`,
          )
      }
      markups.push(
        markupFieldsResult(document, markup, {
          fieldIds,
          ...(part ? { part } : {}),
          ...(input.byPart !== undefined ? { byPart: input.byPart } : {}),
          sources: true,
        }),
      )
    }
    return agentOk({ markups })
  },
})

// ── set_takeoff_field ──────────────────────────────────────────────────────────────────────────

/** Several mutations as one undo step, in order. */
const inOrder =
  (mutations: readonly HistoryMutation<PdfDocument>[]): HistoryMutation<PdfDocument> =>
  (candidate, base) => {
    for (const mutate of mutations) mutate(candidate, base)
  }

/** Where `set_takeoff_field` writes. */
type FieldWriteTarget =
  | { kind: 'values'; target: PdfFieldTarget; zoneIds: readonly string[] }
  | { kind: 'default'; on: { typeId: string } | { folderId: string } }

const setTakeoffField = definePdfEditTool({
  name: 'set_takeoff_field',
  title: 'Set takeoff field',
  description: `Sets takeoff field values, one undo step. Where, one of: markupIds (objects by hand; zones among them set the zone’s own values, which the objects in it take), markupId with pointIndexes (some points of a count, over the count’s values), markupId with edges ({ loop, index }: edges of an area, perimeter or Linear), markupId with segmentIndexes (some segments of a Linear, by the index of the vertex each starts from, over the Linear's values: one takeoff row per value set; Thickness, Slope, Waste, what the drawing reads and read-only fields stay the Linear's and are refused; a value equal to the Linear's own is dropped, and segments that all come to hold one set fold into the Linear's own values), conditionId or familyId (the condition’s or family’s default). values: field → value (a number, lengths in real mm; a choice’s name or id; true/false; a list for a field with several values, a tags field’s list replaces the edge’s tags; a Rows field’s whole list of rows on objects or a default, never a zone, item or edge: [{ Qty: 3, <variable>: value }], each variable by name, an empty list is its own “no rows”, read-only variables and choices the variable lacks refused; { formula: text } on a zone or a default); null removes what that place holds, so the value steps one level down (Reset) — a default’s null clears it. formulas (conditionId, familyId or zones only; by hand and on items take values): field → formula text over measures and fields, e.g. "[Area] * [Thickness]" or "[Object Area] > 50 m² ? \\"Large\\" : \\"Small\\"" (a bare number only scales: adding or comparing needs its unit, "[Width] + 100 mm", "[Area] > 50 sf") (a cycle or a formula reading its own field is refused; Repeat and fields the drawing reads take none). A read-only field is refused anywhere but a condition’s or family’s default, with the reason; list_takeoff_fields says which are. ${FIELD_REF_TERMS} Measures cannot be set; fields the drawing reads cannot be set on zones. A holes field takes defaults here, and a hole's own value through set_hole_fields. Answers the values now in force with their origin.`,
  input: z.strictObject({
    markupIds: z.array(z.string().min(1)).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    markupId: z.string().min(1).optional(),
    pointIndexes: z
      .array(z.number().int().min(0))
      .min(1)
      .max(AGENT_LIMITS.maxListedRecords)
      .optional(),
    edges: z.array(edgeRef).min(1).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    segmentIndexes: z
      .array(z.number().int().min(0))
      .min(1)
      .max(AGENT_LIMITS.maxListedRecords)
      .optional(),
    conditionId: z.string().min(1).optional(),
    familyId: z.string().min(1).optional(),
    values: z
      .record(z.string().min(1), z.union([fieldValueInput, formulaInput]).nullable())
      .optional(),
    formulas: z.record(z.string().min(1), z.string().min(1).max(2000)).optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const target = fieldWriteTarget(document, input)
    if (typeof target === 'string') return target
    if (!input.values && !input.formulas) return 'Give values (or formulas for a default).'
    // `{ formula }` among the values goes with `formulas`.
    const formulas: Record<string, string> = { ...input.formulas }
    const plain: Record<string, unknown> = {}
    for (const [ref, raw] of Object.entries(input.values ?? {})) {
      const formula = formulaOf(raw)
      if (formula !== undefined) formulas[ref] = formula
      else plain[ref] = raw
    }
    // F24: a default or a zone takes a formula; by hand and on a count item take values only.
    if (
      Object.keys(formulas).length &&
      target.kind !== 'default' &&
      !(target.zoneIds.length && target.target.kind === 'markups' && !target.target.ids.length)
    )
      return 'formulas go on defaults or zones: give conditionId, familyId or zones only.'

    const mutations: HistoryMutation<PdfDocument>[] = []
    const values: Record<string, PdfFieldValue | null> = {}
    const written: string[] = []
    for (const [ref, raw] of Object.entries(plain)) {
      const field = pdfFieldOf(document, ref, { writable: true })
      if (isFieldRefRefusal(field)) return field.refusal
      // F23: only defaults count on a read-only field; a value left behind can still be cleared.
      if (field.readOnly && target.kind !== 'default' && raw !== null)
        return fieldReadOnlyMessage(field.name)
      const value = raw === null ? null : pdfFieldValueOf(field, raw as AgentFieldInput)
      if (isFieldRefRefusal(value)) return value.refusal
      // F16: a new choice is added to the field first, with no Used by of its own.
      for (const name of newChoiceNames(field, value))
        mutations.push(addFieldChoiceMutation(field.id, name))
      values[field.id] = value
      written.push(field.id)
    }

    if (target.kind === 'default') {
      for (const [id, value] of Object.entries(values))
        mutations.push(
          setFieldDefaultMutation(
            target.on,
            id,
            value === null ? null : { kind: 'constant', value },
          ),
        )
      for (const [ref, text] of Object.entries(formulas)) {
        const field = pdfFieldOf(document, ref, { writable: true })
        if (isFieldRefRefusal(field)) return field.refusal
        const block = fieldFormulaBlock(field)
        if (block) return block
        if (field.id in values) return `Give ${field.name} as a value or a formula, not both.`
        mutations.push(setFieldDefaultMutation(target.on, field.id, { kind: 'formula', text }))
        written.push(field.id)
      }
      const on = target.on
      return {
        label: 'typeId' in on ? 'Set condition defaults' : 'Set family defaults',
        mutate: inOrder(mutations),
        result: (after) => {
          const record =
            'typeId' in on
              ? after.records.measurementTypes.find((type) => type.id === on.typeId)
              : after.records.takeoffFolders.find((folder) => folder.id === on.folderId)?.family
          return {
            ...('typeId' in on ? { conditionId: on.typeId } : { familyId: on.folderId }),
            fieldDefaults: namedFieldDefaults(after, record?.fieldDefaults),
          }
        },
      }
    }

    for (const [ref, text] of Object.entries(formulas)) {
      const field = pdfFieldOf(document, ref, { writable: true })
      if (isFieldRefRefusal(field)) return field.refusal
      if (field.readOnly) return fieldReadOnlyMessage(field.name)
      const block = fieldFormulaBlock(field)
      if (block) return block
      if (field.id in values) return `Give ${field.name} as a value or a formula, not both.`
      mutations.push(setZoneFieldMutation(target.zoneIds, field.id, { kind: 'formula', text }))
      written.push(field.id)
    }
    // Zones hold their own values (F12), one field at a time.
    for (const [id, value] of Object.entries(values))
      if (target.zoneIds.length) mutations.push(setZoneFieldMutation(target.zoneIds, id, value))
    if (target.target.kind !== 'markups' || target.target.ids.length > 0)
      mutations.push(setFieldValuesMutation(target.target, values))
    const ids =
      target.target.kind === 'markups'
        ? [...target.target.ids, ...target.zoneIds]
        : [target.target.markupId]
    const part = (): PdfFieldPart | undefined => {
      const t = target.target
      if (t.kind === 'items') return { pointIndex: t.pointIndexes[0] }
      if (t.kind === 'edges') return { edge: { chain: t.edges[0].loop, segment: t.edges[0].index } }
      if (t.kind === 'segments') return { edge: { chain: 0, segment: t.segmentIndexes[0] } }
      return undefined
    }
    return {
      label:
        target.target.kind === 'items'
          ? 'Set count item fields'
          : target.target.kind === 'edges'
            ? 'Set edge fields'
            : target.target.kind === 'segments'
              ? 'Set segment fields'
              : ids.length === 1
                ? 'Set field'
                : `Set fields of ${ids.length} markups`,
      mutate: inOrder(mutations),
      result: (after) => ({
        markups: ids.flatMap((id) => {
          const markup = markupOf(after, id)
          if (!markup) return []
          const at = part()
          return [
            markupFieldsResult(after, markup, {
              fieldIds: written,
              byPart: false,
              ...(at ? { part: at } : {}),
            }),
          ]
        }),
      }),
    }
  },
})

/** Where `set_takeoff_field`'s input writes, or the refusal. */
function fieldWriteTarget(
  document: PdfDocument,
  input: {
    markupIds?: string[]
    markupId?: string
    pointIndexes?: number[]
    edges?: { loop: number; index: number }[]
    segmentIndexes?: number[]
    conditionId?: string
    familyId?: string
  },
): FieldWriteTarget | string {
  const given = [
    input.markupIds && 'markupIds',
    input.markupId && 'markupId',
    input.conditionId && 'conditionId',
    input.familyId && 'familyId',
  ].filter(Boolean)
  if (given.length !== 1)
    return 'Give one place to write: markupIds, markupId with pointIndexes, edges or segmentIndexes, conditionId or familyId.'
  if (input.conditionId) {
    const type = document.records.measurementTypes.find((item) => item.id === input.conditionId)
    if (!type || !isTakeoffKind(type.kind))
      return `There is no takeoff condition "${input.conditionId}"; list_conditions lists them.`
    return { kind: 'default', on: { typeId: type.id } }
  }
  if (input.familyId) {
    const folder = document.records.takeoffFolders.find((item) => item.id === input.familyId)
    if (!folder) return `There is no family "${input.familyId}".`
    return { kind: 'default', on: { folderId: folder.id } }
  }
  if (input.markupIds) {
    const zoneIds: string[] = []
    const objectIds: string[] = []
    for (const id of new Set(input.markupIds)) {
      const markup = markupOf(document, id)
      if (!markup) return `There is no markup "${id}".`
      if (markup.kind === 'zone') zoneIds.push(id)
      else if (isTakeoffKind(markup.kind)) objectIds.push(id)
      else
        return `The markup "${id}" is a ${markup.kind}; only takeoff objects and zones hold fields.`
    }
    return { kind: 'values', target: { kind: 'markups', ids: objectIds }, zoneIds }
  }
  const markup = markupOf(document, input.markupId!)
  if (!markup) return `There is no markup "${input.markupId}".`
  if ([input.pointIndexes, input.edges, input.segmentIndexes].filter(Boolean).length !== 1)
    return 'With markupId give pointIndexes (a count’s points), edges, or segmentIndexes (a Linear’s segments).'
  if (input.segmentIndexes) {
    if (markup.kind !== 'measure-polylength')
      return 'Only the segments of a Linear hold their own values.'
    const size = markup.geometry.points.length - 1
    const wrong = input.segmentIndexes.find((index) => index >= size)
    if (wrong !== undefined)
      return `The Linear has no segment ${wrong}: its segments are 0 to ${size - 1}.`
    return {
      kind: 'values',
      target: {
        kind: 'segments',
        markupId: markup.id,
        segmentIndexes: [...new Set(input.segmentIndexes)],
      },
      zoneIds: [],
    }
  }
  if (input.pointIndexes) {
    if (markup.kind !== 'measure-count') return 'Only the points of a count hold their own values.'
    const size = markup.geometry.points.length
    const wrong = input.pointIndexes.find((index) => index >= size)
    if (wrong !== undefined)
      return `The count has no point ${wrong}: its points are 0 to ${size - 1}.`
    return {
      kind: 'values',
      target: {
        kind: 'items',
        markupId: markup.id,
        pointIndexes: [...new Set(input.pointIndexes)],
      },
      zoneIds: [],
    }
  }
  if (!hasTaggableEdges(markup.kind))
    return `The markup "${markup.id}" is a ${markup.kind}; only Area, Perimeter and Linear edges hold fields.`
  const known = edgeRefsOf(markup as PdfEdgeTagMarkup)
  const wrong = input.edges!.find(
    (ref) => !known.some((edge) => edge.loop === ref.loop && edge.index === ref.index),
  )
  if (wrong)
    return `The markup "${markup.id}" has no edge { loop: ${wrong.loop}, index: ${wrong.index} }; get_markup_details lists its edges.`
  return {
    kind: 'values',
    target: { kind: 'edges', markupId: markup.id, edges: input.edges! },
    zoneIds: [],
  }
}

// ── manage_takeoff_fields ──────────────────────────────────────────────────────────────────────

const choiceInput = z.strictObject({
  name: choiceName,
  color: colorInput.optional(),
  fillPattern: fillPatternInput
    .optional()
    .describe(
      'FP-5: the choice’s hatch for Pattern by: pattern, color (default the choice’s), spacingMm, angleDeg; parts given change the hatch it has; null removes it',
    ),
  usedBy: z.array(z.string().min(1)).max(200).optional().describe('Families; absent: every family'),
  brings: z
    .record(z.string().min(1), z.union([fieldValueInput, formulaInput]))
    .optional()
    .describe(
      'Other fields’ values this choice brings, e.g. { "Repeat": 9 }, or a formula, { "Height": { "formula": "[Clear height] - 300 mm" } }',
    ),
})

const fieldDraft = {
  name: z.string().min(1).max(200).optional(),
  kind: z.enum(PDF_FIELD_KINDS).optional(),
  unit: z.string().max(40).nullable().optional(),
  several: z.enum(PDF_FIELD_SEVERAL_MODES).nullable().optional(),
  appliesTo: z.enum(['objects', 'edges', 'both', 'holes']).optional(),
  drawingReads: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  canVary: z.boolean().optional(),
  splitRows: z.boolean().optional(),
  required: z.boolean().optional(),
  usedBy: z
    .array(z.string().min(1))
    .max(200)
    .optional()
    .describe('Families by id, name or path; [] every family'),
  default: fieldValueInput.nullable().optional(),
  defaultFormula: z.string().min(1).max(2000).optional(),
  choices: z.array(choiceInput).max(500).optional(),
  variables: z.array(variableInput).max(200).optional(),
}

const manageTakeoffFields = definePdfEditTool({
  name: 'manage_takeoff_fields',
  title: 'Manage takeoff fields',
  description: `The project’s field list (takeoff-fields.md), one undo step. action "add_field" (name, kind choice | number | length | boolean | rows, and the settings below), "edit_field" (field, then any setting; choices is the whole list in order, a choice kept by name keeps its values), "delete_field" (field: removes every value held of it, by hand, on zones, items, edges and defaults), "add_choice" (field, name: a new choice used by every family the field reaches). Settings: unit, several (copies: each value a whole copy, as Levels; tags: all apply, as edge tags; null: one value), appliesTo (objects, edges, both, holes: holes alone, a choice or tags field, with a default or defaultFormula where [Hole area] and [Hole perimeter] mean that hole, e.g. if([Hole area] < 25sf, "Blockout", "Opening"), set on a hole with set_hole_fields; a Hole type is such a field, and the system knows no hole types), drawingReads (zones and views never set it), readOnly (only defaults count: turning it on removes the field's values by hand, on items, edges, zones, views and what choices bring, and answers how many as cleared${fullAppText('; a field from the cost book cannot turn it off, it is changed in the book')}), canVary (length fields: set up to vary across an object, for set_varying_field; the system Thickness always is, and turning it off changes no saved value), splitRows (choice fields split workbook rows), required, usedBy (families; [] every family), default (a constant; null none) or defaultFormula (e.g. "[Area] * [Thickness]"), choices ({ name, color, usedBy, brings: other fields’ values such as { "Repeat": 9 }, or a formula { "formula": "[Clear height] - 300 mm" }; never a read-only field), variables (rows only, the whole list in order: { name, kind number | length | choice | boolean, quantity, unit, readOnly, showInRow, total, default or defaultFormula, choices with brings by the other variables’ names and Qty }; a variable kept by name, or by id to rename it, keeps its values, and Qty is reserved). A formula never reads its own field, and Repeat and fields the drawing reads take none. ${FIELD_REF_TERMS} Repeat and the measures are built in and cannot be edited. Answers the field as list_takeoff_fields lists it.`,
  input: z.strictObject({
    action: z.enum(['add_field', 'edit_field', 'delete_field', 'add_choice']),
    field: z.string().min(1).optional().describe('The field to change: id, name or id prefix'),
    ...fieldDraft,
  }),
  plan(host, input) {
    const document = host.document()
    if (input.action === 'add_field') {
      if (input.field) return 'add_field takes name, not field.'
      if (!input.name || !input.kind) return 'Give the new field’s name and kind.'
      const draft = fieldPatch(document, { ...input, kind: input.kind }, undefined)
      if (typeof draft === 'string') return draft
      const before = new Set(projectFieldsOf(document).map((field) => field.id))
      // A measure's name (Area, Length, Count…) is numbered as the OST import numbers it.
      const taken = new Set(
        projectFieldsOf(document).map((field) => field.name.trim().toLowerCase()),
      )
      const name = clearOfBuiltInName(input.name, taken)
      const renamed =
        name === input.name
          ? {}
          : { renamed: `"${input.name.trim()}" is a measure's name: the field is "${name}".` }
      return {
        label: 'Add field',
        mutate: addFieldMutation({ ...draft, name, kind: input.kind }),
        result: (after) => {
          const made = projectFieldsOf(after).find((field) => !before.has(field.id))
          return made ? { field: fieldSummary(after, made), ...renamed } : {}
        },
      }
    }
    if (!input.field) return `Give the field to ${input.action.replace('_', ' ')}.`
    const field = pdfFieldOf(document, input.field)
    if (isFieldRefRefusal(field)) return field.refusal
    if (isBuiltInFieldId(field.id))
      return `${field.name} is built in and cannot be changed; define a field of your own instead.`
    const result = (after: PdfDocument) => {
      const now = projectFieldsOf(after).find((item) => item.id === field.id)
      return now ? { field: fieldSummary(after, now) } : { deleted: field.id }
    }
    if (input.action === 'delete_field')
      return { label: `Delete ${field.name}`, mutate: deleteFieldMutation(field.id), result }
    if (input.action === 'add_choice') {
      if (field.kind !== 'choice')
        return `${field.name} is a ${field.kind} field; it has no choices.`
      if (!input.name) return 'Give the new choice’s name.'
      return {
        label: `Add ${input.name}`,
        mutate: addFieldChoiceMutation(field.id, input.name.trim()),
        result,
      }
    }
    const patch = fieldPatch(document, input, field)
    if (typeof patch === 'string') return patch
    if (!Object.keys(patch).length) return 'Give a setting to change.'
    // F23: changed in the book, not on the project's copy.
    if (input.readOnly === false && field.readOnly && field.templateLink)
      return fieldReadOnlyBookMessage(field.name)
    // F23: what turning it on removes, counted before the edit removes it.
    const cleared =
      input.readOnly === true && !field.readOnly ? readOnlyClearCount(document, field.id) : null
    return {
      label: `Edit ${field.name}`,
      mutate: editFieldMutation(field.id, patch),
      result: (after: PdfDocument) => ({
        ...result(after),
        ...(cleared !== null ? { cleared } : {}),
      }),
    }
  },
})

/** The settings of `input` as a field patch (families and brought fields by id), or the refusal. */
function fieldPatch(
  document: PdfDocument,
  input: {
    name?: string
    kind?: PdfField['kind']
    unit?: string | null
    several?: PdfField['several'] | null
    appliesTo?: PdfField['appliesTo']
    drawingReads?: boolean
    readOnly?: boolean
    canVary?: boolean
    splitRows?: boolean
    required?: boolean
    usedBy?: string[]
    default?: AgentFieldInput | null
    defaultFormula?: string
    choices?: z.output<typeof choiceInput>[]
    variables?: z.output<typeof variableInput>[]
  },
  field: PdfField | undefined,
): Partial<Omit<PdfField, 'id'>> | string {
  const kind = input.kind ?? field?.kind ?? 'number'
  const shape: PdfField = { ...(field ?? { id: '', order: 0, name: input.name ?? '' }), kind }
  const patch: Partial<Omit<PdfField, 'id'>> = {}
  if (input.name !== undefined && field) patch.name = input.name
  if (input.kind !== undefined && field) patch.kind = input.kind
  if (input.unit !== undefined) patch.unit = input.unit ?? undefined
  if (input.several !== undefined) {
    if (input.several && kind !== 'choice') return 'Only a choice field takes several values.'
    patch.several = input.several ?? undefined
  }
  if (input.appliesTo !== undefined) patch.appliesTo = input.appliesTo
  if (input.drawingReads !== undefined) patch.drawingReads = input.drawingReads ? true : undefined
  if (input.readOnly !== undefined) patch.readOnly = input.readOnly ? true : undefined
  if (input.canVary !== undefined) {
    if (input.canVary && kind !== 'length') return 'Only a length field can vary.'
    if (!input.canVary && field && isDepthField(document.records.fields, field))
      return `${field.name} is the system Thickness, which can always vary.`
    patch.canVary = input.canVary ? true : undefined
  }
  if (input.splitRows !== undefined) {
    if (input.splitRows && kind !== 'choice') return 'Only a choice field splits rows.'
    patch.splitRows = input.splitRows ? true : undefined
  }
  if (input.required !== undefined) patch.required = input.required ? true : undefined
  if (input.usedBy !== undefined) {
    const ids = familyIdsOf(document, input.usedBy)
    if (typeof ids === 'string') return ids
    patch.usedBy = ids
  }
  if (input.choices !== undefined) {
    if (kind !== 'choice') return 'Only a choice field has choices.'
    const choices: PdfFieldChoice[] = []
    // A new choice's id: the first free `<field>-choice-<n>`, as a zone's new choice gets one.
    const takenIds = new Set((field?.choices ?? []).map((choice) => choice.id))
    const prefix = field?.id ? `${field.id}-choice-` : 'choice-'
    const freshChoiceId = () => {
      let n = takenIds.size + 1
      while (takenIds.has(`${prefix}${n}`)) n++
      takenIds.add(`${prefix}${n}`)
      return `${prefix}${n}`
    }
    for (const draft of input.choices) {
      const kept = field?.choices?.find(
        (choice) => choice.name.trim().toLowerCase() === draft.name.trim().toLowerCase(),
      )
      const usedBy = draft.usedBy ? familyIdsOf(document, draft.usedBy) : kept?.usedBy
      if (typeof usedBy === 'string') return usedBy
      const brings: PdfFieldPlaceValues = {}
      for (const [ref, raw] of Object.entries(draft.brings ?? {})) {
        const brought = pdfFieldOf(document, ref, { writable: true })
        if (isFieldRefRefusal(brought)) return brought.refusal
        if (brought.readOnly) return fieldReadOnlyMessage(brought.name)
        const formula = formulaOf(raw)
        if (formula !== undefined) {
          const block = fieldFormulaBlock(brought)
          if (block) return block
          brings[brought.id] = { kind: 'formula', text: formula }
          continue
        }
        const value = pdfFieldValueOf(brought, raw as AgentFieldInput)
        if (isFieldRefRefusal(value)) return value.refusal
        brings[brought.id] = value
      }
      // The hatch edited by part over the one it has; a new one takes the choice's color.
      const fillPattern =
        draft.fillPattern === undefined
          ? kept?.fillPattern
          : applyFillPatternPatch(
              kept?.fillPattern,
              draft.fillPattern,
              draft.color ?? kept?.color ?? undefined,
            )
      if (draft.fillPattern && draft.fillPattern.pattern !== null && !fillPattern)
        return `The choice "${draft.name.trim()}" has no hatch yet: give its pattern.`
      const { fillPattern: _hatch, ...keptRest } = kept ?? ({} as Partial<PdfFieldChoice>)
      choices.push({
        ...keptRest,
        id: kept?.id ?? freshChoiceId(),
        name: draft.name.trim(),
        ...(draft.color ? { color: draft.color } : {}),
        ...(fillPattern ? { fillPattern } : {}),
        ...(usedBy?.length ? { usedBy } : {}),
        ...(draft.brings ? { brings } : kept?.brings ? { brings: kept.brings } : {}),
      })
    }
    patch.choices = choices
    shape.choices = choices
  }
  if (input.variables !== undefined) {
    if (kind !== 'rows') return 'Only a Rows field has variables.'
    const variables = rowsVariablesFromInput(field, input.variables)
    if (typeof variables === 'string') return variables
    patch.variables = variables
    shape.variables = variables
  }
  if (input.default !== undefined && input.defaultFormula !== undefined)
    return 'Give default or defaultFormula, not both.'
  if (input.defaultFormula !== undefined)
    patch.default = { kind: 'formula', text: input.defaultFormula }
  else if (input.default !== undefined) {
    if (input.default === null) patch.default = undefined
    else {
      const value = pdfFieldValueOf(shape, input.default)
      if (isFieldRefRefusal(value)) return value.refusal
      patch.default = { kind: 'constant', value }
    }
  }
  return patch
}

/** Families named by id, name or path, as ids; the refusal of one nothing names. */
function familyIdsOf(document: PdfDocument, refs: readonly string[]): string[] | string {
  const folders = document.records.takeoffFolders
  const ids: string[] = []
  for (const ref of refs) {
    const wanted = ref.trim().toLowerCase()
    const folder =
      folders.find((item) => item.id === ref) ??
      folders.find(
        (item) =>
          item.name.trim().toLowerCase() === wanted ||
          folderPathName(folders, item.id).trim().toLowerCase() === wanted,
      )
    if (!folder) return `No family is named “${ref}”. get_takeoff_setup lists them as its folders.`
    if (!ids.includes(folder.id)) ids.push(folder.id)
  }
  return ids
}

/** The field read tools. */
export const PDF_FIELD_READ_TOOLS: readonly AnyAgentTool[] = [
  listTakeoffFields,
  getTakeoffFields,
] as unknown as AnyAgentTool[]

/** The field edit tools `apply_batch` runs. */
// ── set_varying_field ──────────────────────────────────────────────────────────────────────────

const varyingEntry = {
  loop: z.number().int().min(0).describe('The loop (an area’s outline or hole)'),
  index: z.number().int().min(0).describe('The vertex: for an edge, the one it starts from'),
  valueMm: z.number().min(0).nullable().optional().describe('Real mm; null unsets it'),
  neighbourId: z
    .string()
    .min(1)
    .optional()
    .describe('Take this neighboring object’s constant value, linked so it follows'),
}

const pagePoint = z.strictObject({ x: z.number(), y: z.number() }).describe('Page mm')

const setVaryingField = definePdfEditTool({
  name: 'set_varying_field',
  title: 'Set varying field',
  description:
    'A length field that varies across one area (a depth across a mat transition), read by formulas as its exact average per part, with origin drawing. Only a field set up to vary (canVary in list_takeoff_fields; the system Thickness always is) or one that already varies on that object is taken; any other is refused. Turns it on with no values; "constant": true turns it back to one value. "edges" set both points of an edge, "points" one: each with valueMm (real mm; null unsets) or neighbourId (a neighboring object’s constant value, linked so it follows; a neighbor whose value varies is refused). A point with no value takes the plane of those set; until values define a surface the field and its volume are blank and the object is flagged. Points left off one plane with no fold are refused: draw a fold first, as the volume depends on where the surface folds. "arrow" draws a slope arrow instead: tail and head in page mm, the whole object one plane along it and level across it, wherever it lies, never needing a fold; give tailMm or tailNeighbourId, and headMm, headNeighbourId or slopeRadians (rise per real run along tail to head; needs a page scale). It clears that field\u2019s point values, and on a first arrow any fold no other field needs. "removeArrow": true writes its values onto the points. While a field has an arrow, its edges and points are refused. Values may run to exactly 0. A value worked out below zero anywhere on the outline, from an arrow or from the plane of the points set, leaves the field blank and flagged (state below-zero); no scale for a slope gives state needs-scale. Answers averageMm, minMm, maxMm and state. One undo step.',
  input: z.strictObject({
    markupId: z.string().min(1),
    field: z.string().min(1),
    edges: z.array(z.strictObject(varyingEntry)).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    points: z.array(z.strictObject(varyingEntry)).max(AGENT_LIMITS.maxRecordsPerEdit).optional(),
    constant: z.literal(true).optional(),
    arrow: z
      .strictObject({
        tail: pagePoint,
        head: pagePoint,
        tailMm: z.number().min(0).optional().describe('Real mm at the tail'),
        tailNeighbourId: z.string().min(1).optional().describe('Linked, as neighbourId'),
        headMm: z.number().min(0).optional().describe('Real mm at the head'),
        headNeighbourId: z.string().min(1).optional().describe('Linked, as neighbourId'),
        slopeRadians: z
          .number()
          .gt(-Math.PI / 2)
          .lt(Math.PI / 2)
          .optional()
          .describe('In place of a head value: rise per real run along tail to head'),
      })
      .optional(),
    removeArrow: z.literal(true).optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const markup = document.records.markups.find((each) => each.id === input.markupId)
    if (!markup) return `No markup "${input.markupId}".`
    if (markup.kind !== 'measure-area') return VARYING_TEXTS.notArea
    const field = pdfFieldOf(document, input.field, { writable: true })
    if (isFieldRefRefusal(field)) return field.refusal
    if (field.kind !== 'length') return VARYING_TEXTS.notLength
    if (input.constant) {
      if (input.edges?.length || input.points?.length)
        return 'Give values, or constant: true, not both.'
      return {
        label: 'Set field constant',
        mutate: clearVaryingMutation({ markupId: markup.id, fieldId: field.id }),
        result: () => ({ markupId: markup.id, field: field.name, state: 'constant' }),
      }
    }
    if (!fieldMayVaryOn(document.records.fields, markup.geometry, field))
      return VARYING_TEXTS.notSetUp(field.name)
    const readBack = (after: PdfDocument) => {
      const area = after.records.markups.find((each) => each.id === markup.id)
      const read = area?.kind === 'measure-area' ? varyingRead(area.geometry, field.id) : null
      return { markupId: markup.id, field: field.name, ...read }
    }
    if (input.removeArrow) {
      if (input.arrow || input.edges?.length || input.points?.length)
        return 'Give removeArrow alone.'
      return {
        label: 'Remove slope arrow',
        mutate: removeVaryingArrowMutation({ markupId: markup.id, fieldId: field.id }),
        result: readBack,
      }
    }
    if (input.arrow) {
      if (input.edges?.length || input.points?.length)
        return 'A slope arrow or values on points, not both.'
      const given = input.arrow
      const valueOf = (mm?: number, neighbourId?: string): PdfVaryingValue | string | undefined => {
        if (neighbourId === undefined) return mm
        const taken = neighbourValue(document, markup.id, neighbourId, field.id)
        return typeof taken === 'number' ? { markupId: neighbourId, valueMm: taken } : taken.refusal
      }
      const tailValue = valueOf(given.tailMm, given.tailNeighbourId)
      const headValue = valueOf(given.headMm, given.headNeighbourId)
      if (typeof tailValue === 'string') return tailValue
      if (typeof headValue === 'string') return headValue
      if (given.slopeRadians !== undefined && headValue !== undefined)
        return 'Give a head value or a slope, not both.'
      return {
        label: 'Draw slope arrow',
        mutate: setVaryingArrowMutation({
          markupId: markup.id,
          fieldId: field.id,
          tail: given.tail,
          head: given.head,
          values: {
            specify: given.slopeRadians !== undefined ? 'slope' : 'values',
            ...(tailValue !== undefined ? { tailValue } : {}),
            ...(headValue !== undefined ? { headValue } : {}),
            ...(given.slopeRadians !== undefined ? { slopeRadians: given.slopeRadians } : {}),
          },
        }),
        result: readBack,
      }
    }
    const values: (PdfVaryingPoint & { value: PdfVaryingValue | null })[] = []
    const entries = [
      ...(input.edges ?? []).map((entry) => ({ ...entry, edge: true })),
      ...(input.points ?? []).map((entry) => ({ ...entry, edge: false })),
    ]
    for (const { loop, index, valueMm, neighbourId, edge } of entries) {
      const vertices = markup.geometry.loops[loop]
      if (!vertices?.[index]) return VARYING_TEXTS.noPoint
      let value: PdfVaryingValue | null
      if (neighbourId !== undefined) {
        const taken = neighbourValue(document, markup.id, neighbourId, field.id)
        if (typeof taken !== 'number') return taken.refusal
        value = { markupId: neighbourId, valueMm: taken }
      } else if (valueMm === undefined) return 'Give each entry a valueMm or a neighbourId.'
      else value = valueMm
      values.push({ loop, index, value })
      if (edge) values.push({ loop, index: (index + 1) % vertices.length, value })
    }
    return {
      label: 'Set varying field',
      mutate: setVaryingValuesMutation({ markupId: markup.id, fieldId: field.id, values }),
      result: readBack,
    }
  },
})

export const PDF_FIELD_EDIT_TOOLS: readonly PdfEditTool[] = [
  setTakeoffField,
  setVaryingField,
  manageTakeoffFields,
] as unknown as PdfEditTool[]
