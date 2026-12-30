/**
 * Commands on saved Visual Searches, each one undo step:
 *
 * - **Save** (`saveVisualSearchMutation`): Count as saves its search with what it counted per page
 *   and its rejected hits, and stamps its id on the count markups it wrote
 *   (`visualSearchAfterCountAs` builds the record).
 * - **Rename** and **Delete**: Delete keeps the counts and takes the search's id off them.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  type MarkupCommandOptions,
  markupCommandId,
  markupCommandTime,
  refuse,
} from '../commands/markups'
import type { PdfDocument } from '../model/document'
import type { VisualHit, VisualSearchOptions, VisualTemplate } from './model'
import { countedPointsOf, searchCountMarkups } from './revisions'
import { type PdfVisualSearch, type PdfVisualSearchMarks, savedVisualTemplate } from './saved'
import { VISUAL_MATCHER_VERSION } from '../drawing/visual-match'
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'

export const VISUAL_SEARCH_SAVE_LABEL = 'Save Visual Search'
export const VISUAL_SEARCH_RENAME_LABEL = 'Rename Visual Search'
export const VISUAL_SEARCH_DELETE_LABEL = 'Delete Visual Search'

/** What Count as knows when it saves its search. */
export interface VisualCountAsInput {
  name: string
  template: VisualTemplate
  /** The template's picture, a PNG data URL; absent: none. */
  picture?: string | null
  options: VisualSearchOptions
  marks: PdfVisualSearchMarks
  conditionId: string | null
  markConditions?: { mark: string; conditionId: string }[]
  /** Hits the user rejected (review `N`, a click on the page): kept as rejected decisions. */
  rejected: readonly VisualHit[]
  /** Every page the search searched, by document: recorded as searched even with no hit. */
  searchedPages: readonly { documentId: string; pageId: string }[]
}

/**
 * The search record Count as saves (`id` new unless given). What it counted per page is read from
 * the document after Count as wrote its counts with `searchId` (`withVisualSearchId`), so pass the
 * document as it is after them (or call `saveVisualSearchMutation`, which reads the candidate).
 */
export function visualSearchAfterCountAs(
  document: Pick<PdfDocument, 'documentId' | 'records'>,
  input: VisualCountAsInput,
  id: string,
  now: string,
): PdfVisualSearch {
  const name = input.name.trim().slice(0, PDF_VISUAL_SEARCH.saved.nameMaxLength) || 'Visual Search'
  const pageIdsByDocument = new Map<string, string[]>()
  for (const page of input.searchedPages) {
    const ids = pageIdsByDocument.get(page.documentId) ?? []
    if (!ids.includes(page.pageId)) ids.push(page.pageId)
    pageIdsByDocument.set(page.documentId, ids)
  }
  const searched = [...pageIdsByDocument].flatMap(([documentId, pageIds]) =>
    pageIds.map((pageId) => ({
      documentId,
      pageId,
      // Counts in other PDFs of the set are read when that PDF re-runs (none here).
      points:
        documentId === document.documentId
          ? countedPointsOf(document, id, pageId).flatMap((point) => [point.x, point.y])
          : [],
    })),
  )
  return {
    id,
    name,
    template: savedVisualTemplate(input.template, input.picture),
    options: structuredClone(input.options),
    marks: input.marks,
    conditionId: input.conditionId,
    ...(input.markConditions?.length && { markConditions: structuredClone(input.markConditions) }),
    decisions: input.rejected.flatMap((hit) => {
      const pageId = pageIdOfHit(document, hit, input.searchedPages)
      return pageId
        ? [
            {
              kind: 'rejected' as const,
              documentId: hit.documentId,
              pageId,
              x: hit.pose.x,
              y: hit.pose.y,
            },
          ]
        : []
    }),
    searched,
    matcherVersion: VISUAL_MATCHER_VERSION,
    createdAt: now,
    searchedAt: now,
  }
}

