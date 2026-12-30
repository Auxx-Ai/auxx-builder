/**
 * Align, Trim/Extend and Offset on a sketch session's working chains (`sessionLineTarget`,
 * TU-MOD-4; `line-target.ts`): the chains of one session undo step, refused before the step or not
 * at all. In a module of its own so the record-free sketch core loads it without the design target.
 * Re-exported from `line-target.ts` under the same names.
 */
import {
  chainSegments,
  type OffsetRun,
  SketchEditError,
  TRIM_CURVE_REASON,
  type SketchChain,
} from '../../geometry/sketch'
import type { SketchSelection } from '../sketch/grip-edit'
import { alignSegment } from '../sketch/modify-tools/align'
import {
  ALIGN_CURVE_MESSAGE,
  ALIGN_SKETCH_LINE_MESSAGE,
  ALIGN_TARGET_MESSAGE,
  TRIM_BOUNDARY_MESSAGE,
  TRIM_ELEMENT_MESSAGE,
  TRIM_SECOND_MESSAGE,
  TRIM_SKETCH_LINE_MESSAGE,
} from '../sketch/modify-tools/messages'
import { offsetSessionChain, offsetSessionRuns } from '../sketch/modify-tools/offset'
import type { SketchModifyPick } from '../sketch/modify-tools/pick'
import { previewIds } from '../sketch/modify-tools/shared'
import { trimToCorner } from '../sketch/modify-tools/trim'
import { SKETCH_SESSION_POLICY, SKETCH_SESSION_TEXTS } from './session-modify-policy'
import type { SessionTargetContext } from './session-target'
import type { LineModifyTarget } from './line-contracts'

/** One session undo step: the working chains, and the session selection when the step sets it. */
export interface LineSessionCommit {
  chains: SketchChain[]
  selection?: SketchSelection[]
}

/**
 * What Offset acts on in a session: the whole chain of the picked segment, or with `runs` the
 * selected segments it started on.
 */
export interface SessionOffsetLine {
  chainId: string
  runs?: readonly OffsetRun[]
}

/** The session target of the pick tools. */
export const sessionLineTarget: LineModifyTarget<
  SessionTargetContext,
  SketchModifyPick,
  SessionOffsetLine,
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
  accepts(_context, tool, first, pick, options = {}) {
    if (tool === 'trim' && options.single) {
      // The boundary is any line, the element a line of the sketch; neither may be curved.
      if (!pick) return first ? TRIM_ELEMENT_MESSAGE : TRIM_BOUNDARY_MESSAGE
      if (first && pick.kind !== 'session') return TRIM_ELEMENT_MESSAGE
      if (pick.kind === 'session' && pick.curve) return `${TRIM_CURVE_REASON}.`
      return null
    }
    if (!pick) {
      if (tool === 'align') return first ? ALIGN_SKETCH_LINE_MESSAGE : ALIGN_TARGET_MESSAGE
      return first ? TRIM_SECOND_MESSAGE : TRIM_SKETCH_LINE_MESSAGE
    }
    // Trim keeps a portion of its first pick, so that pick is a line of the sketch.
    if (!first && tool === 'trim' && pick.kind !== 'session') return TRIM_SKETCH_LINE_MESSAGE
    // Sketch curves, phase 1: Align and Trim/Extend refuse a curved segment as either pick.
    if (pick.kind === 'session' && pick.curve)
      return tool === 'align' ? ALIGN_CURVE_MESSAGE : `${TRIM_CURVE_REASON}.`
    return null
  },
  pair(context, tool, first, second, options = {}) {
    if (tool === 'align') {
      if (second.kind !== 'session') throw new SketchEditError(ALIGN_SKETCH_LINE_MESSAGE)
      return { commit: { chains: alignSegment(context.chains, first, second) }, note: '' }
    }
    return {
      commit: { chains: trimToCorner(context.chains, first, second, options, context) },
      note: '',
    }
  },
  pairPreview(context, tool, first, second, options = {}) {
    try {
      if (tool === 'align')
        return second.kind === 'session' ? alignSegment(context.chains, first, second) : null
      // Nothing to show while the pick that changes is not a line of the sketch.
      const moving = options.single ? second : first
      return moving.kind === 'session'
        ? trimToCorner(context.chains, first, second, options, previewIds())
        : null
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { error: error.message }
    }
  },
  // The chain is looked up at the placement, after the distance check, not here.
  offsetTarget: (_context, pick) =>
    pick.kind === 'session'
      ? {
          line: { chainId: pick.chainId, ...(pick.runs ? { runs: pick.runs } : {}) },
          // A curved segment: the cursor's side and distance are taken from the curve.
          segment: {
            start: pick.start,
            end: pick.end,
            ...(pick.curve ? { curve: pick.curve } : {}),
          },
        }
      : null,
  offset(context, line, distanceMm, side, copy) {
    if (line.runs) {
      const placed = offsetSessionRuns(context.chains, line.runs, distanceMm, side, copy, context)
      return {
        commit: {
          chains: placed.chains,
          selection: placed.selection.map((ref) => ({ kind: 'segment' as const, ...ref })),
        },
        note: '',
      }
    }
    const chains = offsetSessionChain(context.chains, line.chainId, distanceMm, side, copy, context)
    // The new chain, or the moved one: its segments become the selection.
    const result = copy ? chains.at(-1)! : chains.find((c) => c.id === line.chainId)!
    return {
      commit: {
        chains,
        selection: chainSegments(result).map((segment) => ({
          kind: 'segment' as const,
          chainId: result.id,
          startVertexId: segment.startVertexId,
        })),
      },
      note: '',
    }
  },
  offsetPreview(context, line, distanceMm, side, copy) {
    try {
      return line.runs
        ? offsetSessionRuns(context.chains, line.runs, distanceMm, side, copy, previewIds()).chains
        : offsetSessionChain(context.chains, line.chainId, distanceMm, side, copy, previewIds())
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { error: error.message }
    }
  },
  refusalOf: (error) => (error instanceof SketchEditError ? error.message : null),
}
