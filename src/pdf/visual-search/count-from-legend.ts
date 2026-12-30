/**
 * Count from legend: the dialog's model over a legend's rows (`./legend.ts`) and the runs of their
 * templates, searched together in one Visual Search run. Pure.
 *
 * - **Condition per row:** the existing count condition whose name is the row's description
 *   (compared without case, spaces and punctuation), else a New condition named from it.
 * - **Hits per row:** a symbol found by two rows' templates (a duplex and a GFCI duplex that differ
 *   by a mark) is the better row's: the better band, then the higher score; the two rows are
 *   linked and the dialog shows them together. Hits under Not counted (legends, schedules,
 *   details) stay out of the count, the legend's own symbols among them.
 * - **Apply:** one mutation, so one undo step, through the shared Count as (`./count-as.ts`) per
 *   condition: the New conditions, one count markup per page and condition, a point at each hit
 *   turned as its symbol, marks where hits read one, hits within `dedupeMm` of a point of the same
 *   condition left out as already counted; each row's search saved with its counts. Counts are
 *   written in the open document; hits on the set's other PDFs are reported.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfDocument } from '../model/document'
import type { HistoryMutation } from '../../shell/history/document-history'
import { type CountAsReport, type CountAsSave, countAsMutation, hitPageId } from './count-as'
import type { LegendRow } from './legend'
import type {
  VisualBand,
  VisualHit,
  VisualPageResult,
  VisualSearchOptions,
  VisualSearchRun,
  VisualTemplate,
} from './model'

/** The condition a row counts as. */
export type LegendCondition =
  | { kind: 'existing'; typeId: string; name: string }
  | { kind: 'new'; name: string }

/** A name compared loosely: no case, spaces or punctuation. */
export const looseName = (name: string): string =>
  name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The document's count conditions (measurement types of the Count kind), by name. */
export const countConditionsOf = (document: PdfDocument): { id: string; name: string }[] =>
  document.records.measurementTypes
    .filter((type) => type.kind === 'measure-count')
    .map((type) => ({ id: type.id, name: type.name }))

/** A New condition's name from a description: as read, at most 60 characters. */
export const conditionNameOf = (description: string): string => {
  const text = description.trim()
  return text.length <= 60 ? text : `${text.slice(0, 59).trimEnd()}…`
}

/** The existing count condition named as `description`, else a New condition named from it. */
export function legendConditionFor(document: PdfDocument, description: string): LegendCondition {
  const wanted = looseName(description)
  const found = wanted
    ? countConditionsOf(document).find((type) => looseName(type.name) === wanted)
    : undefined
  return found
    ? { kind: 'existing', typeId: found.id, name: found.name }
    : { kind: 'new', name: conditionNameOf(description) }
}

const BAND_RANK: Record<VisualBand, number> = { exact: 0, strong: 1, review: 2 }

/** What one row found across the scope. */
export interface LegendRowResult {
  rowId: string
  /** Counted hits (bands, not under Not counted), this row's after sharing. */
  hits: VisualHit[]
  bands: Record<VisualBand, number>
  /** Hits under Not counted (legends, schedules, details…). */
  notCounted: number
  /** Sheets with counted hits. */
  pages: number
  /** Rows whose templates also found this row's symbols (or this one theirs). */
  sharedWith: string[]
}

export interface LegendResults {
  byRow: Map<string, LegendRowResult>
  /** The rows in the dialog's order: rows linked by shared hits next to each other. */
  order: string[][]
}

const pageKey = (hit: VisualHit) => `${hit.documentId}:${hit.pageIndex}`

/**
 * The rows' results from the runs of their templates (`runs[i]` of `rows[i]`, a null run: not
 * searched): shared hits given to the better row, rows linked by them grouped.
 */
