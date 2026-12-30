/**
 * The board sidebar's Related boards (board workspace plan). Inside a project: the project's other
 * boards, the ones about the same subject (same level, zone, element or area) first, then the rest,
 * each group by name. Outside a project: the library's boards whose clips share a source PDF with
 * this one, by name. Pure: the section (`related-section.tsx`) reads the boards and passes their
 * summaries.
 */
import type { BoardDocument } from '../../../board/document'
import type { BoardItem, BoardSubject } from '../../../board/model'
import { compareNatural } from '../../../units/collation'

/** What the list needs of a board: read from the library once per revision. */
export interface RelatedBoardSummary {
  id: string
  name: string
  subject?: BoardSubject
  /** The PDFs its clips show (`source.documentId`), each once. */
  sourceIds: readonly string[]
}

/** A row of the section. */
export interface RelatedBoard {
  id: string
  name: string
  /** Inside a project: about the same subject as the current board. */
  sameSubject: boolean
  /** Outside a project: the source PDFs it shares with the current board. */
  sharedSources: number
}

/** The PDFs `items`' clips show, each once, in item order. */
export function clipSourceIds(items: readonly BoardItem[]): string[] {
  const ids = new Set<string>()
  for (const item of items) if (item.kind === 'clip') ids.add(item.source.documentId)
  return [...ids]
}

/** A board's summary for the list. */
export const relatedBoardSummary = (
  board: Pick<BoardDocument, 'documentId' | 'name' | 'subject' | 'items'>,
): RelatedBoardSummary => ({
  id: board.documentId,
  name: board.name,
  ...(board.subject && { subject: board.subject }),
  sourceIds: clipSourceIds(board.items),
})

const sameName = (a: string, b: string) =>
  a.trim().localeCompare(b.trim(), undefined, { sensitivity: 'base' }) === 0

/**
 * Whether two boards are about the same subject: the same level (by name), zone (of the same zone
 * set), element (by mark) or project area. Regions (drawn on a page) are never the same subject.
 */
export function sameBoardSubject(a?: BoardSubject, b?: BoardSubject): boolean {
  if (!a || !b || a.kind !== b.kind) return false
  switch (a.kind) {
    case 'level':
      return b.kind === 'level' && sameName(a.name, b.name)
    case 'zone':
      return b.kind === 'zone' && a.zoneSetId === b.zoneSetId && a.zoneId === b.zoneId
    case 'element':
      return b.kind === 'element' && sameName(a.mark, b.mark)
    case 'area':
      return b.kind === 'area' && a.projectId === b.projectId && a.areaId === b.areaId
    case 'region':
      return false
  }
}

const byName = (a: RelatedBoard, b: RelatedBoard) =>
  compareNatural(a.name, b.name) || a.id.localeCompare(b.id)

/**
 * The project's other boards (`members`, the summaries of its board members), the ones about
 * `current`'s subject first, then the rest, each group by name.
 */
export function relatedInProject(
  current: { id: string; subject?: BoardSubject },
  members: readonly RelatedBoardSummary[],
): RelatedBoard[] {
  const seen = new Set<string>([current.id])
  const rows: RelatedBoard[] = []
  for (const member of members) {
    if (seen.has(member.id)) continue
    seen.add(member.id)
    rows.push({
      id: member.id,
      name: member.name,
      sameSubject: sameBoardSubject(current.subject, member.subject),
      sharedSources: 0,
    })
  }
  return rows.sort((a, b) => Number(b.sameSubject) - Number(a.sameSubject) || byName(a, b))
}

/**
 * The library's boards (`boards`) whose clips share a source PDF with `current`'s, by name; none
 * when the current board has no clips.
 */
export function relatedInLibrary(
  current: { id: string; sourceIds: readonly string[] },
  boards: readonly RelatedBoardSummary[],
): RelatedBoard[] {
  const sources = new Set(current.sourceIds)
  const seen = new Set<string>([current.id])
  const rows: RelatedBoard[] = []
  for (const board of boards) {
    if (seen.has(board.id)) continue
    seen.add(board.id)
    const shared = board.sourceIds.filter((id) => sources.has(id)).length
    if (shared > 0)
      rows.push({ id: board.id, name: board.name, sameSubject: false, sharedSources: shared })
  }
  return rows.sort(byName)
}

/** The board members of a project (`kind: 'board'`), other than `currentId`. */
export function projectBoardIds(
  members: readonly { documentId: string; kind?: string }[],
  currentId: string,
): string[] {
  return [
    ...new Set(
      members
        .filter((member) => member.kind === 'board' && member.documentId !== currentId)
        .map((member) => member.documentId),
    ),
  ]
}
