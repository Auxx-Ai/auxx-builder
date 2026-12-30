/**
 * Adjustable constants of the automatic alignment between a sheet's revisions. Lengths in page mm
 * unless named otherwise. Shares are of the page (area) or of the ink of both pages.
 *
 * The verifier thresholds are from the measurement in the PS-9 handoff (100 Main, 60 structural
 * sheets of the 100CD set against their 101CD reissue): the aligned pairs changed 0.1% to 22% of
 * their ink (median 0.8%) with no region over 28% of the page; the same pairs moved 5 mm off
 * changed 13% to 54% (59 of 60 above 35%), and with no alignment (the reissue is turned a quarter)
 * one region covered the whole page.
 */
export const REVISION_ALIGNMENT = Object.freeze({
  /** Identity: both pages' boxes (crop boxes) within this, mm, and the same rotation. */
  identityToleranceMm: 0.5,
  /** A grid fit needs at least this many crossings named on both revisions. */
  gridMinPairs: 2,
  /** A title-block text fit needs at least this many unique texts matched on both revisions. */
  textMinPairs: 3,
  /** A matched pair within this of the fitted transform is an inlier, mm. */
  inlierToleranceMm: 1.5,
  /** Matched pairs a robust fit considers at most (the first, by reading order). */
  maxFitPairs: 80,
  /** Point pairs kept on a record (`ProjectSheetRevision.alignment.points`). */
  keptPoints: 16,
  /** The fitted scale may differ from 1 by at most this share (a reissue at another plot scale). */
  maxScaleChange: 0.5,
  /** A candidate whose residual is at most this is good, mm (Align pages' warning, 1 mm). */
  goodResidualMm: 1,
  /** A candidate whose residual is above this is not tried, mm. */
  maxResidualMm: 5,
  /** Compare: the changed ink above this share of both pages' ink fails the candidate. */
  maxChangedInkShare: 0.35,
  /** Compare: one region whose box covers more than this share of the page fails the candidate. */
  maxRegionShare: 0.6,
  /** Compare: at most this share of changed ink (and of the page in one region) is `auto-good`. */
  goodChangedInkShare: 0.15,
  goodRegionShare: 0.35,
  /** Without ink counts, ink is taken as this share of the page's pixels. */
  assumedInkShare: 0.08,
})
