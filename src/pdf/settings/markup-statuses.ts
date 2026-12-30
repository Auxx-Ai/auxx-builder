/**
 * The rows of Markup › Markup statuses (plan decision 9; PDF-2 brief, decision 10): the
 * document's statuses in order with how many markups use each and why one cannot be deleted
 * (Bluebeam's five seeded statuses, a status in use). The rules themselves are the commands'
 * (`src/pdf/commands/statuses.ts`); the uses are the store's (`query.usage`), counted on every page.
 */
import { isSeededMarkupStatus, markupStatusDeleteRefusal } from '../commands/statuses'
import type { PdfDocument, PdfMarkupStatus } from '../model/document'
import type { SheetQuery } from '../store/types'

export interface MarkupStatusRow {
  id: string
  name: string
  seeded: boolean
  /** Markups with this status (on every page). */
  uses: number
  /** Why Delete is unavailable, or null. */
  deleteRefusal: string | null
}

/** The statuses of `setup` (the document or a view) with their uses from `query`. */
export function markupStatusRows(
  setup: Pick<PdfDocument, 'markupStatuses'>,
  query: SheetQuery,
): MarkupStatusRow[] {
  return setup.markupStatuses.map((status) => {
    const uses = query.usage({ kind: 'status', id: status.id }).markupIds.length
    return {
      id: status.id,
      name: status.name,
      seeded: isSeededMarkupStatus(status.id),
      uses,
      deleteRefusal: markupStatusDeleteRefusal(status.id, uses),
    }
  })
}

/** "1 markup", "3 markups", or undefined for none. */
export function usesLabel(uses: number): string | undefined {
  if (!uses) return undefined
  return `${uses} ${uses === 1 ? 'markup' : 'markups'}`
}

/** A free name for a new entry: `base`, else `base 2`, `base 3`… (case-insensitive). */
export function nextListName(list: readonly Pick<PdfMarkupStatus, 'name'>[], base: string): string {
  const taken = new Set(list.map((item) => item.name.trim().toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}
