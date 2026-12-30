/**
 * A project's Sheets tab with no sheet to show: laid over the view's "No sheets" stand-in page
 * (`PROJECT_EMPTY_PAGE_ID`), which takes no markup. An empty register offers Bring in drawings…
 * (intake, as the Sheets section's Add PDFs…; PDFs dropped here go there too) and Add a PDF
 * document… (kept whole as a member of the project, a contract or a sketch, then opened), and lists
 * the PDFs already kept whole, which hold drawings but are no sheets; a filter that matches none
 * offers Show all sheets.
 */
import { FileStack } from 'lucide-react'
import { useRef } from 'react'
import { type ProjectDocument, visibleMembers } from '../../persistence/project-document'
import type { PdfDocument } from '../model/document'
import { PROJECT_EMPTY_PAGE_ID } from '../store/project-view'
import type { ProjectSheetTab } from '../app/project-sheet-tab'
import { useFileDropTarget } from '../../shell/ui/file-drop/targets'
import { Button } from '../../ui/components/button'
import { toast } from '../../ui/components/sonner'
import { useProjectFileActions } from '../../ui/project-home/project-files'
import {
  intakePdfsOf,
  pickPdfFiles,
  projectSheetsIntake,
  runProjectIntake,
} from '../../ui/project-intake/intake-ui'

/** The project's PDFs kept whole: no register sheet reads them, so this view is their way in. */
export const wholePdfsOf = (project: Pick<ProjectDocument, 'members'> | null | undefined) =>
  project ? visibleMembers(project).filter((member) => (member.kind ?? 'pdf') === 'pdf') : []

/** Whether `view` shows only the "No sheets" stand-in. */
export const isEmptySheetsView = (view: Pick<PdfDocument, 'pages'> | null): boolean =>
  view?.pages.length === 1 && view.pages[0].id === PROJECT_EMPTY_PAGE_ID

export function ProjectSheetsEmpty({
  tab,
  onOpenDocument,
}: {
  tab: Pick<ProjectSheetTab, 'projectId' | 'project' | 'setFilter'>
  /** Opens a PDF of the library as a tab (the document Add a PDF document added). */
  onOpenDocument: (documentId: string) => void
}) {
  const { projectId } = tab
  const project = tab.project()
  const fileActions = useProjectFileActions(projectId)
  const root = useRef<HTMLDivElement>(null)
  const intake = projectSheetsIntake()
  const filtered = !!project?.sheets?.length
  const whole = wholePdfsOf(project)

  const bringIn = (files: readonly File[]) => {
    if (!intake || !files.length) return
    void runProjectIntake(projectId, intakePdfsOf(files), intake).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : 'The PDFs could not be added.')
    })
  }
  const addDocuments = (files: readonly File[]) =>
    void fileActions.addDocuments(files).then((ids) => {
      const first = ids?.[0]
      if (!first) return
      if (ids.length > 1)
        toast.info(`${ids.length} PDFs were added to ${project?.name || 'the project'}.`)
      onOpenDocument(first)
    })

  useFileDropTarget(
    root,
    !filtered &&
      !!intake && {
        accepts: ['pdf'],
        label: `Add sheets to ${project?.name || 'the project'}`,
        onDrop: (files) => bringIn(files),
      },
  )

  return (
    <div
      ref={root}
      data-project-sheets-empty=""
      className="absolute inset-0 z-[calc(var(--z-control-toolbar)+1)] flex items-center justify-center bg-background p-6"
    >
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <FileStack className="size-8 text-muted-foreground" aria-hidden />
        {filtered ? (
          <>
            <p className="font-medium text-sm">No sheets match this filter</p>
            <Button onClick={() => tab.setFilter({})}>Show all sheets</Button>
          </>
        ) : (
          <>
            <p className="font-medium text-sm">No sheets yet</p>
            <p className="text-muted-foreground text-sm">
              Bring in drawings or a spec book to split them into the project’s sheets. A contract
              or a sketch can be added as a PDF document instead.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {intake && (
                <Button variant="info" onClick={() => void pickPdfFiles().then(bringIn)}>
                  Bring in drawings…
                </Button>
              )}
              <Button onClick={() => void pickPdfFiles().then(addDocuments)}>
                Add a PDF document…
              </Button>
            </div>
            {intake && <p className="text-muted-foreground text-xs">or drop PDFs here</p>}
            {whole.length ? (
              <div className="flex flex-col items-center gap-1 pt-2">
                <p className="text-muted-foreground text-sm">
                  This project’s PDFs, kept whole, open on their own:
                </p>
                {whole.map((member) => (
                  <Button
                    key={member.documentId}
                    variant="link"
                    onClick={() => onOpenDocument(member.documentId)}
                  >
                    {member.fileName}
                  </Button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
