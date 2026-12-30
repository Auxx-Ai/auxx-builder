/**
 * A split command of the action bar (reused by the builder's sessions in `SG-3`): the main part
 * runs the command, an optional count pill after its text says how much it would do, and the ▾ part
 * opens a menu of related commands. Both parts are `ActionBarButton`s, so they share the bar's
 * size, look and tooltip.
 *
 * - With a count of 0 (`count === 0`) the main part shows no pill and opens the menu instead of
 *   running: there is nothing for the click to do (G6).
 * - `hint` replaces the main part's tooltip with a card (the counts, what stays the same), shown
 *   below the button; `onHoverChange` tells the caller the pointer or focus is on the main part
 *   (the page preview, G6).
 * - The menu is a list of entries, each with its own shortcut and description; a caller appends
 *   entries (the special tools of `SG-4`) and marks separators.
 * - A switch as the main part (Detect): `pressed` shows it on, as the bar's switches
 *   (`aria-pressed`), and `text` names what is chosen; entries with `checked` are the ▾'s options,
 *   the chosen one checked (`menuitemcheckbox`).
 */
import { ChevronDown } from 'lucide-react'
import { Fragment, type ReactNode, useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { cn } from '../../ui/lib/utils'
import { ActionBarButton } from './editor-action-status'
import { MenuIcon } from './menu-labels'

/** One entry of the ▾ menu. */
export interface ActionBarSplitMenuEntry {
  /** Stable id (`data-split-entry`). */
  id: string
  label: string
  /** A shortcut chip at the right ("SN"). */
  shortcut?: string
  /** A second, muted line. */
  description?: string
  /** The command's colour icon id (or an element), drawn at the menus' 16 px (CI6, `actionIcon`). */
  icon?: unknown
  /** A separator above it. */
  separator?: boolean
  /** Why it is unavailable now, or null/absent. */
  disabledReason?: string | null
  /** One option of several (DO4): checked while chosen. Absent: a command. */
  checked?: boolean
  run(): void
  /** The pointer or focus came onto (true) or left (false) the entry (its preview); absent: none. */
  onHoverChange?(hover: boolean): void
}

export interface ActionBarSplitButtonProps {
  /** The main part's accessible name and text ("Simplify"). */
  label: string
  /** The main part's visible text when it differs from `label` ("Detect · Outline"). */
  text?: ReactNode
  /** The main part is a switch, shown pressed while on (`aria-pressed`); absent: a command. */
  pressed?: boolean
  /** The command's colour icon id (or an element), drawn at the bar's size (CI3, `actionIcon`). */
  icon?: unknown
  /** The pill after the text; 0: none, and the main part opens the menu. Absent: no pill. */
  count?: number
  /** The keys of the main command (shown in its tooltip; the hint card shows its own). */
  barKey?: string | readonly string[]
  /** Runs the main command. */
  onRun(): void
  /** The ▾ part's accessible name ("More ways to simplify"). */
  menuLabel: string
  entries: readonly ActionBarSplitMenuEntry[]
  /** A card in place of the main part's tooltip (the hover hint). */
  hint?: ReactNode
  /** The pointer or focus came onto (true) or left (false) the main part. */
  onHoverChange?(hover: boolean): void
  /** Why the command is unavailable: both parts disabled with it. */
  disabledReason?: string
  /** `data-selection-command` and similar on the main part; the ▾ gets `<id>-menu`. */
  commandId?: string
  className?: string
}

export function ActionBarSplitButton({
  label,
  text,
  pressed,
  icon,
  count,
  barKey,
  onRun,
  menuLabel,
  entries,
  hint,
  onHoverChange,
  disabledReason,
  commandId,
  className,
}: ActionBarSplitButtonProps) {
  const [open, setOpen] = useState(false)
  const idle = count === 0
  // The menu's 16 px icon column (CI6), kept on every row once any entry has an icon.
  const iconColumn = entries.some((entry) => entry.icon != null)
  const hover = (on: boolean) => onHoverChange?.(on)
  return (
    <span
      className={cn('action-bar-split inline-flex items-center', className)}
      role="group"
      aria-label={label}
      data-split-command={commandId}
    >
      <ActionBarButton
        label={label}
        text={
          <>
            {text ?? label}
            {!!count && (
              <span
                className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-semibold tabular-nums text-background"
                data-split-count={count}
                aria-hidden
              >
                {count}
              </span>
            )}
          </>
        }
        icon={icon}
        barKey={barKey}
        pressed={pressed}
        disabledReason={disabledReason}
        className="rounded-r-none"
        side="bottom"
        {...(hint && !idle ? { tooltipContent: hint } : {})}
        {...(commandId ? { 'data-selection-command': commandId } : {})}
        aria-haspopup={idle ? 'menu' : undefined}
        onPointerEnter={() => hover(true)}
        onPointerLeave={() => hover(false)}
        onFocus={() => hover(true)}
        onBlur={() => hover(false)}
        onClick={() => {
          hover(false)
          if (idle) setOpen(true)
          else onRun()
        }}
      />
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <ActionBarButton
            label={menuLabel}
            icon={<ChevronDown />}
            iconOnly
            disabledReason={disabledReason}
            // The ▾ reads as one button with a pressed main part, without being a switch itself.
            pressedLook={pressed}
            className="-ml-px rounded-l-none"
            {...(commandId ? { 'data-selection-command': `${commandId}-menu` } : {})}
            aria-haspopup="menu"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56" data-split-menu={commandId}>
          {entries.map((entry) => (
            <Fragment key={entry.id}>
              {entry.separator && <DropdownMenuSeparator />}
              <SplitMenuEntry entry={entry} iconColumn={iconColumn} />
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

/**
 * One entry of the ▾: a command, or an option checked while chosen (`checked`, DO4). With
 * `iconColumn` it starts with the 16 px icon column (`MenuIcon`, CI6), empty without an icon.
 */
export function SplitMenuEntry({
  entry,
  iconColumn = entry.icon != null,
}: {
  entry: ActionBarSplitMenuEntry
  iconColumn?: boolean
}) {
  const body = (
    <>
      {iconColumn && <MenuIcon icon={entry.icon} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span>{entry.label}</span>
        {entry.description && (
          <span className="text-xs text-muted-foreground">{entry.description}</span>
        )}
      </span>
      {entry.shortcut && <DropdownMenuShortcut>{entry.shortcut}</DropdownMenuShortcut>}
    </>
  )
  const shared = {
    'aria-label': entry.label,
    'data-split-entry': entry.id,
    disabled: !!entry.disabledReason,
    title: entry.disabledReason ?? undefined,
    onSelect: entry.run,
    ...(entry.onHoverChange
      ? {
          onPointerEnter: () => entry.onHoverChange!(true),
          onPointerLeave: () => entry.onHoverChange!(false),
          onFocus: () => entry.onHoverChange!(true),
          onBlur: () => entry.onHoverChange!(false),
        }
      : {}),
  }
  return entry.checked === undefined ? (
    <DropdownMenuItem {...shared}>{body}</DropdownMenuItem>
  ) : (
    // Two lines: the items' rounding, not the checkbox item's pill.
    <DropdownMenuCheckboxItem {...shared} checked={entry.checked} className="rounded-2xl">
      {body}
    </DropdownMenuCheckboxItem>
  )
}
