/**
 * Find next and Find previous through a search's text hits, one model for the single PDF's and a
 * project's search (`StoreSearchSection`) and the set's (`PdfSetSearchSection`). Hits are in
 * reading order (document pages, or register sheets); the current hit is held by its key, so a list
 * still growing while the text is read (FN13) keeps it. The estimate's sidebar search steps through
 * its grid rows with it too, which is why it lives in `src/ui`: the Estimator chunk imports nothing
 * of `src/pdf`.
 *
 * - The first step starts where one reads: Next at the first hit on or after the current page
 *   (as the search started before Find), Previous at the last hit on or before it.
 * - Stepping wraps at either end and says so ("Wrapped to first page", FN11).
 * - A hit on an earlier revision is skipped unless Include earlier revisions is on (FN13).
 */

/** A hit as the steps read it. */
export interface FindHit {
  /** Stable while the list grows (`groupKey#n`). */
  key: string
  /**
   * Where the hit is in reading order (the page's index in the view, the sheet's in the
   * register); null: unknown, never a start.
   */
  position: number | null
  /** On an earlier revision (skipped unless `includeEarlier`). */
  earlier: boolean
}

/** The end a step wrapped round from, or null. */
export type FindWrap = 'first' | 'last' | null

export interface FindStep {
  /** The hit stepped to, in `hits`. */
  index: number
  wrapped: FindWrap
}

export interface FindStepOptions {
  /** The current page's place in reading order (as `FindHit.position`); null: the start. */
  position: number | null
  includeEarlier: boolean
}

/** The hits the steps visit: their indexes in `hits`. */
function stepped(hits: readonly FindHit[], includeEarlier: boolean): number[] {
  const out: number[] = []
  hits.forEach((hit, index) => {
    if (includeEarlier || !hit.earlier) out.push(index)
  })
  return out
}

/**
 * The hit a Next (`1`) or Previous (`-1`) goes to from `currentKey` (null or gone: the first step,
 * from `options.position`); null with no hit to visit.
 */
export function findStep(
  hits: readonly FindHit[],
  currentKey: string | null,
  step: 1 | -1,
  options: FindStepOptions,
): FindStep | null {
  const visit = stepped(hits, options.includeEarlier)
  if (!visit.length) return null
  const at = currentKey === null ? -1 : visit.findIndex((index) => hits[index].key === currentKey)
  if (at >= 0) {
    const next = at + step
    if (next >= visit.length) return { index: visit[0], wrapped: 'first' }
    if (next < 0) return { index: visit[visit.length - 1], wrapped: 'last' }
    return { index: visit[next], wrapped: null }
  }
  const from = options.position
  if (from === null) return { index: step > 0 ? visit[0] : visit[visit.length - 1], wrapped: null }
  if (step > 0) {
    const index = visit.find((each) => (hits[each].position ?? -1) >= from)
    return index === undefined ? { index: visit[0], wrapped: 'first' } : { index, wrapped: null }
  }
  let index: number | undefined
  for (const each of visit) {
    const position = hits[each].position
    if (position !== null && position <= from) index = each
  }
  return index === undefined
    ? { index: visit[visit.length - 1], wrapped: 'last' }
    : { index, wrapped: null }
}

/** The counter of the field and the status bar chip (FN14): `current` from 1, 0 before a step. */
export interface FindCount {
  current: number
  total: number
  /** The text is still being read (`47+`, FN13). */
  partial: boolean
}

export function findCount(
  hits: readonly FindHit[],
  currentKey: string | null,
  options: { includeEarlier: boolean; partial: boolean },
): FindCount {
  const visit = stepped(hits, options.includeEarlier)
  const at = currentKey === null ? -1 : visit.findIndex((index) => hits[index].key === currentKey)
  return { current: at + 1, total: visit.length, partial: options.partial }
}

/** "3 of 47", "0 of 47+" while the text is read. */
export const findCountText = (count: FindCount): string =>
  `${count.current} of ${count.total}${count.partial ? '+' : ''}`

/** The chip's note after a wrap (FN11). */
export const findWrapText = (wrap: Exclude<FindWrap, null>): string =>
  wrap === 'first' ? 'Wrapped to first page' : 'Wrapped to last page'
