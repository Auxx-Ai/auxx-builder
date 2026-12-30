/**
 * Saved Visual Searches on revisions: pure functions over the saved search and the document.
 *
 * - **Decisions from hand edits** (`syncVisualSearchDecisions`): a point counted by the search and
 *   since deleted by hand becomes a rejected decision; a point added by hand to one of its counts
 *   becomes an added decision. Read against what the search counted on the page (`searched`).
 * - **What to search again** (`staleVisualSearchPages`): pages of the scope the search has not
 *   searched (added to the PDF, or a revision superseding a searched page through a slip sheet), or
 *   every page of the scope when the matcher's version is newer than the search's.
 * - **What changed** (`visualSearchPageDelta`): a re-run's hits against the points counted on the
 *   page: hits where nothing is counted are added, counted points no hit finds are missing; rejected
 *   hits stay out and points added by hand are never missing.
 * - **Apply** (`applyVisualSearchChangesMutation`): the counts updated in one undo step.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { type MarkupCommandOptions, markupCommandTime, refuse } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import { type PdfMarkupOfKind, roundMarkupPoints } from '../model/markup'
import { currentPageIdOf, earlierVersions } from '../model/page-versions'
import type { VisualHit } from './model'
import type { PdfVisualSearch, PdfVisualSearchDecision, PdfVisualSearchPage } from './saved'
import { VISUAL_MATCHER_VERSION } from '../drawing/visual-match'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'

type CountMarkup = PdfMarkupOfKind<'measure-count'>

/** A point a search counted: in which count markup, at which index. */
export interface VisualCountedPoint {
  markupId: string
  index: number
  x: number
  y: number
  conditionId: string
  /** '' for none. */
  mark: string
}

/** A hit a re-run would add. */
export interface VisualAddedPoint {
  x: number
  y: number
  /** Radians in [0, 2π). */
  rotation: number
  /** '' for none. */
  mark: string
}

/** What a re-run changes on one page. */
export interface VisualSearchPageDelta {
  pageId: string
  added: VisualAddedPoint[]
  missing: VisualCountedPoint[]
  /** New hits in the Review band: listed, never added by Apply. */
  review: number
}

/** A re-run of one search over some pages of the open PDF. */
export interface VisualSearchChanges {
  searchId: string
  documentId: string
  /** Every page searched again, changed or not: Apply records them all as searched. */
  pages: VisualSearchPageDelta[]
  /** The matcher version the run used, saved when the run covered every page it had to. */
  matcherVersion: number
}

/** Why a page is searched again. */
export type VisualStaleReason = 'new-page' | 'revision' | 'matcher'

const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y) <= PDF_VISUAL_SEARCH.saved.sameSymbolMm

const pairsOf = (flat: readonly number[]) => {
  const points: { x: number; y: number }[] = []
  for (let i = 0; i + 1 < flat.length; i += 2) points.push({ x: flat[i]!, y: flat[i + 1]! })
  return points
}

const isCountOf =
  (searchId: string, pageId?: string) => (markup: PdfDocument['records']['markups'][number]) =>
    markup.kind === 'measure-count' &&
    (markup as CountMarkup).searchId === searchId &&
    (pageId === undefined || markup.pageId === pageId)

/** The count markups of the search (on `pageId`, or every page). */
export function searchCountMarkups(
  document: Pick<PdfDocument, 'records'>,
  searchId: string,
  pageId?: string,
): CountMarkup[] {
  return document.records.markups.filter(isCountOf(searchId, pageId)) as CountMarkup[]
}

/** The points the search counted on `pageId` (every count markup carrying its id). */
export function countedPointsOf(
  document: Pick<PdfDocument, 'records'>,
  searchId: string,
  pageId: string,
): VisualCountedPoint[] {
  return searchCountMarkups(document, searchId, pageId).flatMap((markup) =>
    markup.geometry.points.map((point, index) => ({
      markupId: markup.id,
      index,
      x: point.x,
      y: point.y,
      conditionId: markup.typeId,
      mark: markup.geometry.marks?.[index] ?? '',
    })),
  )
}

/** The decisions of `search` that fall on `pageId` (made there or on a version it superseded). */
function decisionsOn(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>,
  search: PdfVisualSearch,
  pageId: string,
  kind: PdfVisualSearchDecision['kind'],
): PdfVisualSearchDecision[] {
  return search.decisions.filter(
    (decision) =>
      decision.kind === kind &&
      decision.documentId === document.documentId &&
      (decision.pageId === pageId || currentPageIdOf(document, decision.pageId) === pageId),
  )
}

