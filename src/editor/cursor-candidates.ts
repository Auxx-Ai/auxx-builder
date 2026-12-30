/** Cursor candidate order and Tab cycling: pure, free of design records. */
import type { AlignmentSide } from './cad/alignment-side'
import type { Point2 } from '../geometry/vec2'
import { PICK_PRIORITY } from '../config/editor-policy'

/** A line of a text's box, as `TextReference` of `src/references/text-references.ts`. */
type TextBoxLine = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

/** A set of items one Tab candidate selects at once (`cursor-selection.ts`, SCH1 to SCH5). */
export interface CursorSelectionSet {
  kind: 'chain' | 'run' | 'between'
  /** The members, in walk or path order (segments first, then fittings, for runs and paths). */
  ids: string[]
}

export type CursorCandidate = {
  key: string
  itemId: string
  depth: number
  proximity?: number
  /**
   * Pick layer, compared before depth (default 0 = model geometry). 2D overlays draw above the
   * model and use negative layers; region fill interiors use a positive layer so they never mask
   * model or other 2D picks but stay reachable by Tab.
   */
  priority?: number
  point: Point2
  /**
   * Where the cursor's ray meets the item in a 3D view (world mm), when the model layer knows it:
   * a tool that works on the item's faces reads the hit's height from it (member cuts, SMC9).
   */
  world?: readonly [number, number, number]
  /** Reached by Tab only: hover and click skip it (drawn-floor interiors). */
  cycleOnly?: true
  /** Edge grab: the cursor is near the item's projected outline (`at`), possibly behind another. */
  grab?: { at: 'edge' | 'corner'; occluded: boolean }
  /**
   * Category rank of a model item (`PICK_PRIORITY.tieRank`, lowest first): among candidates at one
   * priority whose depths lie within `PICK_PRIORITY.tieDepthMm`, the rank decides. Without it a
   * candidate is never regrouped.
   */
  tieRank?: number
} /**
 * `set` (idle Tab): the candidate stands for a wall chain, a segment run or the path between two
 * picks; `itemId` is the hovered member.
 */ & (
  | { kind: 'item'; set?: CursorSelectionSet }
  | { kind: 'align'; side: AlignmentSide }
  /**
   * `endVertexId` (Align): the end of a detail line at that vertex; `itemId` is its segment.
   * `region` (Align's moved pick): a filled-region edge moves the whole region or only the edge.
   */
  | { kind: 'trim'; textReference?: TextBoxLine; endVertexId?: string; region?: 'whole' | 'edge' }
  /** Offset: a wall, a detail line or segment, or (`chainIds`) a wall chain; `point` the cursor. */
  | { kind: 'offset'; chainIds?: string[] }
)
/**
 * Stable logical identities, independent of the number of intersected meshes. Two edge grabs at
 * one priority compare proximity before depth, so the outline nearest the cursor wins; so do two
 * Align sides (the side the cursor is on beats a nearer side it is merely near; a face under the
 * cursor carries `cursorFaceEdgeBiasPx`).
 */
export function orderedCandidates(hits: CursorCandidate[]): CursorCandidate[] {
  const proximity = (a: CursorCandidate, b: CursorCandidate) =>
    (a.proximity ?? 0) - (b.proximity ?? 0)
  const nearestFirst = (a: CursorCandidate, b: CursorCandidate) =>
    (a.grab && b.grab) || (a.kind === 'align' && b.kind === 'align')
  const depth = (a: CursorCandidate, b: CursorCandidate) => {
    const difference = a.depth - b.depth
    // Coplanar ray intersections can differ by a few floating-point rounding steps.
    // Resolve only that machine-precision tie by the existing proximity and stable key.
    const roundoff = 4 * Number.EPSILON * Math.max(1, Math.abs(a.depth), Math.abs(b.depth))
    return Number.isFinite(roundoff) && Math.abs(difference) <= roundoff ? 0 : difference
  }
  const sorted = byTieRank(
    [...hits].sort(
      (a, b) =>
        (a.priority ?? 0) - (b.priority ?? 0) ||
        (nearestFirst(a, b) ? proximity(a, b) || depth(a, b) : depth(a, b) || proximity(a, b)) ||
        a.key.localeCompare(b.key),
    ),
  )
  return sorted.filter((hit, index) => sorted.findIndex((other) => other.key === hit.key) === index)
}

/**
 * Category tie-break: in the sorted list, each run of ranked candidates at one priority whose
 * depths lie within `PICK_PRIORITY.tieDepthMm` of the run's first is reordered by `tieRank`,
 * breaking equal-rank ties by `proximity` when either carries one (stable, so depth order stays
 * when ranks and proximities match). A candidate without a rank, or an edge grab, ends the run.
 */
function byTieRank(sorted: CursorCandidate[]): CursorCandidate[] {
  const ranked = (c: CursorCandidate) => c.tieRank !== undefined && !c.grab
  const out: CursorCandidate[] = []
  let i = 0
  while (i < sorted.length) {
    const first = sorted[i]
    let end = i + 1
    if (ranked(first))
      while (
        end < sorted.length &&
        ranked(sorted[end]) &&
        (sorted[end].priority ?? 0) === (first.priority ?? 0) &&
        sorted[end].depth - first.depth <= PICK_PRIORITY.tieDepthMm
      )
        end++
    const run = sorted.slice(i, end)
    if (run.length > 1)
      run.sort(
        (a, b) =>
          (a.tieRank ?? 0) - (b.tieRank ?? 0) ||
          (a.proximity !== undefined || b.proximity !== undefined
            ? (a.proximity ?? 0) - (b.proximity ?? 0)
            : 0),
      )
    out.push(...run)
    i = end
  }
  return out
}
/** What hover and click act on: the first ordered candidate that is not Tab-only. */
export const firstClickable = (candidates: readonly CursorCandidate[]): CursorCandidate | null =>
  candidates.find((c) => !c.cycleOnly) ?? null
export function cycleCandidate(
  candidates: CursorCandidate[],
  current: string | null,
  reverse = false,
): CursorCandidate | null {
  if (!candidates.length) return null
  const index = current ? candidates.findIndex((c) => c.key === current) : 0
  return candidates[
    ((index < 0 ? 0 : index) + (reverse ? -1 : 1) + candidates.length) % candidates.length
  ]
}
