/**
 * "Partial" on a totals panel (Seam 3; `PS-7` wiring): while the query's answers cover only the
 * loaded and indexed sheets (`SheetQuery.coverage.complete` false), the panel says so, so a
 * window's total is never read as the project's. Nothing for a query that covers everything (a
 * single PDF).
 */
import { COVERAGE_TITLE, coverageText } from '../store/coverage-text'
import type { SheetQuery } from '../store/types'

/**
 * The note's text for `query` (the shared wording), or null when its answers are complete.
 */
export function partialTotalsText(query: Pick<SheetQuery, 'coverage'>): string | null {
  return coverageText(query.coverage)
}

export function PartialTotalsNote({ query }: { query: SheetQuery }) {
  const text = partialTotalsText(query)
  if (!text) return null
  return (
    <span
      role="status"
      className="flex items-center border-l px-2.5 text-xs text-accent-600"
      data-partial-totals=""
      title={COVERAGE_TITLE}
    >
      {text}
    </span>
  )
}
