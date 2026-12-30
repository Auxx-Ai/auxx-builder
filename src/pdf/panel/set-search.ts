/**
 * Search across the active set (PDF-5 plan; P5-m): the left panel's search runs over every member
 * in set reading order, one member at a time, and its hits are grouped by member. Each member's
 * groups are handed on as soon as it is searched (`onGroups`), and a new query cancels the search
 * (`signal`). How a member's text is read is the caller's (`SetSearchRead`): an open member through
 * its reader, the others through the `pdf.text-scan` job over their files.
 */
import { type PdfPageText, searchText } from '../../integrations/pdf'
import type { PdfPage } from '../model/document'
import { foldQuery, type TextHit, textHits } from './panel-model'

/** A member to search, in set reading order (`PdfSetState.members` with a document). */
export interface SetSearchMember {
  documentId: string
  name: string
}

/** A member's text: its document's pages and the text of their source pages. */
export interface SetSearchText {
  pages: readonly PdfPage[]
  texts: readonly PdfPageText[]
}

/** Reads a member's text; null when it cannot be read (no file, not in the library). */
export type SetSearchRead = (
  documentId: string,
  signal: AbortSignal,
) => Promise<SetSearchText | null>

/** One member's hits (document page order, then reading order); `failed`: its text was not read. */
export interface SetSearchGroup {
  documentId: string
  name: string
  hits: readonly TextHit[]
  failed: boolean
}

/** Most hits listed for one member. */
export const SET_SEARCH_MEMBER_HIT_LIMIT = 500

export interface SetSearchOptions {
  signal: AbortSignal
  /** After each member: the groups so far (a new array each time). */
  onGroups?: (groups: readonly SetSearchGroup[]) => void
  /** Whether a page's hits count (earlier revisions left out); default all. */
  keepPage?: (documentId: string, pageId: string) => boolean
  /** Case must match (the search field's Match case). */
  matchCase?: boolean
  /** Only whole words (the search field's Whole word). */
  wholeWord?: boolean
}

/**
 * The hits of `query` in every member, in set reading order: one group per member with a hit or
 * whose text could not be read (members without a hit are left out). Rejects with the signal's
 * reason when cancelled.
 */
export async function searchSetMembers(
  members: readonly SetSearchMember[],
  query: string,
  read: SetSearchRead,
  { signal, onGroups, keepPage, matchCase, wholeWord }: SetSearchOptions,
): Promise<SetSearchGroup[]> {
  const folded = foldQuery(query)
  const groups: SetSearchGroup[] = []
  if (!folded) return groups
  for (const member of members) {
    signal.throwIfAborted()
    let text: SetSearchText | null
    try {
      text = await read(member.documentId, signal)
    } catch {
      if (signal.aborted) throw signal.reason
      text = null
    }
    signal.throwIfAborted()
    const hits = (
      text
        ? textHits(
            searchText(text.texts, query, {
              limit: SET_SEARCH_MEMBER_HIT_LIMIT,
              ...(matchCase ? { matchCase: true } : {}),
              ...(wholeWord ? { wholeWord: true } : {}),
            }),
            text.pages,
          )
        : []
    ).filter((hit) => !keepPage || keepPage(member.documentId, hit.pageId))
    if (!text || hits.length)
      groups.push({ documentId: member.documentId, name: member.name, hits, failed: !text })
    onGroups?.([...groups])
  }
  return groups
}

/** The hits of every group, counted. */
export const setSearchHitCount = (groups: readonly SetSearchGroup[]): number =>
  groups.reduce((sum, group) => sum + group.hits.length, 0)
