/**
 * Adjustable constants of the Revision links dialog's rows and suggestions.
 *
 * Shares are of the grid names compared or of the words of two titles (0 to 1). None of these is
 * measured on more than the 80CD and 100CD case of the plan: they are starting values.
 */
export const REVISION_LINKS = Object.freeze({
  /**
   * A direction of grids counts as evidence only when both plans read at least this many names in
   * it: two gridlines in common say little.
   */
  minComparedGrids: 3,
  /**
   * Two plans sharing at most this share of their names in their weaker direction show different
   * areas (S2.B8A: one gridline of seven, its lettered gridlines all shared).
   */
  fewSharedGridShare: 0.34,
  /**
   * With no grids to compare, a failed alignment whose two titles share less than this reads as
   * another drawing rather than a redrawn one.
   */
  differentTitleBelow: 0.34,
  /** What each comparison weighs in a suggestion's score; a missing one does not count. */
  suggestionWeights: Object.freeze({ title: 0.35, grids: 0.35, viewTitles: 0.2, level: 0.1 }),
  /** A score from here up is a dashed Suggested pair; a lower one stays a gap. */
  strongSuggestion: 0.7,
  /**
   * In Link to another sheet, a free sheet from this score up is listed as Likely. Lower than a
   * suggestion: a person looks at it before using it, and a sheet renamed between issues ("Sector B"
   * became "North") has only its grids and level to go on.
   */
  likelyLinkCandidate: 0.4,
  /** The most sheets listed as Likely. */
  likelyLinkCandidates: 3,
  /** The sheets listed next to the revision's number, on both sides of it. */
  nearLinkCandidates: 8,
  /**
   * The weight of the comparisons that had something to compare must reach this: a title alone
   * ("Typical details") does not make a suggestion.
   */
  minSuggestionEvidence: 0.5,
  /** Words that say nothing about which drawing a title names. */
  ignoredTitleWords: Object.freeze([
    'and',
    'drawing',
    'drawings',
    'floor',
    'level',
    'lvl',
    'of',
    'plan',
    'plans',
    'sheet',
    'sheets',
    'the',
  ]),
})
