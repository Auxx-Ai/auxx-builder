/**
 * The overview's figure tiles (project overview design): a label, one large figure, a line under
 * it and a small dot chart, a column of dots per part (the sheets of a discipline, the items of a
 * status), in one band of the project's tape ramp. The figure and labels keep the text's colours;
 * the dots alone carry the band. Each column names its part and count as its tooltip. The whole
 * tile opens where the figure is listed; Open (↗) is its button for the keyboard and assistive
 * technology, and its click reaches the tile's.
 */
import { ArrowUpRight } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { IconButton } from '../components/icon-button'
import { cn } from '../lib/utils'

/** One column of a tile's dot chart. */
export interface KpiPart {
  label: string
  value: number
}

/** Dots a column holds at most: the largest part fills it, the others in proportion. */
const DOT_ROWS = 5

/** Columns a tile shows at most (the largest parts kept in their order). */
const MAX_COLUMNS = 8

export function KpiTile({
  label,
  value,
  detail,
  parts,
  color,
  onOpen,
  openLabel,
  ref,
  testId,
}: {
  label: string
  value: ReactNode
  detail?: ReactNode
  parts: readonly KpiPart[]
  /** The tile's band of the ramp. */
  color: string
  onOpen?: () => void
  /** Open's accessible name and tooltip. */
  openLabel?: string
  /** The tile (a drop target: the Sheets tile takes PDFs as drawings). */
  ref?: Ref<HTMLElement>
  testId?: string
}) {
  return (
    <section
      ref={ref}
      aria-label={label}
      data-testid={testId}
      onClick={onOpen}
      className={cn(
        'mt-0! flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-background p-3 shadow-xs',
        onOpen && 'cursor-pointer transition-colors hover:bg-accent/50',
      )}
    >
      <div className="flex min-h-7 items-center justify-between gap-2 px-1">
        <h2 className="truncate text-sm font-semibold">{label}</h2>
        {onOpen && (
          <IconButton
            label={openLabel ?? `Open ${label.toLowerCase()}`}
            size="icon-xs"
            className="-mt-2 -mr-2"
          >
            <ArrowUpRight />
          </IconButton>
        )}
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 px-1">
        <div className="flex min-w-0 flex-col">
          <span className="text-2xl leading-tight font-semibold tabular-nums">{value}</span>
          {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
        </div>
        <DotColumns parts={parts} color={color} />
      </div>
    </section>
  )
}

/** The dot chart: a column per part, bottom-aligned, the empty dots in the muted fill. */
function DotColumns({ parts, color }: { parts: readonly KpiPart[]; color: string }) {
  const shown = parts.filter((part) => part.value > 0).slice(0, MAX_COLUMNS)
  if (!shown.length) return null
  const max = Math.max(...shown.map((part) => part.value))
  return (
    <div className="flex shrink-0 items-end gap-0.5" data-kpi-dots>
      {shown.map((part) => {
        const filled = Math.max(1, Math.round((part.value / max) * DOT_ROWS))
        return (
          <span
            key={part.label}
            title={`${part.label}: ${part.value}`}
            className="flex flex-col-reverse gap-0.5 py-0.5"
          >
            {Array.from({ length: DOT_ROWS }, (_, index) => (
              <span
                key={index}
                className="size-1.5 rounded-full bg-muted"
                style={index < filled ? { background: color } : undefined}
              />
            ))}
          </span>
        )
      })}
    </div>
  )
}
