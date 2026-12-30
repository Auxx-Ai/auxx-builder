/**
 * Allowances as takeoff ("Resolving an item as Assumed evaluates the formula and writes the result
 * as a takeoff quantity (an allowance row of the assumption's condition, bound to the estimate like
 * any other)").
 *
 * No saved row is written: an Assumed item's allowance is evaluated **live** on the takeoff when the
 * estimate asks for its condition (`AgentQuantitySource.condition`), so taking off more edges or
 * retagging one changes the bound quantity at once and the estimate's sync shows it (E5). The row
 * belongs to the condition the allowance names (`allowance.condition`, the guide's or the project
 * layer's) in the first PDF of the takeoff that has a condition of that name (the Set's member
 * order), so a Set counts it once. An allowance without a condition stays on the checklist only.
 */
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { GuideDocument, TakeoffGuideState } from '../../guides'
import { pdfMembers, type ProjectDocument } from '../../persistence/project-document'
import {
  ESTIMATING_UNITS,
  findEstimatingUnit,
  TAKEOFF_QUANTITY_KINDS,
  TAKEOFF_QUANTITY_UNITS,
  type TakeoffQuantityKind,
} from '../../units/estimating'
import type { PdfDocument } from '../model/document'
import { isTakeoffKind } from '../model/takeoff'
import { evaluateAllowance, fileAllowanceTakeoff, looseKey } from './allowance'
import { mergeGuideStates, takeoffGuides } from './checklist'

/** An allowance row of a condition: the Assumed item and its live result. */
export interface ConditionAllowance {
  itemId: string
  title: string
  quantity: number
  unit?: string
  /** How the row adds to the condition's measures (mm, mm², mm³, a count, or a plain number). */
  measure: AgentTakeoffMeasure
}

/** What the rows need to read. */
export interface AllowanceTakeoffDeps {
  projectsContaining(documentId: string): Promise<readonly { id: string }[]>
  readProject(id: string): Promise<ProjectDocument>
  /** A PDF of the takeoff as stored (or open), or null. */
  readDocument(id: string): Promise<PdfDocument | null>
  guides(): Promise<GuideDocument[]>
}

const MM_POWER: Record<string, number> = { length: 1, area: 2, volume: 3 }

/** The measure a result in `unit` adds to: a takeoff quantity in mm^n, a count, else a number. */
function measureOf(quantity: number, unit: string | undefined): AgentTakeoffMeasure {
  const found = unit ? findEstimatingUnit(unit, ESTIMATING_UNITS) : undefined
  if (found?.dimension === 'count') return { name: 'Allowance', quantity: 'count', value: quantity }
  const kind = TAKEOFF_QUANTITY_KINDS.find(
    (candidate): candidate is TakeoffQuantityKind =>
      candidate !== 'wall-area' && TAKEOFF_QUANTITY_UNITS[candidate].dimension === found?.dimension,
  )
  if (found && kind && found.toBase !== undefined) {
    const power = MM_POWER[TAKEOFF_QUANTITY_UNITS[kind].dimension]
    return {
      name: 'Allowance',
      quantity: kind,
      value: (quantity * found.toBase) / 1e-3 ** power,
    }
  }
  return { name: 'Allowance', quantity: 'number', value: quantity }
}

const hasCondition = (document: PdfDocument, key: string) =>
  document.records.measurementTypes.some(
    (type) => isTakeoffKind(type.kind) && looseKey(type.name) === key,
  )

/**
 * The allowance rows of condition `conditionName` of `document`: every Assumed item of its
 * takeoff's checklist whose allowance names that condition, when `document` is the first PDF of
 * the takeoff with it. Empty when there are none (cheap: the checklist is read before any PDF).
 */
export async function conditionAllowances(
  document: PdfDocument,
  conditionName: string,
  deps: AllowanceTakeoffDeps,
): Promise<ConditionAllowance[]> {
  const sets = await deps.projectsContaining(document.documentId).catch(() => [])
  let set: ProjectDocument | null = null
  if (sets.length === 1) set = await deps.readProject(sets[0].id).catch(() => null)
  const state: TakeoffGuideState | undefined = set
    ? mergeGuideStates(set.guides, document.records.guides)
    : document.records.guides
  const assumed = state?.checklist?.items.filter((item) => item.status === 'assumed') ?? []
  if (!assumed.length) return []
  const key = looseKey(conditionName)
  const guides = takeoffGuides({ company: await deps.guides().catch(() => []), state })
  const entries = assumed.flatMap((item) => {
    const entry = guides
      .find((guide) => guide.discipline === item.discipline)
      ?.entries.find((merged) => merged.entry.id === item.entryId && !merged.off)?.entry
    return entry?.allowance?.condition && looseKey(entry.allowance.condition) === key
      ? [{ item, entry }]
      : []
  })
  if (!entries.length) return []
  // The PDFs of the takeoff, this one first read live; the home of the row is the first in order.
  const ids = set
    ? [...new Set(pdfMembers(set).map((member) => member.documentId))]
    : [document.documentId]
  if (!ids.includes(document.documentId)) ids.unshift(document.documentId)
  const documents: PdfDocument[] = []
  for (const id of ids) {
    const read = id === document.documentId ? document : await deps.readDocument(id)
    if (read) documents.push(read)
  }
  const home = documents.find((candidate) => hasCondition(candidate, key))
  if (home?.documentId !== document.documentId) return []
  return entries.flatMap(({ item, entry }) => {
    const evaluation = evaluateAllowance(entry, item, documents.map(fileAllowanceTakeoff))
    if (evaluation.quantity === undefined) return []
    return [
      {
        itemId: item.id,
        title: entry.title,
        quantity: evaluation.quantity,
        ...(evaluation.unit ? { unit: evaluation.unit } : {}),
        measure: measureOf(evaluation.quantity, evaluation.unit),
      },
    ]
  })
}

/**
 * `measures` with the rows added: each row's own `Allowance` measure (summed), and its value added
 * to the condition's measure of the same quantity (`Count`, `Length`, `Area`, `Volume`), so a
 * binding by dimension reads the allowance with the drawn takeoff.
 */
export function withAllowanceMeasures(
  measures: readonly AgentTakeoffMeasure[],
  rows: readonly ConditionAllowance[],
): AgentTakeoffMeasure[] {
  if (!rows.length) return [...measures]
  const out = measures.map((measure) => ({ ...measure }))
  const NAME: Record<string, string> = {
    count: 'Count',
    length: 'Length',
    area: 'Area',
    volume: 'Volume',
  }
  let allowance: AgentTakeoffMeasure | undefined
  for (const row of rows) {
    const name = NAME[row.measure.quantity]
    if (name) {
      const target = out.find((measure) => measure.name === name)
      if (target) target.value = (target.value ?? 0) + (row.measure.value ?? 0)
      else out.push({ name, quantity: row.measure.quantity, value: row.measure.value })
    }
    if (!allowance) {
      allowance = { ...row.measure }
      out.push(allowance)
    } else if (allowance.quantity === row.measure.quantity)
      allowance.value = (allowance.value ?? 0) + (row.measure.value ?? 0)
  }
  return out
}
