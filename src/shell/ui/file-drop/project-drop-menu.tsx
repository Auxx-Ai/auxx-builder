import { FileText, FolderKanban } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../../../ui/components/dropdown-menu'

/** PDFs dropped on an app while a project is shown, and where they were dropped. */
export interface ProjectDropRequest {
  x: number
  y: number
  files: readonly File[]
}

/**
 * The menu at the drop point of PDFs dropped on an app while a project is shown (as the design
 * canvas's): Add to the project (copied into the library as its members, as a drop on Home does) or
 * Library only (the app's own drop: stored in the library and opened). Focus starts on the first
 * row; Escape or a click elsewhere drops nothing.
 */
export function ProjectDropMenu({
  request,
  projectName,
  onProject,
  onLibrary,
  onClose,
}: {
  /** Null: closed. */
  request: ProjectDropRequest | null
  projectName: string
  onProject: (files: readonly File[]) => void
  onLibrary: (files: readonly File[]) => void
  onClose: () => void
}) {
  const contentRef = useRef<HTMLDivElement | null>(null)
  const tile = useTileWindow()
  // Focus on the first row, so Enter takes it (the menu opens without a key).
  useEffect(() => {
    if (!request) return
    const win = tile.window
    const frame = win.requestAnimationFrame(() =>
      contentRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
    )
    return () => win.cancelAnimationFrame(frame)
  }, [request, tile])
  if (!request) return null
  const { files } = request
  const title = files.length === 1 ? files[0].name : `${files.length} PDFs`
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{ position: 'fixed', left: request.x, top: request.y, width: 1, height: 1 }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        aria-label="Dropped files"
        data-testid="project-drop-menu"
        // The trigger is a point, not a control: focus stays where the work is.
        onCloseAutoFocus={(event) => event.preventDefault()}
        ref={contentRef}
      >
        <DropdownMenuLabel className="max-w-72 truncate">{title}</DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={() => {
            onClose()
            onProject(files)
          }}
        >
          <FolderKanban />
          <span className="max-w-64 truncate">Add to {projectName}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            onClose()
            onLibrary(files)
          }}
        >
          <FileText />
          Library only
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
