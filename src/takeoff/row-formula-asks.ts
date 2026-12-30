/**
 * What the reader asks the quantity port's `rowFormulas` so a row's calculated fields and work
 * items are worked out from the row as the workbook shows it, and what it makes of the answers. The
 * formulas run on the PDF side's one evaluator (`row-formulas.ts` there); nothing is evaluated
 * here.
 *
 * - **A corrected measured row** is asked twice, with the drawn measures and with the corrected ones,
 *   and each formula moves by the difference, added to the drawing's figure (`correctionsOver`), so a
 *   zone's multiplier, already in that figure, stands, and an uncorrected row is never asked. A hosted
 *   row (WE36) is asked twice more, for its work items as one of its host condition's rows.
 * - **A project hand row** is asked once, with its typed measures and values.
 */
import type { AgentMarkupPart, AgentRowFormulasAsk } from '../agent/core/quantities'
import { FIXED_INPUT_NAMES, OLD_DEPTH_NAME } from '../project-records/fixed-fields'
import {
  correctionsOver,
  type ProjectHandRow,
  type ProjectTakeoffCorrection,
  sameMeasureName,
} from '../project-records/takeoff-rows'

const fold = (name: string) => name.trim().toLowerCase()

/** A planned pair of asks: drawn first, corrected second (indexes into the scope's asks). */
export interface RowFormulaPair {
  drawn: number
  corrected: number
}

/** The asks of one corrected part: its own condition's formulas, and a hosted part's work items. */
export interface CorrectedPartAsks {
  own: [AgentRowFormulasAsk, AgentRowFormulasAsk]
  hosted?: [AgentRowFormulasAsk, AgentRowFormulasAsk]
}

/**
 * The asks of `part` under its row's corrections `own` (`rowCorrections`), or null when none reaches
 * a measure it gives. An input's measure stays with the inputs, as on the row (`measuredRow`).
 */
export function correctedPartAsks(
  part: AgentMarkupPart,
  own: readonly ProjectTakeoffCorrection[],
): CorrectedPartAsks | null {
  if (!own.length) return null
  const fix = correctionsOver(own)
  const inputs = [...(part.inputs ?? []), ...(part.quietInputs ?? [])].map((input) => input.name)
  const drawn = (part.measures ?? []).map(({ name, value }) => ({ name, value }))
  let moved = false
  const corrected = drawn.map((measure) => {
    if (inputs.some((name) => sameMeasureName(name, measure.name))) return measure
    const held = fix(measure.name, measure.value)
    if (!held) return measure
    moved = true
    return { name: measure.name, value: held.value }
  })
  // A corrected formula field is what a formula reading it reads; its own figure is the row's.
  for (const formula of part.formulas ?? []) {
    const held = fix(formula.name, formula.value)
    if (!held) continue
    moved = true
    corrected.push({ name: formula.name, value: held.value })
  }
  if (!moved) return null
  const base = { conditionId: part.conditionId, markupId: part.markupId }
  return {
    own: [
      { ...base, measures: drawn },
      { ...base, measures: corrected },
    ],
    ...(part.hostConditionId && part.hostedWorkItems?.length
      ? {
          hosted: [
            {
              ...base,
              hostConditionId: part.hostConditionId,
              cells: part.fields ?? [],
              measures: drawn,
            },
            {
              ...base,
              hostConditionId: part.hostConditionId,
              cells: part.fields ?? [],
              measures: corrected,
            },
          ],
        }
      : {}),
  }
}

/** What each formula moved by between a drawn and a corrected answer, by lower-case name. */
export function formulaMovesOf(
  pairs: readonly (readonly [
    readonly { name: string; value: number | null }[],
    readonly { name: string; value: number | null }[],
  ])[],
): Map<string, number> {
  const moves = new Map<string, number>()
  for (const [drawn, corrected] of pairs)
    for (const now of corrected) {
      const was = drawn.find((entry) => entry.name === now.name)
      if (typeof now.value !== 'number' || typeof was?.value !== 'number') continue
      const by = now.value - was.value
      if (by) moves.set(fold(now.name), by)
      else moves.delete(fold(now.name))
    }
  return moves
}

/** The ask of hand row `hand`: its typed measures (a saved Depth is Thickness) and values. */
export function handRowAsk(hand: ProjectHandRow): AgentRowFormulasAsk {
  return {
    conditionId: hand.conditionId,
    measures: Object.entries(hand.measures ?? {}).map(([name, measure]) => ({
      name: fold(name) === fold(OLD_DEPTH_NAME) ? FIXED_INPUT_NAMES.depthMm : name,
      value: measure.value,
    })),
    ...(hand.fields ? { fields: hand.fields } : {}),
  }
}
