/**
 * Allowances: a guide assumption's allowance formula evaluated on the PDF takeoff. The formula is
 * written in the formula engine's `takeoff` dialect (`src/formula`): `length`, `area`, `volume` and
 * `count` read the measures of a condition's takeoff objects (`takeoffMeasures`, Repeat included),
 * filtered by choice field values; `edgeLength` and `perimeter` read the lengths of their edges,
 * filtered by edge tags and choice values (`edgeRead`). Plus the assumption's named inputs (the
 * project's values over the guide's).
 *
 * **Groups.** A call reads one condition by its name (`perimeter("6 SOG")`) or every condition of a
 * group (`perimeter(group("Slabs on grade"))`: a folder, or a schedule kind's folders and families,
 * `condition-groups.ts`; RY3). Each group read lists the conditions it matched; a group matching
 * none is an `emptyGroups` entry, a name matching none an `unknownConditions` one, which
 * `allowanceDoubts` turns into reasons not to save the result as Assumed (RY2).
 *
 * **Fields.** A filter names a choice field (a former category set) by its name, compared without
 * regard to case, spaces or punctuation (`EdgeType` reads the field "Edge type"). Each object is
 * split into parts by the zones that set the fields the call filters by (`fieldSplit`, F6), and
 * each part takes its value by the one order (F5: count item, hand, zone, view, defaults). A part
 * with no value of a filtered field is **untagged**: it is left out of the sum and its markup is
 * reported, so the agent tags it before resolving.
 *
 * **Units.** Lengths, areas and volumes are read in the estimating units of one system: metric when
 * the allowance or an input names a metric unit, else imperial (LF, SF, CY). A count is a plain
 * number. An input with a unit the registry reads (`ea/LF`) carries it, so `length(…) * embedsPerLF`
 * gives `ea`; an input with another unit is a plain number.
 *
 * Pure; reads the takeoffs given (a PDF, or every PDF of a Set): each one's objects on every page
 * through its store's query (`SheetQuery.objects`), its conditions and sets from its view.
 */
import { isFieldNames } from '../model/field'
import {
  evaluateFormula,
  type FormulaTakeoffQuery,
  type FormulaUnit,
  type FormulaUnitValue,
  formatFormulaUnit,
  parseFormula,
  unitFormulaSyntax,
} from '../../formula/formula'
import type { ChecklistAllowanceResult, ChecklistMarkupRef, GuideEntry } from '../../guides'
import { effectiveInputs } from '../../guides'
import {
  ESTIMATING_UNITS,
  findEstimatingUnit,
  TAKEOFF_QUANTITY_UNITS,
  takeoffValueInUnit,
} from '../../units/estimating'
import type { PdfDocument } from '../model/document'
import { edgeHasTag, hasTaggableEdges } from '../model/edge-tags'
import type { PdfField, PdfFieldValue } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { markupEdgePieces, perimeterFromOf } from '../takeoff/edge-lengths'
import { fieldSplit } from '../takeoff/field-values'
import { isTakeoffMarkup, zonePartQuantities } from '../takeoff/zone-split'
import { takeoffMeasures } from '../takeoff/measures'
import { fileSheetQuery } from '../store/file-query'
import type { SheetQuery } from '../store/types'
import {
  conditionGroup,
  groupFolderName,
  looseKey,
  ungroupedSlabConditions,
} from './condition-groups'

export { looseKey }

/**
 * One takeoff an allowance reads: the store's query (the objects on every page) and the view
 * (`setup`: its conditions and category sets, and the records each object is read with).
 */
export interface AllowanceTakeoff {
  query: SheetQuery
  setup: PdfDocument
}

/** The takeoff of one open PDF: its file query and the document. */
export const fileAllowanceTakeoff = (document: PdfDocument): AllowanceTakeoff => ({
  query: fileSheetQuery(document),
  setup: document,
})

/** The formula syntax of allowances: estimating text and units with the takeoff functions. */
const ALLOWANCE = unitFormulaSyntax()
export const ALLOWANCE_FORMULA_SYNTAX = { ...ALLOWANCE.syntax, takeoffFunctions: true } as const

/** One call of the formula, as it read the takeoff (the item's Inspector lists them). */
export interface AllowanceRead {
  measure: FormulaTakeoffQuery['measure']
  /** The condition's name, or the group's with `group`. */
  condition: string
  /** `group("…")`: `condition` names a group. */
  group?: true
  /** A group's conditions it read (names, each once over the takeoffs). */
  matched?: string[]
  /** Conditions filed in the group that its kind leaves out (a slab group: areas without a depth). */
  skipped?: string[]
  filters: FormulaTakeoffQuery['filters']
  value: number
  unit?: string
  /** Objects (or parts) that passed every filter. */
  objects: number
}

