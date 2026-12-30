/**
 * The Fields dialog's Totals tab in a project. A total is the project's, in no sheet's setup, so
 * its edits are steps of the project's own history (`SetEditor`), and the tab has that history's
 * Undo and Redo: Edit › Undo goes to the sheet in front.
 *
 * The formula names what the project's setup and the sheet in front list (`TotalScopeLists`), as a read of
 * the workbook does across every scope. The unit system is the books', as the results' is.
 */
import { Redo2, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TakeoffUnitSystem } from '../../formula/result-units'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetEditor } from '../../persistence/set-editor'
import { takeoffPorts } from '../../takeoff/contract/ports'
import type { TakeoffBookTemplate } from '../../takeoff/contract/template'
import { TakeoffTotalsEditor } from '../../takeoff/totals-editor'
import { unitSystemOf } from '../../takeoff/workbook-setup'
import { IconButton } from '../../ui/components/icon-button'
import type { PdfDocument } from '../model/document'
import {
  addProjectTotal,
  editProjectTotal,
  moveProjectTotal,
  projectTotalContext,
  removeProjectTotal,
} from '../project/project-totals'
import { projectTakeoffOf } from '../project/takeoff-setup'

export type ProjectTotalsHistory = Pick<SetEditor, 'read' | 'edit' | 'undo' | 'subscribe'>

const NO_BOOKS: readonly TakeoffBookTemplate[] = []

export function ProjectTotalsPane({
  projectId,
  editor,
  document,
  onMessage,
}: {
  projectId: string
  editor: ProjectTotalsHistory
  /** The sheet in front: its lists, with the project's own. */
  document: PdfDocument
  onMessage(message: string | null): void
}) {
  const [project, setProject] = useState<ProjectDocument | null>(null)
  const [books, setBooks] = useState(NO_BOOKS)
  useEffect(() => {
    let current = true
    const read = () =>
      void editor.read(projectId).then(
        (next) => {
          if (current) setProject(next)
        },
        (error: unknown) => {
          if (current)
            onMessage(error instanceof Error ? error.message : 'The project cannot be read.')
        },
      )
    read()
    const stop = editor.subscribe((id) => {
      if (id === projectId) read()
    })
    return () => {
      current = false
      stop()
    }
    // `onMessage` is the dialog's own setter; the read hangs on the project.
  }, [editor, projectId])
  useEffect(() => {
    let current = true
    void takeoffPorts().then(async ({ reader }) => {
      const workbook = 'workbook' in reader ? (reader as { workbook?: BookReader }).workbook : null
      const held = await workbook?.templates(projectId)
      if (current && held) setBooks(held)
    })
    return () => {
      current = false
    }
  }, [projectId])
  const lists = useMemo(
    () => ({ fields: document.records.fields ?? [], folders: document.records.takeoffFolders }),
    [document.records.fields, document.records.takeoffFolders],
  )
  const context = useMemo(
    () => (project ? projectTotalContext(project, lists) : null),
    [project, lists],
  )
  const step = useCallback(
    async (label: string, change: (set: ProjectDocument) => ProjectDocument | string) => {
      const done = await editor.edit(projectId, label, change)
      if (!done.ok) return done.reason
      setProject(done.set)
      return null
    },
    [editor, projectId],
  )
  const back = async (redo: boolean) => {
    const done = await editor.undo(projectId, redo)
    if (done.ok) setProject(done.set)
    onMessage(done.ok ? null : done.reason)
  }
  if (!project || !context) return <div className="h-[min(75vh,38rem)]" aria-busy="true" />
  const system: TakeoffUnitSystem = unitSystemOf(books) ?? 'imperial'
  return (
    <TakeoffTotalsEditor
      level="project"
      totals={projectTakeoffOf(project).totals ?? []}
      context={context}
      system={system}
      resizeId="pdf-totals"
      className="h-[min(75vh,38rem)]"
      onMessage={onMessage}
      bookNameOf={(bookId) => books.find((book) => book.bookId === bookId)?.bookName}
      add={(input) => step('Add total', (set) => addProjectTotal(set, input, lists))}
      edit={(id, edit, label) => step(label, (set) => editProjectTotal(set, id, edit, lists))}
      remove={(id) => step('Delete total', (set) => removeProjectTotal(set, id))}
      move={(id, toIndex) => step('Move total', (set) => moveProjectTotal(set, id, toIndex))}
      actions={
        <>
          <IconButton
            size="icon-xs"
            label="Undo"
            tooltip="Undo the project’s last step"
            data-testid="takeoff-totals-undo"
            onClick={() => void back(false)}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            size="icon-xs"
            label="Redo"
            tooltip="Redo the project’s last step undone"
            data-testid="takeoff-totals-redo"
            onClick={() => void back(true)}
          >
            <Redo2 />
          </IconButton>
        </>
      }
    />
  )
}

interface BookReader {
  templates(projectId: string): Promise<readonly TakeoffBookTemplate[]>
}
