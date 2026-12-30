/**
 * A sketch session's working chains on the line-tool table (tool unification, TU-MOD-4): the line
 * kind of a segment of the session's draft, for Trim/Extend, Offset and Split (TU-MOD-5) inside a
 * sketch edit session. The store is the session's draft, not the saved design: the
 * hooks replace `draft.chains` and throw `SketchEditError`, and nothing is written to the design
 * until the session is accepted.
 *
 * The entry is the subset of `LineToolKind` a session has a use for. A session pick arrives
 * resolved from the session's own picking with its start vertex, so there is no `resolve`; which
 * picks a step offers and accepts is the session host's; a session has no item lock, no view rule
 * and no level.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { SketchCurve } from '../../../model/sketch'
import {
  cutChain,
  cutStretch,
  moveVerticesWithCleanup,
  offsetChain,
  SketchEditError,
  sketchTrimExtendToCorner,
  splitAtVertex,
  trimEndsLetGo,
  vertexAtPoint,
  type FixedBoundaryPick,
  type SketchChain,
  type SketchSegmentPick,
} from '../../../geometry/sketch'
import type { LineToolStore } from './drivers'
import type { LineToolKind } from './contracts'

/** The store of the session line kind: the working chains and the session's id factories. */
export interface SessionDraft {
  chains: readonly SketchChain[]
  newVertexId: () => string
  newChainId: () => string
}

/** A segment of the working chains, picked at `point` (Trim/Extend: on the portion to keep). */
export interface SessionChainPick {
  kind: 'session'
  chainId: string
  startVertexId: string
  start: Point2
  end: Point2
  point: Point2
  /** The segment's curve (absent: straight; sketch curves). */
  curve?: SketchCurve
}

/**
 * What Offset acts on through this table: the whole chain of the picked segment. Offset started on
 * selected segments goes to their runs instead (`offsetSessionRuns`).
 */
export interface SessionOffsetTarget {
  kind: 'chain'
  chainId: string
}

/** The messages of the session tools the hooks refuse with (the session's own wording). */
export interface SessionChainTexts {
  /** Trim/Extend: a picked chain is no longer among the working chains. */
  trimLine: string
  /** Offset: the picked chain is no longer among the working chains. */
  offsetLine: string
  /** Split: the picked chain is no longer among the working chains. */
  splitLine: string
  /** Split: the two points of a cut are on different chains. */
  splitSecond: string
  /** Split: the point is a vertex of a closed chain that stays closed (nothing to insert). */
  splitHasPoint: string
}

/** What the session's Split does that a mode decides (`ModifyPolicy.split`). */
export interface SessionChainRules {
  /** A split at a point on a closed chain: it opens there, or gains a vertex and stays closed. */
  splitClosedLoop: () => 'open' | 'insert-vertex'
}

export type SessionChainLineTools = Pick<
  LineToolKind<SessionDraft, SessionChainPick, SessionOffsetTarget>,
  | 'id'
  | 'record'
  | 'traits'
  | 'moveEnds'
  | 'offsetTarget'
  | 'lockIds'
  | 'offset'
  | 'split'
  | 'cut'
  | 'cutPreview'
>

/** A session's refusals are `SketchEditError`s, and nothing in a session is locked. */
export const SESSION_LINE_STORE: LineToolStore<SessionDraft> = {
  error: (message) => new SketchEditError(message),
  locked: () => '',
}

const replaceChain = (chains: readonly SketchChain[], next: SketchChain) =>
  chains.map((chain) => (chain.id === next.id ? next : chain))

type SplitTexts = Pick<SessionChainTexts, 'splitLine' | 'splitSecond' | 'splitHasPoint'>

/** The working chains with `chain` replaced by `pieces` (none: removed). */
const replacePieces = (
  chains: readonly SketchChain[],
  chain: SketchChain,
  pieces: readonly SketchChain[],
) => chains.flatMap((existing) => (existing === chain ? pieces : [existing]))

/**
 * Split at the point of `pick` (TU-MOD-5): a point inside a segment first becomes a vertex, a point
 * on a vertex uses it. An open chain becomes two chains that share the point (the second with a
 * fresh chain id and a fresh id for its first vertex, so vertex ids stay unique in the session);
 * a point at an open end is refused. A closed chain gains the vertex and stays closed
 * (`'insert-vertex'`: a point on a vertex is refused, there is nothing to insert) or opens there
 * (`'open'`). Returns the chains and the vertex at the split point on the chain that kept its id.
 */
export function sessionSplitAt(
  draft: SessionDraft,
  pick: SessionChainPick,
  texts: SplitTexts,
  closedLoop: 'open' | 'insert-vertex',
): { chains: SketchChain[]; vertex: { chainId: string; vertexId: string } } {
  const chain = draft.chains.find((c) => c.id === pick.chainId)
  if (!chain) throw new SketchEditError(texts.splitLine)
  const at = vertexAtPoint(
    chain,
    { startVertexId: pick.startVertexId, point: pick.point },
    draft.newVertexId,
  )
  const vertex = { chainId: chain.id, vertexId: at.vertexId }
  if (chain.closed && closedLoop === 'insert-vertex') {
    if (!at.inserted) throw new SketchEditError(texts.splitHasPoint)
    return { chains: replacePieces(draft.chains, chain, [at.chain]), vertex }
  }
  const pieces = splitAtVertex(at.chain, at.vertexId, draft.newChainId, draft.newVertexId)
  return { chains: replacePieces(draft.chains, chain, pieces), vertex }
}

