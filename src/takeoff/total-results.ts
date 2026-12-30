/**
 * A project's takeoff totals, worked out for the Summary: the reads of every scope added up
 * (`takeoffTotals`, one `query.group` a read), hand rows and corrections in, then each formula
 * evaluated and put in its unit.
 *
 * - **Hand rows** count as typed, with no factor; a hand row has no Repeat.
 * - **Corrections apply (PO37).** A correction replaces a row's measure, and is keyed by the row,
 *   so only the corrected markups' parts are read (`markupParts`), never a project's rows. Each
 *   read moves by what the correction moved the row, in the share of the row its filter keeps. A
 *   correction reads as it does on the row (`correctionsOver`: a formula follows what it reads),
 *   and a field's read takes the part's Repeat, since that is the one read that adds it here. What
 *   cannot be read is left out and the result's `correctionsNote` says so; no total reads wrong in
 *   silence.
 * - **Partial coverage** shows: a query covering loaded sheets only, or a member that could not be read.
 * - **PO20:** nothing to add up reads "–" with its row kept, and no warning.
 */
import type {
  AgentMarkupPart,
  AgentMarkupParts,
  AgentMarkupPartsRequest,
  AgentTakeoffTotals,
  AgentTakeoffTotalsRequest,
} from '../agent/core/quantities'
import type { FormulaUnit } from '../formula/formula'
import { rowFormulaMoves } from '../formula/condition-formula'
import { readFormulaResult, unitsForResult } from '../formula/result-units'
import {
  correctionsOver,
  cutOriginOf,
  isRowMarkZoneId,
  measuredRowOf,
  type ProjectTakeoffCorrection,
  sameMeasureName,
} from '../project-records/takeoff-rows'
import { foldTotalName, type ProjectTakeoffTotal } from '../project-records/takeoff-totals'
import {
  evaluateTotals,
  TOTAL_NO_VALUE,
  type TotalFilterTarget,
  type TotalFormulaContext,
  type TotalReadTarget,
  totalReadTargets,
} from '../project-records/total-formula'
import { rowCorrections, type ScopedCondition } from './row-model'
import type { WorkbookScopes } from './summary-reader'
import type { TakeoffRead } from './contract/reader'

type Refused = { refusal: string }

/** What `totals` reads of a project beyond its scopes. */
export interface TotalsInput {
  takeoff?: { totals?: unknown; fields?: unknown }
  corrections: readonly ProjectTakeoffCorrection[]
  /** Why a member is left out (`unreadText`). */
  unread: readonly string[]
  readTotals(request: AgentTakeoffTotalsRequest): Promise<AgentTakeoffTotals | Refused>
  readParts(request: AgentMarkupPartsRequest): Promise<AgentMarkupParts | Refused>
  /** What a condition's rows split by, as the reader splits them. */
  rowSplit(
    scopeId: string,
    condition: ScopedCondition['condition'],
  ): Promise<{ ids: readonly string[]; byFields: boolean }>
}

/** Each scope's answer, kept by its revision. */
export type HeldTotalAnswers = Map<string, { revision: string; answer: AgentTakeoffTotals }>

/** A total as the Summary and the Totals tab show it. */
export interface TakeoffTotalResult {
  id: string
  name: string
  formula: string
  shown: boolean
  /** In `unit`; null: nothing to add up (PO20). */
  value: number | null
  /** The value as shown: "–" when null, else with its separators and two decimals. */
  text: string
  /** The unit's text ("cy", "SF/CY"); blank for a plain number. */
  unit: string
  /** The unit's code, when it has a named one. */
  unitCode?: string
  /** What the picker offers (PO33), the default first; none for a plain number or a compound. */
  units: readonly { code: string; name: string }[]
  /** What is wrong with its saved formula, or a filter's field gone; a value may stand beside it. */
  error?: string
  /** It covers only some of the project (`partial`): the wording to show. */
  partial?: string
  /** The corrections it took. */
  corrections: number
  /** Said only when a correction it should take could not be read. */
  correctionsNote?: string
  /** The book it is a linked copy of (F15). */
  templateLink?: { bookId: string; templateId: string }
}

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** How a result's value reads on the Summary (PO20). */
export const totalValueText = (value: number | null) =>
  value === null ? '–' : NUMBER.format(value)

