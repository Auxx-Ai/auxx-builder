/**
 * Renames a project's document from a list of it (the Projects dialog's table, the rail's Items):
 * the document open in an app is renamed as that app renames it, so its next save does not
 * conflict. An open board is renamed as one of its edits (as the PDF app's library does); the
 * document an app shows, through its app bar name (`AppBarTitle.onRename`); any other in the
 * library, over its stored revision.
 */
import { useCallback } from 'react'
import type { ProjectMemberKind } from '../persistence/project-document'
import type { LibraryStore } from '../platform/platform'
import type { KeptAppKind } from '../shell/app-visibility'
import { renameOpenBoard } from '../shell/open-board-rename'
import { useShellSlotsStore } from '../shell/shell-slots'

const KEPT_APPS: readonly KeptAppKind[] = ['design', 'pdf', 'estimator']

/** Renames document `id` of `kind` to `name`; rejects with the reason it was refused. */
export function useDocumentRename(library: Pick<LibraryStore, 'readLibrary' | 'renameDocument'>) {
  const slots = useShellSlotsStore()
  return useCallback(
    async (id: string, kind: ProjectMemberKind, name: string): Promise<void> => {
      const board = kind === 'board' ? renameOpenBoard(id, name) : null
      if (board) {
        await board
        return
      }
      const title = slots
        ? KEPT_APPS.map((app) => slots.value(app, 'title')).find(
            (shown) => shown?.hasDocument && shown.id === id,
          )
        : undefined
      if (title?.editable) {
        const refusal = title.onRename(name)
        if (refusal) throw new Error(refusal)
        return
      }
      const base = (await library.readLibrary()).documents[id]?.document.revisionId ?? ''
      await library.renameDocument(id, name, base)
    },
    [library, slots],
  )
}
