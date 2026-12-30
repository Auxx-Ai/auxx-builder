/**
 * `place_symbol_counts`: Count as for a search of `find_symbols` (`./visual-search-tools.ts`, kept
 * in `../visual-search/agent-searches.ts`) on the open PDF: one count markup per page per
 * condition, a point at each hit turned like its symbol with its mark, Already counted points left
 * out, one condition per mark by default, in one undo step (`../visual-search/count-as.ts`, the
 * section's Count as too). An edit tool of the open PDF (`definePdfEditTool`): it takes `dryRun`
 * and runs in `apply_batch`.
 */
import { z } from 'zod'
import { newPdfId } from '../model/document'
import {
  type KeptVisualSearch,
  visualSearchByRef,
  visualSearchBySavedId,
} from '../visual-search/agent-searches'
import { type CountAsReport, countAsMutation } from '../visual-search/count-as'
import type { VisualBand, VisualExcludedReason, VisualHit } from '../visual-search/model'
import { definePdfEditTool } from './define'

const BANDS = ['exact', 'strong', 'review'] as const satisfies readonly VisualBand[]
const EXCLUDED_REASONS = [
  'legend',
  'schedule',
  'detail',
  'section',
  'elevation',
  'other-view',
  'title-block',
] as const satisfies readonly VisualExcludedReason[]

const countSymbolsInput = z.strictObject({
  searchRef: z
    .string()
    .min(1)
    .optional()
    .describe('The search of find_symbols to count (or searchId)'),
  searchId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'A saved Visual Search: counts the newest find_symbols { searchId } run of it, adding to that saved search',
    ),
  include: z
    .strictObject({
      bands: z
        .array(z.enum(BANDS))
        .optional()
        .describe(
          'The bands counted; default exact and strong (review the review band first, then add its kept hits by hitIds)',
        ),
      hitIds: z
        .array(z.string().min(1))
        .optional()
        .describe('Hits counted whatever their band or reason'),
      excludeHitIds: z
        .array(z.string().min(1))
        .optional()
        .describe('Hits left out (rejected in review)'),
      notCounted: z
        .array(z.enum(EXCLUDED_REASONS))
        .optional()
        .describe('Hits Not counted for these reasons counted too (e.g. "detail")'),
      similar: z
        .array(z.string().min(1))
        .optional()
        .describe('Similar, not the same groups (their signature) counted too'),
    })
    .optional(),
  conditionId: z.string().min(1).optional().describe('An existing count condition, by id or name'),
  newCondition: z
    .strictObject({
      name: z.string().min(1).max(200),
      folderId: z.string().nullable().optional().describe('A folder id; null or absent: top level'),
    })
    .optional()
    .describe('A new count condition (a count condition of that name is reused)'),
  marks: z
    .enum(['per-mark', 'with-marks'])
    .default('per-mark')
    .describe(
      'per-mark (default): hits with a mark counted on "<condition> <mark>" (Door D1); with-marks: all on the condition, each point keeping its mark',
    ),
})

type CountSymbolsInput = z.output<typeof countSymbolsInput>

/** The hits of `search` that `include` names, as Count as takes them. */
export function selectedHits(
  search: KeptVisualSearch,
  include: CountSymbolsInput['include'],
): VisualHit[] {
  const bands = new Set<VisualBand>(include?.bands ?? ['exact', 'strong'])
  const ids = new Set(include?.hitIds ?? [])
  const left = new Set(include?.excludeHitIds ?? [])
  const reasons = new Set<VisualExcludedReason>(include?.notCounted ?? [])
  const groups = new Set(include?.similar ?? [])
  const hits: VisualHit[] = []
  for (const page of search.pages) {
    for (const hit of page.hits) {
      if (left.has(hit.id)) continue
      const counted = hit.excluded
        ? reasons.has(hit.excluded) && bands.has(hit.band)
        : bands.has(hit.band)
      if (counted || ids.has(hit.id)) hits.push(hit)
    }
    for (const group of page.similar)
      for (const hit of group.hits)
        if (!left.has(hit.id) && (groups.has(group.signature) || ids.has(hit.id))) hits.push(hit)
  }
  return hits
}