const fold = foldTotalName

/** The project's totals as saved. */
export const projectTotalsOf = (
  takeoff: TotalsInput['takeoff'] | undefined,
): readonly ProjectTakeoffTotal[] =>
  Array.isArray(takeoff?.totals) ? (takeoff.totals as ProjectTakeoffTotal[]) : []

/** What a project's formulas may name, from its own lists and each scope's. */
export function totalContextOfProject(project: WorkbookScopes): TotalFormulaContext {
  const input = project.totalsInput
  const fields = new Map<string, TotalFormulaContext['fields'][number]>()
  const own = Array.isArray(input?.takeoff?.fields)
    ? (input.takeoff.fields as {
        id: string
        name: string
        kind: string
        quantity?: string
        choices?: { id?: string; name: string; templateId?: string }[]
        default?: { kind: string; text?: string }
        variables?: {
          id: string
          name: string
          kind: string
          total?: true
          quantity?: string
          default?: { kind: string; text?: string }
          choices?: { name: string }[]
        }[]
      }[])
    : []
  for (const field of own)
    fields.set(fold(field.name), {
      id: field.id,
      name: field.name,
      kind: field.kind,
      ...(field.quantity ? { quantity: field.quantity } : {}),
      ...(field.choices ? { choices: field.choices } : {}),
      ...(field.default?.kind === 'formula' && field.default.text
        ? { formula: field.default.text }
        : {}),
      ...(field.variables
        ? {
            variables: field.variables.map((variable) => ({
              id: variable.id,
              name: variable.name,
              kind: variable.kind,
              ...(variable.total ? { total: true as const } : {}),
              ...(variable.quantity ? { quantity: variable.quantity } : {}),
              ...(variable.default?.kind === 'formula' && variable.default.text
                ? { formula: variable.default.text }
                : {}),
              ...(variable.choices ? { choices: variable.choices } : {}),
            })),
          }
        : {}),
    })
  const families = new Map<string, { id: string; name: string }>()
  const tabs = new Map<string, { id: string; name: string }>()
  const formulaNames = new Set<string>()
  for (const scope of project.scopes) {
    for (const field of scope.fields ?? [])
      if (!fields.has(fold(field.name)))
        fields.set(fold(field.name), {
          id: field.id,
          name: field.name,
          kind: field.kind,
          ...(field.quantity ? { quantity: field.quantity } : {}),
          ...(field.choices ? { choices: field.choices } : {}),
          ...(field.defaultFormula ? { formula: field.defaultFormula } : {}),
          ...(field.variables
            ? {
                variables: field.variables.map((variable) => ({
                  id: variable.id,
                  name: variable.name,
                  kind: variable.kind,
                  ...(variable.total ? { total: true as const } : {}),
                  ...(variable.quantity ? { quantity: variable.quantity } : {}),
                  ...(variable.defaultFormula ? { formula: variable.defaultFormula } : {}),
                  ...(variable.choices ? { choices: variable.choices } : {}),
                })),
              }
            : {}),
        })
    for (const folder of scope.folders ?? []) {
      families.set(folder.id, { id: folder.id, name: folder.name })
      if (!folder.parentId) tabs.set(folder.id, { id: folder.id, name: folder.name })
    }
    for (const { condition } of scope.conditions)
      for (const formula of condition.formulas ?? []) formulaNames.add(formula.name)
  }
  return {
    totals: projectTotalsOf(input?.takeoff),
    fields: [...fields.values()],
    families: [...families.values()],
    tabs: [...tabs.values()],
    formulaNames: [...formulaNames],
  }
}

type Scope = WorkbookScopes['scopes'][number]

/** A scope's folder chain above condition `folderId`: each folder that holds it, itself first. */
function folderChain(scope: Scope, folderId: string | undefined) {
  const out: { id: string; name: string; top: boolean }[] = []
  const seen = new Set<string>()
  let id = folderId
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = scope.folders?.find((entry) => entry.id === id)
    if (!folder) break
    out.push({ id: folder.id, name: folder.name, top: !folder.parentId })
    id = folder.parentId ?? undefined
  }
  return out
}

