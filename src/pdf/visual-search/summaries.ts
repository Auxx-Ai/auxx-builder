/**
 * The saved Visual Searches of a PDF as data: what the section's list (`saved-list.tsx`) and the
 * agent's `list_visual_searches` show.
 */
import type { PdfDocument } from '../model/document'
import type { PdfVisualSearchTemplate } from './saved'
import { type VisualStaleReason, searchCountMarkups, staleVisualSearchPages } from './revisions'

/** A saved search as the list shows it. */
export interface VisualSearchSummary {
  id: string
  name: string
  picture: string | null
  /** The template's lines and tag and the Only value, for its picture when none was cut. */
  template: Pick<PdfVisualSearchTemplate, 'segments' | 'tag'>
  tagLiteral?: string
  /** Condition names it counts as. */
  conditions: string[]
  /** Points counted in this PDF and the sheets they lie on. */
  counted: number
  sheets: number
  /** Pages of this PDF to search again, with why. */
  stale: { pageId: string; label: string; reason: VisualStaleReason }[]
  rejected: number
  addedByHand: number
  searchedAt: string
}

export function visualSearchSummaries(document: PdfDocument): VisualSearchSummary[] {
  const names = new Map(document.records.measurementTypes.map((type) => [type.id, type.name]))
  const labels = new Map(document.pages.map((page) => [page.id, page.label]))
  return (document.records.visualSearches ?? []).map((search) => {
    const counts = searchCountMarkups(document, search.id).filter((markup) =>
      labels.has(markup.pageId),
    )
    const conditionIds = [
      ...new Set([
        ...(search.conditionId ? [search.conditionId] : []),
        ...(search.markConditions ?? []).map((entry) => entry.conditionId),
        ...counts.map((markup) => markup.typeId),
      ]),
    ]
    return {
      id: search.id,
      name: search.name,
      picture: search.template.picture ?? null,
      template: { segments: search.template.segments, tag: search.template.tag },
      ...(search.options.tagLiteral && { tagLiteral: search.options.tagLiteral }),
      conditions: conditionIds.map((id) => names.get(id) ?? 'Deleted condition'),
      counted: counts.reduce((sum, markup) => sum + markup.geometry.points.length, 0),
      sheets: new Set(counts.map((markup) => markup.pageId)).size,
      stale: staleVisualSearchPages(document, search).map((page) => ({
        ...page,
        label: labels.get(page.pageId) ?? '',
      })),
      rejected: search.decisions.filter((decision) => decision.kind === 'rejected').length,
      addedByHand: search.decisions.filter((decision) => decision.kind === 'added').length,
      searchedAt: search.searchedAt,
    }
  })
}
