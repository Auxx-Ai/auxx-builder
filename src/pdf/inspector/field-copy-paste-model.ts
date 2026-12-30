/**
 * What Copy fields and Paste fields work out, pure: whether each is offered and why not, the words,
 * which ticks to remember, and a paste with its report. `field-copy-paste.tsx` draws them on the
 * Fields card and the Inspector.
 */
import {
  copiedFieldsOf,
  copiedFieldsReach,
  isCopyFieldsTarget,
  pasteCopiedFieldsMutation,
  type PdfCopiedField,
  type PdfCopiedFields,
  type PdfCopyFieldsTarget,
  type PdfFieldPastePlan,
  rowsGiveCopiedFields,
} from '../commands/copy-fields'
import type { PdfFieldTarget } from '../commands/fields'
import {
  pasteSaveToConditionOffer,
  type PdfPasteSaveOffer,
} from '../commands/paste-save-to-condition'
import type { PdfDocument } from '../model/document'
import { type PdfCopyFieldTicks, withCopiedFieldTick } from '../settings/copy-field-ticks'
import type { PdfFieldRows } from './field-rows'
import type { PdfRunCommand } from './run-command'

type PdfFieldCopySource = Pick<PdfDocument, 'documentId' | 'records' | 'pages'>

/** Copy fields' state: a sample to copy, or why not. */
export type PdfFieldCopyState =
  | { sample: PdfCopiedFields; reason: null }
  | { sample: null; reason: string }

export const COPY_SEVERAL_OBJECTS = 'Select one object to copy its fields.'
export const COPY_SEVERAL_ITEMS = 'Select one item to copy its fields.'
export const COPY_NO_ANSWERS = 'This shows no answers to copy.'
export const PASTE_NOTHING_COPIED = 'No fields copied yet.'
export const PASTE_OTHER_PROJECT = 'Copied in another project. Fields paste only within a project.'
export const PASTE_OTHER_PDF = 'Copied in another PDF. Fields reach other PDFs only in a project.'
export const SAVE_TO_CONDITION_INSTEAD = 'Save to condition instead'

const counted = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

/** Why several of a target's objects or items are not copied, or null. */
const copySeveralReason = (target: PdfCopyFieldsTarget): string | null =>
  target.kind === 'markups' && target.ids.length > 1
    ? COPY_SEVERAL_OBJECTS
    : target.kind === 'items' && target.pointIndexes.length > 1
      ? COPY_SEVERAL_ITEMS
      : null

/**
 * Copy fields on `target`, with the sample to copy; null: not offered at all, an edge or a segment
 * (CA2, CA6). Several sources are refused here though a sample could hold what they share: "the source"
 * should be one thing. Builds the rows and the sample, so a click asks this: what the surfaces show
 * while it is not clicked is `fieldCopyOffer`.
 */
export function fieldCopyState(
  document: PdfFieldCopySource,
  target: PdfFieldTarget,
  projectId: string | null,
): PdfFieldCopyState | null {
  if (!isCopyFieldsTarget(target)) return null
  const several = copySeveralReason(target)
  if (several) return { sample: null, reason: several }
  const sample = copiedFieldsOf(document, target, projectId)
  return sample ? { sample, reason: null } : { sample: null, reason: COPY_NO_ANSWERS }
}

/**
 * What the surfaces show of `fieldCopyState` for `rows`, without building a sample: whether Copy fields
 * is offered (null: not), and why it is disabled. Read on each selection from the rows in hand. The
 * reason does not depend on the project, which only a sample records.
 */
export function fieldCopyOffer(
  document: PdfFieldCopySource,
  rows: PdfFieldRows,
): { reason: string | null } | null {
  const { target } = rows
  if (!isCopyFieldsTarget(target)) return null
  const several = copySeveralReason(target)
  if (several) return { reason: several }
  return { reason: rowsGiveCopiedFields(document, rows) ? null : COPY_NO_ANSWERS }
}

/** Why Paste fields is not available here (CA7), or null. */
export function fieldPasteReason(
  sample: PdfCopiedFields | null,
  here: { documentId: string; projectId: string | null },
): string | null {
  if (!sample) return PASTE_NOTHING_COPIED
  if (copiedFieldsReach(sample, here)) return null
  return sample.source.projectId ? PASTE_OTHER_PROJECT : PASTE_OTHER_PDF
}

/** The confirmation of a copy: "Copied 5 fields from Slab 200". */
export const fieldsCopiedText = (sample: Pick<PdfCopiedFields, 'entries' | 'source'>): string =>
  `Copied ${counted(sample.entries.length, 'field')}${sample.source.place ? ` from ${sample.source.place}` : ''}`

/** The popover's footer button: "Paste 5 fields on 3". */
export const pasteFieldsLabel = (
  plan: Pick<PdfFieldPastePlan, 'fieldsWritten' | 'targetsWritten'>,
): string =>
  plan.fieldsWritten
    ? `Paste ${counted(plan.fieldsWritten, 'field')} on ${plan.targetsWritten}`
    : 'Paste fields'

/** Whether the popover says the report above its button: only what the button's words leave out. */
export const pasteReportShown = (
  plan: Pick<PdfFieldPastePlan, 'fieldsWritten' | 'fieldsAlreadySet' | 'lockedTargets' | 'skips'>,
): boolean =>
  !plan.fieldsWritten ||
  plan.fieldsAlreadySet > 0 ||
  plan.lockedTargets > 0 ||
  plan.skips.length > 0

/** `remembered` after the list's ticks went from `before` to `after`. */
export function rememberedAfterTicks(
  remembered: PdfCopyFieldTicks,
  entries: readonly PdfCopiedField[],
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): PdfCopyFieldTicks {
  let next = remembered
  for (const entry of entries) {
    const on = after.has(entry.fieldId)
    if (on !== before.has(entry.fieldId)) next = withCopiedFieldTick(next, entry, on)
  }
  return next
}

/** What a paste came to. */
export type PdfFieldPasteOutcome =
  | { refusal: string }
  | { refusal: null; plan: PdfFieldPastePlan; offer: PdfPasteSaveOffer | null }

/**
 * Pastes `sample`'s `ticked` fields on `target`, one undo step, and works out the report and the hint
 * (CA15, CA17) from the document as the paste left it.
 */
export function runFieldPaste(
  run: PdfRunCommand,
  sample: PdfCopiedFields,
  ticked: ReadonlySet<string>,
  target: PdfFieldTarget,
): PdfFieldPasteOutcome {
  const seen: { plan?: PdfFieldPastePlan; offer?: PdfPasteSaveOffer | null } = {}
  const refusal = run((candidate, base) => {
    pasteCopiedFieldsMutation(sample, ticked, target, {
      onPlan: (plan) => {
        seen.plan = plan
      },
    })(candidate, base)
    seen.offer = seen.plan ? pasteSaveToConditionOffer(candidate, seen.plan) : null
  })
  if (refusal) return { refusal }
  if (!seen.plan) return { refusal: 'The paste did not run.' }
  return { refusal: null, plan: seen.plan, offer: seen.offer ?? null }
}

/** The confirmation of the hint's save: "Saved 3 fields to Slab 200". */
export const savedToConditionText = (offer: Pick<PdfPasteSaveOffer, 'name' | 'saves'>): string =>
  `Saved ${counted(offer.saves.length, 'field')} to ${offer.name}`