/** Whether a condition lies under a family or tab filter. */
function conditionPasses(scope: Scope, folderId: string | undefined, filter: TotalFilterTarget) {
  const chain = folderChain(scope, folderId).filter((entry) => filter.kind !== 'tab' || entry.top)
  return filter.values.some((value) =>
    chain.some(
      (entry) =>
        (value.id !== undefined && entry.id === value.id) ||
        (value.name !== null && fold(entry.name) === fold(value.name)),
    ),
  )
}

/** The field a filter's field stands for in a scope. */
const scopeField = (scope: Scope, filter: TotalFilterTarget) =>
  scope.fields?.find((field) => field.id === filter.fieldId) ??
  scope.fields?.find((field) => fold(field.name) === fold(filter.name))

/** Whether `names`, what a row holds of a field, meet a filter's values. */
function valuesPass(names: readonly string[], filter: TotalFilterTarget) {
  const held = new Set(names.map(fold))
  return filter.values.some((value) =>
    value.name === null ? !held.size || held.has(fold(TOTAL_NO_VALUE)) : held.has(fold(value.name)),
  )
}

const textsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(String)
    : value === null || value === undefined
      ? []
      : [String(value)]

/** Hand rows of every scope added to a read's value, as typed. */
function handValue(project: WorkbookScopes, target: TotalReadTarget, scope: Scope): number | null {
  let sum: number | null = null
  for (const hand of project.handRows) {
    if (hand.row.source.scope.id !== scope.scope.id) continue
    const held = scope.conditions.find(({ condition }) => condition.id === hand.row.condition.id)
    const passes = target.filters.every((filter) => {
      if (filter.kind !== 'field') return conditionPasses(scope, held?.condition.folderId, filter)
      const field = scopeField(scope, filter)
      if (!field) return false
      const own = hand.fields?.[field.id]
      const named = own !== undefined ? own : hand.row.categories[field.id]?.value
      return valuesPass(textsOf(named), filter)
    })
    if (!passes) continue
    const measure = hand.measures.find((entry) => sameMeasureName(entry.name, target.measure))
    const field = scope.fields?.find((entry) => sameMeasureName(entry.name, target.measure))
    const own = field ? hand.fields?.[field.id] : undefined
    const value = measure?.value ?? (typeof own === 'number' ? own : undefined)
    if (typeof value === 'number') sum = (sum ?? 0) + value
  }
  return sum
}

/** Whether a part lies in a read's filters: what its split and fields say of it. */
function partPasses(part: AgentMarkupPart, target: TotalReadTarget, scope: Scope) {
  const held = scope.conditions.find(({ condition }) => condition.id === part.conditionId)
  return target.filters.every((filter) => {
    if (filter.kind !== 'field') return conditionPasses(scope, held?.condition.folderId, filter)
    const field = scopeField(scope, filter)
    if (!field) return false
    const zone = part.zones.find((entry) => entry.setId === field.id)
    const own = part.fields?.find((entry) => entry.fieldId === field.id)
    const category = part.categories?.find((entry) => entry.setId === field.id)
    const named = zone?.name ?? own?.value ?? category?.value ?? null
    return valuesPass(textsOf(named), filter)
  })
}

const valueOfPart = (part: AgentMarkupPart, name: string) =>
  [...(part.measures ?? []), ...(part.formulas ?? [])].find(
    (entry) => sameMeasureName(entry.name, name) && typeof entry.value === 'number',
  )?.value as number | undefined

