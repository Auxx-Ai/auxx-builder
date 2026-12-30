import type { ReactNode } from 'react'
import { Glasses, Lightbulb } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { DisabledReasonIcon } from './disabled-reason-icon'
import { cn } from './lib/utils'
import { ShortcutKeys } from '../shell/ui/menu-labels'
import { StatusBarItem } from '../shell/ui/status-bar'
import { HIDE_ISOLATE_LABEL, hiddenCountText, REVEAL_HIDDEN_LABEL } from './hide-isolate-text'

/**
 * The Hide/Isolate and Reveal Hidden parts of the bottom bar, shared by Auxx Builder and Auxx PDF.
 * Each app keeps its own menu sections (the builder's categories, the PDF's sheet lines and
 * conditions) and hands them in as children; these parts import neither app.
 */

export {
  HIDE_ISOLATE_LABEL,
  hiddenCountText,
  hideIsolateButtonText,
  REVEAL_HIDDEN_FRAME_LABEL,
  REVEAL_HIDDEN_LABEL,
} from './hide-isolate-text'

/** A Hide/Isolate command as the menu lists it; the builder's resolved actions fit it as they are. */
export interface HideIsolateCommand {
  id: string
  label: string
  shortcut?: string
  disabled?: boolean
  disabledReason?: string
  /** A separator above it (Reset). */
  separator?: boolean
  run: () => void
}

/** The commands at the top of the Hide/Isolate menu, with their disabled reason and keys. */
export function HideIsolateCommandItems({ actions }: { actions: readonly HideIsolateCommand[] }) {
  return actions.map((action) => (
    <div key={action.id}>
      {action.separator && <DropdownMenuSeparator />}
      <DropdownMenuItem
        disabled={action.disabled}
        data-hide-isolate-action={action.id}
        onSelect={action.run}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0">{action.label}</span>
          <DisabledReasonIcon reason={action.disabled ? action.disabledReason : undefined} />
        </span>
        {action.shortcut && <ShortcutKeys shortcut={action.shortcut} className="ml-0" />}
      </DropdownMenuItem>
    </div>
  ))
}

export interface HideIsolateButtonProps {
  /** What the open view or tab hides; above 0 with `active` the button reads "· n hidden". */
  count: number
  /** Something is hidden: the accent colour and the count. */
  active: boolean
  tooltip: string
  /** The menu's items: the commands and the app's own sections. */
  children: ReactNode
  onOpenChange?: (open: boolean) => void
  /** Walk and sheets in the builder. */
  disabled?: boolean
  disabledReason?: string
  testId?: string
  /** The menu's minimum width class. */
  menuClassName?: string
  /** The icon without the "Hide/Isolate" label (the builder's bottom bar); the count stays. */
  iconOnly?: boolean
}

/** The bottom bar's Hide/Isolate button and its menu. */
export function HideIsolateButton({
  count,
  active,
  tooltip,
  children,
  onOpenChange,
  disabled = false,
  disabledReason,
  testId,
  menuClassName = 'min-w-64',
  iconOnly = false,
}: HideIsolateButtonProps) {
  return (
    <DropdownMenu {...(onOpenChange ? { onOpenChange } : {})}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <StatusBarItem
          aria-label={HIDE_ISOLATE_LABEL}
          data-testid={testId}
          tooltip={tooltip}
          disabledReason={disabled ? disabledReason : undefined}
          disabled={disabled}
          data-active={active ? 'true' : undefined}
          className={cn(active && 'text-accent-600 hover:text-accent-600')}
        >
          <Glasses aria-hidden="true" />
          {/* Below 800 px (the footer's narrow breakpoint) only the icon and the count stay. */}
          {!iconOnly && <span className="max-[800px]:hidden">{HIDE_ISOLATE_LABEL}</span>}
          {active && (
            <span>
              {!iconOnly && <span className="max-[800px]:hidden"> · </span>}
              {hiddenCountText(count)}
            </span>
          )}
        </StatusBarItem>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className={menuClassName}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface RevealHiddenToggleProps {
  on: boolean
  onToggle: () => void
  disabled?: boolean
  disabledReason?: string
  testId?: string
}

/** The Reveal Hidden lightbulb, in the comparison colour while on. */
export function RevealHiddenToggle({
  on,
  onToggle,
  disabled = false,
  disabledReason,
  testId,
}: RevealHiddenToggleProps) {
  return (
    <StatusBarItem
      aria-label={REVEAL_HIDDEN_LABEL}
      aria-pressed={on}
      data-testid={testId}
      tooltip="Reveal hidden (RH)"
      disabledReason={disabled ? disabledReason : undefined}
      disabled={disabled}
      data-active={on ? 'true' : undefined}
      className={cn(on && 'text-comparison-600 hover:text-comparison-600')}
      onClick={onToggle}
    >
      <Lightbulb aria-hidden="true" />
    </StatusBarItem>
  )
}

export interface StatusNoticeProps {
  text: string
  /** The notice's button, such as "Show all cabinets". */
  action?: { label: string; run: () => void; disabledReason?: string }
  /** State attributes for tests and styles (`data-hidden-category-notice`, …). */
  data?: Record<`data-${string}`, string>
}

/** A notice in the bottom bar ("New cabinet is in a hidden category") with its button. */
export function StatusNotice({ text, action, data }: StatusNoticeProps) {
  return (
    <span role="status" className="flex min-w-0 items-stretch text-foreground" {...data}>
      <span className="self-center truncate px-2.5">{text}</span>
      {action && (
        <StatusBarItem disabledReason={action.disabledReason} onClick={action.run}>
          {action.label}
        </StatusBarItem>
      )}
    </span>
  )
}
