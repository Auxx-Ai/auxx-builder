/**
 * Scope from the drawing index: each hit is placed in the view whose box holds it, and hits in
 * views of kinds not counted and in the sheet's title block go to Not counted with the reason. A
 * plan view titled as enlarged ("ENLARGED", "PART PLAN") at a level another plan view of the set
 * also shows gets the note `may-be-counted-twice` with the other views named, and its hits fall to
 * the Review band. The level filter keeps the hits in views of the levels asked for.
 *
 * Pure: the sheets come from the stored index (`IndexedSheet`, `../drawing-index/index-view.ts`),
 * read by the caller; a page that is not indexed counts everywhere.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { IndexedSheet, IndexedView } from '../drawing-index/index-view'
import type { ViewKind } from '../drawing-index/passes'
import { foldLevel } from '../drawing-index/view-tags'
import type {
  VisualExcludedReason,
  VisualHit,
  VisualHitNote,
  VisualPageResult,
  VisualSearchOptions,
  VisualSimilarGroup,
  VisualTwinView,
} from './model'

const holds = (box: PdfBox, x: number, y: number) =>
  x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY

const area = (box: PdfBox) => (box.maxX - box.minX) * (box.maxY - box.minY)

/** The view of `sheet` whose box holds the point: the smallest when boxes nest; else null. */
export function viewAt(sheet: IndexedSheet | null, x: number, y: number): IndexedView | null {
  let best: IndexedView | null = null
  for (const view of sheet?.views ?? [])
    if (holds(view.boxMm, x, y) && (!best || area(view.boxMm) < area(best.boxMm))) best = view
  return best
}

/** Why a hit in a view of `kind` is not counted, or undefined when the kind counts. */
export function excludedReasonOf(
  kind: ViewKind,
  counted: readonly ViewKind[],
): VisualExcludedReason | undefined {
  if (counted.includes(kind)) return undefined
  switch (kind) {
    // A view the index could not name (a plan titled only "LEVEL 9-18") counts: P8 leaves out
    // the kinds it names (legends, schedules, details, sections, elevations), not the unknown.
    case 'other':
      return undefined
    case 'legend':
    case 'schedule':
    case 'detail':
    case 'section':
    case 'elevation':
      return kind
    default:
      return 'other-view'
  }
}

/** Whether a view's title names an enlarged or part plan. */
export const isEnlargedPlanTitle = (title: string | null): boolean =>
  !!title && PDF_VISUAL_SEARCH.job.enlargedPlanTitle.test(title)

/** A sheet of the scope, as `planTwins` reads it. */
export interface ScopeSheet {
  documentId: string
  pageId: string
  sheet: IndexedSheet | null
}

/**
 * The plan and RCP views of the scope that are not enlarged, by kind and level: what an enlarged
 * plan of the same kind and level may repeat.
 */
export type PlanTwins = ReadonlyMap<string, readonly (VisualTwinView & { viewId: string })[]>

const twinKey = (kind: ViewKind, level: string) => `${kind}|${foldLevel(level)}`

export function planTwins(sheets: readonly ScopeSheet[]): PlanTwins {
  const twins = new Map<string, (VisualTwinView & { viewId: string })[]>()
  for (const { documentId, pageId, sheet } of sheets)
    for (const view of sheet?.views ?? []) {
      if ((view.kind !== 'plan' && view.kind !== 'rcp') || !view.level) continue
      if (isEnlargedPlanTitle(view.title)) continue
      const key = twinKey(view.kind, view.level)
      const list = twins.get(key) ?? []
      list.push({
        documentId,
        pageId,
        sheetNumber: sheet?.sheetNumber ?? null,
        title: view.title,
        viewId: view.id,
      })
      twins.set(key, list)
    }
  return twins
}

/** The other views an enlarged plan view may repeat; empty for any other view. */
export function twinsOf(
  twins: PlanTwins,
  documentId: string,
  pageId: string,
  view: IndexedView,
): VisualTwinView[] {
  if ((view.kind !== 'plan' && view.kind !== 'rcp') || !view.level) return []
  if (!isEnlargedPlanTitle(view.title)) return []
  return (twins.get(twinKey(view.kind, view.level)) ?? [])
    .filter(
      (twin) =>
        !(twin.documentId === documentId && twin.pageId === pageId && twin.viewId === view.id),
    )
    .map(({ viewId: _viewId, ...twin }) => twin)
}

export interface ScopeContext {
  options: Pick<VisualSearchOptions, 'countedViewKinds' | 'levels'>
  /** The page's sheet from the index; null when the page is not indexed. */
  sheet: IndexedSheet | null
  twins: PlanTwins
}

/**
 * One hit placed in its view: `view`, `excluded` and the twice note (with the band lowered to
 * Review) set from the index; null when the level filter leaves it out.
 */
export function placeHit(
  hit: VisualHit,
  context: ScopeContext,
  lowerBand = true,
): VisualHit | null {
  const { sheet, options, twins } = context
  const { x, y } = hit.pose
  const {
    view: _view,
    excluded: _excluded,
    countedTwiceWith: _twins,
    notes: oldNotes,
    ...rest
  } = hit
  const notes: VisualHitNote[] = (oldNotes ?? []).filter((note) => note !== 'may-be-counted-twice')
  const placed: VisualHit = { ...rest }
  const view = viewAt(sheet, x, y)
  const levels = options.levels?.length ? new Set(options.levels.map(foldLevel)) : null
  if (levels && sheet?.views?.length && !(view?.level && levels.has(foldLevel(view.level))))
    return null
  if (view) placed.view = { kind: view.kind, title: view.title, level: view.level }
  if (sheet?.titleBlockMm && holds(sheet.titleBlockMm, x, y)) placed.excluded = 'title-block'
  else if (view) {
    const reason = excludedReasonOf(view.kind, options.countedViewKinds)
    if (reason) placed.excluded = reason
    else {
      const others = twinsOf(twins, hit.documentId, hit.pageId ?? sheet?.pageId ?? '', view)
      if (others.length) {
        notes.push('may-be-counted-twice')
        placed.countedTwiceWith = others
        if (lowerBand) placed.band = 'review'
      }
    }
  }
  if (notes.length) placed.notes = notes
  return placed
}

/**
 * A page's result with every hit placed (`placeHit`), the similar groups' hits too (their bands
 * kept), the sheet number, and `scopePending` when the page was not indexed yet. Classify the
 * matcher's own result each time: a result classified before is classified the same again.
 */
export function classifyPageResult(
  result: VisualPageResult,
  context: ScopeContext & { pending?: boolean },
): VisualPageResult {
  const hits = result.hits.flatMap((hit) => placeHit(hit, context) ?? [])
  const similar: VisualSimilarGroup[] = result.similar.flatMap((group) => {
    const kept = group.hits.flatMap((hit) => placeHit(hit, context, false) ?? [])
    return kept.length ? [{ ...group, hits: kept }] : []
  })
  const { scopePending: _pending, ...rest } = result
  return {
    ...rest,
    hits,
    similar,
    ...(context.sheet ? { sheetNumber: context.sheet.sheetNumber } : {}),
    ...(context.pending ? { scopePending: true as const } : {}),
  }
}
