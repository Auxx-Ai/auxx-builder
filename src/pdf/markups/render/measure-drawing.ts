/**
 * The drawn dimensions' proportions and end mark sizes, kept free of the renderer so the
 * Inspector and the headless runner can read them (`measurements.tsx` re-exports them).
 */

/** What sizes a dimension's end marks: its own or type's size, else its text height. */
export interface EndMarkLook {
  /** Paper mm (ES6); absent or null: Auto. */
  endMarkSizeMm?: number | null
  textHeightMm: number
}

/**
 * Proportions of the drawn dimensions as fractions of the text height, as the builder's
 * `ANNOTATION_SIZING.dimension` (tick, text gap, extension overrun, witness gap, arrow), and the
 * hatch of an area's cutouts. Presentation only: none changes saved data.
 */
export const MEASURE_DRAWING = Object.freeze({
  tick: 0.8,
  gap: 0.4,
  extensionOverrun: 0.6,
  referenceGap: 0.4,
  arrow: 1,
  arrowHalfAngleRad: Math.PI / 12,
  /** Radius of a dot end mark. */
  dot: 0.2,
  /** Spacing of the 45° hatch lines in a cutout, paper mm. */
  hatchSpacingMm: 2,
  /** Chords per quarter turn of a drawn arc. */
  arcSegmentsPerQuarter: 8,
  /** Line width of a check or cross count symbol as a fraction of its size. */
  countStroke: 0.15,
  /** The marker of an item with its own values: its radius as a fraction of the symbol's size. */
  countItemMarker: 0.2,
  /** Its light rim around that, so it reads over any fill, as a fraction of the radius. */
  countItemMarkerRim: 0.45,
})

/**
 * The arrow's length of `look`'s end marks, paper mm (ES6): the set `endMarkSizeMm`, else Auto,
 * `MEASURE_DRAWING.arrow` text heights.
 */
export const endMarkArrowMm = (look: EndMarkLook) =>
  typeof look.endMarkSizeMm === 'number' && look.endMarkSizeMm > 0
    ? look.endMarkSizeMm
    : MEASURE_DRAWING.arrow * look.textHeightMm
/** A tick's length for `look`, in today's proportion to the arrow (0.8 ×). */
export const endMarkTickMm = (look: EndMarkLook) =>
  (endMarkArrowMm(look) * MEASURE_DRAWING.tick) / MEASURE_DRAWING.arrow
/** A dot's radius for `look`, in today's proportion to the arrow (diameter 0.4 ×). */
export const endMarkDotRadiusMm = (look: EndMarkLook) =>
  (endMarkArrowMm(look) * MEASURE_DRAWING.dot) / MEASURE_DRAWING.arrow
