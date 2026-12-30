/**
 * Move, Copy and Array on a sketch session's working chains (`sessionMoveTarget`, TU-MOD-2;
 * `move-target.ts`): one session undo step per placement. In a module of its own so the record-free
 * sketch core loads it without the design target. Re-exported from `move-target.ts` under the same
 * names.
 */
import { SketchEditError, type SketchChain } from '../../geometry/sketch'
import type { SketchSelection } from '../sketch/grip-edit'
import {
  affectedVertices,
  copySelectedSegments,
  NO_SEGMENTS_SELECTED_MESSAGE,
  NOTHING_SELECTED_MESSAGE,
  transformAffected,
} from '../sketch/modify-tools/selection'
import { SKETCH_SESSION_POLICY, SKETCH_SESSION_TEXTS } from './session-modify-policy'
import type { SessionTargetContext } from './session-target'
import { translation } from './transform'
import type { MoveEdit, MoveTarget } from './modify-contracts'
import { MOVE_Z_VIEW_REASON, type MoveAxis } from './move-axis'

/**
 * What the session target reads: the session's context, with the `Z` toggle of Move, Copy and
 * Array, which a sketch session refuses (`MOVE_Z_VIEW_REASON`).
 */
export type SessionMoveContext = SessionTargetContext & { axis?: MoveAxis }

/** One session undo step: the working chains after it. */
export interface SessionMoveCommit {
  chains: SketchChain[]
}

/** Preview ids never reach the session (a committed copy takes ids from the context). */
function previewIds() {
  let n = 0
  return { newVertexId: () => `preview-v${++n}`, newChainId: () => `preview-c${++n}` }
}

/** The chains one placement leaves (no check for a zero distance). */
function sessionResult(
  chains: readonly SketchChain[],
  members: readonly SketchSelection[],
  edit: MoveEdit,
  ids: Pick<SessionTargetContext, 'newVertexId' | 'newChainId'>,
): SketchChain[] {
  if (edit.tool === 'move')
    return transformAffected(chains, affectedVertices(chains, members), translation(edit.delta))
  return [
    ...chains,
    ...edit.displacements.flatMap((step) =>
      copySelectedSegments(chains, members, translation(step), ids),
    ),
  ]
}

/** The session target: the selected vertices and segments of the working chains. */
export const sessionMoveTarget: MoveTarget<
  SessionMoveContext,
  SketchSelection[],
  SessionMoveCommit,
  SketchChain[]
> = {
  mode: 'session',
  get policy() {
    return SKETCH_SESSION_POLICY
  },
  texts: (tool) => SKETCH_SESSION_TEXTS[tool],
  available: () => ({ allowed: true }),
  members(context, tool) {
    if (context.axis === 'z') return { refusal: MOVE_Z_VIEW_REASON }
    const selection = [...context.selection]
    if (!affectedVertices(context.chains, selection).size)
      return { refusal: NOTHING_SELECTED_MESSAGE }
    if ((tool === 'copy' || tool === 'array') && !selection.some((item) => item.kind === 'segment'))
      return { refusal: NO_SEGMENTS_SELECTED_MESSAGE }
    return { members: selection, note: '' }
  },
  selected: (context) => [...context.selection],
  apply: (context, members, edit) => {
    if (context.axis === 'z') throw new SketchEditError(MOVE_Z_VIEW_REASON)
    return { commit: { chains: sessionResult(context.chains, members, edit, context) }, note: '' }
  },
  preview(context, members, edit) {
    if (context.axis === 'z') return { error: MOVE_Z_VIEW_REASON }
    try {
      return sessionResult(context.chains, members, edit, previewIds())
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { error: error.message }
    }
  },
  refusalOf: (error) => (error instanceof SketchEditError ? error.message : null),
}
