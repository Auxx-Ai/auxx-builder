/**
 * Offset inside a sketch edit session: the edit, through the session line kind (`line-kind.ts`) on
 * the line tools' kind-free core (TU-MOD-4). The tool itself is the shared Offset tool, hosted by
 * `line.ts`.
 */
import {
  type OffsetRun,
  offsetRunsCopy,
  offsetRunsMove,
  type OffsetRunsResult,
  type SketchChain,
} from '../../../geometry/sketch'
import { offsetPlacementEdit } from '../../line-kinds/tools/drivers'
import { SESSION_LINE_STORE, type SessionDraft } from '../../line-kinds/tools/session-chain'
import { SESSION_CHAIN_LINE_TOOLS } from './line-kind'
import type { SketchModifyContext } from './shared'

/**
 * Offset: the chains a placement leaves. Copy appends the offset chain with new ids; otherwise the
 * chain is replaced in place keeping its ids (one vertex per corner, so they map one to one).
 */
export function offsetSessionChain(
  chains: readonly SketchChain[],
  chainId: string,
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
  ids: Pick<SketchModifyContext, 'newVertexId' | 'newChainId'>,
): SketchChain[] {
  const draft: SessionDraft = {
    chains,
    newVertexId: ids.newVertexId,
    newChainId: ids.newChainId,
  }
  // The session line kind on the line tools' core: zero distance first, then the missing chain.
  offsetPlacementEdit(
    draft,
    SESSION_CHAIN_LINE_TOOLS,
    { kind: 'chain', chainId },
    distanceMm,
    side,
    copy,
    SESSION_LINE_STORE,
  )
  return [...draft.chains]
}

/**
 * Offset of selected runs: Copy off moves them and their neighbours follow, Copy on adds open
 * copies. One distance and one side for every run.
 */
export const offsetSessionRuns = (
  chains: readonly SketchChain[],
  runs: readonly OffsetRun[],
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
  ids: Pick<SketchModifyContext, 'newVertexId' | 'newChainId'>,
): OffsetRunsResult<SketchChain> =>
  copy
    ? offsetRunsCopy(chains, runs, distanceMm, side, ids)
    : offsetRunsMove(chains, runs, distanceMm, side, ids)
