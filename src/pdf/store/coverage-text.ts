/**
 * One wording for a partial whole-set answer (docs/tasks/project-sheets-limits): a project query's
 * answers cover its loaded sheets and the sheets its index holds (`QueryCoverage.covered`); the
 * others are named as not indexed yet. The Markups List, the totals panels, the checklist, the
 * Sheets bar and the agent all say it this way. A complete answer (and a single PDF's, which has no
 * coverage) says nothing.
 */
import type { QueryCoverage } from './types'

/** Sheets with records whose markups the answers do not cover yet (0: none, or complete). */
export function sheetsNotCovered(coverage: QueryCoverage | undefined): number {
  if (!coverage || coverage.complete) return 0
  return Math.max(0, coverage.sheets - coverage.covered)
}

/** "Partial: 3 sheets not indexed yet", or null when the answers cover every sheet. */
export function coverageText(coverage: QueryCoverage | undefined): string | null {
  if (!coverage || coverage.complete) return null
  const missing = sheetsNotCovered(coverage)
  return `Partial: ${missing} ${missing === 1 ? 'sheet' : 'sheets'} not indexed yet`
}

/** The tooltip beside `coverageText`. */
export const COVERAGE_TITLE = 'Totals count the sheets loaded or indexed so far'
