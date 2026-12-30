import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import { useEffect, useMemo, useState } from 'react'
import type { BoardDocument } from '../../../board/document'
import { Spinner } from '../../../ui/components/spinner'
import { TreeRow } from '../../../ui/components/tree-row'
import { TreeRowList } from '../../../ui/components/tree-row-list'
import { Count, countText } from '../../panel/count'
import { SectionRow } from '../../panel/section-row'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import {
  clipSourceIds,
  type RelatedBoard,
  type RelatedBoardSummary,
  relatedInLibrary,
  relatedInProject,
} from './related-model'
import { type RelatedBoardsLibrary, readRelatedBoards } from './related-read'

export interface BoardRelatedSectionProps {
  /** The board shown (its store's document): its id, subject and clips. */
  board: Pick<BoardDocument, 'documentId' | 'subject' | 'items'>
  /**
   * The project containing the board (`usePdfAppSet`'s `boardProject`), its members; null: the
   * board is in no project, and the section lists the library's boards sharing a source PDF.
   */
  project: { members: readonly { documentId: string; kind?: string }[] } | null
  library: RelatedBoardsLibrary
  /** Opens a board in a tab (`operations.openBoard`). */
  openBoard: (id: string) => void
  /** The sidebar's search (BW6): only the boards whose name contains it are listed. */
  query?: string
}

type Read =
  | { status: 'reading' }
  | { status: 'read'; boards: RelatedBoardSummary[] }
  | { status: 'failed'; message: string }

/**
 * The board sidebar's Related boards (board workspace plan): inside a project its other boards, the
 * same subject first; outside one the library's boards whose clips share a source PDF. The boards
 * are read when the section opens (cached per revision for the session).
 */
export function BoardRelatedSection({
  board,
  project,
  library,
  openBoard,
  query = '',
}: BoardRelatedSectionProps) {
  const [open, setOpen] = usePdfSidebarSectionOpen('boardRelated')
  const [read, setRead] = useState<Read>({ status: 'reading' })
  const currentId = board.documentId
  // The project's board members: a new read when they change, not on every project edit.
  const memberKey = project
    ? project.members
        .filter((member) => member.kind === 'board')
        .map((member) => member.documentId)
        .join('\u0000')
    : null
  useEffect(() => {
    if (!open) return
    let live = true
    setRead({ status: 'reading' })
    readRelatedBoards(library, currentId, project).then(
      (boards) => live && setRead({ status: 'read', boards }),
      (error: unknown) =>
        live &&
        setRead({
          status: 'failed',
          message: error instanceof Error ? error.message : 'The library could not be read.',
        }),
    )
    return () => {
      live = false
    }
  }, [open, library, currentId, memberKey])

  const inProject = !!project
  const sourceKey = clipSourceIds(board.items).join('\u0000')
  const rows = useMemo<RelatedBoard[]>(() => {
    if (read.status !== 'read') return []
    return inProject
      ? relatedInProject({ id: currentId, subject: board.subject }, read.boards)
      : relatedInLibrary(
          { id: currentId, sourceIds: sourceKey ? sourceKey.split('\u0000') : [] },
          read.boards,
        )
  }, [read, inProject, currentId, board.subject, sourceKey])
  const needle = query.trim().toLowerCase()
  const shown = needle ? rows.filter((row) => row.name.toLowerCase().includes(needle)) : rows

  const empty =
    read.status === 'reading'
      ? null
      : read.status === 'failed'
        ? read.message
        : needle && rows.length > 0
          ? 'No related boards match the search.'
          : inProject
            ? 'No other boards in this project.'
            : 'No boards share a source PDF with this one.'

  return (
    <SectionRow
      sectionId="boardRelated"
      label="Related boards"
      icon={<SidebarIcon id="doc-board" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={
        read.status === 'read' && (
          <Count
            value={shown.length}
            title={countText(shown.length, 'related board', 'related boards')}
          />
        )
      }
      description={
        inProject
          ? "The project's other boards, the same level, zone or element first; a click opens one."
          : 'The boards whose clips show the same PDFs; a click opens one.'
      }
    >
      {read.status === 'reading' ? (
        <TreeRow
          compact
          depth={1}
          icon={<Spinner aria-label="Reading" />}
          label="Reading boards…"
        />
      ) : shown.length === 0 ? (
        <TreeRow compact depth={1} label={empty} rowClassName="text-muted-foreground" />
      ) : (
        <TreeRowList
          items={shown}
          getKey={(row) => row.id}
          renderRow={(row) => (
            <TreeRow
              compact
              depth={1}
              icon={<SidebarIcon id="doc-board" />}
              label={row.name}
              secondary={
                row.sameSubject ? (
                  <span className="text-muted-foreground text-xs">Same subject</span>
                ) : undefined
              }
              description={
                inProject
                  ? undefined
                  : countText(row.sharedSources, 'shared source PDF', 'shared source PDFs')
              }
              rowProps={{ 'data-related-board': row.id }}
              onClick={() => openBoard(row.id)}
            />
          )}
        />
      )}
    </SectionRow>
  )
}
