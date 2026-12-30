/**
 * Sources on a board of a project with a register: the register's sheets at their current revisions
 * (`registerSourcePdfs`) in place of the project's PDF members, each read (pages, thumbnails)
 * through the board's reader, which opens sheet files (`ClipSourceResolver.readTarget`). A board
 * outside a project, or of a project without register sheets, reads as given.
 */
import { useEffect, useMemo, useState } from 'react'
import { isSheetFileDocumentId } from '../../../persistence/sheet-file-ref'
import type { ClipRegister } from '../clip-versions'
import { registerSourcePdfs } from '../register-sources'
import type { BoardSidebarContext } from './board-sidebar-store'
import type { BoardSourcesReads } from './sources-section'

export function useRegisterSourceReads(
  reads: BoardSourcesReads,
  context: Pick<BoardSidebarContext, 'boardId' | 'sources' | 'drawVersion'>,
): BoardSourcesReads {
  const { sources, boardId, drawVersion } = context
  const [register, setRegister] = useState<ClipRegister | null>(null)
  // The board's project's register (read again when the sources are, `invalidate`).
  useEffect(() => {
    let live = true
    void sources.readRegister(boardId).then(
      (sheets) => live && setRegister(sheets ?? null),
      () => live && setRegister(null),
    )
    return () => {
      live = false
    }
  }, [sources, boardId, drawVersion])
  return useMemo(() => {
    const sheets = registerSourcePdfs(register)
    if (!sheets.length) return reads
    const target = async (id: string) => {
      const read = await sources.readTarget(id)
      return 'refusal' in read ? null : read
    }
    return {
      ...reads,
      members: sheets.map(({ documentId, name, sheetId }) => ({
        documentId,
        name,
        sheetId,
      })),
      readDocument: (id) =>
        isSheetFileDocumentId(id)
          ? target(id).then((read) => read?.document ?? null)
          : reads.readDocument(id),
      readerOf: (id) =>
        isSheetFileDocumentId(id)
          ? target(id).then((read) => read?.fileReader?.() ?? null)
          : reads.readerOf(id),
    }
  }, [reads, register, sources])
}
