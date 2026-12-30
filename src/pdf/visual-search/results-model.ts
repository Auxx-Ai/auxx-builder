/**
 * What the Visual Search section, the page overlay and Review read from a run: which hits are in,
 * totals per band, the tree Sheet › hits, the Not counted groups by reason and the Similar groups.
 * Pure, over the streamed `VisualPageResult`s and the user's decisions; nothing here writes to the
 * document (P12).
 *
 * A hit is in by default when it is Exact or Strong and not excluded (P8); a Review hit waits for
 * the user (Review, or a click on the page); an excluded hit is out until its group is included.
 * A decision of the user wins over the default.
 */
import type {
  VisualBand,
  VisualExcludedReason,
  VisualHit,
  VisualPageResult,
  VisualSimilarGroup,
} from './model'

/** The user's choice on a hit: kept (`in`) or rejected (`out`). */
export type VisualDecision = 'in' | 'out'

/** Whether `hit` is counted, by the user's decision or the default. */
export function hitIncluded(
  hit: VisualHit,
  decisions: ReadonlyMap<string, VisualDecision>,
): boolean {
  const decision = decisions.get(hit.id)
  if (decision) return decision === 'in'
  return !hit.excluded && hit.band !== 'review'
}

/** A Review hit with no decision yet. */
export const awaitsReview = (hit: VisualHit, decisions: ReadonlyMap<string, VisualDecision>) =>
  hit.band === 'review' && !hit.excluded && !decisions.has(hit.id)

/** The key of a page in a run. */
export const pageKey = (documentId: string, pageIndex: number) => `${documentId}:${pageIndex}`

/** Every hit of the run that is not excluded, page by page in the order the pages came. */
export function countableHits(pages: readonly VisualPageResult[]): VisualHit[] {
  return pages.flatMap((page) => page.hits.filter((hit) => !hit.excluded))
}

/** The hits of the Review band, in run order (the Review queue). */
export function reviewQueue(pages: readonly VisualPageResult[]): VisualHit[] {
  return countableHits(pages).filter((hit) => hit.band === 'review')
}

export interface VisualTotals {
  /** Hits found per band (excluded hits not among them). */
  bands: Record<VisualBand, number>
  /** Hits in (to be counted). */
  included: number
  /** Review hits with no decision. */
  toReview: number
  /** Sheets with a hit that is in. */
  sheets: number
  notCounted: number
  similar: number
  /** Pages that could not be searched by geometry. */
  notSearched: number
}

export function visualTotals(
  pages: readonly VisualPageResult[],
  decisions: ReadonlyMap<string, VisualDecision>,
): VisualTotals {
  const bands: Record<VisualBand, number> = { exact: 0, strong: 0, review: 0 }
  let included = 0
  let toReview = 0
  let sheets = 0
  let notCounted = 0
  let similar = 0
  let notSearched = 0
  for (const page of pages) {
    let pageIn = 0
    for (const hit of page.hits) {
      if (hit.excluded) notCounted++
      else bands[hit.band]++
      if (hitIncluded(hit, decisions)) pageIn++
      if (awaitsReview(hit, decisions)) toReview++
    }
    for (const group of page.similar) similar += group.hits.length
    if (page.notSearched) notSearched++
    included += pageIn
    if (pageIn) sheets++
  }
  return { bands, included, toReview, sheets, notCounted, similar, notSearched }
}

/** One sheet of the results tree: its hits that are not excluded, best first. */
export interface VisualSheetRow {
  key: string
  documentId: string
  pageIndex: number
  hits: VisualHit[]
  /** The hits in. */
  included: number
}

const BAND_ORDER: Record<VisualBand, number> = { exact: 0, strong: 1, review: 2 }

/** The tree Sheet › hits: a row per page with hits that are not excluded, in run order. */
export function sheetRows(
  pages: readonly VisualPageResult[],
  decisions: ReadonlyMap<string, VisualDecision>,
): VisualSheetRow[] {
  const rows: VisualSheetRow[] = []
  for (const page of pages) {
    const hits = page.hits
      .filter((hit) => !hit.excluded)
      .sort((a, b) => BAND_ORDER[a.band] - BAND_ORDER[b.band] || b.score - a.score)
    if (!hits.length) continue
    rows.push({
      key: pageKey(page.documentId, page.pageIndex),
      documentId: page.documentId,
      pageIndex: page.pageIndex,
      hits,
      included: hits.filter((hit) => hitIncluded(hit, decisions)).length,
    })
  }
  return rows
}

