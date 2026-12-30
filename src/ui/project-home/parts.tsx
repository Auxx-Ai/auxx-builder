/**
 * Small pieces the project's Home and the rail's Items share (project Home, H1 to H3): a document
 * row, a card, the tape stripe, Show all, an empty line and the formats they use.
 */
import { Box, Calculator, FileText, LayoutDashboard } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import { RAMPS } from '../../shell/ui/app-switcher'
import { Button } from '../components/button'
import { cn } from '../lib/utils'
import type { ProjectRow } from '../project-workspace'

/** One step of the project's history, labelled (the tab's shared project editor). */
export type ProjectEdit = (
  label: string,
  change: (current: ProjectDocument) => ProjectDocument,
) => void

export const KIND_ICONS = {
  pdf: FileText,
  design: Box,
  estimate: Calculator,
  board: LayoutDashboard,
} as const

export const formatMoney = (value: number, currency = 'USD') => {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value)
  } catch {
    return `${Math.round(value)} ${currency}`
  }
}

export const formatDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  // A plain date ("2026-11-04") is that day where the reader is, not UTC midnight.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00` : iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}

export function DocumentRow({
  row,
  selected,
  detail,
  onOpen,
}: {
  row: ProjectRow
  selected?: boolean
  detail?: ReactNode
  onOpen: () => void
}) {
  const Icon = KIND_ICONS[row.kind]
  return (
    <button
      type="button"
      data-project-row={row.id}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent [&_svg]:size-3.5 [&_svg]:shrink-0',
        selected && 'bg-accent',
      )}
      onClick={onOpen}
    >
      <Icon />
      <span className="min-w-0 flex-1 truncate">{row.name}</span>
      {detail !== undefined ? (
        <span className="shrink-0 text-muted-foreground tabular-nums">{detail}</span>
      ) : (
        <span className="shrink-0 text-muted-foreground">{formatDate(row.modifiedAt)}</span>
      )}
    </button>
  )
}

export function Card({
  title,
  children,
  wide,
  action,
  stripe,
  className,
  ref,
}: {
  title: string
  children: ReactNode
  wide?: boolean
  /** Beside the title (Open, Add, New). */
  action?: ReactNode
  /** The project's tape ramp along the card's top edge (the overview's hero). */
  stripe?: boolean
  /** Classes of the card (its grid placement, `flex-1` in a column). */
  className?: string
  /** The section (a drop target: Home's Sheets tile). */
  ref?: Ref<HTMLElement>
}) {
  return (
    // `mt-0!`: the app's global `section + section` margin (styles.css) would push every card after
    // the first down inside its grid cell, so cards of one row would not match in height.
    <section
      ref={ref}
      aria-label={title}
      className={cn(
        'relative mt-0! flex min-w-0 flex-col gap-0.5 overflow-hidden rounded-xl border border-border bg-background p-3 shadow-xs',
        stripe && 'pt-4',
        wide && 'md:col-span-2',
        className,
      )}
    >
      {stripe && <TapeStripe className="absolute inset-x-0 top-0" />}
      <div className="mb-1 flex min-h-7 items-center justify-between gap-2 px-1">
        <h2 className="truncate text-sm font-semibold">{title}</h2>
        {action && <div className="-mt-2 -mr-2 flex shrink-0 items-center gap-0.5">{action}</div>}
      </div>
      {children}
    </section>
  )
}

/** The overview's accents: the PDF app's tape ramp (`RAMPS.pdf`), warm, as the E-180 cassette. */
export const PROJECT_RAMP = RAMPS.pdf

/** The ramp's five bands, thin, side by side down the edge of a card. */
export function TapeStripe({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('flex h-1.5 flex-col', className)}>
      {PROJECT_RAMP.map((color) => (
        <span key={color} className="flex-1" style={{ background: color }} />
      ))}
    </div>
  )
}

/**
 * Under a card's rows when it shows only the first `limit` of `count`: Show all, then Show fewer,
 * so cards of one row keep one height until asked.
 */
export function ShowAll({
  count,
  limit,
  all,
  onToggle,
}: {
  count: number
  limit: number
  all: boolean
  onToggle: () => void
}) {
  if (count <= limit) return null
  return (
    <Button variant="ghost" size="xs" className="mt-auto self-start" onClick={onToggle}>
      {all ? 'Show fewer' : `Show all ${count}`}
    </Button>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="px-2 py-1 text-xs text-muted-foreground">{children}</p>
)
