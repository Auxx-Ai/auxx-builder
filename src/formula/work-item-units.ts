/**
 * A work item's formula converts units as written, as an assembly's formula does: `[Area] *
 * [Thickness]` in a CY work item gives cubic yards, `[Area] * [Rebar density]` (lb/sf) in an LB
 * work item gives pounds.
 *
 * Only for a field carrying `workItem`: every other takeoff formula keeps PO32 to PO35, its value the
 * engine's over the drawing's base numbers with nothing converted (`formula-units.ts`).
 *
 * - Each name reads with its unit: a measure or a quantity field in its base part (`mm`, `mm2`, `mm3`,
 *   `ea`; `takeoffBaseUnit`), a number field in the unit it is written in (`lb/sf`), as
 *   `formulaReadKinds` tells it in its `workItem` mode. The engine converts as it multiplies, adds and
 *   compares (`evaluateFormula` with this registry).
 * - The registry knows the base parts, the estimating units (`ESTIMATING_UNITS`, `STANDARD_UNITS`) and
 *   any rate of two of them (`lb/sf`, `lb/cy`, `sf/cy`), case aside. A unit it does not know (`bags`)
 *   reads as a plain number.
 * - The result converts to the work item's stored number: its base part where its `quantity` is one
 *   (a volume field holds mm³), else its `unit` where the registry knows it (an LB number holds
 *   pounds), else it stays as written. A result of another dimension stays as written too, and the
 *   check refuses it as it is typed (`checkWorkItemFormulaUnits`).
 */
import {
  evaluateFormula,
  type FormulaNode,
  type FormulaUnit,
  type FormulaUnitInfo,
  formulaUnitDimension,
  formulaValueInUnit,
  type FormulaValue,
  sameDimension,
} from './formula'
import {
  checkFormulaUnits,
  type FormulaReadKind,
  type FormulaUnitCheck,
  takeoffBaseUnit,
  type TakeoffBaseQuantity,
} from './formula-units'
import {
  ESTIMATING_UNITS,
  type EstimatingUnit,
  findEstimatingUnit,
  formulaUnitOf,
  STANDARD_UNITS,
} from '../units/estimating'

/** What a work item's number is: `quantity` as `PdfField.quantity`, `unit` its label. */
export interface WorkItemTarget {
  quantity?: string
  unit?: string
}

/**
 * What a name of a work item's formula reads: its value and its unit, a base quantity (`area`), a
 * registry code (`lb/sf`) or a unit of codes (`formulaReadKinds`). No unit: a plain number.
 */
export interface WorkItemRead {
  value: FormulaValue
  unit?: FormulaReadKind | TakeoffBaseQuantity | string
}

const BASE_CODE: Readonly<Record<TakeoffBaseQuantity, string>> = {
  length: 'mm',
  area: 'mm2',
  volume: 'mm3',
  count: 'ea',
}

const isBaseQuantity = (quantity: string | undefined): quantity is TakeoffBaseQuantity =>
  quantity !== undefined && Object.hasOwn(BASE_CODE, quantity)

const REGISTRY: readonly EstimatingUnit[] = [...ESTIMATING_UNITS, ...STANDARD_UNITS]

/** A code as the registry keys it: case, spaces and the superscripts aside (`SF`, `m²`, `lb / sf`). */
const codeKey = (code: string) =>
  code.trim().toLowerCase().replace(/\s+/g, '').replace(/²/g, '2').replace(/³/g, '3')

const known = new Map<string, FormulaUnitInfo | undefined>()

/** One registry code, not a rate: a base part or an estimating unit. */
function simpleUnit(code: string): FormulaUnitInfo | undefined {
  const base = takeoffBaseUnit(code)
  if (base) return base
  const unit = findEstimatingUnit(code, REGISTRY)
  return unit ? formulaUnitOf(unit) : undefined
}

/**
 * The work items' unit registry (`EvaluateFormulaOptions.units`): the base parts, the estimating units
 * and a rate of two of them. Undefined for a code it does not know.
 */
export function workItemUnit(code: string): FormulaUnitInfo | undefined {
  const key = codeKey(code)
  if (known.has(key)) return known.get(key)
  let info = simpleUnit(key)
  if (!info) {
    const parts = key.split('/')
    const [top, bottom] = parts.length === 2 ? parts.map(simpleUnit) : []
    if (top && bottom && !top.asWritten && !bottom.asWritten) {
      const dimension: Record<string, number> = { ...top.dimension }
      for (const [name, power] of Object.entries(bottom.dimension))
        dimension[name] = (dimension[name] ?? 0) - power
      for (const name of Object.keys(dimension)) if (dimension[name] === 0) delete dimension[name]
      info = { dimension, toBase: (top.toBase ?? 1) / (bottom.toBase ?? 1) }
    }
  }
  known.set(key, info)
  return info
}

/** The registry's key of `unit` when it converts (no `asWritten`); undefined for a label it cannot. */
export function workItemUnitCode(unit: string | undefined): string | undefined {
  if (!unit?.trim()) return undefined
  const info = workItemUnit(unit)
  return info && !info.asWritten ? codeKey(unit) : undefined
}

