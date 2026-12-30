/**
 * The source mark of a value, one in the slot of the override dot, the same in every place: a blue
 * dot (by hand or on the item), a zone or view icon (from a place), ƒ (a formula), a lock
 * (read-only), a muted compass (a measure, from the drawing), nothing (a plain default). The
 * estimate's sources (ECS3): a table (a rate table slot, set by the person), and muted a box (a
 * model query), a package (a package covers the line), a book (a cost book item). A Mixed selection
 * shows the bare count in a small circle. Both say their words on hover and to a screen reader
 * (F37). Given a `chain`, the mark is a button opening the value's chain in an anchored card.
 *
 * Neutral: no PDF imports. Callers map their data to `FieldSourceMarkKind` (the same words as the
 * resolver's `PdfFieldSourceMark`).
 */
import { type JSX, useState } from 'react'
import { anchoredPopoverClassName } from './components/anchored-card'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from './components/tooltip'
import { FieldChainView, type FieldChainViewProps } from './field-value-chain'
import { markGlyph } from './field-source-mark-glyph'
import type { FieldSourceMarkKind } from './field-source-mark-kind'
import { cn } from './lib/utils'

export type { FieldSourceMarkKind }
export { markGlyph }

export interface FieldSourceMarkProps {
  /** The source; null: a plain default, nothing shows (unless `count`). */
  mark: FieldSourceMarkKind | null
  /** Mixed sources: the count in the mark's place, "3 sources" on hover (F29, F37). */
  count?: number
  /** The accessible name and the tooltip ("Height: from zone Podium"). */
  label: string
  /** The value's chain, asked for when the card opens. Absent: the mark is only a mark. */
  chain?: () => FieldChainViewProps
  className?: string
  /**
   * A plain default has no mark, yet its chain is what tells a field's, a family's and a condition's
   * value apart (F28): with this and `chain`, a faint dot shows while the row is hovered or focused
   * and opens it. Nothing at rest.
   */
  revealWhenNone?: boolean
  /** Open from outside (a mark elsewhere asking for this one's chain); absent: its own state. */
  open?: boolean
  onOpenChange?(open: boolean): void
}

/** A mark that opens nothing is a named picture to a screen reader. */
const IMAGE_ROLE = { role: 'img' } as const

/** The mark's accessible name and tooltip: a bare count says what it counts. */
export const markWords = (label: string, count: number | undefined): string =>
  count === undefined ? label : `${label} (${count} sources)`

/** A link leads elsewhere (the zone, Edit condition), so the card closes with it. */
const closingOnLink = (view: FieldChainViewProps, close: () => void): FieldChainViewProps => {
  const closing = <T extends { onOpen: () => void }>(link: T): T => ({
    ...link,
    onOpen: () => {
      close()
      link.onOpen()
    },
  })
  return {
    ...view,
    rows: view.rows.map((row) =>
      row.link || row.links
        ? {
            ...row,
            link: row.link && closing(row.link),
            links: row.links?.map(closing),
          }
        : row,
    ),
    blocked: view.blocked && {
      ...view.blocked,
      actions: view.blocked.actions.map((action) => ({
        ...action,
        onRun: () => {
          close()
          action.onRun()
        },
      })),
    },
  }
}

/** The mark, or null for a plain default. */
export function FieldSourceMark({
  mark,
  count,
  label,
  chain,
  className,
  revealWhenNone = false,
  open: openFromOutside,
  onOpenChange,
}: FieldSourceMarkProps): JSX.Element | null {
  const [openHere, setOpenHere] = useState(false)
  const open = openFromOutside ?? openHere
  const setOpen = (next: boolean) => {
    setOpenHere(next)
    onOpenChange?.(next)
  }
  const none = mark === null && count === undefined
  const words = markWords(label, count)
  if (none && !(revealWhenNone && chain)) return null
  const shared = {
    'data-slot': 'field-row-override',
    'data-field-source-mark': count !== undefined ? 'count' : (mark ?? 'none'),
    'aria-label': words,
    className: cn(
      'inline-flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-full',
      // Before the row is hovered, a plain default shows nothing; a device without hover keeps it.
      none &&
        !open &&
        'opacity-0 group-hover/field-row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
      chain && 'cursor-pointer hover:bg-accent',
      className,
    ),
  } as const
  const glyph = (
    <span aria-hidden="true" className="inline-flex items-center">
      {markGlyph(mark, count)}
    </span>
  )
  if (!chain)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span {...shared} {...IMAGE_ROLE}>
            {glyph}
          </span>
        </TooltipTrigger>
        <TooltipContent>{words}</TooltipContent>
      </Tooltip>
    )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              {...shared}
              // The mark sits on rows that open or drag on a press.
              onClick={(event) => event.stopPropagation()}
            >
              {glyph}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{words}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        className={cn(anchoredPopoverClassName, 'w-[300px]')}
        data-field-source-card=""
      >
        {open && chain ? (
          <FieldChainView {...closingOnLink(chain(), () => setOpen(false))} />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
