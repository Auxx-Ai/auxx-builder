import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../lib/utils'

export interface RailRowProps extends Omit<ComponentProps<'button'>, 'title' | 'value'> {
  /** The step of the sequence: a level, a range of levels. */
  lead: ReactNode
  /** What holds at that step. */
  value: ReactNode
  /** A warning line under the value. */
  note?: ReactNode
  /** At the row's end: the sheet it opens, "Here". */
  end?: ReactNode
  /** This step is where the user is: the rail is blue and the text stronger. */
  current?: boolean
}

/**
 * One step of a vertical sequence (levels up a building): a rail mark, the step, its value with an
 * optional note, and a short end label. A button, so each step can open what it names.
 */
export function RailRow({
  lead,
  value,
  note,
  end,
  current = false,
  className,
  ...props
}: RailRowProps) {
  return (
    <button
      type="button"
      data-slot="rail-row"
      data-current={current ? '' : undefined}
      className={cn(
        'grid min-h-6 w-full grid-cols-[4px_72px_minmax(0,1fr)_auto] items-stretch gap-x-1.5 rounded-sm px-1 py-0.5 text-left text-xs',
        'hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:hover:bg-transparent',
        className,
      )}
      {...props}
    >
      <span aria-hidden className={cn('w-1 rounded-full', current ? 'bg-info' : 'bg-border')} />
      <span
        className={cn(
          'self-center truncate text-[11px]',
          current ? 'font-medium text-foreground' : 'text-muted-foreground',
        )}
      >
        {lead}
      </span>
      <span className={cn('min-w-0 self-center tabular-nums', current && 'font-medium')}>
        {value}
        {note && (
          <span className="block text-[11px] leading-3.5 font-normal text-(--severity-warning-fg)">
            {note}
          </span>
        )}
      </span>
      {end && (
        <span className="self-center text-[10px] whitespace-nowrap text-muted-foreground">
          {end}
        </span>
      )}
    </button>
  )
}
