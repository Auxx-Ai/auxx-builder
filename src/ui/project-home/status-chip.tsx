/**
 * The project's status beside its name on Home (project Home; `PH-5`'s Home side): Bidding until a
 * bid is Won, then Awarded, both derived (`deriveStatus`); In progress and Closed set by hand from
 * the chip's menu, Automatic going back to the derived status (`setProjectStatus`).
 */
import { ChevronDown } from 'lucide-react'
import { PDF_ONLY } from '../../config/app-edition'
import type { ProjectDocument } from '../../persistence/project-document'
import { setProjectStatus } from '../../persistence/project-records'
import { deriveStatus, type ProjectStatus } from '../../project-records/records'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { cn } from '../lib/utils'
import type { ProjectEdit } from './parts'

const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = {
  bidding: 'Bidding',
  awarded: 'Awarded',
  inProgress: 'In progress',
  closed: 'Closed',
}

const TONES: Readonly<Record<ProjectStatus, string>> = {
  bidding: 'border-border text-muted-foreground',
  awarded: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  inProgress: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400',
  closed: 'border-border bg-muted text-muted-foreground',
}

export function ProjectStatusChip({
  project,
  outcomes,
  edit,
}: {
  project: ProjectDocument
  /** The project's estimates' outcome states (their headers' `bid.status`). */
  outcomes: readonly (string | undefined)[]
  edit: ProjectEdit
}) {
  const status = deriveStatus(project, outcomes)
  const automatic = deriveStatus({ job: project.job }, outcomes)
  const set = (next: ProjectStatus | undefined) =>
    edit('Set project status', (current) => setProjectStatus(current, next))
  // Automatic is the radio group's `auto` (no status set by hand).
  const item = (value: ProjectStatus | 'auto', label: string) => (
    <DropdownMenuRadioItem key={value} value={value}>
      {label}
    </DropdownMenuRadioItem>
  )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-project-status={status}
          title={
            project.status ? 'Set by hand' : `From the ${PDF_ONLY ? 'job' : 'bids and the job'}`
          }
          className={cn(
            'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-medium [&_svg]:size-3',
            TONES[status],
          )}
        >
          {PROJECT_STATUS_LABELS[status]}
          <ChevronDown />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={project.status ?? 'auto'}
          onValueChange={(value) => set(value === 'auto' ? undefined : (value as ProjectStatus))}
        >
          {item('auto', `Automatic (${PROJECT_STATUS_LABELS[automatic]})`)}
          <DropdownMenuSeparator />
          {item('inProgress', PROJECT_STATUS_LABELS.inProgress)}
          {item('closed', PROJECT_STATUS_LABELS.closed)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
