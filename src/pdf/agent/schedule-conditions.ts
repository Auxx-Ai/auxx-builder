/**
 * Conditions from the column and footing schedules: each mark the drawing index reads in a column
 * or footing schedule (`../drawing-index/elements.ts`) becomes a sized Count condition of its
 * footprint ("Column C1": width × depth, or round of its diameter; "Footing F1": width × length,
 * its depth as Height), in the family the agent names, else the family whose schedule kinds include
 * the schedule (the template's), else the folder "Columns" or "Footings". New conditions of a
 * family take its pricing and a color of their own. One condition per size
 * (`../commands/condition-size.ts`): a column has one per size up the building, and a size that
 * changed makes a new condition, the old one reported with its objects. Conditions only: the tags
 * are not counted here (one undo step of the PDF).
 */
import { fullAppText } from '../../config/app-edition'
import { z } from 'zod'
import { agentRefusal, dryRunField } from '../../agent/core/define'
import { NO_CHANGE, pdfEditResult } from './edit-envelope'
import type { AnyAgentTool } from '../../agent/core/types'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type ConditionSchedule,
  conditionsOfSize,
  SCHEDULE_CONDITION_NAMES,
  scheduleConditionName,
} from '../commands/condition-size'
import { familySizeValues } from '../commands/family-sizes'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { groupFolderOf } from '../checklist/condition-groups'
import { foldMark } from '../drawing/schedule'
import { drawingElements } from '../drawing-index/elements'
import { type ScheduleSize, scheduleSizeOf, scheduleSizesOf } from '../drawing-index/schedule-size'
import { folderNamedBy } from '../model/condition-family'
import { newPdfId, type PdfDocument } from '../model/document'
import { withFamilyRef } from './condition-refs'
import { definePdfTool } from './define'
import { drawingsFor } from './element-tools'
import { setIdField, type SetToolDeps } from './set-tools'

/** The family new conditions land in (`takeoff_beams`, `take_off_regions`, here). */
export const familyField = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe(
    'The family (takeoff folder id, name or path such as "Framing › Beams") new conditions land in; made at the top level when no folder has that name',
  )

export { scheduleSizeOf, type ScheduleSize }

/**
 * RY8: the warning for a schedule row whose size cell is filled but not read whole, naming the
 * cell (its header and text).
 */
export const sizeUnreadWarning = (
  kind: string,
  mark: string,
  cell: { column: string; text: string },
): string =>
  `${kind} ${mark}: the size cell "${cell.column}" reads "${cell.text}", not read whole as a size: check the schedule (read_table).`

export interface ScheduleConditionsReport {
  folder: { id: string; name: string; created: boolean }
  conditions: { id: string; name: string; mark: string; created: boolean }[]
  /** Conditions of these marks at a size the schedule no longer gives, with their objects. */
  oldSizes: { id: string; name: string; mark: string; objects: number }[]
  /** Marks whose schedule gives no size (left out). */
  noSize: string[]
}

/** The plan of making `sizes`' conditions in `document` (see the file comment). */
export function planScheduleConditions(
  document: PdfDocument,
  schedule: ConditionSchedule,
  sizes: readonly ScheduleSize[],
  family?: string,
): {
  mutate: HistoryMutation<PdfDocument> | null
  report: Omit<ScheduleConditionsReport, 'noSize'>
} {
  const folders = document.records.takeoffFolders
  const names = SCHEDULE_CONDITION_NAMES[schedule]
  const folderName = family?.trim() || names.folder
  const found = family?.trim()
    ? folderNamedBy(folders, folderName)
    : groupFolderOf(folders, schedule)
  const folderId = found?.id ?? newPdfId()
  const report: Omit<ScheduleConditionsReport, 'noSize'> = {
    folder: { id: folderId, name: found?.name ?? folderName, created: !found },
    conditions: [],
    oldSizes: [],
  }
  const steps: HistoryMutation<PdfDocument>[] = []
  const seen = new Set<string>()
  const current = new Set<string>()
  const queried = new Map<string, ReturnType<typeof conditionsOfSize>['others']>()
  for (const size of sizes) {
    const key = `${foldMark(size.mark)}|${size.sides.join('×')}`
    if (seen.has(key)) continue
    seen.add(key)
    const base = names.condition(size.mark)
    const { same, others } = conditionsOfSize(document, {
      kind: 'measure-count',
      base,
      sides: size.sides,
      ...(size.heightMm ? { heightMm: size.heightMm } : {}),
    })
    queried.set(size.mark, [...(queried.get(size.mark) ?? []), ...others])
    if (same) {
      current.add(same.id)
      report.conditions.push({ id: same.id, name: same.name, mark: size.mark, created: false })
      continue
    }
    const name = scheduleConditionName(schedule, size.mark, size.sides, others.length > 0)
    const values = {
      ...familySizeValues('measure-count', size.sides),
      ...(size.heightMm ? { quantities: { heightMm: Math.round(size.heightMm * 10) / 10 } } : {}),
    }
    const id = newPdfId()
    steps.push(
      addConditionMutation(
        { kind: 'measure-count', name, folderId, values },
        { newId: () => id, onAdded: () => {} },
      ),
    )
    report.conditions.push({ id, name, mark: size.mark, created: true })
  }
  const listed = new Set<string>()
  for (const [mark, others] of queried)
    for (const type of others) {
      if (current.has(type.id) || listed.has(type.id)) continue
      listed.add(type.id)
      report.oldSizes.push({
        id: type.id,
        name: type.name,
        mark,
        objects: document.records.markups.filter(
          (markup) => 'typeId' in markup && markup.typeId === type.id,
        ).length,
      })
    }
  if (!found && steps.length)
    steps.unshift(addTakeoffFolderMutation(folderName, null, { newId: () => folderId }))
  if (!steps.length) return { mutate: null, report }
  return {
    mutate: (candidate, base) => {
      for (const step of steps) step(candidate, base)
    },
    report,
  }
}