const countSymbols = definePdfEditTool({
  name: 'place_symbol_counts',
  title: 'Place symbol counts',
  description:
    'Count as for a find_symbols search (`searchRef`, or `searchId` for a saved search run again) on the open PDF, saving the search with its counts (`searchId` in the result; it re-runs on revisions), as the Visual Search section’s Count as does: one count markup per page per condition, a point at each hit turned like its symbol with its mark, in one undo step. Counts the exact and strong bands by default (`include`: bands, hitIds to add kept review hits, excludeHitIds for rejected ones, notCounted reasons, similar groups). Give `conditionId` (an existing count condition) or `newCondition` { name }. marks per-mark (default) counts hits with a mark on "<condition> <mark>" (Door D1, made beside the condition, an existing one of that name reused); with-marks keeps the marks on the points. A hit within 1.5 paper mm of a point of the same condition is already counted and not added, so counting twice adds nothing. Hits on other PDFs of the search are listed in otherDocuments: open each with open_document and count again. "dryRun": true reports what would be counted.',
  input: countSymbolsInput,
  plan(host, input) {
    if (!input.searchRef === !input.searchId) return 'Give searchRef or searchId, one of them.'
    const search = input.searchRef
      ? visualSearchByRef(input.searchRef)
      : visualSearchBySavedId(input.searchId!)
    if (!search)
      return input.searchRef
        ? `There is no search "${input.searchRef}" (searches are kept for this page only): run find_symbols again.`
        : `Saved search "${input.searchId}" has not been run again yet: run find_symbols { searchId } first.`
    if (!input.conditionId === !input.newCondition)
      return 'Give conditionId or newCondition, one of them.'
    const document = host.document()
    const hits = selectedHits(search, input.include)
    const here = hits.filter((hit) => hit.documentId === document.documentId)
    const others = new Map<string, number>()
    for (const hit of hits)
      if (hit.documentId !== document.documentId)
        others.set(hit.documentId, (others.get(hit.documentId) ?? 0) + 1)
    const otherDocuments = [...others].map(([documentId, count]) => ({
      documentId,
      name: search.members.find((member) => member.documentId === documentId)?.name ?? documentId,
      hits: count,
    }))
    if (!here.length)
      return otherDocuments.length
        ? `None of the hits chosen are on the open PDF; they are on ${otherDocuments.map((other) => `"${other.name}" (${other.documentId}, ${other.hits})`).join(', ')}. Open one with open_document and count again.`
        : 'No hit of the search is chosen: widen include (bands, hitIds).'
    let outcome: CountAsReport | null = null
    return {
      label: 'Count as',
      mutate: countAsMutation(
        {
          hits: here,
          condition: input.conditionId
            ? { kind: 'existing', typeId: input.conditionId }
            : {
                kind: 'new',
                name: input.newCondition!.name,
                folderId: input.newCondition!.folderId ?? null,
              },
          marks: input.marks,
          author: host.author(),
          now: new Date().toISOString(),
          newId: newPdfId,
          // Counting twice reports nothing new rather than refusing.
          refuseNothingNew: false,
          // Saved with its counts: the counts carry its id, it re-runs on revisions.
          save: {
            template: search.template,
            options: search.options,
            rejected: search.pages.flatMap((page) =>
              page.hits.filter((hit) => input.include?.excludeHitIds?.includes(hit.id)),
            ),
            searchedPages: search.pages.flatMap((page) =>
              page.pageId ? [{ documentId: page.documentId, pageId: page.pageId }] : [],
            ),
            ...(search.savedSearchId &&
            document.records.visualSearches?.some((item) => item.id === search.savedSearchId)
              ? { id: search.savedSearchId, extend: true }
              : {}),
          },
        },
        (result) => {
          outcome = result
        },
      ),
      result: () => {
        const result = outcome as CountAsReport | null
        if (!result) return { counted: 0 }
        const notes = [
          `Counted ${result.counted} on ${result.sheets} sheet${result.sheets === 1 ? '' : 's'}${result.alreadyCounted ? ` (${result.alreadyCounted} already counted)` : ''}.`,
          ...(otherDocuments.length
            ? [
                `${otherDocuments.reduce((sum, other) => sum + other.hits, 0)} hits are on other PDFs: open each and count again.`,
              ]
            : []),
        ]
        return {
          counted: result.counted,
          sheets: result.sheets,
          alreadyCounted: result.alreadyCounted,
          ...(result.missingPage ? { missingPage: result.missingPage } : {}),
          ...(result.searchId ? { searchId: result.searchId } : {}),
          conditions: result.conditions.map(({ markupIds, ...condition }) => ({
            ...condition,
            markupIds,
          })),
          ...(otherDocuments.length ? { otherDocuments } : {}),
          notes,
        }
      },
    }
  },
})

/** The edit tools of Visual Search, batchable (`../agent/tools.ts`). */
export const PDF_VISUAL_SEARCH_EDIT_TOOLS = [countSymbols] as const
