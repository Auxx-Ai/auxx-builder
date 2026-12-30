/**
 * The hint after a paste: `Save to condition instead`. After a paste reaching many items of one
 * condition, each value it wrote can become the condition's default and leave the items. Nothing is
 * undone by hand: the save runs over what the paste wrote, in its own undo step. A field reaches
 * only the targets that took it, as a paste may skip some (CA15); `Rows` never goes
 * (`saveToConditionPlan`), so a table stays as pasted.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import {
  type PdfCopyFieldsTarget,
  type PdfFieldPastePlan,
  saveToConditionHint,
} from './copy-fields'
import { type MarkupCommandOptions, refuse } from './markups'
import {
  SAVE_TO_CONDITION_REFUSED_MESSAGE,
  saveToConditionMutation,
  saveToConditionPlan,
  saveToConditionWarning,
} from './save-to-condition'

/** One field the paste wrote, on the targets that took it. */
export interface PdfPasteSave {
  fieldId: string
  target: PdfCopyFieldsTarget
}

/** What the hint offers. Plain data, kept after the paste for its action. */
export interface PdfPasteSaveOffer {
  /** The condition. */
  name: string
  /** How many items took the paste. */
  items: number
  saves: PdfPasteSave[]
  /** What the save would also change; null: nothing to warn of (`saveToConditionWarning`). */
  warning: string | null
}

/** What `plan` wrote, field by field. */
function pasteSaves(plan: Pick<PdfFieldPastePlan, 'writes'>): PdfPasteSave[] {
  const byField = new Map<string, PdfPasteSave>()
  for (const { target, values } of plan.writes)
    for (const fieldId of Object.keys(values)) {
      const known = byField.get(fieldId)
      if (!known) byField.set(fieldId, { fieldId, target })
      else if (known.target.kind === 'markups' && target.kind === 'markups')
        known.target = { kind: 'markups', ids: [...known.target.ids, ...target.ids] }
      // Items that took different fields are written apart (`planFieldPaste`).
      else if (known.target.kind === 'items' && target.kind === 'items')
        known.target = {
          ...known.target,
          pointIndexes: [...known.target.pointIndexes, ...target.pointIndexes].sort(
            (a, b) => a - b,
          ),
        }
    }
  return [...byField.values()]
}

/**
 * The hint for `plan`, from `document` as the paste left it; null when it is not many items of one
 * condition (`saveToConditionHint`) or no field it wrote can be saved.
 */
export function pasteSaveToConditionOffer(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  plan: Pick<PdfFieldPastePlan, 'writes' | 'writtenMarkupIds' | 'targetsWritten'>,
): PdfPasteSaveOffer | null {
  const hint = saveToConditionHint(document, plan)
  if (!hint) return null
  const offered = pasteSaves(plan).flatMap((save) => {
    const saving = saveToConditionPlan(document, save.target, save.fieldId)
    return saving ? [{ save, saving }] : []
  })
  if (!offered.length) return null
  return {
    name: hint.name,
    items: hint.items,
    saves: offered.map(({ save }) => save),
    warning: saveToConditionWarning({
      name: hint.name,
      others: Math.max(...offered.map(({ saving }) => saving.others)),
      replacesFormula: offered.some(({ saving }) => saving.replacesFormula),
    }),
  }
}

/**
 * Saves `saves` to their condition, one undo step of its own. A field no longer offered (it has been
 * edited since) stays as it is; refused when none is left.
 */
export function pasteSaveToConditionMutation(
  saves: readonly PdfPasteSave[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let saved = 0
    for (const { fieldId, target } of saves) {
      if (!saveToConditionPlan(candidate, target, fieldId)) continue
      saveToConditionMutation(target, [fieldId], options)(candidate, base)
      saved++
    }
    if (!saved) refuse(SAVE_TO_CONDITION_REFUSED_MESSAGE)
  }
}
