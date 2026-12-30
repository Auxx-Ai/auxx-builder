/**
 * The shared parts of the app's pickers (MEP pickers, recommendation 5B: one picker, `TypeSelect`
 * extended, the select control's `picker` drawn alike): a row's badge, the chosen mark, the context
 * line under the search box, the trigger's state chip, the Compact and List rows with their detail,
 * badge and reason (a row that cannot be chosen, greyed, its reason on the row), and the grouping
 * of a list under its headings.
 */
import { Check } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge } from './components/badge'
import { CommandDetailItem, CommandItem } from './components/command'
import { cn } from './lib/utils'

/** The badges that state what the app chose or recommends read in the info tone; others neutral. */
const INFO_BADGES: ReadonlySet<string> = new Set(['Preferred', 'Auto'])

/** A badge's tone: info for "Preferred" and "Auto", neutral otherwise. */
export const pickerBadgeTone = (text: string): 'info' | 'neutral' =>
  INFO_BADGES.has(text) ? 'info' : 'neutral'

/** A row's or the trigger's badge ("Preferred", "Auto", "Chosen by you"); nothing for no text. */
export function PickerBadge({
  text,
  ...data
}: { text?: string } & Record<`data-${string}`, string>) {
  if (!text) return null
  return (
    <Badge tone={pickerBadgeTone(text)} {...data}>
      {text}
    </Badge>
  )
}

/** The chosen row's mark at a List row's end, as the Compact list's check. */
export const PICKER_CHOSEN_MARK = (
  <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-blue-800 bg-info">
    <Check className="size-2.5! text-white" strokeWidth={4} />
  </span>
)

/** The muted line under the search box naming what the choice is for. */
export function PickerContext({ children }: { children: ReactNode }) {
  return (
    <div
      data-picker-context=""
      className="border-b border-border/50 px-3 py-1.5 text-[11px] text-muted-foreground dark:border-[#323842]/80"
    >
      {children}
    </div>
  )
}

/** A reason's text on a row: the warning color, so it reads as why the row is greyed. */
function ReasonText({ reason, className }: { reason: string; className?: string }) {
  return (
    <span
      data-picker-reason=""
      className={cn('min-w-0 truncate text-xs text-(--severity-warning-fg)', className)}
    >
      {reason}
    </span>
  )
}

type DetailItemProps = ComponentProps<typeof CommandDetailItem>

/**
 * A Compact row: the mark, the name, the inline `secondary` (or, for a row that cannot be chosen,
 * its `reason` in its place), then the badge and the muted `detail` at the row's end. A row with a
 * reason is disabled.
 */
export function PickerCompactRow({
  reason,
  badge,
  detail,
  secondary,
  trailing,
  disabled,
  ...props
}: DetailItemProps & {
  reason?: string | undefined
  badge?: string | undefined
  detail?: string | undefined
}) {
  const end =
    badge || detail || trailing ? (
      <>
        <PickerBadge text={badge} />
        {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
        {trailing}
      </>
    ) : undefined
  return (
    <CommandDetailItem
      {...props}
      disabled={disabled || !!reason}
      {...(reason ? { 'data-picker-disabled': '' } : {})}
      secondary={reason ? <ReasonText reason={reason} /> : secondary}
      trailing={end}
    />
  )
}

/** The List rows' and Icons tiles' class: the sheet picker's small corners and accent fill. */
export const PICKER_LIST_ROW_CLASS =
  'rounded-md px-1 py-1 gap-2 hover:bg-accent data-[selected=true]:ring-0 data-[selected=true]:bg-accent dark:data-[selected=true]:bg-accent'

/**
 * A List row: the picture, the name over its second line (the `secondary`, or a row's `reason` in
 * the warning color), then the badge and the chosen mark. A row with a reason is disabled.
 */
export function PickerListRow({
  picture,
  name,
  secondary,
  reason,
  badge,
  chosen,
  disabled,
  className,
  ...props
}: Omit<ComponentProps<typeof CommandItem>, 'children'> & {
  picture: ReactNode
  name: string
  secondary?: ReactNode
  reason?: string | undefined
  badge?: string | undefined
  chosen: boolean
}) {
  return (
    <CommandItem
      {...props}
      disabled={disabled || !!reason}
      {...(reason ? { 'data-picker-disabled': '' } : {})}
      className={cn(PICKER_LIST_ROW_CLASS, className)}
    >
      {picture}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{name}</span>
        {reason ? (
          <ReasonText reason={reason} />
        ) : (
          secondary && <span className="truncate text-xs text-muted-foreground">{secondary}</span>
        )}
      </span>
      <PickerBadge text={badge} />
      {chosen && PICKER_CHOSEN_MARK}
    </CommandItem>
  )
}

/** One heading's run of a picker list; `heading` undefined: no heading. */
export interface PickerGroup<T> {
  heading: string | undefined
  items: T[]
}

/**
 * `items` under their headings, the headings in order of first appearance, each heading's items in
 * list order; items without a heading form a group of their own where the first of them stands.
 */
export function pickerGroups<T>(
  items: readonly T[],
  headingOf: (item: T) => string | undefined,
): PickerGroup<T>[] {
  const byHeading = new Map<string | undefined, PickerGroup<T>>()
  for (const item of items) {
    const heading = headingOf(item) || undefined
    let group = byHeading.get(heading)
    if (!group) {
      group = { heading, items: [] }
      byHeading.set(heading, group)
    }
    group.items.push(item)
  }
  return [...byHeading.values()]
}
