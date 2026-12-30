/**
 * Snap classes of a page's linework: one byte per linework segment (`PageLinework` segment index),
 * worked out in a worker and read by the snap provider through `PdfSnapContent.snapClasses`.
 * `unknown` is what a page has before its classes arrive, and snaps as today.
 */
export const SNAP_CLASS = Object.freeze({
  /** Not classified (classes not read yet): snaps as before snap relevance. */
  unknown: 0,
  /** Walls, structure-weight lines, gridlines, match lines, steps, structural dashed, filled outlines. */
  structure: 1,
  /** Other drawn lines and recognized arcs. */
  line: 2,
  /** Dimension lines, witnesses and ticks, spot elevations (R2: off for takeoff tools). */
  dimension: 3,
  /** Label frames, leaders, arrowheads, annotation layers. */
  annotation: 4,
  /** Tags, section and level heads, floating and repeated clusters. */
  symbol: 5,
  /** SHX text drawn as strokes. */
  shx: 6,
  /** Hatch (offers nothing while Snap to hatching is off). */
  hatch: 7,
  /** Not an edge / Ignore similar of the project (R7). */
  ignored: 8,
  /** Ink the set repeats on its sheets: the frame, title strip and seal. Never snapped to. */
  furniture: 9,
})

export type SnapClass = (typeof SNAP_CLASS)[keyof typeof SNAP_CLASS]

/** How much a target counts. */
export type SnapProminence = 'high' | 'normal' | 'low' | 'off'

/** Which kind of tool asks (R2, R9): takeoff tools leave dimensions out; Count snaps to symbols. */
export type SnapToolRole = 'markup' | 'takeoff' | 'count'