/** The code a work item's result converts to (see the header); undefined: it stays as written. */
export function workItemTargetCode(target: WorkItemTarget): string | undefined {
  return isBaseQuantity(target.quantity)
    ? BASE_CODE[target.quantity]
    : workItemUnitCode(target.unit)
}

/** A read's unit as powers of registry codes; undefined for none. */
function unitOfRead(unit: WorkItemRead['unit']): FormulaUnit | undefined {
  if (unit === undefined || unit === 'unknown') return undefined
  if (typeof unit === 'object') return Object.keys(unit).length ? unit : undefined
  if (isBaseQuantity(unit)) return { [BASE_CODE[unit]]: 1 }
  const code = workItemUnitCode(unit)
  return code ? { [code]: 1 } : undefined
}

/**
 * The value of a work item's formula: names read with their units (`read`; undefined: the name has
 * none, and the formula none), the engine converting as written, and the result in `target`'s number.
 */
export function workItemFormulaValue(
  ast: FormulaNode,
  read: (name: string) => WorkItemRead | undefined,
  target: WorkItemTarget,
): { ok: true; value: FormulaValue } | { ok: false; error: string } {
  const result = evaluateFormula(
    ast,
    (name) => {
      const held = read(name)
      if (!held) return undefined
      if (typeof held.value !== 'number') return held.value
      const units = unitOfRead(held.unit)
      return units ? { value: held.value, units } : held.value
    },
    { units: workItemUnit },
  )
  if (!result.ok) return result
  if (typeof result.value !== 'number') return { ok: true, value: result.value }
  const code = workItemTargetCode(target)
  const converted =
    code === undefined
      ? undefined
      : formulaValueInUnit(result.value, result.unit, code, workItemUnit)
  return { ok: true, value: converted ?? result.value }
}

/** What a dimension is called in a sentence. */
function describeDimension(dimension: Readonly<Record<string, number>>): string {
  const names = Object.keys(dimension)
  if (!names.length) return 'a plain number'
  if (names.length === 1 && names[0] === 'length')
    return dimension.length === 1
      ? 'a length'
      : dimension.length === 2
        ? 'an area'
        : dimension.length === 3
          ? 'a volume'
          : 'a rate'
  if (names.length === 1 && dimension[names[0]] === 1) {
    if (names[0] === 'mass') return 'a weight'
    if (names[0] === 'time') return 'a time'
  }
  return 'a rate'
}

/** The unit to offer for a dimension, in the target's system. */
function suggestedUnit(
  dimension: Readonly<Record<string, number>>,
  metric: boolean,
): string | null {
  const names = Object.keys(dimension)
  if (names.length !== 1) return null
  const [name] = names
  const power = dimension[name]
  if (name === 'length')
    return (
      (metric ? { 1: 'M', 2: 'M2', 3: 'M3' } : { 1: 'LF', 2: 'SF', 3: 'CY' })[power as 1 | 2 | 3] ??
      null
    )
  if (name === 'mass' && power === 1) return metric ? 'KG' : 'LB'
  if (name === 'time' && power === 1) return 'HR'
  return null
}

/** How the target's unit reads in the message: as written, upper case, or its quantity's own. */
function targetLabel(target: WorkItemTarget): string {
  if (target.unit?.trim()) return target.unit.trim().toUpperCase()
  return isBaseQuantity(target.quantity)
    ? ({ length: 'LF', area: 'SF', volume: 'CY', count: 'EA' } as const)[target.quantity]
    : ''
}

/**
 * The formula box's words for a result of another dimension than the work item's unit (mockup, cases,
 * screen A): "This gives a volume, and the unit is SF. Change the unit to CY, or the formula."
 */
export function workItemUnitMessage(
  gives: Readonly<Record<string, number>>,
  target: WorkItemTarget,
): string {
  const code = target.unit ? workItemUnitCode(target.unit) : undefined
  const metric = !!code && findEstimatingUnit(code, REGISTRY)?.system === 'metric'
  const offer = suggestedUnit(gives, metric)
  return `This gives ${describeDimension(gives)}, and the unit is ${targetLabel(target)}. Change the unit${offer ? ` to ${offer}` : ''}, or the formula.`
}

/**
 * The unit check of a work item's formula (PO32 in its `workItem` mode): what converts is not refused
 * (`[Area] * [Rebar density]` meets pounds), PO35's bare-number rule still applies, and a result of
 * another dimension than the work item's is refused (`workItemUnitMessage`). A plain number or a count
 * stays as written, and a unit the registry cannot convert refuses nothing. `kindOf` is
 * `formulaReadKinds` with `{ workItem: true }`.
 */
export function checkWorkItemFormulaUnits(
  ast: FormulaNode,
  kindOf: (name: string) => FormulaReadKind,
  target: WorkItemTarget,
): FormulaUnitCheck {
  const check = checkFormulaUnits(ast, kindOf, { units: workItemUnit })
  if (!check.ok || check.unit === 'unknown') return check
  const code = workItemTargetCode(target)
  if (code === undefined) return check
  const gives = formulaUnitDimension(check.unit, workItemUnit).dimension
  if (!Object.keys(gives).length) return check
  const wants = formulaUnitDimension({ [code]: 1 }, workItemUnit).dimension
  if (sameDimension(gives, wants)) return check
  return { ok: false, error: workItemUnitMessage(gives, target), unit: check.unit }
}
