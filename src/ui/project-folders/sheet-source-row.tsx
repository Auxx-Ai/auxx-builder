/**
 * The Inspector's Source file row on a project sheet: the PDF in a bound folder the sheet's current
 * revision came from (`sheetSourceView`), with **Show in folder** when the folder is bound on this
 * computer, **No longer in folder** (grey) when the file is gone and **Moved from …** when it
 * moved. Read-only: on the web and on a computer without the binding only the path shows.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { Button } from '../components/button'
import { toast } from '../components/sonner'
import { FieldPanelRow } from '../field-panel'
import { type SheetRevisionKey, sheetSourceView } from './sheet-source'
import { useProjectFolders } from './use-project-folders'

/** The sheet revision the row describes, with its project. */
export interface SheetSourceTarget extends SheetRevisionKey {
  project: Pick<ProjectDocument, 'documentId' | 'sourceFiles' | 'folderHints'>
}

export function SheetSourceRow({ target }: { target: SheetSourceTarget }) {
  const folders = useProjectFolders(target.project.documentId)
  const view = sheetSourceView(target.project, target, folders?.statuses ?? [])
  if (!view) return null
  const reveal = folders && view.reveal
  return (
    <FieldPanelRow
      title="Source file"
      description="The PDF in the project's folder that this revision was taken in from."
    >
      <span className="flex w-full min-w-0 flex-col" data-testid="pdf-sheet-source">
        <span className="flex min-w-0 items-center gap-1">
          <output
            aria-label="Source file"
            className={view.removed ? 'min-w-0 truncate text-muted-foreground' : 'min-w-0 truncate'}
            title={view.path}
          >
            {view.path}
          </output>
          {reveal && (
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0"
              data-testid="pdf-sheet-source-reveal"
              onClick={() =>
                void folders.host
                  .reveal(reveal.folderId, reveal.relativePath)
                  .catch((error: unknown) =>
                    toast.error(
                      error instanceof Error ? error.message : 'The file could not be shown.',
                    ),
                  )
              }
            >
              Show in folder
            </Button>
          )}
        </span>
        {view.removed && (
          <span className="text-xs text-muted-foreground" data-testid="pdf-sheet-source-removed">
            No longer in folder
          </span>
        )}
        {view.movedFrom && (
          <span
            className="min-w-0 truncate text-xs text-muted-foreground"
            title={view.movedFrom}
            data-testid="pdf-sheet-source-moved"
          >
            Moved from {view.movedFrom}
          </span>
        )}
      </span>
    </FieldPanelRow>
  )
}
