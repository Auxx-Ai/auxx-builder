/**
 * Split on a sketch session's working chains (`sessionSplitTarget`, TU-MOD-5; `split-target.ts`).
 * In a module of its own so the record-free sketch core loads it without the design target.
 * Re-exported from `split-target.ts` under the same names.
 */
import { SketchEditError, segmentSplitRefusal, type SketchChain } from '../../geometry/sketch'
import {
  sessionSplitAt,
  type SessionChainPick,
  type SessionDraft,
} from '../line-kinds/tools/session-chain'
import { SESSION_CHAIN_LINE_TOOLS, SESSION_SPLIT_TEXTS } from '../sketch/modify-tools/line-kind'
import { previewIds } from '../sketch/modify-tools/shared'
import type { LineSessionCommit } from './session-line-target'
import { SKETCH_SESSION_POLICY, SKETCH_SESSION_TEXTS } from './session-modify-policy'
import type { SessionTargetContext } from './session-target'
import type { SplitTarget } from './line-contracts'

/** The session's draft for one edit: the working chains and the ids a split or cut may need. */
const draftOf = (
  context: SessionTargetContext,
  ids: Pick<SessionDraft, 'newVertexId' | 'newChainId'> = context,
): SessionDraft => ({
  chains: context.chains,
  newVertexId: ids.newVertexId,
  newChainId: ids.newChainId,
})

/** A session pick as the line kind's cut hook names it (the hook reads the picks, not these). */
const named = (pick: SessionChainPick) => ({ itemId: pick.chainId, point: pick.point })

/**
 * The session target of Split: a segment of the working chains under the cursor, through the
 * session line kind (`SESSION_CHAIN_LINE_TOOLS`). Split at a point in every session: an open chain
 * becomes two, a closed one gains a vertex (`policy.split.closedLoop`); the vertex at the split
 * point becomes the session selection. A piece is cut out only of an open chain in a session whose
 * policy allows open lines (`context.openChains`: the detail-line edit session); the selection is
 * then empty. The axis line of a revolve's profile is refused. The preview is the working chains as
 * a cut would leave them.
 */
export const sessionSplitTarget: SplitTarget<
  SessionTargetContext,
  SessionChainPick,
  LineSessionCommit,
  SketchChain[]
> = {
  mode: 'session',
  get policy() {
    return SKETCH_SESSION_POLICY
  },
  texts: (tool) => SKETCH_SESSION_TEXTS[tool],
  available: () => ({ allowed: true }),
  samePick: (a, b) => a === b,
  accepts(context, first, pick) {
    const refusals = SKETCH_SESSION_TEXTS.split.refusals
    // On nothing: silent before the first point, as on the model; after it the point stays.
    if (!pick) return first ? refusals.secondPick : ''
    if (context.axisChainId !== undefined && pick.chainId === context.axisChainId)
      return refusals.axis
    if (first && pick.chainId !== first.chainId) return refusals.secondPick
    // A half-ellipse cannot be split or cut (sketch curves, phase 1).
    const chain = context.chains.find((c) => c.id === pick.chainId)
    return chain ? segmentSplitRefusal(chain, pick.startVertexId) : null
  },
  point: (pick) => pick.point,
  cuts(context, pick) {
    if (!context.openChains) return false
    const chain = context.chains.find((c) => c.id === pick.chainId)
    return !!chain && !chain.closed
  },
  splitAt(context, at) {
    const result = sessionSplitAt(
      draftOf(context),
      at,
      SESSION_SPLIT_TEXTS,
      SKETCH_SESSION_POLICY.split.closedLoop,
    )
    return {
      commit: { chains: result.chains, selection: [{ kind: 'vertex', ...result.vertex }] },
      note: '',
    }
  },
  cut(context, first, second) {
    const draft = draftOf(context)
    SESSION_CHAIN_LINE_TOOLS.cut(draft, first, second, named(first), named(second))
    return { commit: { chains: [...draft.chains], selection: [] }, note: '' }
  },
  cutPreview(context, first, second) {
    const draft = draftOf(context, previewIds())
    try {
      SESSION_CHAIN_LINE_TOOLS.cut(draft, first, second, named(first), named(second))
      return [...draft.chains]
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return null
    }
  },
  refusalOf: (error) => (error instanceof SketchEditError ? error.message : null),
}