/** An evaluation of an allowance on a takeoff. */
export interface AllowanceEvaluation {
  /** The result; absent when the formula could not be evaluated (`error`). */
  quantity?: number
  unit?: string
  error?: string
  formula: string
  inputs: ChecklistAllowanceResult['inputs']
  /** Inputs with no value in the guide or the project. */
  missingInputs: string[]
  /** Markups left out for lack of a value in a set the formula filters by. */
  untagged: ChecklistMarkupRef[]
  reads: AllowanceRead[]
  /** Conditions or sets not found, units that disagree. */
  warnings: string[]
  /** Condition names the formula reads that no takeoff has (read as 0). */
  unknownConditions: string[]
  /** Groups the formula reads that match no condition of any takeoff (read as 0). */
  emptyGroups: string[]
}

/** A unit text of the registry (`ea/LF`, `ea·lf`) as formula unit powers, or null. */
export function parseUnitText(text: string | undefined): FormulaUnit | null {
  if (!text?.trim()) return null
  const [up, down, ...rest] = text.split('/')
  if (rest.length) return null
  const out: Record<string, number> = {}
  const add = (part: string | undefined, sign: 1 | -1): boolean => {
    for (const code of (part ?? '').split(/[·*\s]+/).filter(Boolean)) {
      const unit = findEstimatingUnit(code)
      if (!unit) return false
      out[unit.code] = (out[unit.code] ?? 0) + sign
    }
    return true
  }
  if (!add(up, 1) || !add(down, -1)) return null
  for (const code of Object.keys(out)) if (out[code] === 0) delete out[code]
  return Object.keys(out).length ? out : null
}

/** Whether the allowance's or an input's unit is metric (lengths read in m, m², m³). */
function isMetric(entry: GuideEntry): boolean {
  const texts = [entry.allowance?.unit, ...(entry.inputs ?? []).map((input) => input.unit)]
  return texts.some((text) =>
    (text ?? '')
      .split(/[/·*\s]+/)
      .some((code) => code && findEstimatingUnit(code)?.system === 'metric'),
  )
}

/** The unit text of a formula result (`ea`, `lf`), or undefined for none. */
function unitText(unit: FormulaUnit | undefined): string | undefined {
  if (!unit || !Object.keys(unit).length) return undefined
  const entries = Object.entries(unit)
  if (entries.length === 1 && entries[0][1] === 1) return entries[0][0]
  return formatFormulaUnit(unit)
}

const MEASURE_NAME = {
  length: 'Length',
  area: 'Area',
  volume: 'Volume',
  count: 'Count',
} as const

type EdgeMeasure = Extract<FormulaTakeoffQuery['measure'], 'edgeLength' | 'perimeter'>
const isEdgeMeasure = (measure: FormulaTakeoffQuery['measure']): measure is EdgeMeasure =>
  measure === 'edgeLength' || measure === 'perimeter'

/** Whether field `field` applies to edges (F10, U3: `appliesTo` edges or both). */
const fieldOnEdges = (field: Pick<PdfField, 'appliesTo'> | undefined): boolean =>
  field?.appliesTo === 'edges' || field?.appliesTo === 'both'

/** The choice names of a resolved value (several for F11), none for "(No value)". */
const choiceNames = (value: PdfFieldValue | null | undefined): string[] =>
  isFieldNames(value) ? value : typeof value === 'string' && value ? [value] : []

/**
 * What `edgeLength` or `perimeter` reads of one object: its edges (every edge; for `perimeter` an
 * area's or perimeter's loops its Perimeter from counts, a Linear none) cut by the zones of the
 * filters' object fields (`markupEdgePieces`), each piece multiplied by its Repeat. A filter on a
 * field that applies to edges keeps the pieces whose edge has the tag (`=`) or has not (`!=`); a
 * filter on another field keeps the pieces whose value is (not) the one named. A piece without a
 * value of a filtered field, or whose edge has no tag of a filtered edge field, is untagged: left
 * out and its markup reported. `fieldOf`: each filter's field by its loose name. `markupEdgePieces`
 * takes field ids: each piece has its edge's tags by field id (`tags`) and its values of the fields
 * asked by the one order (`zones`, F5, F10).
 */
