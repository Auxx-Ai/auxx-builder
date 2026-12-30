/**
 * Bulk move out of Unsorted, as the workbook runs it. A condition of the project's setup moves in
 * one step of the project's history, read back by every PDF that shows it, so none needs opening. A
 * PDF's own condition moves in one step of that file's history, opened in the background as a row
 * write does (`createWorkbookMarkupWrites`). So one Move is one undo step per history, as a paste
 * across files is, and no new history.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import type { ProjectTakeoffWrites } from '../../persistence/project-takeoff-writes'
import type { SetEditor } from '../../persistence/set-editor'
import type {
  TakeoffFamilyMoved,
  TakeoffFamilyMoveRequest,
  TakeoffSizesDone,
  TakeoffSizesRequest,
} from '../../takeoff/markup-writes-slot'
import type { TakeoffScope } from '../../takeoff/contract/row'
import type { TakeoffRefusal, TakeoffUndoTarget } from '../../takeoff/contract/write-port'
import type { TakeoffMoveEffects, TakeoffMoveRequest } from '../../takeoff/move-family'
import type { AgentTakeoffChange } from '../../agent/core/quantities'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { TakeoffMoveEffect } from '../../shell/estimate-link'
import {
  ensureRowsConditionMutation,
  type FamilyMoveReport,
  type MovedRow,
  moveConditionsAcrossFamiliesMutation,
  moveConditionsToFamilyMutation,
  moveRowsMutation,
  type RowsTarget,
} from '../commands/takeoff'
import { applyConditionFamilies } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import { projectTakeoffErrors, projectTakeoffOf } from '../project/takeoff-setup'
import { acceptNameSizesMutation, resetConditionInputMutation } from './condition-sizes'
import type { WorkbookFileSteps } from './workbook-writes'

/** `project` with its conditions `ids` moved into family `folderId`, or the refusal. Pure. */
export function projectWithFamilyMove(
  project: ProjectDocument,
  ids: readonly string[],
  folderId: string,
  move: typeof moveConditionsToFamilyMutation = moveConditionsToFamilyMutation,
): { next: ProjectDocument; moved: FamilyMoveReport[] } | string {
  let moved: FamilyMoveReport[] = []
  const next = projectWithSetupEdit(
    project,
    move(ids, folderId, { onMoved: (list) => (moved = list) }),
  )
  return typeof next === 'string' ? next : { next, moved }
}

