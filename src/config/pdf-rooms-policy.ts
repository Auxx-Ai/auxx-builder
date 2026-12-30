/** How rooms are told from each other and from other faces (`src/pdf/drawing/room-walls.ts`). */

/**
 * Splitting faces at their necks (`src/pdf/drawing/room-split.ts`): where a face narrows to a
 * door's width between two wider bodies it is cut by a virtual door, for Fill area and the rooms
 * pass alike (RM2).
 */
export const PDF_ROOM_SPLIT = Object.freeze({
  /**
   * Openings up to this wide are split as necks, real mm (RM3: 1.8 m / 6', a double door). The
   * Fill area bar's "Split at openings up to" starts at it; 0 splits none.
   */
  maxDoorRealMm: 1800,
  /** Both sides of a cut hold at least this real area (RM1: a closet is a room), m². */
  minRoomM2: 1.5,
  /**
   * A closed face over this real area is more than one room (as an open face is): its necks are
   * cut at the looser `largeNeckRatio`, m².
   */
  maxRoomM2: 150,
  /**
   * A neck is cut only where it is at most this share of the narrower body's width (the distance
   * transform's peak of each side): an L-shaped room has no such waist at its inner corner, a
   * door off a corridor 1.2 m wide is 0.75 of it.
   */
  neckRatio: 0.8,
  /** The share for open faces and faces over `maxRoomM2`. */
  largeNeckRatio: 0.9,
  /** ... and at least this much narrower than the narrower body, real mm (noise on plateaus). */
  minNeckDepthRealMm: 100,
  /** Both sides of a cut are at least this wide somewhere, real mm (no wall cavities). */
  minRoomWidthRealMm: 600,
  /** A boundary between two pieces longer than this many door widths is no door: they stay one. */
  maxDoorSpan: 1.5,
  /**
   * Necks are found on blocks of the face map's cells about this large, real mm (at least one
   * cell): a door 0.9 m wide is still six blocks across, and the flood costs a 64th of the cells at
   * 1/4" (cells of 17 mm real), a 9th at 1/8". The cuts are then drawn on the map's own cells.
   */
  coarseRealMm: 150,
})

/**
 * Wall evidence between the rooms pass's faces (`src/pdf/drawing/room-walls.ts`). Shares are of a
 * face's boundary; lengths real mm.
 */
export const PDF_ROOM_WALLS = Object.freeze({
  /** A fill's outline is a wall along pieces at least this long (not a tree's ragged edge). */
  minFillEdgeRealMm: 100,
  /** A face nowhere wider than this lies in a wall or a window: it separates rooms. */
  partitionRealMm: 400,
  /** …and one nowhere wider than this, at least this many widths long (a thick wall, a cavity). */
  thickWallRealMm: 700,
  thickWallElongation: 4,
  /**
   * An unnamed face without a door or an opening is the space behind a wall's lining, no room, when
   * nowhere wider than this and at least this many widths long.
   */
  stripRealMm: 1200,
  stripElongation: 3,
  /** A face with this share of its cells in a solid fill is the wall drawn with it. */
  fillShare: 0.5,
  /** Two faces are joined only where at least this share between them is plain line… */
  weakShare: 0.6,
  /** …and that line is at least this share of the smaller one's boundary. */
  joinShare: 0.2,
  /** With at least this share of plain line between them, nothing but a joint is drawn there… */
  clearShare: 0.9,
  /** …and this share of the smaller one's boundary is enough. */
  clearJoinShare: 0.1,
  /** Up to this many cells across are one line drawn at a slant; more are lines side by side. */
  plainCells: 2,
  /** A face this share of whose boundary is plain line to the outside is outside… */
  outsideShare: 0.35,
  /** …with a room tag in it, only from here (a terrace behind a railing stays a room). */
  outsideTaggedShare: 0.8,
  /** Two room tags in one face: it is cut between them across an opening up to this wide… */
  maxTagOpeningRealMm: 4500,
  /** …that is at most this share as wide as the rooms either side… */
  tagNeckRatio: 0.85,
  /** …with at most this many cuts (two ways round a column). */
  maxTagCuts: 3,
  /** A room with less wall than this around it is to be checked… */
  fewWallsShare: 0.6,
  /** …and without a name or a door, it is none (a pocket outside, a piece of paving). */
  noRoomShare: 0.55,
  /** A wall or a door this far behind a room's edge encloses it, real mm (a window's frame between). */
  enclosedReachRealMm: 450,
  /** Enclosed along less of its edge than this, a face with no name or door is site or roof… */
  siteShare: 0.38,
  /** …one with a door from this, and any other is to be checked (a terrace, a mews). */
  siteDoorShare: 0.12,
  fewEnclosedShare: 0.3,
  /** Split in the review: each part holds at least this area, m², and this share of the room. */
  splitMinM2: 1,
  splitMinShare: 0.08,
  /** A face larger than a room may be (`maxRoomM2`) is one with this much wall round it, m². */
  maxWalledRoomM2: 10_000,
  /** Faces from this area, m², tell whether the plan draws its walls with two lines or a fill… */
  evidenceMinM2: 1.5,
  /** …which it does when walls make up at least this share of their boundaries. */
  minWallShare: 0.3,
})