function edgeRead(
  document: PdfDocument,
  markup: PdfMarkup,
  query: FormulaTakeoffQuery,
  fieldOf: ReadonlyMap<string, PdfField | null>,
): { lengthMm: number; pieces: number; untagged: boolean } {
  const none = { lengthMm: 0, pieces: 0, untagged: false }
  if (query.measure === 'perimeter' && markup.kind === 'measure-polylength') return none
  const filters = query.filters.map((filter) => {
    const field = fieldOf.get(looseKey(filter.category)) ?? null
    return { filter, setId: field?.id ?? null, edges: fieldOnEdges(field ?? undefined) }
  })
  if (!hasTaggableEdges(markup.kind)) return none
  if (filters.some((item) => item.setId === null)) return { ...none, untagged: true }
  const objectSets = [
    ...new Set(filters.filter((item) => !item.edges).map((item) => item.setId as string)),
  ]
  const pieces = markupEdgePieces(document, markup, objectSets)
  if (!pieces) return none
  const from =
    query.measure === 'perimeter'
      ? perimeterFromOf(document, markup as PdfMeasurementMarkup)
      : 'total'
  let lengthMm = 0
  let count = 0
  let untagged = false
  for (const piece of pieces) {
    if (from !== 'total' && piece.outer !== (from === 'outer')) continue
    let pass = true
    for (const { filter, setId, edges } of filters) {
      if (edges) {
        if (!piece.tags?.[setId as string]?.length) {
          untagged = true
          pass = false
          break
        }
        const has = edgeHasTag(piece.tags, setId as string, filter.value)
        if (filter.op === '=' ? !has : has) pass = false
        continue
      }
      const name = piece.zones[objectSets.indexOf(setId as string)]?.name ?? null
      if (name === null) {
        untagged = true
        pass = false
        break
      }
      const same = looseValue(name) === looseValue(filter.value)
      if (filter.op === '=' ? !same : same) pass = false
    }
    if (!pass) continue
    lengthMm += piece.lengthMm * piece.factor
    count++
  }
  return { lengthMm, pieces: count, untagged }
}

/**
 * The answer of one takeoff call over `takeoffs`: the measure summed over the parts of the
 * condition's objects that pass every filter. Records the read, the untagged markups and warnings.
 */
