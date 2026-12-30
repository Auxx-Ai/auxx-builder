import { ChevronRight } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useSectionStateScope } from './components/section-state-scope'
import { cn } from './lib/utils'
import { useSectionStore } from './section-state'

/**
 * Whether a group is open: inside an Inspector's `SectionStateScope` the user's choice saved under
 * `<scope>/<stateId>` (per browser, like a `Section`), else local state; `reveal` opens it for this
 * mount while true, and a click by the user clears that and saves the choice. A new `askKey` counts as
 * a new mount: the group is asked again, in the same render, so no frame shows the last one's answer.
 */
export function useGroupOpen(
  stateId: string,
  defaultOpen: boolean,
  reveal: boolean,
  askKey?: string,
): [boolean, (open: boolean) => void] {
  const scope = useSectionStateScope()
  const key = scope ? `${scope.name}/${stateId}` : undefined
  const saved = useSectionStore(scope?.store, (value) => (key ? value?.[key] : undefined))
  const [local, setLocal] = useState(defaultOpen)
  const [session, setSession] = useState<boolean | undefined>(reveal ? true : undefined)
  const [askedFor, setAskedFor] = useState(askKey)
  if (askedFor !== askKey) {
    setAskedFor(askKey)
    setLocal(defaultOpen)
    setSession(reveal ? true : undefined)
  }
  useEffect(() => {
    if (reveal) setSession(true)
  }, [reveal])
  const open = session ?? (scope ? (saved ?? defaultOpen) : local)
  const set = (next: boolean) => {
    setSession(undefined)
    if (scope && key) scope.store.choose(key, next, defaultOpen)
    else setLocal(next)
  }
  return [open, set]
}

/**
 * A titled, collapsible group of rows inside a `FieldPanel` (a crop's Extents): a full-width header
 * row laid out as a row's label (the mark slot, an optional `icon`, the title), so its title starts
 * where the row names do, with a chevron after it, then its `FieldPanelRow`s. It draws its own divider above (overlapping the
 * row before it, whose bottom border the panel's `auto` rule may have stripped) and below when
 * rows follow; the last row inside it has none. "Last" is no `data-slot` sibling after it, since the
 * panel renders its label resizer and error badge after its children. As the panel's first or last item it takes no
 * divider on that side and reaches the panel's edge over its `py-0.5`, so the header's full-width
 * hover follows the panel's rounded corners (`rounded-2xl` less the 1 px border).
 */
export function FieldPanelGroup({
  title,
  stateId,
  defaultOpen = false,
  reveal = false,
  askKey,
  forceOpen = false,
  count,
  icon,
  lead,
  dataProps,
  children,
}: {
  title: string
  /** `data-*` attributes on the group's element (a feature's DOM contract: `data-wall-end-group`). */
  dataProps?: Readonly<Record<`data-${string}`, string>>
  /** A small picture before the title, as a row's `icon`: 12 px, muted. */
  icon?: ReactNode
  /**
   * A control at the header's start, before the title and beside the toggle rather than in it (a
   * heading's checkbox). The title moves to where a row with a 24 px lead has its name.
   */
  lead?: ReactNode
  /** How many rows it holds, after the title. */
  count?: number
  /** The id the open state is remembered under (default: the title). */
  stateId?: string
  defaultOpen?: boolean
  /** Opens the group while true (its item selected on the canvas). */
  reveal?: boolean
  /** What `reveal` is the answer for (a selection): a new one asks it again (`useGroupOpen`). */
  askKey?: string
  /** Open while true whatever its state (a search matching its rows); its state comes back after. */
  forceOpen?: boolean
  children: ReactNode
}) {
  const [chosen, setOpen] = useGroupOpen(stateId ?? title, defaultOpen, reveal, askKey)
  const open = forceOpen || chosen
  const header = (
    <button
      type="button"
      data-slot={lead == null ? 'field-group-header' : undefined}
      aria-expanded={open}
      className={cn(
        // Above the label resizer, as action rows: the header has no line to drag.
        'relative z-20 flex min-h-7 w-full items-center gap-1 ps-2 text-left text-xs text-primary-600',
        'hover:bg-primary-200/40 focus-visible:outline-none focus-visible:bg-primary-200/40 dark:hover:bg-white/5 dark:focus-visible:bg-white/5',
        // At the panel's edges: the padding it covers kept inside, the corners rounded.
        'group-first/field-group:rounded-t-[15px] group-first/field-group:pt-0.5',
        'group-[:not(:has(~[data-slot]))]/field-group:group-data-[state=closed]/field-group:rounded-b-[15px]',
        'group-[:not(:has(~[data-slot]))]/field-group:group-data-[state=closed]/field-group:pb-0.5',
        lead != null && 'ps-9',
      )}
      onClick={() => setOpen(!chosen)}
    >
      {/* Shown by `field-panel.css` with the panel's other mark slots, so the title lines up. */}
      {lead == null && <span data-slot="field-row-mark" />}
      {icon && (
        <span
          data-slot="field-row-icon"
          className="inline-flex shrink-0 text-muted-foreground opacity-70 [&_svg]:size-3!"
        >
          {icon}
        </span>
      )}
      {title}
      {count !== undefined && <span className="opacity-70">{count}</span>}
      <ChevronRight
        aria-hidden
        className={cn('size-3.5 opacity-60 transition-transform', open && 'rotate-90')}
      />
    </button>
  )
  return (
    <div
      {...dataProps}
      data-slot="field-group"
      data-state={open ? 'open' : 'closed'}
      className={cn(
        'group/field-group -mt-px border-t dark:border-[#404754]/20',
        'first:-mt-0.5 first:border-t-0',
        // Last item: no row, group or note after it (the panel's resizer and badge come later).
        '[&:has(~[data-slot])]:border-b [&:not(:has(~[data-slot]))]:-mb-0.5',
      )}
    >
      {lead == null ? (
        header
      ) : (
        <div className="relative">
          {header}
          <div className="absolute inset-y-0 start-2 flex items-center">{lead}</div>
        </div>
      )}
      {open && (
        <div
          data-slot="field-group-body"
          className="border-t dark:border-t-[#404754]/20 group-[:not(:has(~[data-slot]))]/field-group:pb-0.5 [&>[data-slot=field-row]:last-child]:border-b-0"
        >
          {children}
        </div>
      )}
    </div>
  )
}
