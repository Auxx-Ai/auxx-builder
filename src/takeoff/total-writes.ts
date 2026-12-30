/**
 * The Summary's checkbox on a total: whether the project's Summary lists it, one step of the
 * project's history. On a linked copy it is the project's own, kept until a book's change of that
 * aspect is taken, as every edit of a copy is.
 */
import { reviseProjectDocument } from '../persistence/project-document'
import type { SetEditor } from '../persistence/set-editor'
import { type ProjectTakeoffTotal, withTotalEdit } from '../project-records/takeoff-totals'
import type { TakeoffRefusal, TakeoffUndoTarget } from './contract/write-port'

export type TakeoffTotalsOutcome =
  | { ok: true; undo: TakeoffUndoTarget | null }
  | { ok: false; refusal: TakeoffRefusal }

export interface TakeoffTotalsPort {
  setShown(projectId: string, totalId: string, shown: boolean): Promise<TakeoffTotalsOutcome>
}

export function createTakeoffTotalsPort(deps: {
  editor: Pick<SetEditor, 'edit'>
  /** Why this person cannot edit the project; null: can. */
  refusal(projectId: string): TakeoffRefusal | null
  /** A step landed: the reader's listeners ask again. */
  changed(): void
}): TakeoffTotalsPort {
  return {
    async setShown(projectId, totalId, shown) {
      const refusal = deps.refusal(projectId)
      if (refusal) return { ok: false, refusal }
      const label = shown ? 'Show total on Summary' : 'Hide total on Summary'
      const outcome = await deps.editor.edit(projectId, label, (set) => {
        const totals = (set.takeoff?.totals ?? []) as readonly ProjectTakeoffTotal[]
        const held = totals.find((total) => total.id === totalId)
        if (!held) return 'That total is no longer in this project.'
        if (held.shown === shown) return set
        return reviseProjectDocument(set, (draft) => {
          draft.takeoff = {
            ...draft.takeoff,
            totals: totals.map((total) =>
              total.id === totalId ? withTotalEdit(total, { shown }) : total,
            ),
          }
        })
      })
      if (!outcome.ok) return { ok: false, refusal: { code: 'conflict', message: outcome.reason } }
      if (outcome.changed) deps.changed()
      return {
        ok: true,
        undo: outcome.changed
          ? { kind: 'project', projectId, label, lifetime: 'until-reload' }
          : null,
      }
    },
  }
}