/** The reasons of Not counted as the section names them ("4 in legends"). */
const REASON_TEXT: Record<VisualExcludedReason, [one: string, many: string]> = {
  legend: ['in a legend', 'in legends'],
  schedule: ['in a schedule', 'in schedules'],
  detail: ['in a detail', 'in details'],
  section: ['in a section', 'in sections'],
  elevation: ['in an elevation', 'in elevations'],
  'other-view': ['in another view', 'in other views'],
  'title-block': ['in the title block', 'in title blocks'],
  'other-tag': ['with another tag', 'with other tags'],
}

export const excludedReasonText = (reason: VisualExcludedReason, count: number) =>
  `${count} ${REASON_TEXT[reason][count === 1 ? 0 : 1]}`

export interface VisualExcludedGroup {
  reason: VisualExcludedReason
  hits: VisualHit[]
  /** "4 in legends". */
  label: string
}

/** Not counted (P8): the excluded hits grouped by reason, in the order of `REASON_TEXT`. */
export function excludedGroups(pages: readonly VisualPageResult[]): VisualExcludedGroup[] {
  const byReason = new Map<VisualExcludedReason, VisualHit[]>()
  for (const page of pages)
    for (const hit of page.hits)
      if (hit.excluded) {
        const list = byReason.get(hit.excluded)
        if (list) list.push(hit)
        else byReason.set(hit.excluded, [hit])
      }
  return (Object.keys(REASON_TEXT) as VisualExcludedReason[])
    .filter((reason) => byReason.has(reason))
    .map((reason) => {
      const hits = byReason.get(reason)!
      return { reason, hits, label: excludedReasonText(reason, hits.length) }
    })
}

/**
 * Similar, not the same (P9): the run's near-miss groups merged across pages by signature, the
 * largest first. `representative` is the group's most common member: Search these too starts from
 * it (its page and outline).
 */
export interface VisualSimilarSummary {
  signature: string
  hits: VisualHit[]
  representative: VisualHit
}

export function similarSummaries(pages: readonly VisualPageResult[]): VisualSimilarSummary[] {
  const bySignature = new Map<string, VisualHit[]>()
  for (const page of pages)
    for (const group of page.similar as readonly VisualSimilarGroup[]) {
      const list = bySignature.get(group.signature)
      if (list) list.push(...group.hits)
      else bySignature.set(group.signature, [...group.hits])
    }
  return [...bySignature.entries()]
    .filter(([, hits]) => hits.length > 0)
    .map(([signature, hits]) => ({
      signature,
      hits,
      representative: [...hits].sort((a, b) => b.score - a.score)[0],
    }))
    .sort((a, b) => b.hits.length - a.hits.length)
}

/** The axis-aligned box of a hit's outline (its pose point alone when it has none), page mm. */
export function hitBox(hit: VisualHit): { minX: number; minY: number; maxX: number; maxY: number } {
  const points = hit.outlineMm.length ? hit.outlineMm : [{ x: hit.pose.x, y: hit.pose.y }]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}

/** Whether `point` lies inside the hit's outline (or its box when the outline has under 3 points). */
export function hitContains(
  hit: VisualHit,
  point: { x: number; y: number },
  marginMm = 0,
): boolean {
  const box = hitBox(hit)
  if (
    point.x < box.minX - marginMm ||
    point.x > box.maxX + marginMm ||
    point.y < box.minY - marginMm ||
    point.y > box.maxY + marginMm
  )
    return false
  const poly = hit.outlineMm
  if (poly.length < 3 || marginMm > 0) return true
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside
  }
  return inside
}

/** The smallest hit on a page holding `point` (within `marginMm`), or null. */
export function hitAt(
  hits: readonly VisualHit[],
  point: { x: number; y: number },
  marginMm: number,
): VisualHit | null {
  let best: VisualHit | null = null
  let bestArea = Infinity
  for (const hit of hits) {
    if (!hitContains(hit, point, marginMm)) continue
    const box = hitBox(hit)
    const area = (box.maxX - box.minX) * (box.maxY - box.minY)
    if (area < bestArea) {
      best = hit
      bestArea = area
    }
  }
  return best
}

/** The marks of the included hits with their counts ("D1 42, D2 17"), most first; '' unmarked. */
export function markTotals(
  hits: readonly VisualHit[],
  decisions: ReadonlyMap<string, VisualDecision>,
): { mark: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const hit of hits)
    if (hitIncluded(hit, decisions))
      counts.set(hit.mark ?? '', (counts.get(hit.mark ?? '') ?? 0) + 1)
  return [...counts.entries()]
    .map(([mark, count]) => ({ mark, count }))
    .sort((a, b) => b.count - a.count || a.mark.localeCompare(b.mark))
}
