import { cva, type VariantProps } from 'class-variance-authority'
import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/utils'

const noticeVariants = cva('flex items-start gap-1.5 px-2.5 py-1 text-xs', {
  variants: {
    tone: {
      warning:
        'border-(--severity-warning-border) bg-(--severity-warning-bg) text-(--severity-warning-fg)',
      info: 'border-(--severity-info-border) bg-(--severity-info-bg) text-(--severity-info-fg)',
      neutral: 'border-border bg-muted text-muted-foreground',
      error: 'border-destructive/30 bg-destructive/10 text-destructive',
    },
    /** `band`: edge to edge between two parts of a panel. `box`: a rounded box of its own. */
    layout: {
      band: 'border-y',
      box: 'rounded-md border',
    },
  },
  defaultVariants: { tone: 'warning', layout: 'band' },
})

const ICONS = { warning: TriangleAlert, info: Info, neutral: Info, error: CircleAlert }

export interface NoticeProps extends VariantProps<typeof noticeVariants> {
  children: ReactNode
  /** A short action after the text; usually a `Button` with `variant="link"`. */
  action?: ReactNode
  className?: string
}

/** A short message in a panel: what needs attention, in one of the severity tones. */
export function Notice({
  tone = 'warning',
  layout = 'band',
  action,
  className,
  children,
}: NoticeProps) {
  const Icon = ICONS[tone ?? 'warning']
  return (
    <div
      data-slot="notice"
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(noticeVariants({ tone, layout }), className)}
    >
      <Icon aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  )
}