/** The parts of `scope`'s corrected markups, each with the id of the row it lies in. */
async function correctedParts(
  scope: Scope,
  own: readonly ProjectTakeoffCorrection[],
  targets: readonly TotalReadTarget[],
  input: TotalsInput,
): Promise<{ part: AgentMarkupPart; rowId: string }[] | Refused> {
  const origins = new Set(
    own.map((entry) => cutOriginOf(measuredRowOf(entry.rowId, scope.scope.id)!.markupId)),
  )
  // A filter's choice field cuts a row into the share it keeps; a tags field is read off the part.
  const cutBy = new Set<string>()
  for (const target of targets)
    for (const filter of target.filters) {
      if (filter.kind !== 'field') continue
      const field = scopeField(scope, filter)
      if (field?.kind === 'choice' && field.several !== 'tags') cutBy.add(field.id)
    }
  const out: { part: AgentMarkupPart; rowId: string }[] = []
  for (const { condition } of scope.conditions) {
    const markupIds = condition.markupIds.filter((id) => origins.has(cutOriginOf(id)))
    if (!markupIds.length) continue
    // The row's split is the reader's own, so a part's id is the row's whatever its zones hold.
    const { ids, byFields } = await input.rowSplit(scope.scope.id, condition)
    const fieldIds = new Set([...(byFields ? ids : []), ...cutBy])
    const answer = await input.readParts({
      documentId: scope.scope.id,
      markupIds,
      ...(!byFields && ids.length ? { zoneSetIds: ids } : {}),
      ...(fieldIds.size ? { fieldIds: [...fieldIds] } : {}),
    })
    if ('refusal' in answer) return answer
    const rowSets = new Set(ids)
    for (const part of answer.parts) {
      const zones = part.zones.filter(
        (zone) => rowSets.has(zone.setId) || isRowMarkZoneId(zone.zoneId),
      )
      const held = rowCorrections(scope.scope, { ...part, zones }, own)
      if (held.length) out.push({ part, rowId: held[0].rowId })
    }
  }
  return out
}

