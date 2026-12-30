/**
 * `copy_takeoff`: the takeoff of one page of the open PDF copied onto other pages registered on the
 * same grids, or onto other levels' views (`toLevels`, `toDiscipline`, `toViews`), one undo step,
 * with what differs on each target listed for review (`../drawing-index/copy-takeoff.ts`). Also the
 * reads the copy asks for over the PDF reader (`copyTakeoffSheets`), which the app's Copy takeoff
 * dialog uses too.
 */
import { z } from 'zod'
import { agentRefusal, dryRunField } from '../../agent/core/define'
import { NO_CHANGE, pdfEditResult } from './edit-envelope'
import { cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { sheetToSheetLinks } from '../../persistence/set-findings'
import {
  COPY_TAKEOFF,
  type CopyTakeoffSheets,
  planCopyTakeoff,
  readCopyTakeoff,
} from '../drawing-index/copy-takeoff'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfReadTarget } from './document-reader-core'
import { definePdfTool, round } from './define'
import { drawingPageInput, drawingSource, pageOf, readDrawingPage } from './drawing-source'
import { drawingsFor } from './element-tools'
import { setIdField, type SetToolDeps } from './set-tools'
import { allSheetGridCrossings } from './sheet-source'
import { targetDocumentIdOf } from './target-index'
import { indexOfPage } from '../drawing-index/view-index'
import { copyTakeoffLevelTargets, resolveLevelTargets } from '../drawing-index/copy-takeoff-levels'
import type { LevelNavigation } from '../drawing-index/level-navigation'
import { navigationOf } from './level-tools'

/** The largest plan view of a page in `indexes` (its reader id), where the grids are read. */
function planViewOf(
  indexes: readonly DocumentIndex[],
  target: PdfReadTarget,
  pageId: string,
): string | undefined {
  // The page's index in its real document (a Sheets tab's sheet file).
  const sheet = indexOfPage(indexes, target.store, target.documentId, pageId)?.sheets?.find(
    (item) => item.pageId === pageId,
  )
  const area = (box: { minX: number; minY: number; maxX: number; maxY: number }) =>
    (box.maxX - box.minX) * (box.maxY - box.minY)
  return (sheet?.views ?? [])
    .filter((view) => view.kind === 'plan')
    .sort((a, b) => area(b.boxMm) - area(a.boxMm))[0]?.id
}

/**
 * The reads of a copy over `target`: grid crossings in the page's largest plan view of the index
 * (else, or with too few crossings there, the whole page), and the page's text and linework.
 */
export function copyTakeoffSheets(
  target: PdfReadTarget,
  indexes: readonly DocumentIndex[] = [],
): CopyTakeoffSheets {
  const source = drawingSource(target)
  return {
    async crossings(pageId) {
      const view = planViewOf(indexes, target, pageId)
      if (view !== undefined) {
        const inView = await allSheetGridCrossings(target, pageId, view)
        if (!('refusal' in inView) && inView.crossings.length >= COPY_TAKEOFF.minCrossings)
          return inView.crossings
      }
      const read = await allSheetGridCrossings(target, pageId)
      return 'refusal' in read ? null : read.crossings
    },
    async drawing(pageId) {
      const page = await pageOf(source, pageId)
      if (typeof page === 'string') return null
      const read = await readDrawingPage(source, page, 'segments')
      if (typeof read === 'string') return null
      return { runs: read.text.runs, linework: read.linework }
    },
  }
}

const MAX_REVIEW_ITEMS = 300
/** The copied markups' ids an answer lists at most (`markupIdsTotal` past it). */
const MAX_MARKUP_IDS = 1000

