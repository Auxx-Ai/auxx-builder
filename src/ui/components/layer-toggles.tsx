/**
 * A row's layer toggles, as in a CAD layer list: an eye (shown, hidden, dimmed) and a lock (can or
 * cannot be selected on the page), each a ghost icon button whose color says its state. A group's
 * row (a folder, a set, a section header) shows `mixed` when its rows differ; its click turns them
 * all one way. They sit in `LayerToggleColumns` at the row's end, so they line up from row to row
 * at any depth.
 */
import { Eye, EyeClosed, EyeOff, Lock, LockOpen } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { cn } from '../lib/utils'
import { IconButton } from './icon-button'

/** An eye's state: `mixed` on a group whose rows differ. */
export type LayerVisibility = 'shown' | 'hidden' | 'dimmed' | 'mixed'

/** A lock's state: `mixed` on a group whose rows differ. */
export type LayerLock = 'locked' | 'unlocked' | 'mixed'

/** The state of a group over its rows' states (`mixed` when they differ; `fallback` when none). */
export function groupState<T extends string>(states: readonly T[], fallback: T): T | 'mixed' {
  if (!states.length) return fallback
  return states.every((state) => state === states[0]) ? states[0] : 'mixed'
}

/** The color of a toggle in each state (tokens with a light and a dark value). */
const TONE = {
  on: 'text-info hover:text-info',
  off: 'text-muted-foreground/50 hover:text-foreground',
  dimmed: 'text-[var(--severity-warning-fg)] hover:text-[var(--severity-warning-fg)]',
  mixed:
    'text-info/70 hover:text-info after:absolute after:right-0.5 after:bottom-0.5 after:size-1.5 after:rounded-full after:bg-current',
  locked:
    'bg-[var(--lock-bar-bg)] text-[var(--lock-bar-ink)] hover:bg-[var(--lock-bar-hover)] hover:text-[var(--lock-bar-ink)]',
  unlocked: 'text-muted-foreground/40 hover:text-foreground',
}

const TOGGLE_CLASS = 'relative size-6 shrink-0 [&_svg]:size-3.5'

/** `data-*` hooks of a toggle's button (tests, styles). */
/**
 * What a click makes a three-state eye: Shown, Dimmed, Hidden, Shown again. Alt goes straight to
 * Hidden. Without `dims` there is no Dimmed. A mixed group goes to Hidden.
 */
export function nextVisibility(
  state: LayerVisibility,
  alt = false,
  dims = true,
): 'shown' | 'dimmed' | 'hidden' {
  if (state === 'hidden') return 'shown'
  return state === 'shown' && dims && !alt ? 'dimmed' : 'hidden'
}

/** What a three-state eye's tooltip says a click does. */
export function nextVisibilityText(state: LayerVisibility, name: string, dims = true): string {
  if (state === 'mixed') return `Some of ${name} is hidden: click to hide all`
  const next = nextVisibility(state, false, dims)
  if (next === 'shown') return `Show ${name}`
  return next === 'dimmed' ? `Dim ${name} (Alt-click: hide)` : `Hide ${name}`
}

export type LayerToggleData = { [key: `data-${string}`]: string | boolean | undefined }

/**
 * The eye of a row named `name`. `onToggle` gets the click (Alt for a third state, as the
 * Conditions' dim). `tooltip` replaces the default text, which says what a click does.
 */
export function VisibilityToggle({
  state,
  name,
  onToggle,
  tooltip,
  disabledReason,
  data,
}: {
  state: LayerVisibility
  name: string
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void
  tooltip?: string
  disabledReason?: string
  data?: LayerToggleData
}) {
  const shown = state === 'shown'
  const text =
    tooltip ??
    (state === 'shown'
      ? `Hide ${name}`
      : state === 'mixed'
        ? `Some of ${name} is hidden: click to hide all`
        : `Show ${name}`)
  return (
    <IconButton
      size="icon-xs"
      // A stable name, pressed while shown (as the switch it replaces); the tooltip says the click.
      label={`Show ${name}`}
      tooltip={text}
      disabledReason={disabledReason}
      aria-pressed={state === 'mixed' ? 'mixed' : shown}
      data-layer-visibility={state}
      {...data}
      className={cn(
        TOGGLE_CLASS,
        state === 'shown'
          ? TONE.on
          : state === 'dimmed'
            ? TONE.dimmed
            : state === 'mixed'
              ? TONE.mixed
              : TONE.off,
      )}
      onClick={(event) => {
        event.stopPropagation()
        onToggle(event)
      }}
    >
      {state === 'hidden' ? <EyeOff /> : state === 'dimmed' ? <EyeClosed /> : <Eye />}
    </IconButton>
  )
}

/** The lock of a row named `name`: locked, its objects are drawn and counted but not selected. */
export function LockToggle({
  state,
  name,
  onToggle,
  tooltip,
  data,
}: {
  state: LayerLock
  name: string
  onToggle: () => void
  tooltip?: string
  data?: LayerToggleData
}) {
  const locked = state === 'locked'
  const text =
    tooltip ??
    (locked
      ? `${name} is locked: drawn and counted, not selected on the page. Click to unlock`
      : state === 'mixed'
        ? `Some of ${name} is locked: click to lock all`
        : `Lock ${name}: its objects cannot be selected on the page`)
  return (
    <IconButton
      size="icon-xs"
      label={`Lock ${name}`}
      tooltip={text}
      aria-pressed={state === 'mixed' ? 'mixed' : locked}
      data-layer-lock={state}
      {...data}
      className={cn(
        TOGGLE_CLASS,
        locked ? TONE.locked : state === 'mixed' ? TONE.mixed : TONE.unlocked,
      )}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      {state === 'unlocked' ? <LockOpen /> : <Lock />}
    </IconButton>
  )
}

/** An empty toggle's place, so the columns after it stay lined up. */
export function LayerToggleSlot() {
  return <span aria-hidden="true" className="size-6 shrink-0" />
}

/**
 * The toggle columns at a row's end (a `TreeRow`'s `trailing`), after a hairline: the same
 * columns on every row of a list, so they line up.
 */
export function LayerToggleColumns({ children }: { children: ReactNode }) {
  return (
    <span data-layer-toggles="" className="flex shrink-0 items-center border-l pl-0.5">
      {children}
    </span>
  )
}
