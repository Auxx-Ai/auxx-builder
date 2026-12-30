/**
 * New board from the rail's Items (project Home): one click saves an empty Free board in the
 * library under the next free name ("Detail board", "Detail board 2", …; `createBoardInLibrary`),
 * moves it to a workspace project's workspace, adds it to the project as one step of its history
 * and turns its row into a rename field (`useRowRename`); the project stays on screen, nothing
 * opens. Desktop writes its file in the Save in folder, as the PDF app's New board does. The board
 * starts with the project's board defaults (BA11, `boardSettingsOfProject`).
 */
import { boardSettingsOfProject, createBoardInLibrary } from '../../persistence/new-board'
import { sharedSetEditor } from '../../persistence/set-editor'
import { addSetMembers, setMemberOf } from '../../persistence/set-members'
import { usePlatform } from '../../platform/platform-context'
import { useCloudDocuments } from '../cloud-document'
import { toast } from '../components/sonner'
import { useRowRename } from '../rename-input'
import { createFileInSaveInFolder } from '../save-in-row'
import { moveNewBoardToProject } from './new-in-project'

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** New board in project `setId`, and the rename of the board it made (`rename.row`). */
export function useProjectNewBoard(setId: string) {
  const { library, documentFiles } = usePlatform()
  const cloudDocuments = useCloudDocuments()
  // The board is not open yet: renamed in the library over its stored revision.
  const rename = useRowRename((id, name) => {
    void (async () => {
      const base = (await library.readLibrary()).documents[id]?.document.revisionId ?? ''
      await library.renameDocument(id, name, base)
    })().catch((error: unknown) => toast.error(messageOf(error, 'The board could not be renamed.')))
    return null
  })
  const create = async () => {
    try {
      const project = await sharedSetEditor(library)
        .read(setId)
        .catch(() => null)
      const board = await createBoardInLibrary(
        library,
        undefined,
        undefined,
        boardSettingsOfProject(project),
      )
      // Into the project's workspace first; a board that cannot join leaves nothing behind.
      const refusal = await moveNewBoardToProject(cloudDocuments, setId, board.documentId)
      if (refusal) {
        await library.trash(board.documentId, board.revisionId).catch(() => {})
        toast.error(refusal)
        return
      }
      const member = await setMemberOf(library, {
        id: board.documentId,
        name: board.name,
        kind: 'board',
      })
      const done = await sharedSetEditor(library).edit(setId, 'New board', (current) =>
        addSetMembers(current, [member]),
      )
      if (!done.ok) {
        toast.error(done.reason)
        return
      }
      if (documentFiles)
        void createFileInSaveInFolder(documentFiles, board.documentId, 'board', board.name).catch(
          () => {},
        )
      rename.start(board.documentId, board.name)
    } catch (error) {
      toast.error(messageOf(error, 'The board could not be created.'))
    }
  }
  return { create: () => void create(), row: rename.row }
}
