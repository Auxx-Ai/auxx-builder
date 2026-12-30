import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '../lib/utils'

const badgeVariants = cva(
  'inline-flex h-4.5 shrink-0 items-center gap-0.5 rounded-sm px-1 text-[11px] tabular-nums whitespace-nowrap [&_svg]:size-3',
  {
    variants: {
      tone: {
        neutral: 'bg-muted text-muted-foreground',
        warning: 'bg-(--severity-warning-bg) text-(--severity-warning-fg)',
        info: 'bg-(--severity-info-bg) text-(--severity-info-fg)',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

/** A small status chip beside a row's text: a count of warnings, a short state. */
export function Badge({
  tone,
  className,
  ...props
}: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ tone }), className)} {...props} />
}
