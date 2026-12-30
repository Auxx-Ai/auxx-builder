/**
 * The counting both documents' edit results share (`pdfChangeCounts`, `estimatorChangeCounts`):
 * a tally of what was created, changed and deleted per kind, carrying the ids of each (`C7`), and
 * the comparison of two lists of records with ids.
 */
import { changeIdsCollector, withChangeIds } from './edit-envelope'
import type { AgentChangeCounts } from './types'

type Loose = Record<string, unknown>

/** The tally of one edit's changes, and the comparison of record lists that fills it. */
interface ChangeCounter {
  /** Counts one record (or, without `id`, one changed part) of `kind` in `bucket`. */
  bump(bucket: 'created' | 'changed' | 'deleted', kind: string, id?: string): void
  /**
   * Counts the records with ids of `before` → `after`: deleted, changed (not `same`) and created,
   * each under the kind `kindOf` gives it.
   */
  diffById(before: unknown[], after: unknown[], kindOf: (item: Loose) => string): void
  /** The counts, with the ids of each (`withChangeIds`). */
  result(): AgentChangeCounts
}

/** A tally whose records are told apart by `same` (equal records are not counted as changed). */
export function changeCounter(same: (a: unknown, b: unknown) => boolean): ChangeCounter {
  const out: AgentChangeCounts = { created: {}, changed: {}, deleted: {}, total: 0 }
  const ids = changeIdsCollector()
  const bump: ChangeCounter['bump'] = (bucket, kind, id) => {
    out[bucket][kind] = (out[bucket][kind] ?? 0) + 1
    out.total++
    if (id !== undefined) ids.push(bucket, kind, id)
  }
  const byId = (items: unknown[]) =>
    new Map(
      items
        .filter((item): item is Loose => !!item && typeof (item as Loose).id === 'string')
        .map((item) => [item.id as string, item]),
    )
  return {
    bump,
    diffById(before, after, kindOf) {
      const left = byId(before)
      const right = byId(after)
      for (const [id, item] of left) {
        const next = right.get(id)
        if (!next) bump('deleted', kindOf(item), id)
        else if (next !== item && !same(item, next)) bump('changed', kindOf(next), id)
      }
      for (const [id, item] of right) if (!left.has(id)) bump('created', kindOf(item), id)
    },
    result: () => withChangeIds(out, ids),
  }
}
