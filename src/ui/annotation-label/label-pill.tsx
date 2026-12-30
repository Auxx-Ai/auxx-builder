/**
 * The label as a pill (shared by DLB11): a small "A" in the label's color (the line's while it
 * follows the line) over its background, then the label as it reads; "Mixed" over differing labels;
 * a dashed "Add label…" without one; `placeholder` where the text is not shown (a drawing tool's
 * bar). In an action bar (`bar`) the bar field's box is around it: no pill, and the select's
 * chevron.
 */
import { ChevronDown } from 'lucide-react'
import { cn } from '../lib/utils'
import { MIXED_PLACEHOLDER } from '../measurement-field'
import { useLabelEnvironment } from './label-environment'
import { labelPillReading, labelSwatchStyle } from './label-model'
import type { LabelLookState, LabelPillProps } from './types'

/** The "A" of the pill. */
export function LabelSwatch({ look }: { look: LabelLookState | undefined }) {
  const { scope } = useLabelEnvironment()
  return (
    <span
      aria-hidden="true"
      {...{ [`data-${scope}-swatch`]: '' }}
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[11px] leading-none"
      style={labelSwatchStyle(look)}
    >
      A
    </span>
  )
}

export function LabelPill({ text, look, placeholder = 'Label', className, bar }: LabelPillProps) {
  const { scope } = useLabelEnvironment()
  const attribute = `data-${scope}-pill`
  const base = cn(
    'inline-flex max-w-full min-w-0 items-center gap-1.5 text-xs',
    bar ? 'w-full' : 'h-6 rounded-full px-2.5',
    className,
  )
  const chevron = bar && <ChevronDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
  const reading = labelPillReading(text, placeholder, MIXED_PLACEHOLDER)
  if (reading.kind === 'empty')
    return (
      <span
        {...{ [attribute]: 'empty' }}
        className={cn(base, 'text-muted-foreground', !bar && 'border border-dashed')}
      >
        <span className="min-w-0 flex-1 truncate">Add label…</span>
        {chevron}
      </span>
    )
  return (
    <span {...{ [attribute]: '' }} className={cn(base, !bar && 'border bg-muted/40 pl-1')}>
      <LabelSwatch look={look} />
      <span className={cn('min-w-0 flex-1 truncate', reading.mixed && 'text-muted-foreground')}>
        {reading.shown}
      </span>
      {chevron}
    </span>
  )
}
