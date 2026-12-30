/**
 * One confidence vocabulary for every drawing reader: each reading carries `confidence: high |
 * medium | low` and the `reasons` it is less than high, and each answer the count `needsReview`
 * (its low readings). Numeric scores (0–1: slab loops, callout regions, match lines, Visual Search
 * scores) and bands (Visual Search's exact, strong, review) map onto the same three levels here; a
 * reading not read at all (a sheet whose entry is not stored yet, `none`) is low with the reason
 * `not-read`. Low readings are kept and flagged, never dropped by default: a reader that filters
 * takes `minConfidence` and says how many it left out.
 *
 * Pure: no document, no zod beyond the shared `minConfidence` field.
 */
import { z } from 'zod'

/** How sure a reader is of one reading. */
export type Confidence = 'high' | 'medium' | 'low'

export const CONFIDENCES = ['high', 'medium', 'low'] as const satisfies readonly Confidence[]

/** high 2, medium 1, low 0: `rank(a) >= rank(b)` is "a is at least as sure as b". */
export const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = Object.freeze({
  high: 2,
  medium: 1,
  low: 0,
})

/** A numeric score 0–1 as a level: high ≥ 0.8, medium ≥ 0.5, else low (every numeric reader). */
export const confidenceLevel = (score: number): Confidence =>
  score >= 0.8 ? 'high' : score >= 0.5 ? 'medium' : 'low'

/** A Visual Search band as a level: exact high, strong medium, review low. */
export const bandLevel = (band: 'exact' | 'strong' | 'review'): Confidence =>
  band === 'exact' ? 'high' : band === 'strong' ? 'medium' : 'low'

/**
 * Any confidence a reader gives as a level: a level as it is, a score through `confidenceLevel`,
 * a band through `bandLevel`, `none` (not read) and anything else low.
 */
export function levelOf(value: unknown): Confidence {
  if (typeof value === 'number' && Number.isFinite(value)) return confidenceLevel(value)
  if (value === 'high' || value === 'medium' || value === 'low') return value
  if (value === 'exact' || value === 'strong' || value === 'review') return bandLevel(value)
  return 'low'
}

/** The lower of two levels. */
export const lowerOf = (a: Confidence, b: Confidence): Confidence =>
  CONFIDENCE_RANK[a] <= CONFIDENCE_RANK[b] ? a : b

/** Whether a reading of `confidence` is kept by `minConfidence` (absent: every reading). */
export const keeps = (confidence: Confidence, minConfidence: Confidence | undefined): boolean =>
  !minConfidence || CONFIDENCE_RANK[confidence] >= CONFIDENCE_RANK[minConfidence]

/** A reading's review fields: its level and, when it is not high, why (`reasons`, may be empty). */
export interface Reviewed {
  confidence: Confidence
  reasons: string[]
}

/** `{ confidence, reasons }` of a reading: reasons only where they are given (never on high). */
export function reviewed(confidence: Confidence, reasons: readonly unknown[] = []): Reviewed {
  return {
    confidence,
    // Falsy entries (`cond && 'reason'`) are left out.
    reasons:
      confidence === 'high' ? [] : reasons.filter((r): r is string => typeof r === 'string' && !!r),
  }
}

/** An answer's review summary: how many readings need review (the low ones), and by level. */
export interface ReviewSummary {
  needsReview: number
  byConfidence: Record<Confidence, number>
}

/** The summary of `readings` (anything with a `confidence` level). */
export function reviewSummary(readings: Iterable<{ confidence: Confidence }>): ReviewSummary {
  const byConfidence: Record<Confidence, number> = { high: 0, medium: 0, low: 0 }
  for (const reading of readings) byConfidence[reading.confidence]++
  return { needsReview: byConfidence.low, byConfidence }
}

/** The note a reader adds when some readings need review, or null. */
export const reviewNote = (summary: ReviewSummary, what: string): string | null =>
  summary.needsReview
    ? `${summary.needsReview} ${what} ${summary.needsReview === 1 ? 'is' : 'are'} low confidence (listed, with reasons): check ${summary.needsReview === 1 ? 'it' : 'them'} on render_page before using ${summary.needsReview === 1 ? 'it' : 'them'}.`
    : null

/** The shared input of readers that filter by level (C3: default every reading). */
export const minConfidenceField = z
  .enum(CONFIDENCES)
  .optional()
  .describe(
    'List only readings of this confidence or better (default every reading; low ones are flagged, not dropped).',
  )