function answerCall(
  takeoffs: readonly AllowanceTakeoff[],
  query: FormulaTakeoffQuery,
  metric: boolean,
  out: Pick<
    AllowanceEvaluation,
    'untagged' | 'reads' | 'warnings' | 'unknownConditions' | 'emptyGroups'
  >,
): number | FormulaUnitValue {
  const conditionKey = looseKey(query.condition)
  const matched: string[] = []
  const skipped: string[] = []
  const ungrouped: string[] = []
  const measureName = isEdgeMeasure(query.measure) ? null : MEASURE_NAME[query.measure]
  let sum = 0
  let objects = 0
  let conditions = 0
  const counted = new Set<string>()
  const untagged = (documentId: string, markupId: string) => {
    if (!out.untagged.some((ref) => ref.documentId === documentId && ref.markupId === markupId))
      out.untagged.push({ documentId, markupId })
  }
  for (const { query: sheets, setup: document } of takeoffs) {
    const group = query.group ? conditionGroup(document, query.condition) : null
    const types = group
      ? group.conditions
      : document.records.measurementTypes.filter(
          (type) => isTakeoffKind(type.kind) && looseKey(type.name) === conditionKey,
        )
    if (group) {
      const add = (list: string[], names: readonly { name: string }[]) => {
        for (const { name } of names) if (!list.includes(name)) list.push(name)
      }
      add(matched, types)
      add(skipped, group.skipped)
      // Slab conditions with objects that no slab group reads: likely filed nowhere.
      add(
        ungrouped,
        ungroupedSlabConditions(document, group.kind).filter(
          (type) => sheets.objects({ typeIds: [type.id] }).length > 0,
        ),
      )
    }
    if (!types.length) continue
    conditions += types.length
    // The choice field of each filter, by its loose name.
    const fieldOf = new Map<string, PdfField | null>()
    for (const filter of query.filters) {
      const key = looseKey(filter.category)
      if (fieldOf.has(key)) continue
      const field = (document.records.fields ?? []).find(
        (candidate) => candidate.kind === 'choice' && looseKey(candidate.name) === key,
      )
      fieldOf.set(key, field ?? null)
      if (!field) {
        const warning = `No field “${filter.category}” in ${document.name}: its ${query.condition} objects are untagged.`
        if (!out.warnings.includes(warning)) out.warnings.push(warning)
      }
    }
    const fieldIds = [
      ...new Set([...fieldOf.values()].flatMap((field) => (field ? [field.id] : []))),
    ]
    const objectsOf = (typeId: string) => sheets.objects({ typeIds: [typeId] })
    if (isEdgeMeasure(query.measure)) {
      for (const type of types)
        for (const object of objectsOf(type.id)) {
          const read = edgeRead(document, object.markup, query, fieldOf)
          if (read.untagged) untagged(document.documentId, object.markup.id)
          sum += read.lengthMm
          objects += read.pieces
        }
      continue
    }
    for (const type of types)
      for (const object of objectsOf(type.id)) {
        if (query.filters.some((filter) => fieldOf.get(looseKey(filter.category)) === null)) {
          untagged(document.documentId, object.markup.id)
          continue
        }
        // Each part's own measures (F6, F18): measured on its piece, at its own Repeat.
        const whole = takeoffMeasures(document, object).find((item) => item.name === measureName)
        for (const part of fieldSplit(document, object.markup, fieldIds)) {
          const measureOf = () =>
            part.share >= 1 - 1e-9
              ? whole
              : takeoffMeasures(document, {
                  ...object,
                  portions: [
                    {
                      real: isTakeoffMarkup(object.markup)
                        ? zonePartQuantities(document, object.markup, { paper: part.paper })
                        : null,
                      share: part.share,
                      part: part.part,
                    },
                  ],
                }).find((item) => item.name === measureName)
          let pass = true
          let missing = false
          for (const filter of query.filters) {
            const field = fieldOf.get(looseKey(filter.category))!
            const resolved = part.values[field.id]
            const names = resolved?.notUsed ? [] : choiceNames(resolved?.value)
            if (!names.length) {
              missing = true
              break
            }
            const same = names.some((name) => looseValue(name) === looseValue(filter.value))
            if (filter.op === '=' ? !same : same) pass = false
          }
          if (missing) {
            untagged(document.documentId, object.markup.id)
            continue
          }
          if (!pass) continue
          const measure = measureOf()
          if (query.measure === 'count') {
            if (measure?.value != null) sum += measure.value
            else if (!counted.has(`${document.documentId}:${object.markup.id}`)) sum += 1
            counted.add(`${document.documentId}:${object.markup.id}`)
          } else if (measure?.value != null) sum += measure.value
          objects++
        }
      }
  }
  const warn = (warning: string) => {
    if (!out.warnings.includes(warning)) out.warnings.push(warning)
  }
  if (!conditions && query.group) {
    if (!out.emptyGroups.includes(query.condition)) out.emptyGroups.push(query.condition)
    warn(
      `group("${query.condition}") matches no condition in the takeoff: read as 0. ${groupHint(query.condition)}`,
    )
  } else if (!conditions) {
    if (!out.unknownConditions.includes(query.condition))
      out.unknownConditions.push(query.condition)
    warn(`No condition “${query.condition}” in the takeoff: read as 0.`)
  }
  if (ungrouped.length)
    warn(
      `Slab conditions in no slab group, not read by group("${query.condition}"): ${ungrouped.map((name) => `“${name}”`).join(', ')}. ${groupHint(query.condition)}`,
    )
  const groupRead = query.group
    ? { group: true as const, matched, ...(skipped.length ? { skipped } : {}) }
    : {}
  if (query.measure === 'count') {
    out.reads.push({ ...query, ...groupRead, value: sum, objects })
    return sum
  }
  const quantity = isEdgeMeasure(query.measure) ? 'length' : query.measure
  const kind = TAKEOFF_QUANTITY_UNITS[quantity]
  const code = metric ? kind.metric : kind.imperial
  const value = takeoffValueInUnit(sum, quantity, findEstimatingUnit(code, ESTIMATING_UNITS)!) ?? 0
  out.reads.push({ ...query, ...groupRead, value, unit: code, objects })
  return { value, units: { [code]: 1 } }
}

/** How the agent puts conditions in group `name`: file them in its folder. */
export const groupHint = (name: string): string =>
  `A group reads the conditions in a family (a takeoff folder) named “${groupFolderName(name)}” (or below it, or in a family whose scheduleKinds name it; slab groups: area conditions with a depth): create the folder and move the project's conditions into it with manage_takeoff_folders (action "create", then "move" with conditionIds and parentId), or give create_condition its family.`

const looseValue = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * The allowance of assumption `entry` on `takeoffs` (`fileAllowanceTakeoff` for an open PDF), with
 * the project's input values of `item` over the guide's. Never throws: a problem is the
 * evaluation's `error`.
 */
