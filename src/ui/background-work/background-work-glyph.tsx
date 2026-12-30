/**
 * The compact face's mark (FLT15, FLT17), one look on the rail icon, the pill and a flying card: a
 * ring of the overall share, a spinner when it is not known, a check when all is done, a warning
 * when something asks to be looked at.
 */
import { Check, Loader2, TriangleAlert } from 'lucide-react'
import { cn } from '../lib/utils'
import type { BackgroundWorkSnapshot } from './store'

const RADIUS = 6.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export function BackgroundWorkGlyph({
  work,
  className,
}: {
  work: Pick<BackgroundWorkSnapshot, 'ending' | 'share'>
  className?: string
}) {
  if (work.ending === 'finished')
    return <Check aria-hidden className={cn('size-4 text-emerald-600', className)} />
  if (work.ending === 'attention')
    return <TriangleAlert aria-hidden className={cn('size-4 text-amber-600', className)} />
  if (work.share === null)
    return (
      <Loader2 aria-hidden className={cn('size-4 animate-spin text-muted-foreground', className)} />
    )
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn('size-4 -rotate-90', className)}
      data-background-work-ring={Math.round(work.share * 100)}
    >
      <circle
        cx="8"
        cy="8"
        r={RADIUS}
        fill="none"
        strokeWidth="2"
        className="stroke-muted-foreground/30"
      />
      <circle
        cx="8"
        cy="8"
        r={RADIUS}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - work.share)}
        className="stroke-info transition-[stroke-dashoffset]"
      />
    </svg>
  )
}

/** The dot of `AgentRailButton`: something asks to be looked at. */
export function BackgroundWorkDot() {
  return (
    <span
      aria-hidden
      data-background-work-dot=""
      className="absolute top-1 right-1 size-1.5 rounded-full bg-info ring-2 ring-background"
    />
  )
}
