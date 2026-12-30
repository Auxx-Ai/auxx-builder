/**
 * The project record's side of the takeoff write port (`src/takeoff/contract/write-port.ts`):
 * corrections on measured rows and every write to a hand row, as steps of the project's `SetEditor`
 * history. That history exists for any project in this tab, Sheets tab or not, so a write always
 * gets an undo step and no history is added. As the contract says, the step lasts until a reload.
 *
 * `WB-2b` routes to it and builds it with `sharedSetEditor(library)`. Roles are the port's to check.
 */
import { FIXED_INPUT_NAMES } from '../project-records/fixed-fields'
import {
  type ProjectHandRow,
  type ProjectHandRowScope,
  type ProjectTakeoffRows,
  reviseTakeoffRows,
  setHandCategory,
  setHandField,
  setHandInput,
  setHandMeasure,
  setTakeoffCorrection,
} from '../project-records/takeoff-rows'
import type {
  TakeoffCellWrite,
  TakeoffRefusal,
  TakeoffStepOutcome,
  TakeoffUndoOutcome,
  TakeoffUndoTarget,
  TakeoffWriteBackend,
  TakeoffWriteStep,
} from '../takeoff/contract/write-port'
import type { TakeoffRowId } from '../takeoff/contract/row'
import { type ProjectDocument, reviseProjectDocument } from './project-document'
import type { SetEditor } from './set-editor'

type Editor = Pick<SetEditor, 'edit' | 'undo' | 'nextStep'>

const invalid = (message: string): TakeoffRefusal => ({ code: 'invalid', message })

/** Writes `cell` on `draft`: whether it changed anything, or why it cannot be written. */
function writeCell(
  draft: ProjectTakeoffRows,
  cell: TakeoffCellWrite,
  stamp: { at: string; by?: string },
  reason: string | undefined,
): boolean | TakeoffRefusal {
  const { row, field, value } = cell
  if (row.source.kind === 'measured') {
    if (field.kind !== 'measure') return invalid('That cell is written on the markup.')
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value)))
      return invalid('Type a number.')
    return setTakeoffCorrection(draft, {
      rowId: row.id,
      measure: field.measure,
      value,
      ...(reason ? { reason } : {}),
      ...stamp,
    })
  }
  const { handRowId } = row.source
  const hand = draft.handRows?.find((entry) => entry.id === handRowId)
  if (!hand) return { code: 'gone', message: 'That hand row is no longer in the project.' }
  const before = JSON.stringify(hand)
  if (field.kind === 'measure' || field.kind === 'size') {
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value)))
      return invalid('Type a number.')
    const name =
      field.kind === 'measure'
        ? field.measure
        : { depth: FIXED_INPUT_NAMES.depthMm, height: 'Height', width: 'Width' }[field.size]
    setHandMeasure(hand, name, value)
  } else if (field.kind === 'field') {
    // takeoff-fields.md F5 level 2, F20 (stream J's cell): a project field's value by hand; null
    // removes it, so the row follows its condition's default again. A field of several values is
    // written as its names joined by commas (the port's text), and kept so.
    if (typeof value === 'number' && !Number.isFinite(value)) return invalid('Type a number.')
    const own = typeof value === 'string' ? value.trim() || undefined : (value ?? undefined)
    setHandField(hand, field.fieldId, own)
  } else if (field.kind === 'input') setHandInput(hand, field.fieldId, value)
  else if (field.kind === 'category') {
    if (typeof value !== 'string' && value !== null) return invalid('Choose a value.')
    setHandCategory(hand, field.setId, value?.trim() || null)
  } else return invalid('That cell is for one bid only.')
  if (JSON.stringify(hand) === before) return false
  // A person has typed on it: it reaches bids as anything typed now does.
  delete hand.heldReads
  return true
}

/** What the backend adds to the contract: hand rows made and removed, one step each. */
export interface ProjectTakeoffWrites extends TakeoffWriteBackend {
  /** Adds a hand row; a refusal, or its undo target with the row's id. */
  addHandRow(
    projectId: string,
    row: { id: string; scope: ProjectHandRowScope; conditionId: string; note?: string },
    stamp: { at: string; by?: string; label?: string },
  ): Promise<{ ok: true; undo: TakeoffUndoTarget } | { ok: false; refusal: TakeoffRefusal }>
  /** Removes hand rows, one step; bids reading them show them as gone (Live: taken out). */
  removeHandRows(
    projectId: string,
    ids: readonly string[],
    label?: string,
  ): Promise<{ ok: true; undo: TakeoffUndoTarget | null } | { ok: false; refusal: TakeoffRefusal }>
  /**
   * Hand rows on other conditions, one step (id → the condition). A row keeps its values under the
   * old fields, as a markup does, for a move back.
   */
  moveHandRows(
    projectId: string,
    moves: Readonly<Record<string, string>>,
    label: string,
  ): Promise<{ ok: true; undo: TakeoffUndoTarget | null } | { ok: false; refusal: TakeoffRefusal }>
}

const target = (projectId: string, label: string): TakeoffUndoTarget => ({
  kind: 'project',
  projectId,
  label,
  lifetime: 'until-reload',
})

const failed = (reason: string): TakeoffRefusal => ({ code: 'conflict', message: reason })

/** Rows of the project's record as the Estimator's live reading asks for them. */
export const takeoffRecordReader =
  (editor: Pick<SetEditor, 'read'>) =>
  async (projectId: string): Promise<ProjectTakeoffRows | null> =>
    (await editor.read(projectId)).takeoffRows ?? null

