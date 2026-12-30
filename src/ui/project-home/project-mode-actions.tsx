/**
 * Project mode's entries outside the PDF app: Export as PDF… (one file) and Export as PDFs, one per
 * sheet…, through the lent PDF chunk (`src/platform/project-mode.ts`); Export project archive… and
 * Import project archive… on desktop (`./project-archive.ts`); and the lent Add to project… dialog
 * for a library PDF. Used by the Sheets grid, project Home and the library.
 */
import { Archive, Ellipsis, FileDown, Files, FolderInput } from 'lucide-react'
import { type ComponentType, type ReactNode, useEffect, useState } from 'react'
import { usePlatform } from '../../platform/platform-context'
import {
  type ProjectModeAddToProjectProps,
  type ProjectModeExportRequest,
  projectMode,
} from '../../platform/project-mode'
import { Button } from '../components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { toast } from '../components/sonner'
import {
  exportProjectArchive,
  importProjectArchive,
  projectArchivesAvailable,
} from './project-archive'

/** Whether project mode's entries are offered here (the PDF chunk lent). */
export const projectModeOffered = (): boolean => !!projectMode()

/** Export as PDF through the lent PDF chunk (a toast when nothing lent it). */
export async function exportProjectSheetsLent(request: ProjectModeExportRequest): Promise<void> {
  const load = projectMode()
  if (!load) {
    toast.error('Export as PDF is not available here.')
    return
  }
  try {
    await (await load()).exportProjectSheets(request)
  } catch {
    toast.error('The PDF app could not be loaded. Try again.')
  }
}

/**
 * The menu items of a project's export: Export as PDF…, Export as PDFs, one per sheet… and on
 * desktop Export project archive…. `sheetIds`: the sheets shown (the Sheets grid's filter);
 * absent: every sheet. `flush`: the open project tab's store flush (before an archive). Nothing
 * when nothing lent the PDF chunk.
 */
export function ProjectExportMenuItems({
  projectId,
  sheetIds,
  flush,
}: {
  projectId: string
  sheetIds?: readonly string[]
  flush?: () => Promise<unknown>
}) {
  const { documentFiles } = usePlatform()
  if (!projectModeOffered()) return null
  const run = (split: ProjectModeExportRequest['split']) =>
    void exportProjectSheetsLent({ projectId, split, ...(sheetIds ? { sheetIds } : {}) })
  return (
    <>
      <DropdownMenuItem onSelect={() => run('one')} data-testid="project-export-pdf">
        <FileDown /> Export as PDF…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => run('perSheet')} data-testid="project-export-pdfs">
        <Files /> Export as PDFs, one per sheet…
      </DropdownMenuItem>
      {projectArchivesAvailable(documentFiles) && (
        <DropdownMenuItem
          onSelect={() =>
            void exportProjectArchive({ documentFiles, projectId, ...(flush ? { flush } : {}) })
          }
          data-testid="project-export-archive"
        >
          <Archive /> Export project archive…
        </DropdownMenuItem>
      )}
    </>
  )
}

/**
 * A ⋯ button with the project's export items (`ProjectExportMenuItems`), for a card's header such
 * as Home's Drawings, and under them the caller's own items (`extra`: the overview's Show next
 * step). Nothing when neither is offered.
 */
export function ProjectExportMenu({
  projectId,
  flush,
  extra,
}: {
  projectId: string
  flush?: () => Promise<unknown>
  /** Items of the caller's own; a falsy value is none. */
  extra?: ReactNode
}) {
  const exports = projectModeOffered()
  if (!exports && !extra) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={exports ? 'Export the project’s sheets' : 'More'}
          data-testid="project-export-menu"
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ProjectExportMenuItems projectId={projectId} {...(flush ? { flush } : {})} />
        {exports && extra ? <DropdownMenuSeparator /> : null}
        {extra}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Import project archive… (desktop): reads an archive picked in the Open dialog, then `onImported`
 * with the project's id. Nothing on the web.
 */
export function ImportProjectArchiveMenuItem({
  onImported,
}: {
  onImported?: (projectId: string) => void
}) {
  const { documentFiles } = usePlatform()
  if (!projectArchivesAvailable(documentFiles)) return null
  return (
    <DropdownMenuItem
      onSelect={() =>
        void importProjectArchive({ documentFiles, ...(onImported ? { onImported } : {}) })
      }
      data-testid="project-import-archive"
    >
      <FolderInput /> Import project archive…
    </DropdownMenuItem>
  )
}

/**
 * The lent Add to project… dialog for library PDF `documentId` (null: closed). The PDF chunk loads
 * on first open; nothing while it loads.
 */
export function LentAddToProjectDialog({
  documentId,
  onClose,
  onAdded,
}: {
  documentId: string | null
  onClose: () => void
  onAdded?: (projectId: string) => void
}) {
  const [Dialog, setDialog] = useState<ComponentType<ProjectModeAddToProjectProps> | null>(null)
  useEffect(() => {
    if (!documentId || Dialog) return
    const load = projectMode()
    if (!load) return
    let live = true
    load().then(
      (mode) => live && setDialog(() => mode.AddToProjectDialog),
      () => {
        if (!live) return
        toast.error('The PDF app could not be loaded. Try again.')
        onClose()
      },
    )
    return () => {
      live = false
    }
  }, [documentId, Dialog, onClose])
  if (!documentId || !Dialog) return null
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      documentId={documentId}
      {...(onAdded ? { onAdded } : {})}
    />
  )
}
