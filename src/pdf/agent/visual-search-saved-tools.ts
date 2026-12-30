/**
 * Saved Visual Searches' agent tools: `list_visual_searches` lists the PDF's saved searches as the
 * Visual Search section does (what each counts, the sheets to search again and why), and
 * `rerun_visual_search` runs one again on its stale pages (or every page of its scope) and applies
 * what changed as one undo step, as the footer's Review changes and Apply.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import type { AnyAgentTool } from '../../agent/core/types'
import type { PdfDocument } from '../model/document'
import { type VisualSearchRunner, rerunVisualSearch } from '../visual-search/rerun'
import {
  applyVisualSearchChangesMutation,
  VISUAL_SEARCH_APPLY_LABEL,
  type VisualSearchApplied,
  type VisualSearchChanges,
  visualSearchAppliedText,
  visualSearchChangesText,
  visualSearchChangesTotals,
  visualSearchScopePageIds,
} from '../visual-search/revisions'
import { visualSearchSummaries } from '../visual-search/summaries'
import { definePdfTool, pointToPt } from './define'
import { definePdfAsyncEditTool } from './tool-helpers'

/** A page as the tools name it: id, number from 1 and label. */
const pageOut = (document: PdfDocument, pageId: string) => {
  const index = document.pages.findIndex((page) => page.id === pageId)
  return {
    id: pageId,
    number: index < 0 ? null : index + 1,
    label: document.pages[index]?.label ?? null,
  }
}

const changesOut = (document: PdfDocument, changes: VisualSearchChanges) => {
  const names = new Map(document.records.measurementTypes.map((type) => [type.id, type.name]))
  return {
    summary: visualSearchChangesText(visualSearchChangesTotals([changes])) || 'No change',
    pages: changes.pages.map((page) => ({
      page: pageOut(document, page.pageId),
      added: page.added.map((point) => ({
        ...pointToPt(point),
        ...(point.mark && { mark: point.mark }),
      })),
      missing: page.missing.map((point) => ({
        ...pointToPt(point),
        condition: names.get(point.conditionId) ?? point.conditionId,
        ...(point.mark && { mark: point.mark }),
      })),
      toReview: page.review,
    })),
  }
}

/** The tools over `run` (the matcher job by default). */
export function createVisualSearchSavedTools({
  run,
}: {
  run?: VisualSearchRunner
} = {}): AnyAgentTool[] {
  const listVisualSearches = definePdfTool({
    name: 'list_visual_searches',
    title: 'List Visual Searches',
    description:
      'The PDF’s saved Visual Searches (saved by Count as): per search its id, name, the conditions it counts as, the points it counts in this PDF and on how many sheets, the rejected hits and points added by hand it keeps as decisions, and "stale": the pages to search again with why (new-page: added to the PDF; revision: a slip sheet superseded a searched page; matcher: a newer matcher). Run rerun_visual_search to search them again. Nothing is written.',
    effect: 'read',
    input: z.strictObject({}),
    async run(host) {
      const document = host.document()
      return agentOk({
        searches: visualSearchSummaries(document).map((summary) => ({
          id: summary.id,
          name: summary.name,
          conditions: summary.conditions,
          counted: summary.counted,
          sheets: summary.sheets,
          rejected: summary.rejected,
          addedByHand: summary.addedByHand,
          searchedAt: summary.searchedAt,
          stale: summary.stale.map((page) => ({
            ...pageOut(document, page.pageId),
            reason: page.reason,
          })),
        })),
      })
    },
  })

  const rerunVisualSearchTool = definePdfAsyncEditTool({
    name: 'rerun_visual_search',
    title: 'Re-run Visual Search',
    description:
      'Runs a saved Visual Search (id from list_visual_searches) again on its stale pages, or with pages "all" on every page of its scope, and returns what changed; nothing is written unless apply: true, which applies it as one undo step, as the footer’s Review changes › Apply: Exact and Strong hits where nothing is counted are added to the search’s counts (as its condition for their mark), counted points no hit finds any more are removed; rejected hits stay out and points added by hand stay. New Review-band hits are only listed (toReview). Positions in PDF points.',
    input: z.strictObject({
      searchId: z.string().min(1).describe('A saved search id from list_visual_searches'),
      pages: z
        .enum(['stale', 'all'])
        .default('stale')
        .describe('stale: the pages to search again (default); all: every page of its scope'),
      // Dry by default (it applied by default before).
      apply: z
        .boolean()
        .default(false)
        .describe('true: apply the changes (default: only list them)'),
    }),
    async prepare(host, input) {
      const document = host.document()
      const search = document.records.visualSearches?.find((item) => item.id === input.searchId)
      if (!search) return agentRefusal(`There is no saved Visual Search "${input.searchId}".`)
      let changes: VisualSearchChanges
      try {
        changes = await rerunVisualSearch(document, search, {
          ...(input.pages === 'all' && { pageIds: visualSearchScopePageIds(document, search) }),
          ...(run && { run }),
        })
      } catch (reason) {
        return agentRefusal(reason instanceof Error ? reason.message : String(reason))
      }
      if (!input.apply) return agentOk({ searchId: search.id, ...changesOut(document, changes) })
      if (!changes.pages.length)
        return agentOk({ searchId: search.id, summary: 'Nothing to search again.', pages: [] })
      let applied: VisualSearchApplied | null = null
      return {
        label: VISUAL_SEARCH_APPLY_LABEL,
        mutate: applyVisualSearchChangesMutation([changes], {
          author: host.author(),
          onApplied: (done) => (applied = done),
        }),
        result: () => ({
          searchId: search.id,
          applied: applied ? visualSearchAppliedText(applied) : 'Nothing changed',
          ...changesOut(document, changes),
        }),
      }
    },
  })

  return [listVisualSearches, rerunVisualSearchTool] as AnyAgentTool[]
}

/** The PDF app's saved Visual Search tools. */
export const PDF_VISUAL_SEARCH_SAVED_TOOLS: readonly AnyAgentTool[] = createVisualSearchSavedTools()
