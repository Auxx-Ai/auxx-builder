import { Fragment } from 'react'
import { actionIcon } from '../../ui/colour-icons/action-icon'
import { Kbd, KbdGroup } from '../../ui/components/kbd'
import { DisabledReasonIcon } from '../../ui/disabled-reason-icon'
import { cn } from '../../ui/lib/utils'

/**
 * One space-separated part of a shortcut as a key: `⌘/Ctrl` the platform modifier (⌘ on Mac,
 * Ctrl elsewhere), `Alt` the Option or Alt key, anything else as written. Shared by menu rows and
 * the ribbon's shortcut badges (`ribbon-badge.tsx`).
 */
export function shortcutKey(part: string, index: number) {
  if (part === '⌘/Ctrl') return <Kbd key={index} shortcut="meta" />
  if (part === 'Alt') return <Kbd key={index} shortcut="alt" />
  if (part === 'Enter') return <Kbd key={index} shortcut="enter" />
  if (part === 'Delete' || part === 'Backspace') return <Kbd key={index} shortcut="delete" />
  return <Kbd key={index}>{part}</Kbd>
}

/**
 * A row's shortcut as keys: `⌘/Ctrl` becomes the platform modifier (⌘ on Mac, Ctrl elsewhere) and
 * every other space-separated part one key (`WL`, `⇧`, `Z`, `Delete`). Alternatives (`L or ML`)
 * are separate key groups with a plain "or" between them.
 */
export function ShortcutKeys({
  shortcut,
  variant = 'outline',
  className,
}: {
  shortcut: string
  variant?: 'outline' | 'ghost'
  className?: string
}) {
  const alternatives = shortcut.split(' or ')
  const group = (keys: string, index: number) => (
    <KbdGroup
      key={index}
      variant={variant}
      size="sm"
      className={cn(alternatives.length === 1 && 'ml-auto', '[&_svg]:size-2.5!', className)}
      aria-hidden="true"
    >
      {keys.split(' ').map(shortcutKey)}
    </KbdGroup>
  )
  if (alternatives.length === 1) return group(shortcut, 0)
  return (
    <span
      className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground/80"
      aria-hidden="true"
    >
      {alternatives.map((keys, index) => (
        <Fragment key={index}>
          {index > 0 && <span>or</span>}
          {group(keys, index)}
        </Fragment>
      ))}
    </span>
  )
}

/**
 * A menu or command search entry's label on one line; while the entry is disabled with a reason,
 * the warning icon that shows it follows, before the shortcut.
 */
export function ActionLabel({ action }: { action: { label: string; disabledReason?: string } }) {
  if (!action.disabledReason) return <>{action.label}</>
  return (
    <>
      {/* The reason sits right after the label; what follows (a shortcut) keeps to the right. */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0">{action.label}</span>
        <DisabledReasonIcon reason={action.disabledReason} />
      </span>
    </>
  )
}

/** The menus' icon column, in px (CI6): every row of a menu draws its command's icon at this size. */
export const MENU_ICON_SIZE = 16

/**
 * A menu row's icon column (CI6): the command's colour icon id drawn at `MENU_ICON_SIZE` (a generic
 * control's Lucide component, CI7, at the same size). A row without an icon keeps the column's
 * space, so the labels of a menu stay aligned.
 */
export function MenuIcon({ icon }: { icon?: unknown }) {
  return (
    <span
      className="pointer-events-none flex size-4 shrink-0 items-center justify-center"
      data-menu-icon={typeof icon === 'string' && icon ? icon : ''}
      aria-hidden="true"
    >
      {actionIcon(icon, MENU_ICON_SIZE)}
    </span>
  )
}