/**
 * The search with the hand edits of its counts recorded as decisions, and what it counted per page
 * of this PDF read again from the counts (so an edit is recorded once). Unchanged when nothing was
 * edited (the same object).
 */
export function syncVisualSearchDecisions(
  document: Pick<PdfDocument, 'documentId' | 'records'>,
  search: PdfVisualSearch,
): PdfVisualSearch {
  const decisions = [...search.decisions]
  let changed = false
  const searched = search.searched.map((entry): PdfVisualSearchPage => {
    if (entry.documentId !== document.documentId) return entry
    const baseline = pairsOf(entry.points)
    const counted = countedPointsOf(document, search.id, entry.pageId)
    const on = (kind: PdfVisualSearchDecision['kind'], point: { x: number; y: number }) =>
      decisions.some(
        (decision) =>
          decision.kind === kind &&
          decision.documentId === entry.documentId &&
          decision.pageId === entry.pageId &&
          near(decision, point),
      )
    const add = (kind: PdfVisualSearchDecision['kind'], point: { x: number; y: number }) => {
      changed = true
      if (!on(kind, point))
        decisions.push({
          kind,
          documentId: entry.documentId,
          pageId: entry.pageId,
          x: point.x,
          y: point.y,
        })
    }
    for (const point of baseline)
      if (!counted.some((other) => near(other, point))) add('rejected', point)
    for (const point of counted)
      if (!baseline.some((other) => near(other, point))) add('added', point)
    const points = counted.flatMap((point) => [point.x, point.y])
    if (points.length !== entry.points.length || points.some((v, i) => v !== entry.points[i])) {
      changed = true
      return { ...entry, points }
    }
    return entry
  })
  return changed ? { ...search, decisions, searched } : search
}

/** The current pages of this PDF in the search's scope, in page order. */
export function visualSearchScopePageIds(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>,
  search: Pick<PdfVisualSearch, 'options' | 'template' | 'searched'>,
): string[] {
  const scope = search.options.scope
  if (scope.kind === 'set' || scope.kind === 'document')
    return document.pages.map((page) => page.id)
  if (scope.kind === 'pages') {
    const indexes = new Set(
      scope.documentPages
        .filter((entry) => entry.documentId === document.documentId)
        .flatMap((entry) => entry.pageIndexes),
    )
    return document.pages.filter((_, index) => indexes.has(index)).map((page) => page.id)
  }
  // One page: the one boxed on when it is this PDF's, else the pages it searched; each followed to
  // its current version.
  const source = search.template.source
  const ids = new Set<string>()
  if (source.documentId === document.documentId) {
    const page = document.pages[source.pageIndex]
    if (page) ids.add(page.id)
  }
  for (const entry of search.searched)
    if (entry.documentId === document.documentId) {
      const current = currentPageIdOf(document, entry.pageId)
      if (current) ids.add(current)
    }
  return document.pages.filter((page) => ids.has(page.id)).map((page) => page.id)
}

/**
 * The pages of this PDF the search must search again, with why: a page of its scope it never
 * searched is a revision when one of its earlier versions was searched, else a new page; with a
 * newer matcher every page of the scope.
 */
export function staleVisualSearchPages(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions'>,
  search: PdfVisualSearch,
  matcherVersion = VISUAL_MATCHER_VERSION,
): { pageId: string; reason: VisualStaleReason }[] {
  const searched = new Set(
    search.searched
      .filter((entry) => entry.documentId === document.documentId)
      .map((entry) => entry.pageId),
  )
  const older = search.matcherVersion < matcherVersion
  return visualSearchScopePageIds(document, search).flatMap(
    (pageId): { pageId: string; reason: VisualStaleReason }[] => {
      if (!searched.has(pageId)) {
        const revision = earlierVersions(document, pageId).some((page) => searched.has(page.id))
        return [{ pageId, reason: revision ? ('revision' as const) : ('new-page' as const) }]
      }
      return older ? [{ pageId, reason: 'matcher' as const }] : []
    },
  )
}

/**
 * What a re-run's `hits` on `pageId` change against what the search counts there. A hit near a
 * counted point keeps it whatever its band; a hit of a counted band (Exact, Strong) where nothing
 * is counted is added unless rejected; a counted point no hit finds is missing unless the user
 * added it by hand. Hits under Not counted are ignored.
 */
