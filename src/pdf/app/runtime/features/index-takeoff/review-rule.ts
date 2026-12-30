/**
 * One review at a time: the review strips at the top of the pages that exclude each other. Opening
 * Detect slab regions' review closes Detect rooms and walls' and the reverse; Copy takeoff's and
 * Review on sheet's strips are not part of the rule (they never were).
 *
 * Plain TypeScript, no React.
 */

/** The review strips under the rule. */
export const EXCLUSIVE_REVIEWS = ['region', 'room'] as const

export type ExclusiveReview = (typeof EXCLUSIVE_REVIEWS)[number]

/** What the rule reads and closes of a review (`useRegionReview`, `useRoomReview`). */
export interface ReviewHandle {
  readonly state: { readonly open: boolean }
  close(): void
}

/** Closes every review under the rule but `opening` that is open. */
export function closeOtherReviews(
  opening: ExclusiveReview,
  reviews: Readonly<Record<ExclusiveReview, ReviewHandle>>,
): void {
  for (const kind of EXCLUSIVE_REVIEWS) {
    if (kind === opening) continue
    const review = reviews[kind]
    if (review.state.open) review.close()
  }
}
