/**
 * Reading the boards Related boards lists: the library's board rows, then each board's summary
 * (`relatedBoardSummary`), read once per revision for the session (keyed by the row's
 * `modifiedAt`), so opening the section again reads only the boards changed since.
 */
import type { BoardDocument } from '../../../board/document'
import type { LibraryEntry } from '../../../persistence/library-entry'
import { projectBoardIds, type RelatedBoardSummary, relatedBoardSummary } from './related-model'

/** The library as Related boards reads it (`LibraryStore`'s, structurally). */
export interface RelatedBoardsLibrary {
  listLibrary(): Promise<LibraryEntry[]>
  readBoard(id: string): Promise<BoardDocument>
}

const summaries = new Map<string, Promise<RelatedBoardSummary | null>>()

/** Forgets the summaries read (tests). */
export function clearRelatedBoardsCache(): void {
  summaries.clear()
}

function readSummary(
  library: RelatedBoardsLibrary,
  entry: LibraryEntry,
): Promise<RelatedBoardSummary | null> {
  const key = `${entry.id}\u0000${entry.modifiedAt ?? ''}`
  let read = summaries.get(key)
  if (!read) {
    read = library.readBoard(entry.id).then(
      (board) => ({ ...relatedBoardSummary(board), name: entry.name || board.name }),
      () => {
        // A board that cannot be read is left out; the next opening tries it again.
        summaries.delete(key)
        return null
      },
    )
    summaries.set(key, read)
  }
  return read
}

/**
 * The summaries of the boards to list for board `currentId`: the board members of `project`
 * (inside a project) or every board of the library (outside one), trashed ones left out. A
 * project board that cannot be read is listed by its name, without a subject.
 */
export async function readRelatedBoards(
  library: RelatedBoardsLibrary,
  currentId: string,
  project: { members: readonly { documentId: string; kind?: string }[] } | null,
): Promise<RelatedBoardSummary[]> {
  const entries = await library.listLibrary()
  const boards = new Map(
    entries
      .filter((entry) => entry.kind === 'board' && !entry.trashed && entry.id !== currentId)
      .map((entry) => [entry.id, entry]),
  )
  const ids = project ? projectBoardIds(project.members, currentId) : [...boards.keys()]
  const listed = ids.flatMap((id) => {
    const entry = boards.get(id)
    return entry ? [entry] : []
  })
  const read = await Promise.all(listed.map((entry) => readSummary(library, entry)))
  return listed.flatMap((entry, index) => {
    const summary = read[index]
    if (summary) return [summary]
    return project ? [{ id: entry.id, name: entry.name, sourceIds: [] }] : []
  })
}