/**
 * Cut out the stretch between two picks on one chain (TU-MOD-5; `cutChain`: across corners, the
 * shorter way round on a closed chain). Returns the chains and the id of the piece that kept the
 * chain's id (null: nothing of the chain is left).
 */
export function sessionCut(
  draft: SessionDraft,
  a: SessionChainPick,
  b: SessionChainPick,
  texts: SplitTexts,
): { chains: SketchChain[]; kept: string | null } {
  const chain = draft.chains.find((c) => c.id === a.chainId)
  if (!chain) throw new SketchEditError(texts.splitLine)
  if (b.chainId !== a.chainId) throw new SketchEditError(texts.splitSecond)
  const pieces = cutChain(
    chain,
    { startVertexId: a.startVertexId, point: a.point },
    { startVertexId: b.startVertexId, point: b.point },
    { newChainId: draft.newChainId, newVertexId: draft.newVertexId },
  )
  return { chains: replacePieces(draft.chains, chain, pieces), kept: pieces[0]?.id ?? null }
}

/** The points of the stretch `sessionCut` would remove, or null when it would be refused. */
export function sessionCutPreview(
  draft: Pick<SessionDraft, 'chains'>,
  a: SessionChainPick,
  b: SessionChainPick,
): Point2[] | null {
  const chain = draft.chains.find((c) => c.id === a.chainId)
  if (!chain || b.chainId !== a.chainId) return null
  try {
    return cutStretch(
      chain,
      { startVertexId: a.startVertexId, point: a.point },
      { startVertexId: b.startVertexId, point: b.point },
    )
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return null
  }
}

/** The session line kind, with the session tools' messages and the mode's Split rule. */
export function sessionChainLineTools(
  texts: SessionChainTexts,
  rules: SessionChainRules,
): SessionChainLineTools {
  return {
    id: 'session',
    record: (pick) => pick.chainId,
    // The first pick always moves (against another session segment or a fixed line); a session
    // segment picked second never moves on its own.
    traits: { space: 'view', sameLevelOnly: false, trimsAgainst: 'any', movesAsSecond: false },
    moveEnds: (draft, first, partner) => {
      const chains = draft.chains
      const chainOf = (id: string) => {
        const chain = chains.find((c) => c.id === id)
        if (!chain) throw new SketchEditError(texts.trimLine)
        return chain
      }
      const a: SketchSegmentPick = {
        chain: chainOf(first.chainId),
        startVertexId: first.startVertexId,
        point: first.point,
      }
      const b: SketchSegmentPick | FixedBoundaryPick =
        partner.kind === 'same'
          ? {
              chain: chainOf(partner.pick.chainId),
              startVertexId: partner.pick.startVertexId,
              point: partner.pick.point,
            }
          : partner.resolve(first.point)
      const result = sketchTrimExtendToCorner(a, b, undefined, { collapseZeroLength: true })
      // The picked segments let go of neighbors at their moving ends (the chain splits there).
      let working = chains
      const moves = trimEndsLetGo(
        'chain' in b ? [a, b] : [a],
        result.moves,
        (id) => working.find((chain) => chain.id === id),
        (chain, vertexId) => {
          const pieces = splitAtVertex(chain, vertexId, draft.newChainId, draft.newVertexId)
          working = replacePieces(working, chain, pieces)
          return pieces
        },
      )
      const positions = new Map<string, Record<string, Point2>>()
      for (const move of moves) {
        const entry = positions.get(move.chainId) ?? {}
        entry[move.vertexId] = move.to
        positions.set(move.chainId, entry)
      }
      draft.chains = working.map((chain) => {
        const moved = positions.get(chain.id)
        return moved ? moveVerticesWithCleanup(chain, moved) : chain
      })
    },
    // No existence check here: a placement checks the distance first, then the chain (`offset`).
    offsetTarget: (_draft, pick) => ({ kind: 'chain', chainId: pick.chainId }),
    lockIds: () => [],
    offset: (draft, target, distanceMm, side, copy) => {
      const chains = draft.chains
      const chain = chains.find((c) => c.id === target.chainId)
      if (!chain) throw new SketchEditError(texts.offsetLine)
      if (!copy) {
        draft.chains = replaceChain(
          chains,
          offsetChain(chain, distanceMm, side, {}, { keepIds: true }),
        )
        return [chain.id]
      }
      const placed = offsetChain(chain, distanceMm, side, {
        newChainId: draft.newChainId,
        newVertexId: draft.newVertexId,
      })
      draft.chains = [...chains, placed]
      return [placed.id]
    },
    split: (draft, pick) => {
      draft.chains = sessionSplitAt(draft, pick, texts, rules.splitClosedLoop()).chains
    },
    cut: (draft, a, b) => {
      const result = sessionCut(draft, a, b, texts)
      draft.chains = result.chains
      return result.kept
    },
    cutPreview: (draft, a, b) => sessionCutPreview(draft, a, b),
  }
}
