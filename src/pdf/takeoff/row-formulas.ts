/**
 * A condition's formula fields on a workbook row as the workbook shows it (the quantity port's
 * `rowFormulas`): a measured row with the project's corrections in, or a project hand row with its
 * typed measures and values. Worked out with the one function every row's formulas go through
 * (`applyConditionFormulas`), as `hosted-work-items.ts` does for a hosted row, so units, text, tag
 * reads and rates read as on any row; the row's measures by name come first
 * (`FormulaScope.rowMeasure`), over a drawing with no length of its own (`NO_LENGTH`).
 *
 * - **A measured row:** the markup's own values, sizes and edges, as its own read has them. The
 *   reader asks twice, with the drawn measures and with the corrected ones, and adds what each formula
 *   moved by to the drawn figure (`src/takeoff/reader.ts`), so a zone's multiplier stands.
 * - **A hosted row (WE36):** its work items as one of its host condition's rows
 *   (`hostedWorkItemMeasures`), from the row's measures.
 * - **A hand row:** its condition's settings, its typed values over them; no edge, one level.
 */
import type { AgentRowFormulasAsk, AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { PdfDocument } from '../model/document'
import type { PdfFieldValues } from '../model/field'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfFormulaQuantity } from '../model/measurement-type'
import {
  bandSpecOf,
  measurementTypeOf,
  measurementTypeSettings,
  resolveMeasurementSettings,
} from '../measure/chain'
import {
  applyConditionFormulas,
  conditionFormulaFields,
  type FormulaScope,
} from '../measure/condition-formulas'
import type { RealQuantities } from '../measure/quantities'
import { formulaScope } from '../measure/scale'
import { hostedWorkItemMeasures, NO_LENGTH } from './hosted-work-items'

const fold = (name: string) => name.trim().toLowerCase()

const MEASURE_OF: Readonly<Record<PdfFormulaQuantity, AgentTakeoffMeasure['quantity']>> = {
  length: 'length',
  area: 'area',
  volume: 'volume',
  count: 'count',
  number: 'number',
}

/**
 * The formula fields of `ask`'s condition on the row it describes, each by its field's name (a
 * hosted ask: the host's work items); `markup` is the markup of `ask.markupId`, null for a hand row.
 * Empty where the condition is gone, or a markup asked for is not found.
 */
export function rowFormulaMeasures(
  document: Pick<PdfDocument, 'records'>,
  ask: AgentRowFormulasAsk,
  markup: PdfMeasurementMarkup | null,
): AgentTakeoffMeasure[] {
  if (ask.markupId !== undefined && !markup) return []
  const measures = ask.measures.filter(
    (measure): measure is { name: string; value: number } =>
      typeof measure.value === 'number' && Number.isFinite(measure.value),
  )
  if (markup && ask.hostConditionId)
    return hostedWorkItemMeasures(
      document,
      markup,
      ask.hostConditionId,
      ask.cells ?? [],
      measures.map(({ name, value }) => ({ name, quantity: 'number', value })),
    )
  const type = markup
    ? measurementTypeOf(document as PdfDocument, markup)
    : document.records.measurementTypes.find((entry) => entry.id === ask.conditionId)
  if (!type) return []
  const values = new Map(measures.map(({ name, value }) => [fold(name), value]))
  const typed = (ask.fields ?? {}) as PdfFieldValues
  let scope: FormulaScope
  if (markup) {
    const settings = resolveMeasurementSettings(document, markup)
    // One row's read, not a share of a whole object's rows (OP11): its measures are the row's.
    const { rowsWhole: _whole, ...base } = formulaScope(document, settings, markup, null)
    scope = { ...base, own: { ...base.own, ...typed } }
  } else {
    const settings = measurementTypeSettings(type, undefined, undefined, typed, document.records)
    scope = {
      type: settings.type,
      setup: document.records,
      own: typed,
      depthMm: settings.quantities.depthMm,
      heightMm: settings.quantities.heightMm,
      deductMm: settings.quantities.deductMm,
      wastePercent: settings.quantities.wastePercent,
      band: bandSpecOf(settings.type, null),
      footprint: null,
      edgeLengthByTag: () => 0,
      firstLevelShare: () => 1,
    }
  }
  const real = applyConditionFormulas(structuredClone(NO_LENGTH) as RealQuantities, {
    ...scope,
    rowMeasure: (name) => values.get(fold(name)),
  })
  return conditionFormulaFields(scope.type, document.records).map((formula) => {
    const value = real.formulas?.[formula.name]
    return {
      name: formula.name,
      quantity: MEASURE_OF[formula.quantity],
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
    }
  })
}