export function visualSearchPageDelta(
  document: Pick<PdfDocument, 'documentId' | 'pages' | 'pageVersions' | 'records'>,
  search: PdfVisualSearch,
  pageId: string,
  hits: readonly VisualHit[],
): VisualSearchPageDelta {
  const rejected = decisionsOn(document, search, pageId, 'rejected')
  const addedByHand = decisionsOn(document, search, pageId, 'added')
  const counted = countedPointsOf(document, search.id, pageId)
  const live = hits
    .filter((hit) => !hit.excluded)
    .map((hit) => ({ hit, at: { x: hit.pose.x, y: hit.pose.y } }))
    .filter(({ at }) => !rejected.some((decision) => near(decision, at)))
  const bands: readonly string[] = PDF_VISUAL_SEARCH.saved.countedBands
  const added: VisualAddedPoint[] = []
  let review = 0
  for (const { hit, at } of live) {
    if (counted.some((point) => near(point, at))) continue
    if (!bands.includes(hit.band)) {
      review++
      continue
    }
    if (added.some((point) => near(point, at))) continue
    added.push({ ...at, rotation: hit.pose.rotation, mark: hit.mark ?? '' })
  }
  const missing = counted.filter(
    (point) =>
      !live.some(({ at }) => near(point, at)) &&
      !addedByHand.some((decision) => near(decision, point)),
  )
  return { pageId, added, missing, review }
}

/** Totals of changes for the badge: added, missing, and the sheets with either. */
export function visualSearchChangesTotals(changes: readonly VisualSearchChanges[]): {
  added: number
  missing: number
  sheets: number
} {
  let added = 0
  let missing = 0
  const sheets = new Set<string>()
  for (const change of changes)
    for (const page of change.pages) {
      added += page.added.length
      missing += page.missing.length
      if (page.added.length || page.missing.length)
        sheets.add(`${change.documentId}:${page.pageId}`)
    }
  return { added, missing, sheets: sheets.size }
}

/** "+6 −2 on 3 sheets"; "+1 on 1 sheet"; '' with no change. */
export function visualSearchChangesText(totals: {
  added: number
  missing: number
  sheets: number
}): string {
  if (!totals.added && !totals.missing) return ''
  const parts = [totals.added ? `+${totals.added}` : '', totals.missing ? `−${totals.missing}` : '']
  return `${parts.filter(Boolean).join(' ')} on ${totals.sheets} ${totals.sheets === 1 ? 'sheet' : 'sheets'}`
}

/** The condition a point of `mark` is counted as (P10); null when the search has none. */
export function visualSearchConditionFor(search: PdfVisualSearch, mark: string): string | null {
  if (search.marks === 'per-mark' && mark)
    return (
      search.markConditions?.find((entry) => entry.mark === mark)?.conditionId ?? search.conditionId
    )
  return search.conditionId
}

export const VISUAL_SEARCH_APPLY_LABEL = 'Apply Visual Search changes'

/** What Apply did, for its message. */
export interface VisualSearchApplied {
  added: number
  removed: number
  sheets: number
  /** Points with no condition to count them as. */
  skipped: number
}

/** "Counted 6 more and removed 2 on 3 sheets". */
export function visualSearchAppliedText(applied: VisualSearchApplied): string {
  const parts = [
    applied.added ? `counted ${applied.added} more` : '',
    applied.removed ? `removed ${applied.removed}` : '',
  ].filter(Boolean)
  const head = parts.length
    ? `${parts.join(' and ')} on ${applied.sheets} ${applied.sheets === 1 ? 'sheet' : 'sheets'}`
    : 'nothing changed'
  const text = head.charAt(0).toUpperCase() + head.slice(1)
  return applied.skipped ? `${text} (${applied.skipped} without a condition to count as)` : text
}

const POINT_EPSILON_MM = 1e-3

/**
 * Applies re-runs of the open PDF (`documentId` theirs) in one undo step: per page the missing
 * points are removed from the search's counts (a count left empty is deleted) and the added hits
 * counted as the search's condition for their mark, on a count of the search with that condition
 * on the page or a new one; then each page of the run is recorded as searched with what it now
 * counts, hand edits before it recorded as decisions, and the matcher version saved. `onApplied`
 * receives the totals. Refuses a locked count and a search no longer saved.
 */
