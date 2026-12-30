import { actionIcon } from '../../ui/colour-icons/action-icon'
import { IconButton } from '../../ui/components/icon-button'
import type { BoardCommands } from './use-board-commands'

/**
 * The board-wide commands of a board's strip beside the canvas: Clip plan and the References
 * panel's toggle, which shows the selected clip's count of references not placed. The per-clip ones
 * (References (n), Arrange references, Align to edge) are in the selection bar.
 */
export function BoardReferencesControls({ commands }: { commands: BoardCommands }) {
  const { references, clipPlan } = commands
  const count = references.count
  return (
    <>
      <IconButton
        label="Clip plan"
        tooltip="Clip a plan to a zone with a margin, or to a polygon"
        size="icon-xs"
        data-board-clip-plan=""
        onClick={() => clipPlan.setOpen(true)}
      >
        {actionIcon('board-clip', 14)}
      </IconButton>
      <IconButton
        label={references.open ? 'Hide References' : 'Show References'}
        tooltip={
          count
            ? `References: ${count} of the selected clip not placed`
            : 'References: the views the selected clip’s callouts name'
        }
        size="icon-xs"
        aria-pressed={references.open}
        data-board-references-toggle=""
        className="relative"
        onClick={() => references.setOpen((open) => !open)}
      >
        {actionIcon('references', 14)}
        {count ? (
          <span
            className="-top-0.5 -right-0.5 absolute min-w-3.5 rounded-full bg-primary px-0.5 text-[9px] text-primary-foreground leading-3.5 tabular-nums"
            data-board-references-count={count}
          >
            {count}
          </span>
        ) : null}
      </IconButton>
    </>
  )
}