/** The project record's backend over `editor` (`sharedSetEditor(library)`). */
export function createProjectTakeoffWrites(
  editor: Editor,
  now: () => Date = () => new Date(),
): ProjectTakeoffWrites {
  // An edit reads the project, then saves over that revision: a paste's rows and cells arrive
  // together, and any but the first would meet a changed revision, so they run in turn.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
    const done = last.then(write, write)
    last = done.catch(() => undefined)
    return done
  }
  const apply = async (step: TakeoffWriteStep): Promise<TakeoffStepOutcome> => {
    const { destination, cells, options } = step
    const rowIds = cells.map((cell) => cell.row.id)
    const refuseAll = (refusal: TakeoffRefusal): TakeoffStepOutcome => ({
      destination,
      applied: [],
      refused: rowIds.map((rowId) => ({ rowId, refusal })),
      undo: null,
    })
    if (destination.kind !== 'project' || options.scope !== 'takeoff')
      return refuseAll(invalid('That write is not for the project’s takeoff.'))
    const label = options.label ?? 'Edit takeoff'
    const stamp = { at: now().toISOString() }
    let applied: TakeoffRowId[] = []
    let refused: { rowId: TakeoffRowId; refusal: TakeoffRefusal }[] = []
    const outcome = await editor.edit(destination.projectId, label, (set: ProjectDocument) => {
      applied = []
      refused = []
      let changed = false
      const rows = reviseTakeoffRows(set.takeoffRows, (draft) => {
        for (const cell of cells) {
          const done = writeCell(draft, cell, stamp, cell.reason ?? options.reason)
          if (typeof done === 'object') refused.push({ rowId: cell.row.id, refusal: done })
          else {
            applied.push(cell.row.id)
            changed ||= done
          }
        }
      })
      if (!changed) return set
      return reviseProjectDocument(set, (next) => {
        next.takeoffRows = rows
      })
    })
    if (!outcome.ok) return refuseAll(failed(outcome.reason))
    return {
      destination,
      applied,
      refused,
      undo: outcome.changed ? target(destination.projectId, label) : null,
      ...(!outcome.changed && applied.length ? { noUndo: 'no-change' as const } : {}),
    }
  }
  const step = async (
    undoTarget: TakeoffUndoTarget,
    redo: boolean,
  ): Promise<TakeoffUndoOutcome> => {
    if (undoTarget.kind !== 'project')
      return { ok: false, refusal: invalid('That step is not the project’s.') }
    const next = editor.nextStep(undoTarget.projectId, redo)
    if (next === null)
      return {
        ok: false,
        refusal: { code: 'gone', message: 'This step can no longer be undone.' },
      }
    if (next !== undoTarget.label)
      return {
        ok: false,
        refusal: failed(`A later step comes first: ${next}.`),
      }
    const outcome = await editor.undo(undoTarget.projectId, redo)
    return outcome.ok ? { ok: true } : { ok: false, refusal: failed(outcome.reason) }
  }
  return {
    apply: (writeStep) => inTurn(() => apply(writeStep)),
    undo: (undoTarget) => inTurn(() => step(undoTarget, false)),
    redo: (undoTarget) => inTurn(() => step(undoTarget, true)),
    async addHandRow(projectId, row, { label = 'Add hand row', ...stamp }) {
      const outcome = await inTurn(() =>
        editor.edit(projectId, label, (set) =>
          reviseProjectDocument(set, (next) => {
            next.takeoffRows = reviseTakeoffRows(set.takeoffRows, (draft) => {
              const list = draft.handRows ?? []
              const hand: ProjectHandRow = {
                id: row.id,
                scope: { ...row.scope },
                conditionId: row.conditionId,
                order: Math.max(0, ...list.map((entry) => entry.order)) + 1,
                ...(row.note ? { note: row.note } : {}),
                createdAt: stamp.at,
                ...(stamp.by ? { createdBy: stamp.by } : {}),
              }
              draft.handRows = [...list, hand]
            })
          }),
        ),
      )
      return outcome.ok
        ? { ok: true, undo: target(projectId, label) }
        : { ok: false, refusal: failed(outcome.reason) }
    },
    async removeHandRows(projectId, ids, label = 'Remove hand rows') {
      const outcome = await inTurn(() =>
        editor.edit(projectId, label, (set) => {
          const list = set.takeoffRows?.handRows ?? []
          const kept = list.filter((entry) => !ids.includes(entry.id))
          if (kept.length === list.length) return set
          return reviseProjectDocument(set, (next) => {
            next.takeoffRows = reviseTakeoffRows(set.takeoffRows, (draft) => {
              draft.handRows = kept
            })
          })
        }),
      )
      if (!outcome.ok) return { ok: false, refusal: failed(outcome.reason) }
      return { ok: true, undo: outcome.changed ? target(projectId, label) : null }
    },
    async moveHandRows(projectId, moves, label) {
      const outcome = await inTurn(() =>
        editor.edit(projectId, label, (set) => {
          const list = set.takeoffRows?.handRows ?? []
          if (!list.some((entry) => moves[entry.id] && moves[entry.id] !== entry.conditionId))
            return set
          return reviseProjectDocument(set, (next) => {
            next.takeoffRows = reviseTakeoffRows(set.takeoffRows, (draft) => {
              draft.handRows = list.map((entry) =>
                moves[entry.id] ? { ...entry, conditionId: moves[entry.id] } : entry,
              )
            })
          })
        }),
      )
      if (!outcome.ok) return { ok: false, refusal: failed(outcome.reason) }
      return { ok: true, undo: outcome.changed ? target(projectId, label) : null }
    },
  }
}
