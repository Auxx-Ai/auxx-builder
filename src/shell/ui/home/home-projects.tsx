import { AppWindow, ChevronRight, FolderKanban, FolderPlus, Plus } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../../../ui/lib/utils'
import { NewInFolderBadge } from '../../../ui/project-folders/new-in-folder-view'
import { RowContextMenu } from '../../../ui/row-menu'
import { newWindowOffered, openInNewWindow } from '../../document-windows'
import { FOCUS, StageLink } from './parts'
import type { OfferedProject } from './project-types'

/** A recent project: its name and status label (Bidding, Awarded, In progress, Closed). */
export interface HomeProject {
  id: string
  name: string
  status?: string
  open(): void
}

const chipClass = (on: boolean) =>
  cn(
    'flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors pointer-coarse:h-11 [&_svg]:size-3.5 [&_svg]:shrink-0',
    on
      ? 'border-white bg-white text-[#16202b]'
      : 'border-white/20 bg-white/8 text-white/85 hover:bg-white/15',
    FOCUS,
  )

/** One choice of the switch: pressed while Home shows it. */
function Chip({ on, className, onClick, ...button }: ComponentProps<'button'> & { on: boolean }) {
  return (
    <button
      type="button"
      {...button}
      aria-pressed={on}
      className={cn(chipClass(on), className)}
      onClick={(event) => {
        // One half out of the row comes into it.
        event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        onClick?.(event)
      }}
    />
  )
}

/**
 * The switch over the doors: all work, a recent project, or the project single files could be
 * (H27). One line at any width: the choices scroll sideways, New project stays.
 */
export function HomeSwitch({
  projects,
  offer,
  shown,
  phone,
  onShow,
  onNew,
  onAll,
}: {
  projects: readonly HomeProject[]
  offer: Pick<OfferedProject, 'id' | 'name'> | null
  /** The id of the project shown; null: all work. */
  shown: string | null
  phone: boolean
  onShow: (id: string | null) => void
  onNew: () => void
  onAll: () => void
}) {
  const all = projects.length > 0 && (
    <StageLink
      className="shrink-0 text-white/60 pointer-coarse:h-11"
      aria-label="All projects in the library"
      onClick={onAll}
    >
      All projects <ChevronRight className="-ms-1" />
    </StageLink>
  )
  return (
    <div role="group" aria-label="Projects" className="mb-3 flex items-center gap-1">
      {/* The padding keeps the focus outline, which the scrolling would cut off. */}
      <div className="-m-1 flex min-w-0 items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
        <Chip on={shown === null} onClick={() => onShow(null)} data-testid="home-all-work">
          All work
        </Chip>
        {projects.map(({ id, name }) => (
          <ProjectMenu key={id} projectId={id}>
            <Chip on={shown === id} onClick={() => onShow(id)} data-home-project={id}>
              <FolderKanban />
              <span className="max-w-52 truncate">{name}</span>
              {/* PF6: files new in the project's bound folders. */}
              <NewInFolderBadge projectId={id} />
            </Chip>
          </ProjectMenu>
        ))}
        {offer && (
          <Chip
            on={shown === offer.id}
            className="border-dashed"
            onClick={() => onShow(offer.id)}
            data-testid="home-offer"
          >
            <FolderPlus />
            <span className="max-w-52 truncate">{offer.name}?</span>
          </Chip>
        )}
        {phone && all}
      </div>
      <StageLink
        className="ms-1 shrink-0 justify-center pointer-coarse:h-11"
        aria-label={phone ? 'New project' : undefined}
        onClick={onNew}
        data-testid="home-new-project"
      >
        <Plus /> {!phone && 'New project'}
      </StageLink>
      {!phone && all}
    </div>
  )
}

/**
 * A project's right-click menu: Open in new window, where windows are offered (desktop, the web;
 * never the embed). Elsewhere the project as it is.
 */
function ProjectMenu({ projectId, children }: { projectId: string; children: ReactNode }) {
  if (!newWindowOffered()) return <>{children}</>
  return (
    <RowContextMenu
      entries={[
        {
          label: 'Open in new window',
          icon: <AppWindow />,
          onSelect: () => void openInNewWindow({ kind: 'project', projectId }),
        },
      ]}
    >
      {children}
    </RowContextMenu>
  )
}