/** A hit's page id: its PDF's page at its index when open here, else the searched page listed. */
function pageIdOfHit(
  document: Pick<PdfDocument, 'documentId'> & Partial<Pick<PdfDocument, 'pages'>>,
  hit: VisualHit,
  searched: readonly { documentId: string; pageId: string }[],
): string | null {
  if (hit.pageId) return hit.pageId
  if (hit.documentId === document.documentId && document.pages)
    return document.pages[hit.pageIndex]?.id ?? null
  return (
    searched.filter((page) => page.documentId === hit.documentId)[hit.pageIndex]?.pageId ?? null
  )
}

/** The count markup stamped with the search that wrote it (Count as). */
export function withVisualSearchId<M extends { kind: string; searchId?: string }>(
  markup: M,
  searchId: string,
): M {
  return markup.kind === 'measure-count' ? { ...markup, searchId } : markup
}

/**
 * Saves the search Count as ran, after its counts (`markupIds`, written in the same step before
 * this mutation, or already in the document) are stamped with its id. `onSaved` receives the id.
 */
export function saveVisualSearchMutation(
  input: VisualCountAsInput & {
    markupIds: readonly string[]
    id?: string
    /**
     * `id` names a search saved already (Count as on a search run from it): its record takes the
     * pages searched now and the new rejected hits; its name, template, options, decisions and
     * other pages stay.
     */
    extend?: boolean
  },
  options?: MarkupCommandOptions & { onSaved?: (id: string) => void },
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const id = input.id ?? markupCommandId(options)
    const list = candidate.records.visualSearches ?? []
    const before = list.find((search) => search.id === id)
    if (before && !input.extend) refuse(`The Visual Search id "${id}" is in use.`)
    if (!before && input.extend) refuse('The Visual Search is no longer saved in this PDF.')
    const ids = new Set(input.markupIds)
    for (const markup of candidate.records.markups)
      if (ids.has(markup.id) && markup.kind === 'measure-count') markup.searchId = id
    const search = visualSearchAfterCountAs(candidate, input, id, markupCommandTime(options))
    if (before) {
      const now = new Set(search.searched.map((page) => `${page.documentId}|${page.pageId}`))
      const decision = (d: PdfVisualSearch['decisions'][number]) =>
        `${d.kind}|${d.documentId}|${d.pageId}|${d.x}|${d.y}`
      const known = new Set(before.decisions.map(decision))
      const merged: PdfVisualSearch = {
        ...before,
        decisions: [
          ...before.decisions,
          ...search.decisions.filter((item) => !known.has(decision(item))),
        ],
        searched: [
          ...before.searched.filter((page) => !now.has(`${page.documentId}|${page.pageId}`)),
          ...search.searched,
        ],
        searchedAt: search.searchedAt,
      }
      candidate.records.visualSearches = list.map((item) => (item.id === id ? merged : item))
    } else candidate.records.visualSearches = [...list, search]
    options?.onSaved?.(id)
  }
}

export function renameVisualSearchMutation(id: string, name: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const trimmed = name.trim()
    if (!trimmed) refuse('A Visual Search needs a name.')
    if (trimmed.length > PDF_VISUAL_SEARCH.saved.nameMaxLength)
      refuse(
        `A Visual Search name has at most ${PDF_VISUAL_SEARCH.saved.nameMaxLength} characters.`,
      )
    const search = candidate.records.visualSearches?.find((item) => item.id === id)
    if (!search) refuse('The Visual Search is no longer saved in this PDF.')
    search.name = trimmed
  }
}

/** Deletes the search; its counts stay, without its id. */
export function deleteVisualSearchMutation(id: string): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const list = candidate.records.visualSearches ?? []
    if (!list.some((search) => search.id === id))
      refuse('The Visual Search is no longer saved in this PDF.')
    for (const markup of searchCountMarkups(candidate, id)) delete markup.searchId
    const rest = list.filter((search) => search.id !== id)
    if (rest.length) candidate.records.visualSearches = rest
    else delete candidate.records.visualSearches
  }
}
