/**
 * What an agent answer says when the store's query covers only some sheets (docs/tasks/
 * project-sheets-store-gaps): a project's query answers its markup primitives
 * (`COVERED_PRIMITIVES`) for the loaded and indexed sheets while `coverage.complete` is false (the
 * wording is `coverageText`'s), so every tool that counts, lists or sums markups adds `partial` and
 * its answer is never read as the whole. A single PDF's query has no coverage: nothing is added.
 */
import type { AgentPartialCoverage } from '../../agent/core/quantities'
import { coverageText } from '../store/coverage-text'
import type { SheetQuery } from '../store/types'

/**
 * The partial coverage of `query`'s answers, or undefined when they cover every sheet. `what`
 * starts the message ("These quantities"), `about` names the sheets counted ("takeoff").
 */
export function queryPartial(
  query: Pick<SheetQuery, 'coverage'>,
  what = 'These markups',
  about = 'markups',
): AgentPartialCoverage | undefined {
  const coverage = query.coverage
  const text = coverageText(coverage)
  if (!coverage || !text) return undefined
  // The shared wording first, then what was counted.
  return {
    sheets: coverage.sheets,
    loaded: coverage.loaded,
    uncovered: coverage.uncovered,
    covered: coverage.covered,
    message: `${text}. ${what} cover ${coverage.covered} of the project’s ${coverage.sheets} sheets with ${about}.`,
  }
}

/** `{ partial }` to spread into an answer while `query` is partial, else nothing. */
export function partialField(
  query: Pick<SheetQuery, 'coverage'>,
  what?: string,
  about?: string,
): { partial?: AgentPartialCoverage } {
  const partial = queryPartial(query, what, about)
  return partial ? { partial } : {}
}