/**
 * Lines of a plan that are written over it rather than built (`src/pdf/drawing/room-lines.ts`).
 * Paper mm unless said otherwise.
 */
export const PDF_ROOM_LINES = Object.freeze({
  /** A circle round a text of this radius is a section, detail or elevation mark… */
  bubbleMinRadiusMm: 2,
  bubbleMaxRadiusMm: 9,
  /** …drawn as arcs whose middles and radii agree within this share of the radius… */
  bubbleFitShare: 0.06,
  /** …with its arrow: what lies within this many radii of its middle. */
  bubbleArrowShare: 1.65,
  /** A tag's text is at most this long, characters… */
  tagMaxChars: 10,
  /** …and its frame lies within this many text heights of the text. */
  framePadHeights: 1.6,
  /** Ends this close are joined; a line this close to a mark ends at it. */
  joinMm: 0.15,
  touchMm: 0.4,
  /** A leader is at least this long… */
  leaderMinMm: 1,
  /** …and starts within this many text heights of its text. */
  leaderGapHeights: 1,
  /** It carries its text's name away when it ends more than this many text heights off it. */
  leaderCarryHeights: 2,
  /** Lines at its end up to this long are its arrowhead. */
  arrowheadMm: 4,
  /** The lines of the name it carries stand at most this many text heights apart. */
  leaderBlockHeights: 2.6,
  /** A dimension's tick is this long… */
  tickMinMm: 1,
  tickMaxMm: 5,
  /** …and slanted across its line, within this of 45°. */
  tickSlantDeg: 16,
  /** A witness line ends at most this far past its dimension line. */
  witnessPastMm: 4,
  /** The lines of a cross are at least this long, real mm… */
  crossMinRealMm: 500,
  /** …cross within this share of their middles… */
  crossMiddleShare: 0.17,
  /** …and join the corners of a shape whose sides are drawn within this of the ends. */
  crossSideMm: 0.7,
  /** Two dashed lines meet in a rounded corner: their ends this near each other… */
  dashedCornerMm: 6,
  /** …and each at least this far short of the other. */
  dashedCornerMinMm: 0.6,
  /** A door's jamb line reaches a wall up to this share of its length past its end. */
  jambReachShare: 0.2,
  /** Stair treads: at least this many lines… */
  treadMinCount: 4,
  /** …this far apart, real mm… */
  treadMinRealMm: 225,
  treadMaxRealMm: 370,
  /** …and this long, real mm (a flight's width). */
  treadMinLengthRealMm: 600,
  treadMaxLengthRealMm: 4000,
})