export function evaluateAllowance(
  entry: GuideEntry,
  item: { inputs?: Record<string, number> } | undefined,
  takeoffs: readonly AllowanceTakeoff[],
): AllowanceEvaluation {
  const formula = entry.allowance?.formula ?? ''
  const evaluation: AllowanceEvaluation = {
    formula,
    inputs: [],
    missingInputs: [],
    untagged: [],
    reads: [],
    warnings: [],
    unknownConditions: [],
    emptyGroups: [],
  }
  if (!entry.allowance) return { ...evaluation, error: 'This entry has no allowance formula.' }
  const parsed = parseFormula(formula, ALLOWANCE_FORMULA_SYNTAX)
  if (!parsed.ok) return { ...evaluation, error: parsed.error }
  const values = effectiveInputs(entry, item)
  const declared = new Map((entry.inputs ?? []).map((input) => [input.name.toLowerCase(), input]))
  for (const input of entry.inputs ?? []) {
    const value = values[input.name]
    if (value === undefined) evaluation.missingInputs.push(input.name)
    else
      evaluation.inputs.push({
        name: input.name,
        value,
        ...(input.unit ? { unit: input.unit } : {}),
      })
  }
  const metric = isMetric(entry)
  const result = evaluateFormula(
    parsed.ast,
    (name) => {
      const input = declared.get(name.toLowerCase())
      if (!input) return undefined
      const value = values[input.name]
      if (value === undefined) return undefined
      const units = parseUnitText(input.unit)
      return units ? { value, units } : value
    },
    {
      units: ALLOWANCE.units,
      takeoff: (query) => answerCall(takeoffs, query, metric, evaluation),
    },
  )
  if (!result.ok) {
    const missing = evaluation.missingInputs.find((name) => result.error.includes(name))
    return {
      ...evaluation,
      error: missing
        ? `The input ${missing} has no value: set it for this project.`
        : result.error.startsWith('Unknown parameter')
          ? `${result.error}: not an input of this assumption.`
          : result.error,
    }
  }
  if (typeof result.value !== 'number')
    return { ...evaluation, error: 'An allowance gives a number, not text or yes/no.' }
  const unit = unitText(result.unit)
  const named = entry.allowance.unit
  if (unit && named && parseUnitText(named) && looseKey(unit) !== looseKey(named))
    evaluation.warnings.push(`The formula gives ${unit}, the allowance says ${named}.`)
  return { ...evaluation, quantity: result.value, unit: named ?? unit }
}

/**
 * Why an evaluation is not to be saved as Assumed as it is (RY2, RY3), each a short reason; empty
 * when there is none. A group matching no condition always is one; at 0, so are conditions not
 * found and untagged markups (what made it 0 may be a missing tag or name, not the project).
 */
export function allowanceDoubts(evaluation: AllowanceEvaluation): string[] {
  const doubts = evaluation.emptyGroups.map((name) => `group("${name}") matched no condition`)
  if (evaluation.quantity !== 0) return doubts
  for (const name of evaluation.unknownConditions)
    doubts.push(`no condition “${name}” in the takeoff`)
  if (evaluation.untagged.length)
    doubts.push(
      `${evaluation.untagged.length} markup(s) left out with no value in a filtered field`,
    )
  return doubts
}

/** The checklist's saved result of an evaluation that succeeded, at `now`. */
export function allowanceResult(
  evaluation: AllowanceEvaluation,
  now: Date = new Date(),
): ChecklistAllowanceResult | null {
  if (evaluation.quantity === undefined) return null
  return {
    quantity: evaluation.quantity,
    ...(evaluation.unit ? { unit: evaluation.unit } : {}),
    formula: evaluation.formula,
    inputs: structuredClone(evaluation.inputs),
    ...(evaluation.untagged.length ? { untagged: structuredClone(evaluation.untagged) } : {}),
    evaluatedAt: now.toISOString(),
  }
}

/** Whether a saved result still matches a new evaluation (quantity, inputs and untagged). */
export function sameAllowance(
  saved: ChecklistAllowanceResult | undefined,
  evaluation: AllowanceEvaluation,
): boolean {
  if (!saved || evaluation.quantity === undefined)
    return !saved && evaluation.quantity === undefined
  const near = Math.abs(saved.quantity - evaluation.quantity) <= 1e-9 * Math.max(1, saved.quantity)
  return (
    near &&
    saved.formula === evaluation.formula &&
    JSON.stringify(saved.inputs) === JSON.stringify(evaluation.inputs) &&
    (saved.untagged?.length ?? 0) === evaluation.untagged.length
  )
}
