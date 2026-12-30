import type { ReactNode } from 'react'
import { cn } from '../lib/utils'

/**
 * The Tailwind group names a row may declare for `RowSlideActions` (copied from AuxxAI's
 * `row-slide-actions.tsx`). A closed union: Tailwind cannot generate `group-hover/${name}` from a
 * runtime value, so each class is written out here; a new consumer adds its name and its classes.
 */
export type RowSlideActionsGroup = 'cmd-item' | 'row'

const SLIDE_CLASSES: Record<RowSlideActionsGroup, string> = {
  'cmd-item': 'group-hover/cmd-item:translate-x-0 group-focus-within/cmd-item:translate-x-0',
  row: 'group-hover/row:translate-x-0 group-focus-within/row:translate-x-0',
}

/**
 * A row's hover-revealed actions that slide in from its end edge, over the row's trailing text
 * (a check, a count) instead of beside it, so the title never moves. The cluster is parked at
 * `translate-x-full` against the row's padding box and sizes itself to its buttons; the row
 * declares the matching `group/<name>` with `relative overflow-hidden` (`CommandDetailItem` does
 * for its `slideActions`). A short gradient lets the title slide under it. `static`: in the row's
 * flow, always shown (rows that always show their actions).
 */
export function RowSlideActions({
  group,
  static: isStatic = false,
  children,
  className,
}: {
  /** The group the row declared, without `group/`: `cmd-item` for a row of `group/cmd-item`. */
  group: RowSlideActionsGroup
  /** In the row's flow, always shown. */
  static?: boolean
  children: ReactNode
  className?: string
}) {
  if (isStatic)
    return <div className={cn('ml-auto flex items-center gap-0.5', className)}>{children}</div>
  return (
    <div
      data-row-slide-actions=""
      className={cn(
        'absolute inset-y-0 right-0 flex translate-x-full items-center transition-transform duration-200 ease-out motion-reduce:transition-none',
        SLIDE_CLASSES[group],
        className,
      )}
    >
      <div className="h-full w-4 bg-gradient-to-r from-transparent to-accent/50 dark:to-[#404754]/50" />
      {/* pe-1: the row's own end padding, so the last action lands where the trailing content was. */}
      <div className="flex h-full items-center gap-0.5 bg-accent/50 pe-1 dark:bg-[#404754]/50">
        {children}
      </div>
    </div>
  )
}
