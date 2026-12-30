/**
 * Trim/Extend inside a sketch edit session: the edit, through the session line kind
 * (`line-kind.ts`) on the line tools' kind-free core (TU-MOD-4). The tool itself is the shared
 * pair tool, hosted by `line.ts`.
 */
import {
  distance,
  setChainClosed,
  SKETCH_TOLERANCE_MM,
  SketchEditError,
  TRIM_CURVE_REASON,
  type SketchChain,
} from '../../../geometry/sketch'
import { trimPair, trimSingle } from '../../line-kinds/tools/drivers'
import {
  SESSION_LINE_STORE,
  type SessionChainPick,
  type SessionDraft,
} from '../../line-kinds/tools/session-chain'
import type { FixedTrimPick } from '../../line-kinds/tools/contracts'
import { SESSION_CHAIN_LINE_TOOLS } from './line-kind'
import { TRIM_ELEMENT_MESSAGE, TRIM_SKETCH_LINE_MESSAGE } from './messages'
import type { SketchModifyPick } from './pick'
import { previewIds } from './shared'

/** A pick as a line that never moves: a visible edge, or a session segment taken as it is now. */
const fixedLine = (pick: SketchModifyPick): FixedTrimPick => ({
  kind: 'fixed',
  physical: false,
  resolve: () => ({ start: pick.start, end: pick.end }),
})

/**
 * `after` with each chain the trim changed closed where its own two ends now meet, as a line drawn
 * back onto its chain's other end closes it. The last vertex merges into the first, so every segment
 * keeps its start vertex and what is keyed by it (slope edges, wall locks). A chain too short to be
 * a loop stays open.
 */
const closedWhereEndsMeet = (
  before: readonly SketchChain[],
  after: readonly SketchChain[],
): SketchChain[] =>
  after.map((chain) => {
    if (chain.closed || before.includes(chain)) return chain
    if (distance(chain.vertices[0], chain.vertices.at(-1)!) > SKETCH_TOLERANCE_MM) return chain
    try {
      return setChainClosed(chain, true)
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return chain
    }
  })

/**
 * Trim/Extend: the first session pick and a second session pick or a fixed boundary to a corner.
 * With `single` (Trim/Extend Single) `first` is only the boundary, a session segment or any visible
 * edge, counted as a line that runs on past its ends; `second` is the session segment that is
 * trimmed or extended to it, picked on the part to keep. A curved boundary is refused. A moving end
 * shared with a segment that is not picked lets go of it (the chain splits there), taking `ids`. A
 * chain whose own two ends come together at the corner is closed (`closedWhereEndsMeet`).
 */
export function trimToCorner(
  chains: readonly SketchChain[],
  first: SketchModifyPick,
  second: SketchModifyPick,
  options: { single?: boolean } = {},
  ids: Pick<SessionDraft, 'newVertexId' | 'newChainId'> = previewIds(),
): SketchChain[] {
  const draft: SessionDraft = { chains, ...ids }
  if (options.single) {
    if (second.kind !== 'session') throw new SketchEditError(TRIM_ELEMENT_MESSAGE)
    if (first.kind === 'session' && first.curve) throw new SketchEditError(TRIM_CURVE_REASON)
    trimSingle<SessionDraft, SessionChainPick>(
      draft,
      fixedLine(first),
      second,
      SESSION_CHAIN_LINE_TOOLS,
      undefined,
    )
    return closedWhereEndsMeet(chains, draft.chains)
  }
  if (first.kind !== 'session') throw new SketchEditError(TRIM_SKETCH_LINE_MESSAGE)
  const boundary = fixedLine(second)
  trimPair<SessionDraft, SessionChainPick>(
    draft,
    first,
    SESSION_CHAIN_LINE_TOOLS,
    second.kind === 'session' ? second : boundary,
    second.kind === 'session' ? SESSION_CHAIN_LINE_TOOLS : null,
    undefined,
    SESSION_LINE_STORE,
    TRIM_SKETCH_LINE_MESSAGE,
  )
  return closedWhereEndsMeet(chains, draft.chains)
}