const createCopyTakeoff = (deps: SetToolDeps) =>
  definePdfTool({
    name: 'copy_takeoff',
    title: 'Copy takeoff to pages',
    description: `Copies the takeoff of one page of the open PDF (its Linear, Area, Perimeter and Count measurements with their conditions; "conditionIds" for some conditions only, "ids" for some markups only) onto other pages (IL-91: B6 and B5 like B7): toPageIds, and in a project toLevels ("above", "below": the nearest level with a view of the discipline; or level ids or names from project_levels), toDiscipline (another discipline's view at the same level) and toViews (view keys from find_views, view ids or sheet numbers); a level's view is the one covering the takeoff. Each target is aligned with the source by, in order: a saved sheet-to-sheet link between the two pages (link_sheets); the two views' fits to the project grid (get_view_fit: turn and scale, so the copy keeps its real size; residualPt and quality, a poor fit noted); only for pages without fitted views, the similarity fitted on the grid crossings both pages name (at least ${COPY_TAKEOFF.minCrossings}, residual ≤ ${COPY_TAKEOFF.maxResidualPt} pt; read in the page's largest plan view when the PDF is indexed); else Paste aligned (a saved page alignment, else the lower-left corners together: the pages share a frame). A copy already on the target (same condition, every point within ${COPY_TAKEOFF.duplicateMm} mm) is left out, so a second run adds only what is missing; a target page with no scale gets the source's. Returns per target page the alignment used (alignment: link, views, grids, page-alignment or page; residualPt, quality, scale, view, level, crossings, note), copied and alreadyThere, "refusals" (levels or views that resolved to nothing or are not pages of this PDF), and "review": what differs on the target for the user to check: edge-off-linework (copied edges that do not land on the target's linework where they landed on the source's: a moved wall or edge; pathsPt), new-opening (an X'd opening on the target not on the source: the copied Area has no hole there), missing-opening (an opening of the source not on the target: the copied Area keeps its hole; outlinePt), scale (the target's page scale is not the copy's). Points in PDF points of the target page. One undo step of the PDF.`,
    effect: 'edit',
    // C1: pages are `fromPageId` and `toPageIds`; `fromPage`, `toPages` and `pageIds` stay for one
    // release (AT2).
    aliases: {
      markupIds: 'ids',
      pageIds: 'toPageIds',
      fromPage: 'fromPageId',
      toPages: 'toPageIds',
    },
    input: z.strictObject({
      setId: setIdField,
      fromPageId: drawingPageInput.describe('The page copied from (id, number or sheet number).'),
      toPageIds: z
        .array(drawingPageInput)
        .min(1)
        .max(500)
        .optional()
        .describe('The pages copied to.'),
      toLevels: z
        .array(z.string().min(1))
        .min(1)
        .max(200)
        .optional()
        .describe('"above", "below", or level ids or names (project_levels).'),
      toDiscipline: z
        .string()
        .min(1)
        .optional()
        .describe('Another discipline at the same level ("architectural").'),
      toViews: z
        .array(z.string().min(1))
        .min(1)
        .max(500)
        .optional()
        .describe('Views by key (find_views), view id or sheet number.'),
      conditionIds: z
        .array(z.string().min(1))
        .min(1)
        .max(500)
        .optional()
        .describe('Only the markups of these conditions (list_conditions / get_takeoff).'),
      ids: z
        .array(z.string().min(1))
        .min(1)
        .max(5000)
        .optional()
        .describe('Only these markups of the page copied from.'),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const document = host.document()
      const target = await deps.reader.target(host, document.documentId)
      if ('refusal' in target) return agentRefusal(target.refusal)
      const source = drawingSource(target)
      const from = await pageOf(source, input.fromPageId)
      if (typeof from === 'string') return agentRefusal(from)
      const toLevels =
        input.toLevels !== undefined ||
        input.toDiscipline !== undefined ||
        input.toViews !== undefined
      if (!input.toPageIds && !toLevels)
        return agentRefusal('Give toPageIds, or toLevels / toDiscipline / toViews.')
      const toPageIds: string[] = []
      for (const ref of input.toPageIds ?? []) {
        const page = await pageOf(source, ref)
        if (typeof page === 'string') return agentRefusal(page)
        toPageIds.push(page.id)
      }
      // The set's sheet links and the index's plan views, when the PDF has them; neither is needed
      // for pages, the level list and the views' fits are for levels.
      const drawings = await drawingsFor(deps, host, {
        setId: input.setId,
        documentId: document.documentId,
      })
      if ('refusal' in drawings && (input.setId || toLevels)) return agentRefusal(drawings.refusal)
      const links = 'refusal' in drawings ? [] : sheetToSheetLinks(drawings.set?.sheetLinks)
      const indexes = 'refusal' in drawings ? [] : drawings.indexes
      const nav: LevelNavigation | null =
        'refusal' in drawings || !drawings.set ? null : navigationOf(drawings)
      // Links and views are saved on each page's real document (a Sheets tab's sheet file).
      const documentOf = (pageId: string) => targetDocumentIdOf(target, pageId)
      const scope = {
        ...(input.conditionIds ? { conditionIds: input.conditionIds } : {}),
        ...(input.ids ? { ids: input.ids } : {}),
      }
      let toViewKeys: string[] = []
      const refusals: string[] = []
      if (toLevels) {
        const levels = copyTakeoffLevelTargets(
          document,
          nav,
          { fromPageId: from.id, ...scope },
          { pageDocument: documentOf },
        )
        if (!levels.ok) return agentRefusal(levels.reason)
        const resolved = resolveLevelTargets(levels.targets, {
          ...(input.toLevels ? { toLevels: input.toLevels } : {}),
          ...(input.toDiscipline ? { toDiscipline: input.toDiscipline } : {}),
          ...(input.toViews ? { toViews: input.toViews } : {}),
        })
        if (!resolved.viewKeys.length && !toPageIds.length)
          return agentRefusal(resolved.refusals[0] ?? 'Choose the levels or views to copy to.')
        toViewKeys = resolved.viewKeys
        refusals.push(...resolved.refusals)
      }
      const read = await readCopyTakeoff(
        document,
        {
          fromPageId: from.id,
          toPageIds,
          ...(toViewKeys.length ? { toViewKeys } : {}),
          ...scope,
        },
        copyTakeoffSheets(target, indexes),
        links,
        documentOf,
        nav,
      )
      if (typeof read === 'string') return agentRefusal(read)
      // Planned on the document as it is now: nothing awaits between the plan and the edit.
      const plan = planCopyTakeoff(host.document(), read, { now: new Date().toISOString() })
      if (typeof plan === 'string') return agentRefusal(plan)
      const pt = (p: { x: number; y: number }) => ({
        x: round((p.x * 72) / 25.4, 1),
        y: round((p.y * 72) / 25.4, 1),
      })
      const levelOf = (viewKey: string | undefined) => {
        if (!viewKey || !nav) return null
        const at = viewKey.indexOf('|')
        const view = nav.list.view(viewKey.slice(0, at), viewKey.slice(at + 1))
        return nav.list.levels.find((level) => level.id === view?.levelId)?.name ?? null
      }
      refusals.push(...plan.skipped.map((entry) => entry.reason))
      const out = {
        fromPage: { pageId: from.id, label: from.label },
        pages: plan.pages.map(({ viewKey, ...page }) => ({
          ...page,
          ...(viewKey ? { view: viewKey, level: levelOf(viewKey) } : {}),
        })),
        ...(refusals.length ? { refusals } : {}),
        copied: plan.pages.reduce((sum, page) => sum + page.copied, 0),
        alreadyThere: plan.pages.reduce((sum, page) => sum + page.alreadyThere, 0),
        conditionIds: plan.conditionIds,
        ...cappedList('review', plan.review, MAX_REVIEW_ITEMS, (item) => ({
          id: item.id,
          kind: item.kind,
          pageId: item.pageId,
          markupIds: item.markupIds,
          message: item.message,
          atPt: pt(item.atMm),
          ...(item.pathsMm && { pathsPt: item.pathsMm.map((path) => path.map(pt)) }),
          ...(item.outlineMm && { outlinePt: item.outlineMm.map(pt) }),
        })),
        ...(plan.review.length > MAX_REVIEW_ITEMS && {
          moreReview: plan.review.length - MAX_REVIEW_ITEMS,
        }),
        // C2: was cut at 1000 silently.
        ...cappedList('markupIds', plan.markupIds, MAX_MARKUP_IDS),
      }
      if (!plan.mutate) return pdfEditResult(host, NO_CHANGE, out, input.dryRun)
      const outcome = host.edit('Copy takeoff', plan.mutate, input.dryRun ? { dryRun: true } : {})
      // C7: the edit envelope, as commitPlan's.
      return pdfEditResult(host, outcome, out, input.dryRun)
    },
  })

/** The copy takeoff tool over the set tools' `deps`. */
export function createCopyTakeoffTools(deps: SetToolDeps): AnyAgentTool[] {
  return [createCopyTakeoff(deps)] as AnyAgentTool[]
}
