/**
 * Hole measures by value (`edge-lengths.ts` is the pattern): `Hole count · <field>: <value>`, `Hole
 * area · …`, `Hole perimeter · …` and `Untagged hole count`, `area` and `perimeter`, as pure
 * queries for the quantity port, the estimate link and the totals.
 *
 * - **A hole** is `RealQuantities.holes`: a part holds the holes whose center it holds, whole (`zone-
 *   split.ts`), a seam notch its share. A hole's value comes from `holeFieldValue` (HF7).
 * - **Repeat and copies** multiply as every quantity does (`multiplierFactor` over the same pick as the
 *   measures of `drawing-measures.ts`), not by edge tags' Repeat-only rule (HF11, WB45).
 * - **Tags:** a hole with two values of a field counts in both. Untagged is a hole with no value in any
 *   holes field that reaches its family, as an edge with no tag at all.
 * - **Every choice of a holes field that reaches is given, 0 where no hole holds it,** so a formula
 *   reading one still reads when the row is corrected (`rowFormulaMoves`, HF-0 item 3).
 *
 * Real values are millimetres, neat (no waste). Nothing here is saved.
 */
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import {
  HOLE_MEASURE_KINDS,
  HOLE_MEASURE_QUANTITIES,
  type HoleMeasureKind,
  holeMeasureName,
  untaggedHoleMeasureName,
} from '../../project-records/hole-measures'
import { holeMeasureOf, holeValueHolds } from '../measure/hole-read'
import type { RealHole, RealQuantities } from '../measure/quantities'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldValue } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { holeFieldValue } from './field-values'
import { holeFieldsOf } from './field-list'
import { multiplierFactor, type ObjectMultiplier } from './multiplier'

/** What a hole holds of each holes field, worked out once per hole (by `PaperHole.loop`). */
function holeValueReader(
  document: PdfDocument,
  markup: PdfMarkup,
): (loop: number, fieldId: string) => PdfFieldValue | null {
  const known = new Map<string, PdfFieldValue | null>()
  return (loop, fieldId) => {
    const key = `${loop}\n${fieldId}`
    if (known.has(key)) return known.get(key) ?? null
    const { value } = holeFieldValue(document, markup, loop, fieldId)
    known.set(key, value)
    return value
  }
}

const sumOf = (
  reals: readonly RealQuantities[],
  multiplier: ObjectMultiplier | null,
  pick: (real: RealQuantities) => number | undefined,
): number => {
  const sum = reals.reduce((total, real) => total + (pick(real) ?? 0), 0)
  return multiplier ? sum * multiplierFactor(multiplier, pick) : sum
}

/**
 * The hole measures by value of `markup` from the real quantities of its pieces (a part's, or the
 * whole object's), each multiplied by `multiplier` as `partSums` multiplies a quantity. Empty for an
 * object with no holes list (no area, or no scale) or with no holes field reaching it.
 */
export function holeValueMeasures(
  document: PdfDocument,
  markup: PdfMarkup,
  reals: readonly RealQuantities[],
  multiplier: ObjectMultiplier | null,
): AgentTakeoffMeasure[] {
  if (!reals.length || reals.some((real) => !real.holes)) return []
  const fields = holeFieldsOf(document, markup)
  if (!fields.length) return []
  const valueOf = holeValueReader(document, markup)
  const total = (kind: HoleMeasureKind, counts: (hole: RealHole) => boolean) =>
    sumOf(reals, multiplier, (real) =>
      real.holes
        ? real.holes.reduce(
            (sum, hole) => (counts(hole) ? sum + holeMeasureOf(hole, kind) : sum),
            0,
          )
        : undefined,
    )
  const out: AgentTakeoffMeasure[] = []
  for (const kind of HOLE_MEASURE_KINDS) {
    const quantity = HOLE_MEASURE_QUANTITIES[kind]
    for (const field of fields as PdfField[])
      for (const choice of field.choices ?? [])
        out.push({
          name: holeMeasureName(kind, field.name, choice.name),
          quantity,
          value: total(kind, (hole) => holeValueHolds(valueOf(hole.loop, field.id), choice.name)),
        })
    out.push({
      name: untaggedHoleMeasureName(kind),
      quantity,
      value: total(kind, (hole) =>
        fields.every((field) => {
          const value = valueOf(hole.loop, field.id)
          return value === null || (Array.isArray(value) && !value.length)
        }),
      ),
    })
  }
  return out
}