/** `project` with `mutate` run on its setup, or the refusal. Pure. */
function projectWithSetupEdit(
  project: ProjectDocument,
  mutate: HistoryMutation<PdfDocument>,
): ProjectDocument | string {
  const setup = projectTakeoffOf(project)
  const conditions = setup.conditions
  if (!conditions) return 'The project has no conditions.'
  const records = {
    measurementTypes: conditions.conditions,
    takeoffFolders: conditions.folders,
    markups: [],
    // takeoff-fields.md F2: the project's list, which a size may add a fixed field to.
    fields: structuredClone(setup.fields ?? []),
  }
  const base = { records } as unknown as PdfDocument
  const candidate = structuredClone(base)
  try {
    mutate(candidate, base)
    // A project's setup is no document: the funnel's step is taken here.
    applyConditionFamilies(base, candidate)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  const next = reviseProjectDocument(project, (draft) => {
    draft.takeoff = {
      ...draft.takeoff,
      ...(candidate.records.fields.length ? { fields: candidate.records.fields } : {}),
      conditions: {
        folders: candidate.records.takeoffFolders,
        conditions: candidate.records.measurementTypes,
      },
    }
  })
  const before = new Set(projectTakeoffErrors(projectTakeoffOf(project)))
  return projectTakeoffErrors(projectTakeoffOf(next)).find((entry) => !before.has(entry)) ?? next
}

/** The moves over the project's history and the files'. */
export function createWorkbookFamilyMoves(deps: {
  editor: Pick<SetEditor, 'read' | 'edit'>
  files: Pick<WorkbookFileSteps, 'runSetup'>
}) {
  return async function moveToFamily(
    request: TakeoffFamilyMoveRequest,
  ): Promise<TakeoffFamilyMoved> {
    const { projectId, familyId, label } = request
    const answer: TakeoffFamilyMoved = { moved: [], refused: [], undo: [] }
    const refuseAll = (ids: readonly string[], message: string) =>
      answer.refused.push(...ids.map((conditionId) => ({ conditionId, message })))
    const project = await deps.editor.read(projectId).catch(() => null)
    const held = new Set(
      projectTakeoffOf(project).conditions?.conditions.map((type) => type.id) ?? [],
    )
    const ofProject: string[] = []
    const byFile = new Map<string, string[]>()
    const seen = new Set<string>()
    for (const { scope, conditionId } of request.conditions) {
      if (seen.has(conditionId)) continue
      seen.add(conditionId)
      if (held.has(conditionId)) ofProject.push(conditionId)
      else if (scope.kind === 'document')
        byFile.set(scope.id, [...(byFile.get(scope.id) ?? []), conditionId])
      else refuseAll([conditionId], 'This condition is not in the project’s setup.')
    }
    if (ofProject.length) {
      let moved: FamilyMoveReport[] = []
      const outcome = await deps.editor.edit(projectId, label, (current) => {
        const made = projectWithFamilyMove(current, ofProject, familyId)
        if (typeof made === 'string') return made
        moved = made.moved
        return made.next
      })
      if (!outcome.ok) refuseAll(ofProject, outcome.reason)
      else {
        answer.moved.push(...moved)
        if (outcome.changed)
          answer.undo.push({
            kind: 'project',
            projectId,
            label,
            lifetime: 'until-reload',
          } satisfies TakeoffUndoTarget)
      }
    }
    for (const [documentId, ids] of byFile) {
      let moved: FamilyMoveReport[] = []
      const step = await deps.files.runSetup(
        documentId,
        moveConditionsToFamilyMutation(ids, familyId, { onMoved: (list) => (moved = list) }),
        label,
      )
      if ('refusal' in step) refuseAll(ids, step.refusal.message)
      else {
        answer.moved.push(...moved)
        if (step.undo) answer.undo.push(step.undo)
      }
    }
    return answer
  }
}

/**
 * A condition's sizes (WB69, WB80), split as a move is: one step of the project's history for the
 * conditions it holds, one of each file's for a PDF's own.
 */
export function createWorkbookSizes(deps: {
  editor: Pick<SetEditor, 'read' | 'edit'>
  files: Pick<WorkbookFileSteps, 'runSetup'>
}) {
  return async function setSizes(request: TakeoffSizesRequest): Promise<TakeoffSizesDone> {
    const { projectId, label, action } = request
    const answer: {
      changed: string[]
      refused: TakeoffSizesDone['refused']
      undo: TakeoffUndoTarget[]
    } = { changed: [], refused: [], undo: [] }
    const mutationOf = (ids: readonly string[], onDone: (done: string[]) => void) =>
      action.kind === 'accept-name'
        ? acceptNameSizesMutation(ids, onDone)
        : resetConditionInputMutation(ids[0]!, action.fieldId, onDone)
    const refuseAll = (ids: readonly string[], message: string) =>
      answer.refused.push(...ids.map((conditionId) => ({ conditionId, message })))
    const project = await deps.editor.read(projectId).catch(() => null)
    const held = new Set(
      projectTakeoffOf(project).conditions?.conditions.map((type) => type.id) ?? [],
    )
    const ofProject: string[] = []
    const byFile = new Map<string, string[]>()
    for (const { scope, conditionId } of request.conditions) {
      if (held.has(conditionId)) {
        if (!ofProject.includes(conditionId)) ofProject.push(conditionId)
      } else if (scope.kind === 'document') {
        const ids = byFile.get(scope.id) ?? []
        if (!ids.includes(conditionId)) byFile.set(scope.id, [...ids, conditionId])
      } else refuseAll([conditionId], 'This condition is not in the project’s setup.')
    }
    if (ofProject.length) {
      let done: string[] = []
      const outcome = await deps.editor.edit(projectId, label, (current) =>
        projectWithSetupEdit(
          current,
          mutationOf(ofProject, (list) => (done = list)),
        ),
      )
      if (!outcome.ok) refuseAll(ofProject, outcome.reason)
      else if (outcome.changed) {
        answer.changed.push(...done)
        answer.undo.push({ kind: 'project', projectId, label, lifetime: 'until-reload' })
      }
    }
    for (const [documentId, ids] of byFile) {
      let done: string[] = []
      const step = await deps.files.runSetup(
        documentId,
        mutationOf(ids, (list) => (done = list)),
        label,
      )
      if ('refusal' in step) refuseAll(ids, step.refusal.message)
      else {
        answer.changed.push(...done)
        if (step.undo) answer.undo.push(step.undo)
      }
    }
    return answer
  }
}

/** One history's part of a move: a setup edit, and the rows it writes. */
interface MoveStep {
  scope: TakeoffScope
  mutate: HistoryMutation<PdfDocument>
  /** The reads of every scope that shows it (a project's condition is in each PDF's copy). */
  scopes: readonly string[]
  /** A scope holding none of these has nothing to change (a PDF not showing a project's). */
  conditionIds: readonly string[]
  markupIds: readonly string[]
  /** Whether the edit runs on the project's setup, not on its sheets. */
  setup: boolean
  moved?: (list: FamilyMoveReport[]) => void
}

const refusalOf = (message: string): TakeoffRefusal => ({ code: 'invalid', message })

/** A condition made here takes this id, so the bids can be asked of it before it stands. */
const newConditionId = (): string => globalThis.crypto.randomUUID()

/** The moves between families over the project's history and the files'. */
export function createWorkbookMoves(deps: {
  editor: Pick<SetEditor, 'read' | 'edit'>
  files: WorkbookFileSteps
  /** The bids' $ effect (the Estimator's link). */
  effects(request: {
    projectId: string
    changes: readonly AgentTakeoffChange[]
    handRows?: Readonly<Record<string, string>>
  }): Promise<TakeoffMoveEffect[] | { refusal: string }>
  moveHandRows?: ProjectTakeoffWrites['moveHandRows']
}) {
  /** Per scope, what `request` runs, with the same condition ids for the effect and the move. */
  const plan = async (request: TakeoffMoveRequest) => {
    const project = await deps.editor.read(request.projectId).catch(() => null)
    const held = new Set(
      projectTakeoffOf(project).conditions?.conditions.map((type) => type.id) ?? [],
    )
    const allScopes = [
      request.projectId,
      ...(project?.members ?? [])
        .filter((member) => (member.kind ?? 'pdf') === 'pdf')
        .map((member) => member.documentId),
    ]
    const steps: MoveStep[] = []
    const moved: FamilyMoveReport[] = []
    const onMoved = (list: FamilyMoveReport[]) => moved.push(...list)
    const { familyId } = request
    const byScope = new Map<string, { scope: TakeoffScope; ids: string[] }>()
    const ofProject: string[] = []
    for (const { scope, conditionId } of request.conditions) {
      if (held.has(conditionId)) {
        if (!ofProject.includes(conditionId)) ofProject.push(conditionId)
        continue
      }
      const entry = byScope.get(scope.id) ?? { scope, ids: [] }
      if (!entry.ids.includes(conditionId)) entry.ids.push(conditionId)
      byScope.set(scope.id, entry)
    }
    const across = (ids: readonly string[]) =>
      moveConditionsAcrossFamiliesMutation(ids, familyId, { onMoved })
    if (ofProject.length)
      steps.push({
        scope: { id: request.projectId, kind: 'project' },
        mutate: across(ofProject),
        scopes: allScopes,
        conditionIds: ofProject,
        markupIds: [],
        setup: true,
      })
    for (const { scope, ids } of byScope.values())
      steps.push({
        scope,
        mutate: across(ids),
        scopes: [scope.id],
        conditionIds: ids,
        markupIds: [],
        setup: false,
      })

    // Chosen rows, by the scope that holds them; hand rows on the condition of their scope.
    const rowsByScope = new Map<
      string,
      { scope: TakeoffScope; rows: MovedRow[]; hand: string[]; from: string }
    >()
    for (const { row, conditionId } of request.rows ?? []) {
      const { source } = row
      const entry = rowsByScope.get(source.scope.id) ?? {
        scope: source.scope,
        rows: [],
        hand: [],
        from: conditionId,
      }
      if (source.kind === 'hand') entry.hand.push(source.handRowId)
      else if (request.cut) entry.rows.push({ markupId: source.markupId, cutAt: source.zones })
      else entry.rows.push({ markupId: source.markupId })
      rowsByScope.set(source.scope.id, entry)
    }
    const handRows: Record<string, string> = {}
    for (const { scope, rows, hand, from } of rowsByScope.values()) {
      const condition = newConditionId()
      let n = 0
      const options = { newId: () => (n++ ? `${condition}-${n}` : condition) }
      const target: RowsTarget = request.conditionId
        ? { conditionId: request.conditionId }
        : { folderId: familyId, name: request.conditionName ?? '', fromConditionId: from }
      let targetId = request.conditionId ?? condition
      const run: HistoryMutation<PdfDocument> = (candidate, base) => {
        n = 0
        if (rows.length)
          moveRowsMutation(rows, target, {
            ...options,
            onMovedRows: ({ typeId }) => (targetId = typeId),
          })(candidate, base)
        else
          ensureRowsConditionMutation(target, {
            ...options,
            onCondition: (id) => (targetId = id),
          })(candidate, base)
        for (const id of hand) handRows[id] = targetId
      }
      for (const id of hand) handRows[id] = targetId
      steps.push({
        scope,
        mutate: run,
        scopes: [scope.id],
        conditionIds: [from],
        markupIds: rows.map((row) => row.markupId),
        setup: !rows.length && held.has(from),
      })
    }
    return { steps, moved, handRows }
  }

  const changesOf = (steps: readonly MoveStep[]): AgentTakeoffChange[] =>
    steps.flatMap((step) =>
      step.scopes.map((scopeId) => ({
        scopeId,
        mutate: (candidate: unknown, base: unknown) => {
          const document = candidate as PdfDocument
          const held = document.records.measurementTypes
          if (step.conditionIds.some((id) => held.some((type) => type.id === id)))
            step.mutate(document, base as PdfDocument)
        },
      })),
    )

  return {
    async moveEffects(request: TakeoffMoveRequest): Promise<TakeoffMoveEffects | TakeoffRefusal> {
      const { steps, handRows } = await plan(request)
      if (!steps.length) return refusalOf('Choose what to move.')
      const effects = await deps.effects({
        projectId: request.projectId,
        changes: changesOf(steps),
        ...(Object.keys(handRows).length ? { handRows } : {}),
      })
      if ('refusal' in effects) return refusalOf(effects.refusal)
      return { effects }
    },

    async moveAcross(request: TakeoffMoveRequest): Promise<TakeoffFamilyMoved> {
      const { projectId, label } = request
      const answer: TakeoffFamilyMoved = { moved: [], refused: [], undo: [], sheetSteps: [] }
      const { steps, moved, handRows } = await plan(request)
      const refuseStep = (message: string) =>
        answer.refused.push(
          ...request.conditions.map(({ conditionId }) => ({ conditionId, message })),
          ...(request.conditions.length ? [] : [{ conditionId: '', message }]),
        )
      for (const step of steps) {
        const { scope, mutate } = step
        if (step.setup) {
          const outcome = await deps.editor.edit(projectId, label, (current) => {
            const next = projectWithSetupEdit(current, mutate)
            return next
          })
          if (!outcome.ok) refuseStep(outcome.reason)
          else if (outcome.changed)
            answer.undo.push({ kind: 'project', projectId, label, lifetime: 'until-reload' })
          continue
        }
        const done =
          scope.kind === 'project'
            ? await deps.files.runSheets(projectId, mutate, label, step.markupIds)
            : await deps.files.runSetup(scope.id, mutate, label)
        if ('refusal' in done) refuseStep(done.refusal.message)
        else if (done.undo) {
          answer.undo.push(done.undo)
          if (scope.kind === 'project') answer.sheetSteps!.push(done.undo)
        }
      }
      answer.moved = moved
      answer.rows = request.rows?.length ?? 0
      if (Object.keys(handRows).length && deps.moveHandRows && !answer.refused.length) {
        const outcome = await deps.moveHandRows(projectId, handRows, label)
        if (!outcome.ok) refuseStep(outcome.refusal.message)
        else if (outcome.undo) answer.undo.push(outcome.undo)
      }
      return answer
    },
  }
}
