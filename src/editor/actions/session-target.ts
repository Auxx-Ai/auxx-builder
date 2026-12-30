/**
 * The sketch session's working chains as a `ModifyTarget` (TU-MOD-1; `modify-target.ts`): the
 * selected vertices and segments, one session undo step per commit. In a module of its own so the
 * record-free sketch core loads it without the design target. Re-exported from `modify-target.ts`
 * under the same names.
 */
import { chainSegments, SketchEditError, type SketchChain } from '../../geometry/sketch'
import type { SketchSelection } from '../sketch/grip-edit'
import {
  affectedVertices,
  copySelectedSegments,
  NO_SEGMENTS_SELECTED_MESSAGE,
  NOTHING_SELECTED_MESSAGE,
  transformAffected,
} from '../sketch/modify-tools/selection'
import { SKETCH_SESSION_POLICY, SKETCH_SESSION_TEXTS } from './session-modify-policy'
import type { Transform2D } from './transform'
import type { ModifyTarget } from './modify-contracts'

/** What the session target reads (the session modify tools' context). */
export interface SessionTargetContext {
  chains: readonly SketchChain[]
  selection: readonly SketchSelection[]
  newVertexId: () => string
  newChainId: () => string
  /** The session's policy allows open lines (Split: only there a piece can be cut out). */
  openChains?: boolean
  /** The session's axis line, when it has one (a revolve's profile; Split refuses it). */
  axisChainId?: string
}

/** One session undo step: the working chains and the session selection after it. */
export interface SessionCommit {
  chains: SketchChain[]
  selection: SketchSelection[]
}

/** Preview ids never reach the session (a committed copy takes ids from the context). */
function previewIds() {
  let n = 0
  return { newVertexId: () => `preview-v${++n}`, newChainId: () => `preview-c${++n}` }
}

function sessionResult(
  chains: readonly SketchChain[],
  members: readonly SketchSelection[],
  transform: Transform2D,
  copy: boolean,
  ids: Pick<SessionTargetContext, 'newVertexId' | 'newChainId'>,
): SessionCommit {
  if (!copy)
    return {
      chains: transformAffected(chains, affectedVertices(chains, members), transform),
      selection: [...members],
    }
  if (!members.some((item) => item.kind === 'segment'))
    throw new SketchEditError(NO_SEGMENTS_SELECTED_MESSAGE)
  const copies = copySelectedSegments(chains, members, transform, ids)
  return {
    chains: [...chains, ...copies],
    selection: copies.flatMap((chain) =>
      chainSegments(chain).map((segment) => ({
        kind: 'segment' as const,
        chainId: chain.id,
        startVertexId: segment.startVertexId,
      })),
    ),
  }
}

/** The session target: the selected vertices and segments of the working chains. */
export const sessionChainsTarget: ModifyTarget<
  SessionTargetContext,
  SketchSelection[],
  SessionCommit,
  SketchChain[]
> = {
  mode: 'session',
  get policy() {
    return SKETCH_SESSION_POLICY
  },
  texts: (tool) => SKETCH_SESSION_TEXTS[tool],
  available: () => ({ allowed: true }),
  members(context) {
    const selection = [...context.selection]
    if (!affectedVertices(context.chains, selection).size)
      return { refusal: NOTHING_SELECTED_MESSAGE }
    return { members: selection, note: '' }
  },
  apply: (context, members, transform, options) => ({
    commit: sessionResult(context.chains, members, transform, options.copy, context),
    note: '',
  }),
  preview(context, members, transform, options) {
    try {
      return sessionResult(context.chains, members, transform, options.copy, previewIds()).chains
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { error: error.message }
    }
  },
  refusalOf: (error) => (error instanceof SketchEditError ? error.message : null),
}
