/**
 * The index takeoff's slot on the PDF app's results board: what other features read of it. The root
 * publishes it right after `useRegionReviewCommands`, for the features after it (Fill area's page
 * loader is `facePageData`).
 */
import type { ExclusiveReview } from './review-rule'
import type { useRegionReviewCommands } from './use-region-review'

type RegionCommands = ReturnType<typeof useRegionReviewCommands>

export interface IndexTakeoffResults {
  /** One review strip at a time: closes the others `opening` excludes. */
  showReview: (opening: ExclusiveReview) => void
  regionPageOf: RegionCommands['regionPageOf']
  facePageData: RegionCommands['facePageData']
}

declare module '../../results' {
  interface PdfAppFeatureResults {
    indexTakeoff: IndexTakeoffResults
  }
}