const createConditionsFromSchedule = (deps: SetToolDeps) =>
  definePdfTool({
    name: 'conditions_from_schedule',
    title: 'Conditions from schedule',
    description: `Makes one sized Count condition per mark of the column or footing schedules the drawing index reads in the project (CF-5): "${SCHEDULE_CONDITION_NAMES.column.condition('C1')}" rectangular at the schedule's width × depth (round at its diameter), "${SCHEDULE_CONDITION_NAMES.footing.condition('F1')}" at width × length with its depth as Height; They land in "family" (a takeoff folder id, name or path; made when missing), else the family whose schedule kinds include the schedule (set by the template), else the folder "${SCHEDULE_CONDITION_NAMES.column.folder}" or "${SCHEDULE_CONDITION_NAMES.footing.folder}"; new conditions in a family take ${fullAppText('its pricing and ')}a color of their own. One condition per size: a column has one per size up the building ("${SCHEDULE_CONDITION_NAMES.column.condition('C1')} 24×24"), and a mark already there at that size is kept. A size that changed makes a new condition and leaves the old one; "oldSizes" lists those with their objects, to move by hand. Conditions only: no tags are counted (count them with create_measurement or place_symbol_counts). "marks" filters. Needs the PDF indexed (analyze_document). One undo step of the PDF.`,
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      schedule: z.enum(['column', 'footing']),
      marks: z.array(z.string().min(1).max(50)).min(1).max(500).optional(),
      family: familyField,
      dryRun: dryRunField,
    }),
    async run(host, asked) {
      // C1: the family by id, prefix, name or path; a new one made only when none matches.
      const named = withFamilyRef(host.document(), asked)
      if ('refusal' in named) return agentRefusal(named.refusal)
      const input = named.input
      const document = host.document()
      const drawings = await drawingsFor(deps, host, {
        setId: input.setId,
        documentId: document.documentId,
      })
      if ('refusal' in drawings) return agentRefusal(drawings.refusal)
      const wanted = input.marks ? new Set(input.marks.map(foldMark)) : null
      const elements = drawingElements(drawings.indexes, drawings.findings).filter(
        (element) =>
          element.elementKind === input.schedule &&
          element.schedule &&
          (!wanted || wanted.has(foldMark(element.mark))),
      )
      if (!elements.length)
        return agentRefusal(
          `No ${input.schedule} schedule marks found${drawings.notIndexed.length ? ' (some PDFs are not indexed: analyze_document)' : ''}.`,
        )
      const sizes: ScheduleSize[] = []
      const noSize: string[] = []
      const warnings: string[] = []
      const label = input.schedule === 'column' ? 'Column' : 'Footing'
      for (const element of elements) {
        const of = scheduleSizesOf(element)
        sizes.push(...of)
        if (!of.length) noSize.push(element.mark)
        const unread = element.schedule?.row?.sizeUnread
        if (unread) warnings.push(sizeUnreadWarning(label, element.mark, unread))
      }
      const plan = planScheduleConditions(host.document(), input.schedule, sizes, input.family)
      const out = {
        ...plan.report,
        ...(noSize.length ? { noSize } : {}),
        ...(warnings.length ? { warnings } : {}),
        ...(drawings.notIndexed.length ? { notIndexed: drawings.notIndexed } : {}),
      }
      if (!plan.mutate) return pdfEditResult(host, NO_CHANGE, out, input.dryRun)
      const outcome = host.edit(
        input.schedule === 'column'
          ? 'Conditions from column schedule'
          : 'Conditions from footing schedule',
        plan.mutate,
        input.dryRun ? { dryRun: true } : {},
      )
      // C7: the edit envelope, as commitPlan's (with `changes`, which it left out before).
      return pdfEditResult(host, outcome, out, input.dryRun)
    },
  })

/** The schedule conditions tool over the set tools' `deps`. */
export function createScheduleConditionTools(deps: SetToolDeps): AnyAgentTool[] {
  return [createConditionsFromSchedule(deps)] as AnyAgentTool[]
}