export function legendResults(
  rows: readonly LegendRow[],
  runs: readonly (VisualSearchRun | null)[],
): LegendResults {
  type Owned = { row: number; hit: VisualHit }
  const kept = new Map<string, Owned[]>()
  const links = rows.map(() => new Set<number>())
  const notCounted = rows.map(() => 0)
  runs.forEach((run, row) => {
    for (const page of run?.pages ?? [])
      for (const hit of page.hits) {
        if (hit.excluded) {
          notCounted[row]++
          continue
        }
        const key = pageKey(hit)
        const list = kept.get(key) ?? []
        kept.set(key, list)
        const same = list.findIndex(
          (other) =>
            other.row !== row &&
            Math.hypot(other.hit.pose.x - hit.pose.x, other.hit.pose.y - hit.pose.y) <=
              PDF_VISUAL_SEARCH.legend.sameHitMm,
        )
        if (same < 0) {
          list.push({ row, hit })
          continue
        }
        const other = list[same]
        links[row].add(other.row)
        links[other.row].add(row)
        const better =
          BAND_RANK[hit.band] - BAND_RANK[other.hit.band] || other.hit.score - hit.score
        if (better < 0) list[same] = { row, hit }
      }
  })
  const byRow = new Map<string, LegendRowResult>()
  rows.forEach((row, index) => {
    const hits = [...kept.values()].flatMap((list) =>
      list.filter((owned) => owned.row === index).map((owned) => owned.hit),
    )
    const bands: Record<VisualBand, number> = { exact: 0, strong: 0, review: 0 }
    for (const hit of hits) bands[hit.band]++
    byRow.set(row.id, {
      rowId: row.id,
      hits,
      bands,
      notCounted: notCounted[index],
      pages: new Set(hits.map(pageKey)).size,
      sharedWith: [...links[index]].sort((a, b) => a - b).map((other) => rows[other].id),
    })
  })
  // Linked rows together, in the order of their first row.
  const seen = new Set<number>()
  const order: string[][] = []
  rows.forEach((_, start) => {
    if (seen.has(start)) return
    const group: number[] = []
    const stack = [start]
    seen.add(start)
    while (stack.length) {
      const at = stack.pop()!
      group.push(at)
      for (const next of links[at])
        if (!seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
    }
    order.push(group.sort((a, b) => a - b).map((index) => rows[index].id))
  })
  return { byRow, order }
}

/** One ticked row to count: its condition, and the hits kept (the Review band as the user left it). */
export interface LegendCount {
  condition: LegendCondition
  hits: readonly VisualHit[]
  /** The row's search saved with its counts, so it re-runs on revisions. */
  save?: CountAsSave
}

export interface LegendCountSummary {
  /** Points written. */
  points: number
  /** Pages written on. */
  pages: number
  /** Within `dedupeMm` of a point of the same condition. */
  alreadyCounted: number
  /** Hits on other PDFs of the set (not written here). */
  elsewhere: number
  /** New conditions made. */
  newConditions: number
}

/** `runVisualSearch` as the dialog calls it: one run per template, pages streamed. */
export interface LegendSearchRequest {
  templates: readonly VisualTemplate[]
  options: VisualSearchOptions
  signal?: AbortSignal
  /** Each page's result of template `templateIndex`, as it is searched. */
  onPage?(templateIndex: number, page: VisualPageResult): void
}
export type LegendSearchFn = (request: LegendSearchRequest) => Promise<VisualSearchRun[]>

/**
 * Count as for the ticked rows (see the file comment) through the shared Count as
 * (`./count-as.ts`, one call per condition, all in one mutation): the summary as it will be (the
 * mutation tried on a copy), and the mutation that writes it in `document`. Nothing to write:
 * `mutation` null.
 */
export function countFromLegend(
  document: PdfDocument,
  counts: readonly LegendCount[],
  author: string,
): { mutation: HistoryMutation<PdfDocument> | null; summary: LegendCountSummary } {
  // By condition (rows of one description count as one).
  type Plan = { condition: LegendCondition; hits: VisualHit[]; save?: CountAsSave }
  const plans = new Map<string, Plan>()
  let elsewhere = 0
  for (const count of counts) {
    const key =
      count.condition.kind === 'existing'
        ? `id:${count.condition.typeId}`
        : `new:${looseName(count.condition.name)}`
    const plan: Plan = plans.get(key) ?? {
      condition: count.condition,
      hits: [],
      ...(count.save ? { save: count.save } : {}),
    }
    plans.set(key, plan)
    for (const hit of count.hits)
      if (hitPageId(document, hit)) plan.hits.push(hit)
      else elsewhere++
  }
  const written = [...plans.values()].filter((plan) => plan.hits.length)
  const mutationWith =
    (reports: CountAsReport[]): HistoryMutation<PdfDocument> =>
    (candidate, base) => {
      for (const plan of written)
        countAsMutation(
          {
            hits: plan.hits,
            condition:
              plan.condition.kind === 'existing'
                ? { kind: 'existing', typeId: plan.condition.typeId }
                : { kind: 'new', name: plan.condition.name },
            // A legend row is one condition; marks read on hits stay on the points.
            marks: 'with-marks',
            author,
            refuseNothingNew: false,
            ...(plan.save ? { save: plan.save } : {}),
          },
          (report) => reports.push(report),
        )(candidate, base)
    }
  // The summary: the mutation tried on a copy.
  const reports: CountAsReport[] = []
  const draft = structuredClone(document)
  if (written.length) mutationWith(reports)(draft, document)
  const markupPages = new Map(draft.records.markups.map((markup) => [markup.id, markup.pageId]))
  const summary: LegendCountSummary = {
    points: reports.reduce((sum, report) => sum + report.counted, 0),
    pages: new Set(
      reports.flatMap((report) =>
        report.conditions.flatMap((entry) => entry.markupIds.map((id) => markupPages.get(id))),
      ),
    ).size,
    alreadyCounted: reports.reduce((sum, report) => sum + report.alreadyCounted, 0),
    elsewhere,
    newConditions: reports.reduce(
      (sum, report) => sum + report.conditions.filter((entry) => entry.created).length,
      0,
    ),
  }
  return { mutation: summary.points ? mutationWith([]) : null, summary }
}

/** "Counted 410 on 23 sheets (2 already counted)". */
export function countFromLegendMessage(summary: LegendCountSummary): string {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
  const notes = [
    ...(summary.alreadyCounted ? [`${summary.alreadyCounted} already counted`] : []),
    ...(summary.elsewhere
      ? [`${summary.elsewhere} on other PDFs of the set not counted here`]
      : []),
  ]
  const head = summary.points
    ? `Counted ${summary.points} on ${plural(summary.pages, 'sheet')}`
    : 'Nothing new to count'
  return `${head}${notes.length ? ` (${notes.join(', ')})` : ''}.`
}