/** What corrections move each read of `scope` by, and which rows took part. */
async function shiftsOfScope(
  scope: Scope,
  targets: readonly TotalReadTarget[],
  answers: ReadonlyMap<string, AgentTakeoffTotals['reads'][number]>,
  input: TotalsInput,
): Promise<{ shifts: Map<string, { by: number; rows: Set<string> }>; unread: number }> {
  const shifts = new Map<string, { by: number; rows: Set<string> }>()
  const own = input.corrections.filter((entry) => measuredRowOf(entry.rowId, scope.scope.id))
  if (!own.length) return { shifts, unread: 0 }
  const made = await correctedParts(scope, own, targets, input)
  if ('refusal' in made) return { shifts, unread: own.length }
  const byRow = new Map<string, AgentMarkupPart[]>()
  for (const { part, rowId } of made) byRow.set(rowId, [...(byRow.get(rowId) ?? []), part])
  for (const [rowId, parts] of byRow) {
    const list = own.filter((entry) => entry.rowId === rowId)
    const names = new Set(
      parts.flatMap((part) =>
        [...(part.measures ?? []), ...(part.formulas ?? [])].map((entry) => entry.name),
      ),
    )
    const rowMeasures = [...names].map((name) => ({
      name,
      value: parts.reduce((sum, part) => sum + (valueOfPart(part, name) ?? 0), 0),
    }))
    // A corrected Area moves what the condition's formulas make of it, as on the row (HF-0 item 3).
    const first = parts[0]
    const formulas = scope.conditions.find(({ condition }) => condition.id === first.conditionId)
      ?.condition.formulas
    const over = correctionsOver(
      list,
      rowFormulaMoves(formulas, {
        ...first,
        measures: [...new Set(parts.flatMap((part) => part.measures ?? []).map((m) => m.name))].map(
          (name) => ({
            name,
            value: parts.reduce(
              (sum, part) =>
                sum +
                (part.measures?.find((entry) => sameMeasureName(entry.name, name))?.value ?? 0),
              0,
            ),
          }),
        ),
      }),
    )
    for (const target of targets) {
      const add = (by: number) => {
        if (!by) return
        const held = shifts.get(target.key) ?? { by: 0, rows: new Set<string>() }
        held.by += by
        held.rows.add(rowId)
        shifts.set(target.key, held)
      }
      const inside = parts.filter((part) => partPasses(part, target, scope))
      if (answers.get(target.key)?.read === 'field') {
        // A field's read counts Repeat itself, and a size is the part's, not a sum.
        for (const part of inside) {
          const drawn = valueOfPart(part, target.measure)
          const fixed = drawn === undefined ? null : over(target.measure, drawn)
          if (fixed) add((fixed.value - drawn!) * (part.repeat ?? 1))
        }
        continue
      }
      const drawn = rowMeasures.find((entry) => sameMeasureName(entry.name, target.measure))?.value
      if (drawn === undefined) continue
      const fixed = over(target.measure, drawn)
      if (!fixed) continue
      const kept = inside.reduce((sum, part) => sum + (valueOfPart(part, target.measure) ?? 0), 0)
      add((fixed.value - drawn) * (drawn ? kept / drawn : inside.length / parts.length))
    }
  }
  return { shifts, unread: 0 }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Every total of `project`, worked out; `system` is the workbook's. */
export async function readTakeoffTotals(
  project: WorkbookScopes,
  system: 'imperial' | 'metric',
  held: HeldTotalAnswers,
): Promise<TakeoffRead<readonly TakeoffTotalResult[]>> {
  const input = project.totalsInput
  const totals = projectTotalsOf(input?.takeoff)
  if (!input || !totals.length) return []
  const context = totalContextOfProject(project)
  const targets = totalReadTargets(totals, context)
  const reads = targets.map(({ key, measure, fieldId, filters }) => ({
    key,
    measure,
    ...(fieldId ? { fieldId } : {}),
    filters,
  }))
  const values = new Map<string, number | null>()
  const addTo = (key: string, value: number | null | undefined) => {
    if (value === null || value === undefined) return
    values.set(key, (values.get(key) ?? 0) + value)
  }
  const partial: string[] = [...input.unread]
  const missing = new Map<string, string>()
  const rowsByRead = new Map<string, Set<string>>()
  let unreadCorrections = 0
  for (const scope of project.scopes) {
    if (!reads.length) break
    const memo = `${scope.scope.id}\u0000${JSON.stringify(reads)}`
    const kept = held.get(memo)
    const answer: AgentTakeoffTotals | Refused =
      kept?.revision === scope.revision
        ? kept.answer
        : await input.readTotals({ documentId: scope.scope.id, reads })
    if ('refusal' in answer) {
      partial.push(`${scope.name} could not be read, so it is left out.`)
      continue
    }
    if (kept?.revision !== scope.revision) held.set(memo, { revision: scope.revision, answer })
    if (answer.partial && !partial.includes(answer.partial.message))
      partial.push(answer.partial.message)
    const answers = new Map(answer.reads.map((read) => [read.key, read]))
    for (const target of targets) {
      const read = answers.get(target.key)
      addTo(target.key, read?.value)
      if (read?.missing) missing.set(target.key, read.missing)
      addTo(target.key, handValue(project, target, scope))
    }
    const { shifts, unread } = await shiftsOfScope(scope, targets, answers, input)
    unreadCorrections += unread
    for (const [key, shift] of shifts) {
      addTo(key, shift.by)
      const rows = rowsByRead.get(key) ?? new Set<string>()
      for (const row of shift.rows) rows.add(row)
      rowsByRead.set(key, rows)
    }
  }
  const worked = evaluateTotals(context, (key) => values.get(key) ?? null)
  // A filter's field no scope holds: the total would read nothing and look like an empty one.
  return totals.map((total) => {
    const made = worked.get(total.id)
    const unit: FormulaUnit = made?.unit && made.unit !== 'unknown' ? made.unit : {}
    const reading =
      made?.value === null || made?.value === undefined
        ? { ...readFormulaResult(0, unit, system, total.unit), value: null }
        : readFormulaResult(made.value, unit, system, total.unit)
    const gone = [...(made?.reads ?? [])].flatMap((key) => missing.get(key) ?? [])
    const stillMissing = gone.filter(
      (name) => !context.fields.some((field) => fold(field.name) === fold(name)),
    )
    const error =
      made?.error ??
      (stillMissing.length ? `There is no field called ${stillMissing[0]}.` : undefined)
    const rows = new Set(
      [...(made?.reads ?? [])].flatMap((key) => [...(rowsByRead.get(key) ?? [])]),
    )
    return {
      id: total.id,
      name: total.name,
      formula: total.formula,
      shown: total.shown,
      value: reading.value,
      text: totalValueText(reading.value),
      unit: reading.unit,
      ...(reading.code ? { unitCode: reading.code } : {}),
      units: unitsForResult(unit, system).map(({ code, name }) => ({ code, name })),
      ...(error ? { error } : {}),
      ...(partial.length ? { partial: partial.join(' ') } : {}),
      corrections: rows.size,
      ...(unreadCorrections
        ? {
            correctionsNote: `Leaves out ${plural(unreadCorrections, 'correction')}: ${unreadCorrections === 1 ? 'its row' : 'their rows'} could not be read.`,
          }
        : {}),
      ...(total.templateLink ? { templateLink: total.templateLink } : {}),
    }
  })
}
