/**
 * The controls every app's project panel or section shows for a document's project: the line naming
 * the document's home when the shown project only references it and the other projects referencing
 * it ("Referenced in"), and the menu item Show project ▸. The state is the shell's
 * (`src/shell/document-set.ts`); the apps only say which document and which projects.
 */
import { Files } from 'lucide-react'
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './components/dropdown-menu'

interface ProjectChoice {
  id: string
  name: string
}

function ProjectButtons({
  projects,
  onShow,
}: {
  projects: readonly ProjectChoice[]
  onShow: (projectId: string) => void
}) {
  return projects.map((project, index) => (
    <span key={project.id} className="min-w-0">
      <button
        type="button"
        className="truncate underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => onShow(project.id)}
      >
        {project.name || 'Untitled project'}
      </button>
      {index < projects.length - 1 && ','}
    </span>
  ))
}

/**
 * "Belongs to H" (the document's home, when the shown project only references it) and "Referenced
 * in A, B" (the other projects referencing it), each project a button that shows it.
 */
export function ProjectReferencesLine({
  home,
  referencedIn,
  onShow,
}: {
  home: ProjectChoice | null
  referencedIn: readonly ProjectChoice[]
  onShow: (projectId: string) => void
}) {
  if (!home && !referencedIn.length) return null
  return (
    <div
      data-testid="project-references"
      className="flex min-w-0 flex-wrap items-baseline gap-x-1 px-3 py-1 text-xs text-muted-foreground"
    >
      {home && (
        <>
          <span>Belongs to</span>
          <ProjectButtons projects={[home]} onShow={onShow} />
        </>
      )}
      {home && referencedIn.length > 0 && <span aria-hidden>·</span>}
      {referencedIn.length > 0 && (
        <>
          <span>Referenced in</span>
          <ProjectButtons projects={referencedIn} onShow={onShow} />
        </>
      )}
    </div>
  )
}

/**
 * Show project ▸ (the projects holding `documentId`, the shown one checked), for a project panel's
 * or section's menu; nothing when the document is in one project or none.
 */
export function DocumentProjectMenuItems({
  documentId,
  projects,
  shownProjectId,
  onShow,
}: {
  documentId: string | null
  projects: readonly ProjectChoice[]
  shownProjectId: string | null
  onShow: (projectId: string) => void
}) {
  if (!documentId || projects.length < 2) return null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Files />
        Show project
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup value={shownProjectId ?? ''} onValueChange={onShow}>
          {projects.map((project) => (
            <DropdownMenuRadioItem key={project.id} value={project.id}>
              {project.name || 'Untitled project'}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
