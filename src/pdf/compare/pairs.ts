/**
 * The page pairs of a document-against-document Compare (docs/plans/editor/pdf-5-compare-and-
 * links.md): pages matched by label first (trimmed, case-insensitive; a repeated label pairs in
 * page order), then the pages left on both sides by their order, and whatever remains on either
 * side listed as unmatched. Pure.
 */

/** What pairing needs of a page (`PdfPage`). */
export interface ComparePageRef {
  id: string
  label: string
}

export interface ComparePagePair<P extends ComparePageRef = ComparePageRef> {
  older: P
  newer: P
  /** How the pair was found. */
  by: 'label' | 'order'
}

export interface ComparePagePairing<P extends ComparePageRef = ComparePageRef> {
  /** In the newer document's page order. */
  pairs: ComparePagePair<P>[]
  unmatchedOlder: P[]
  unmatchedNewer: P[]
}

const key = (label: string) => label.trim().toLowerCase()

export function pairComparePages<P extends ComparePageRef>(
  older: readonly P[],
  newer: readonly P[],
): ComparePagePairing<P> {
  const olderByLabel = new Map<string, number[]>()
  older.forEach((page, index) => {
    const k = key(page.label)
    if (!k) return
    const list = olderByLabel.get(k)
    if (list) list.push(index)
    else olderByLabel.set(k, [index])
  })
  const olderUsed = new Set<number>()
  const matchOf = new Map<number, { index: number; by: 'label' | 'order' }>()
  newer.forEach((page, index) => {
    const candidate = olderByLabel.get(key(page.label))?.shift()
    if (candidate === undefined) return
    olderUsed.add(candidate)
    matchOf.set(index, { index: candidate, by: 'label' })
  })
  const olderLeft = older.map((_, index) => index).filter((index) => !olderUsed.has(index))
  let next = 0
  newer.forEach((_, index) => {
    if (matchOf.has(index) || next >= olderLeft.length) return
    matchOf.set(index, { index: olderLeft[next++], by: 'order' })
  })
  const pairs: ComparePagePair<P>[] = []
  const unmatchedNewer: P[] = []
  newer.forEach((page, index) => {
    const match = matchOf.get(index)
    if (match) pairs.push({ older: older[match.index], newer: page, by: match.by })
    else unmatchedNewer.push(page)
  })
  return {
    pairs,
    unmatchedOlder: olderLeft.slice(next).map((index) => older[index]),
    unmatchedNewer,
  }
}
