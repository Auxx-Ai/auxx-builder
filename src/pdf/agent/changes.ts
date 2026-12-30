/**
 * What a PDF edit adds, changes and removes (P0 `dryRun` and results): pages and markups counted
 * per kind (markups by their kind: `rectangle`, `length`, …), the other id lists of the document by
 * their name, and a changed setup (the Markups List, the takeoff Summary) once.
 */
import { changeCounter } from '../../agent/core/change-counts'
import type { AgentChangeCounts } from '../../agent/core/types'
import { sameJson } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'

type Loose = Record<string, unknown>

const same = (a: unknown, b: unknown) => sameJson(a, b) ?? JSON.stringify(a) === JSON.stringify(b)

/**
 * Counts `before` → `after` per kind, carrying the ids of each (`withChangeIds`, the edit result's
 * `created`, `updated`, `deleted`; C7).
 */
export function pdfChangeCounts(before: PdfDocument, after: PdfDocument): AgentChangeCounts {
  const counter = changeCounter(same)
  const list = (name: string, a: unknown, b: unknown, kindOf: (item: Loose) => string) => {
    if (a === b) return
    if (!Array.isArray(a) || !Array.isArray(b)) {
      if (!same(a, b)) counter.bump('changed', name)
      return
    }
    counter.diffById(a, b, kindOf)
  }
  list('page', before.pages, after.pages, () => 'page')
  list('markupStatus', before.markupStatuses, after.markupStatuses, () => 'markupStatus')
  list('layer', before.layers, after.layers, () => 'layer')
  const records = new Set([...Object.keys(before.records), ...Object.keys(after.records)])
  for (const name of records) {
    const a = (before.records as unknown as Loose)[name]
    const b = (after.records as unknown as Loose)[name]
    list(name, a, b, (item) =>
      name === 'markups' && typeof item.kind === 'string' ? item.kind : name,
    )
  }
  return counter.result()
}
