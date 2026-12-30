/**
 * Dimension line snap: the one-dimensional core both apps use while a Linear dimension's line is
 * placed or dragged. Everything is expressed in the moving string's own frame: `offset` is the
 * distance of a line across the string's direction (the caller's offset convention, the same for
 * the cursor and every candidate) and `span` the extent along it. Callers keep only parallel lines
 * and convert them to this frame; the core compares numbers, so a gesture reads its candidates once
 * and each move is cheap (DLS10).
 *
 * - **Same line:** a candidate's own offset, counted along its infinite line (R17).
 * - **Stacked rows:** the candidate's offset ± `rowSpacing`, only when the candidate's span overlaps
 *   the string's span (DLS8). A candidate with no span offers no rows.
 *
 * The nearest offset within `tolerance` of the cursor's wins; on a tie the same line wins over a
 * row. Pure.
 */

/** A parallel dimension line in the moving string's frame. */
export interface DimensionLineCandidate {
  /** Its offset across the string's direction, in the caller's units and sign convention. */
  offset: number
  /** Its extent along the string's direction (min, max); null when unknown (no rows offered). */
  span: readonly [number, number] | null
  /** The caller's id of the dimension or stroke it comes from. */
  id?: string
  /** The caller's tag for where it comes from (the PDF app: `measurement` or `linework`). */
  source?: string
}

export interface DimensionLineSnapQuery {
  /** The offset the cursor gives. */
  offset: number
  /** The moving string's extent along its direction (min, max). */
  span: readonly [number, number]
  /** Within this distance of `offset` a candidate is taken (the snap radius in these units). */
  tolerance: number
  /** The row spacing in these units (Snap distance × scale); 0 or less offers no rows. */
  rowSpacing: number
  candidates: readonly DimensionLineCandidate[]
}

export interface DimensionLineSnap {
  /** The snapped offset. */
  offset: number
  /** `line`: onto the candidate's line; `row`: one row spacing beside it. */
  kind: 'line' | 'row'
  candidate: DimensionLineCandidate
  /** For a guide: the extent along the direction covering the candidate and the string. */
  guideSpan: readonly [number, number]
}

const TIE = 1e-9

/** Whether two closed intervals overlap (touching counts). */
export function spansOverlap(
  a: readonly [number, number],
  b: readonly [number, number],
  tolerance = 0,
): boolean {
  return a[0] <= b[1] + tolerance && b[0] <= a[1] + tolerance
}

/** The snapped offset of the string's line, or null when nothing is within the tolerance. */
export function dimensionLineSnap(query: DimensionLineSnapQuery): DimensionLineSnap | null {
  const { offset, span, tolerance, rowSpacing, candidates } = query
  let best: {
    offset: number
    kind: 'line' | 'row'
    candidate: DimensionLineCandidate
    gap: number
  } | null = null
  const consider = (at: number, kind: 'line' | 'row', candidate: DimensionLineCandidate) => {
    if (!Number.isFinite(at)) return
    const gap = Math.abs(at - offset)
    if (gap > tolerance) return
    if (best) {
      if (gap > best.gap + TIE) return
      // A tie: the same line wins over a row; otherwise the first found stays.
      if (Math.abs(gap - best.gap) <= TIE && !(kind === 'line' && best.kind === 'row')) return
    }
    best = { offset: at, kind, candidate, gap }
  }
  for (const candidate of candidates) {
    consider(candidate.offset, 'line', candidate)
    if (rowSpacing > 0 && candidate.span && spansOverlap(candidate.span, span)) {
      consider(candidate.offset + rowSpacing, 'row', candidate)
      consider(candidate.offset - rowSpacing, 'row', candidate)
    }
  }
  if (!best) return null
  const found: { offset: number; kind: 'line' | 'row'; candidate: DimensionLineCandidate } = best
  const candidateSpan = found.candidate.span ?? span
  return {
    offset: found.offset,
    kind: found.kind,
    candidate: found.candidate,
    guideSpan: [Math.min(span[0], candidateSpan[0]), Math.max(span[1], candidateSpan[1])],
  }
}

/** The default Snap distance of a dimension type, paper mm (DLS3). */
export const DIMENSION_SNAP_DISTANCE_MM = 7

/** The status bar's label of a same-line snap (R17's wording, kept). */
export const DIMENSION_LINE_SNAP_LABEL = 'Aligned to dimension'
/** The status bar's label of a row snap (DLS9). */
export const DIMENSION_ROW_SNAP_LABEL = 'Dimension row'