export function applyVisualSearchChangesMutation(
  changes: readonly VisualSearchChanges[],
  options: MarkupCommandOptions & {
    author: string
    onApplied?: (applied: VisualSearchApplied) => void
  },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const now = markupCommandTime(options)
    const applied: VisualSearchApplied = { added: 0, removed: 0, sheets: 0, skipped: 0 }
    const sheets = new Set<string>()
    const list = candidate.records.visualSearches ?? []
    for (const change of changes) {
      if (change.documentId !== candidate.documentId) continue
      const at = list.findIndex((search) => search.id === change.searchId)
      if (at < 0) refuse('The Visual Search is no longer saved in this PDF.')
      // Hand edits since the last run first, read before the counts change.
      let search = syncVisualSearchDecisions(candidate, list[at]!)
      for (const page of change.pages) {
        const touched = new Set<string>()
        const markups = () => searchCountMarkups(candidate, search.id, page.pageId)
        for (const point of page.missing) {
          const markup = markups().find((item) =>
            item.geometry.points.some(
              (p) => Math.hypot(p.x - point.x, p.y - point.y) <= POINT_EPSILON_MM,
            ),
          )
          if (!markup) continue
          if (markup.locked) refuse('A locked count cannot be changed. Unlock it first.')
          const index = markup.geometry.points.findIndex(
            (p) => Math.hypot(p.x - point.x, p.y - point.y) <= POINT_EPSILON_MM,
          )
          removePoint(markup, index)
          touched.add(markup.id)
          applied.removed++
          sheets.add(page.pageId)
        }
        for (const point of page.added) {
          const conditionId = visualSearchConditionFor(search, point.mark)
          const type = candidate.records.measurementTypes.find((t) => t.id === conditionId)
          if (!conditionId || type?.kind !== 'measure-count') {
            applied.skipped++
            continue
          }
          let markup = markups().find((item) => item.typeId === conditionId && !item.locked)
          if (!markup) {
            markup = createMeasurementMarkup(
              candidate,
              {
                kind: 'measure-count',
                pageId: page.pageId,
                typeId: conditionId,
                geometry: { points: [] },
                author: options.author,
                at: now,
              },
              options.newId,
            )
            markup.searchId = search.id
            candidate.records.markups.push(markup)
          }
          addPoint(markup, point)
          touched.add(markup.id)
          applied.added++
          sheets.add(page.pageId)
        }
        // Counts left with no point go; the rest are stamped.
        candidate.records.markups = candidate.records.markups.filter(
          (markup) => !touched.has(markup.id) || (markup as CountMarkup).geometry.points.length > 0,
        )
        candidate.records.markups = candidate.records.markups.map((markup) =>
          touched.has(markup.id) ? { ...roundMarkupPoints(markup), modifiedAt: now } : markup,
        )
        const points = countedPointsOf(candidate, search.id, page.pageId).flatMap((p) => [p.x, p.y])
        const entry = { documentId: candidate.documentId, pageId: page.pageId, points }
        const same = (item: PdfVisualSearchPage) =>
          item.documentId === entry.documentId && item.pageId === entry.pageId
        search = {
          ...search,
          searched: search.searched.some(same)
            ? search.searched.map((item) => (same(item) ? entry : item))
            : [...search.searched, entry],
        }
      }
      list[at] = {
        ...search,
        matcherVersion: Math.max(search.matcherVersion, change.matcherVersion),
        searchedAt: now,
      }
    }
    applied.sheets = sheets.size
    options.onApplied?.(applied)
  }
}

function removePoint(markup: CountMarkup, index: number): void {
  const geometry = markup.geometry
  geometry.points.splice(index, 1)
  geometry.rotations?.splice(index, 1)
  geometry.marks?.splice(index, 1)
  // A group left with no item goes in the reconcile step.
  geometry.itemGroupIds?.splice(index, 1)
}

function addPoint(markup: CountMarkup, point: VisualAddedPoint): void {
  const geometry = markup.geometry
  const before = geometry.points.length
  geometry.points.push({ x: point.x, y: point.y })
  // Rotations and marks stay one per point: started with zeros and blanks when first needed.
  if (geometry.rotations || point.rotation) {
    geometry.rotations ??= new Array(before).fill(0)
    geometry.rotations.push(point.rotation)
  }
  if (geometry.marks || point.mark) {
    geometry.marks ??= new Array(before).fill('')
    geometry.marks.push(point.mark)
  }
  // A found point starts on the count's own values.
  geometry.itemGroupIds?.push('')
}
