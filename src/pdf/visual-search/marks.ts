/**
 * Visual Search results by mark and Count as by mark: the results grouped by mark under each sheet
 * and as totals ("D1 42, D2 17, D3 6"), and Count as's conditions: by default one condition per
 * mark named from the condition and the mark (**Door D1**), or one condition whose points keep
 * their marks. Either way every point keeps its mark. An existing count condition of the same name
 * is reused. Pure: hits in, groups and per-page count geometry out (written by `SSR-1`'s Count as).
 */
import { countGeometry } from '../model/count-geometry'
import type { PdfMeasureCountGeometry } from '../model/measurement'
import { compareMarks, NO_MARK_LABEL } from '../takeoff/mark-breakdown'
import type { VisualHit } from './model'
import { normalizeTag } from './tags'

export { compareMarks, NO_MARK_LABEL }

/** How many hits carry one mark ('' for none). */
export interface VisualMarkCount {
  mark: string
  count: number
}

const markOf = (hit: Pick<VisualHit, 'mark'>) => normalizeTag(hit.mark ?? '')

/** The hits' counts by mark, in mark order (D2 before D10), no mark last. */
export function markTotals(hits: readonly Pick<VisualHit, 'mark'>[]): VisualMarkCount[] {
  const counts = new Map<string, number>()
  for (const hit of hits) counts.set(markOf(hit), (counts.get(markOf(hit)) ?? 0) + 1)
  return [...counts]
    .map(([mark, count]) => ({ mark, count }))
    .sort((a, b) => compareMarks(a.mark, b.mark))
}

/** The totals as the results line reads them: "D1 42, D2 17, No tag 3". */
export function markTotalsText(totals: readonly VisualMarkCount[]): string {
  return totals.map((total) => `${total.mark || NO_MARK_LABEL} ${total.count}`).join(', ')
}

/** One sheet's hits by mark (the results tree's Sheet › mark level). */
export interface VisualSheetMarks {
  documentId: string
  pageIndex: number
  total: number
  marks: VisualMarkCount[]
}

/** The hits by sheet (in first-seen order, as the search streams them), each by mark. */
export function marksBySheet(
  hits: readonly Pick<VisualHit, 'documentId' | 'pageIndex' | 'mark'>[],
): VisualSheetMarks[] {
  const sheets = new Map<
    string,
    { documentId: string; pageIndex: number; hits: (typeof hits)[number][] }
  >()
  for (const hit of hits) {
    const key = `${hit.documentId}:${hit.pageIndex}`
    let sheet = sheets.get(key)
    if (!sheet)
      sheets.set(key, (sheet = { documentId: hit.documentId, pageIndex: hit.pageIndex, hits: [] }))
    sheet.hits.push(hit)
  }
  return [...sheets.values()].map((sheet) => ({
    documentId: sheet.documentId,
    pageIndex: sheet.pageIndex,
    total: sheet.hits.length,
    marks: markTotals(sheet.hits),
  }))
}

/**
 * A condition's name for a mark: the name and the mark ("Door" and "D1" → "Door D1"); the name
 * alone without a mark or when it already ends with the mark; the mark alone without a name.
 */
export function conditionNameFor(baseName: string, mark: string): string {
  const name = normalizeTag(baseName)
  const tag = normalizeTag(mark)
  if (!tag) return name
  if (!name) return tag
  if (name.toLocaleLowerCase().endsWith(` ${tag.toLocaleLowerCase()}`)) return name
  if (name.toLocaleLowerCase() === tag.toLocaleLowerCase()) return name
  return `${name} ${tag}`
}

/** Count as's marks choice (P10): one condition per mark (default) or one with marks. */
export type VisualCountAsMarks = 'per-mark' | 'with-marks'
export const DEFAULT_COUNT_AS_MARKS: VisualCountAsMarks = 'per-mark'

/** A condition Count as may reuse: only count conditions are matched by name. */
export interface VisualCountAsCondition {
  id: string
  name: string
  kind: string
}

/** One condition's part of Count as: its name, the condition to reuse, a count geometry per page. */
export interface VisualCountAsGroup<
  H extends Pick<VisualHit, 'documentId' | 'pageIndex' | 'pose' | 'mark'> = Pick<
    VisualHit,
    'documentId' | 'pageIndex' | 'pose' | 'mark'
  >,
> {
  /** The condition's name (`conditionNameFor`). */
  name: string
  /** An existing count condition of that name (any case), or null for a new one. */
  conditionId: string | null
  /** The marks it holds, in mark order ('' for none). */
  marks: string[]
  /**
   * One count markup per page: points at the poses, rotations from them, marks kept; `hits` are
   * the page's hits in point order (Count as leaves out those already counted).
   */
  pages: {
    documentId: string
    pageIndex: number
    geometry: PdfMeasureCountGeometry
    hits: H[]
  }[]
}

/**
 * Count as's conditions for `hits` (P10, P11): with `per-mark`, one group per mark (hits without
 * a mark under `baseName` itself); with `with-marks`, one group. Groups in mark order; pages in
 * first-seen order; points in hit order. Existing count conditions are reused by name.
 */
export function countAsGroups<
  H extends Pick<VisualHit, 'documentId' | 'pageIndex' | 'pose' | 'mark'>,
>(
  hits: readonly H[],
  options: {
    baseName: string
    marks?: VisualCountAsMarks
    conditions?: readonly VisualCountAsCondition[]
  },
): VisualCountAsGroup<H>[] {
  const perMark = (options.marks ?? DEFAULT_COUNT_AS_MARKS) === 'per-mark'
  const byName = new Map<string, string>()
  for (const condition of options.conditions ?? [])
    if (condition.kind === 'measure-count') {
      const key = normalizeTag(condition.name).toLocaleLowerCase()
      if (!byName.has(key)) byName.set(key, condition.id)
    }
  const groups = new Map<string, { marks: Set<string>; hits: (typeof hits)[number][] }>()
  for (const hit of hits) {
    const key = perMark ? markOf(hit) : ''
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { marks: new Set(), hits: [] }))
    group.marks.add(markOf(hit))
    group.hits.push(hit)
  }
  return [...groups]
    .sort(([a], [b]) => compareMarks(a, b))
    .map(([key, group]) => {
      const name = conditionNameFor(options.baseName, key)
      const pages = new Map<
        string,
        { documentId: string; pageIndex: number; hits: (typeof hits)[number][] }
      >()
      for (const hit of group.hits) {
        const at = `${hit.documentId}:${hit.pageIndex}`
        let page = pages.get(at)
        if (!page)
          pages.set(at, (page = { documentId: hit.documentId, pageIndex: hit.pageIndex, hits: [] }))
        page.hits.push(hit)
      }
      return {
        name,
        conditionId: byName.get(name.toLocaleLowerCase()) ?? null,
        marks: [...group.marks].sort(compareMarks),
        pages: [...pages.values()].map((page) => ({
          documentId: page.documentId,
          pageIndex: page.pageIndex,
          geometry: countGeometry(
            page.hits.map((hit) => ({ x: hit.pose.x, y: hit.pose.y })),
            { rotations: page.hits.map((hit) => hit.pose.rotation), marks: page.hits.map(markOf) },
          ),
          hits: page.hits,
        })),
      }
    })
}
