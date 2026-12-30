/**
 * The registry of explanations. One file of entries per package; this file only joins them.
 *
 * CONTRACT: `explainEntry` and the per-package maps below. `EC-2` owns `entries-selection.ts`,
 * `EC-4` owns `entries-ribbon.ts`.
 */
import { RIBBON_EXPLAIN_ENTRIES } from './entries-ribbon'
import { SELECTION_EXPLAIN_ENTRIES } from './entries-selection'
import type { ExplainEntry, ExplainId } from './types'

const ENTRIES: Readonly<Record<ExplainId, ExplainEntry>> = {
  ...SELECTION_EXPLAIN_ENTRIES,
  ...RIBBON_EXPLAIN_ENTRIES,
}

/** The entry for `id`, or undefined when the row has none (it keeps its plain tooltip). */
export function explainEntry(id: ExplainId | undefined): ExplainEntry | undefined {
  return id === undefined ? undefined : ENTRIES[id]
}
