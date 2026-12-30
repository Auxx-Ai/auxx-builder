/**
 * Fill area's holes and room names at Finish: which islands of a filled part stay holes and how the
 * room name inside a part is read.
 */
export const PDF_FILL_ROOMS = Object.freeze({
  /** Columns as holes: islands up to this real area are holes (on) or filled (off), real mm² (1 m²). */
  maxColumnHoleRealMm2: 1_000_000,
  /** A traced island smaller than this on paper is noise and always filled, page mm². */
  minIslandMm2: 0.05,
  /**
   * An island smaller than this on paper that an annotation line ends at (within
   * `annotationReachMm`) is an arrowhead or a callout's dot, filled; page mm² (columns on
   * TOWER1's slab plans are 60 mm² and more, arrowheads and dots 0.3 to 3).
   */
  annotationIslandMm2: 6,
  annotationReachMm: 0.5,
  /**
   * An island holding text is a tag's or a callout's box when it is at most this many text heights
   * across, or when its text covers at least `annotationTextShare` of it (a boxed note of several
   * lines). Anything roomier is a labeled shaft, elevator or stair, and stays a hole.
   */
  annotationTextHeights: 5,
  annotationTextShare: 0.15,
  /** A room name holds at least this many letters. */
  nameMinLetters: 2,
  /** A phrase longer than this is a note, not a room name, characters. */
  nameMaxChars: 40,
  /** Lines of one room name stacked at most ("MECHANICAL" over "ROOM"). */
  nameMaxLines: 3,
  /** A line below or above joins the name within this distance between baselines, name heights. */
  lineGapHeights: 1.9,
  /** ... a room number, often in a frame of its own, within this distance. */
  numberGapHeights: 2.8,
  /** ... and with its middle this far from the name's middle along the baseline, name heights. */
  lineAlignHeights: 2.5,
  /** A room number line is at least this share of the name's height. */
  numberMinHeightShare: 0.45,
  /** Stacked name lines differ in height by at most this share. */
  sameHeightShare: 0.2,
})
