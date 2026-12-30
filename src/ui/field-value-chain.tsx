/**
 * A value's chain: every level in order with its value, the one used marked, a formula with its
 * numbers filled in, a value split by zones with each part, Reset, and links to where a level is
 * set. The body of the source mark's anchored card (`field-source-mark.tsx`), and neutral: it knows
 * nothing of what the levels are, so the PDF rows, the workbook and the Markups List all draw it
 * from their own data.
 *
 * A level may carry its source mark and several links, and may be held but not counted. A blocked
 * value (ECS17) has no rows: the header with a lock, the reason and up to two actions.
 */
import { Check, Lock, RotateCcw, Save } from 'lucide-react'
import { type JSX, type ReactNode, useState } from 'react'
import { AnchoredCardFooter, AnchoredCardHeader } from './components/anchored-card'
import { Button } from './components/button'
import { markGlyph } from './field-source-mark-glyph'
import type { FieldSourceMarkKind } from './field-source-mark-kind'
import { cn } from './lib/utils'

/** One level of the chain. */
export interface FieldChainRow {
  key: string
  /** The level's name ("Condition", "Zone Podium", "From High bay (zone)"). */
  level: string
  /** What the level gives ("3.20 m", "None"). */
  value: string
  /** The value the item takes. */
  used: boolean
  /** The formula with its numbers filled in. */
  formula?: string
  /** Where the level is set ("Edit condition", the zone). */
  link?: { label: string; onOpen: () => void }
  /** More links beside `link` ("Open rate table", "Edit slot"). */
  links?: { label: string; onOpen: () => void }[]
  /** What kind of source the level is: its small glyph before the name. */
  mark?: FieldSourceMarkKind | null
  /**
   * Held but not counted (ECS13): the value stays, struck through, with these words saying what
   * counts instead ("Held, not counted: package Concrete supply has a lump-sum bid").
   */
  held?: string
}

/** A blocked value's action (ECS17). */
export interface FieldChainBlockedAction {
  label: string
  icon?: ReactNode
  /** The command line's code ("LK"), shown as a small key. */
  shortcut?: string
  onRun(): void
}

export interface FieldChainViewProps {
  /** The field's name. */
  title: string
  /** The value in force. */
  value: string
  rows: FieldChainRow[]
  /** A value split by zones: each part. */
  parts?: { label: string; value: string }[]
  /**
   * The host's own block above the rows (an estimate cell's formula with its badges, what it uses
   * and its result).
   */
  detail?: ReactNode
  /** A formula's result under an override: shown as "Formula gives …". */
  formulaGives?: string
  /** Absent: no Reset (nothing is held here, or it cannot be changed). */
  onReset?: () => void
  /** The Reset button's words. Default "Reset". */
  resetLabel?: string
  /** The Reset button's icon. Default: a turning arrow. */
  resetIcon?: ReactNode
  /** An action beside Reset ("Save to condition"). With `warning`, it says so and asks before it runs. */
  action?: {
    label: string
    warning?: string
    /** The button that goes ahead, beside Cancel. Default: `label`. */
    confirmLabel?: string
    /** Default: Save. */
    icon?: ReactNode
    onRun: () => void
  }
  /**
   * The value cannot be changed here (ECS17): a lock before the title, the reason, and up to two
   * actions (Unlock line; Make local copy). No rows, parts, Reset or action.
   */
  blocked?: { reason: string; actions: FieldChainBlockedAction[] }
}

/** The chain's content, for an anchored card's surface. */
export function FieldChainView({
  title,
  value,
  rows,
  parts,
  detail,
  formulaGives,
  onReset,
  resetLabel = 'Reset',
  resetIcon,
  action,
  blocked,
}: FieldChainViewProps): JSX.Element {
  const [asking, setAsking] = useState(false)
  const run = () => {
    setAsking(false)
    action?.onRun()
  }
  if (blocked)
    return (
      <div data-field-chain="" data-field-chain-blocked="" className="flex min-h-0 flex-col">
        <AnchoredCardHeader className="h-7.5 gap-2 px-2.5">
          <Lock aria-label="Locked" className="size-3 shrink-0 text-muted-foreground" />
          <strong className="min-w-0 flex-1 truncate text-[13px] font-semibold">{title}</strong>
          <span data-field-chain-value="" className="max-w-[55%] truncate tabular-nums">
            {value}
          </span>
        </AnchoredCardHeader>
        <p data-field-chain-reason="" className="border-t px-2.5 py-2 text-muted-foreground">
          {blocked.reason}
        </p>
        {blocked.actions.length ? (
          <AnchoredCardFooter>
            {blocked.actions.map((blockedAction) => (
              <Button
                key={blockedAction.label}
                variant="ghost"
                size="xs"
                data-field-chain-blocked-action=""
                onClick={blockedAction.onRun}
              >
                {blockedAction.icon}
                {blockedAction.label}
                {blockedAction.shortcut && (
                  <kbd className="ml-1 rounded border bg-muted px-1 font-mono text-[10px] text-muted-foreground">
                    {blockedAction.shortcut}
                  </kbd>
                )}
              </Button>
            ))}
          </AnchoredCardFooter>
        ) : null}
      </div>
    )
  return (
    <div data-field-chain="" className="flex min-h-0 flex-col">
      <AnchoredCardHeader className="h-7.5 gap-2 px-2.5">
        <strong className="min-w-0 flex-1 truncate text-[13px] font-semibold">{title}</strong>
        <span data-field-chain-value="" className="max-w-[55%] truncate tabular-nums">
          {value}
        </span>
      </AnchoredCardHeader>
      <div className="max-h-[50vh] min-h-0 overflow-y-auto border-t py-1">
        {detail}
        {formulaGives !== undefined && (
          <p data-field-chain-gives="" className="px-2.5 pb-1 text-[11px] text-muted-foreground">
            Formula gives {formulaGives}
          </p>
        )}
        {parts?.length ? (
          <ul data-field-chain-parts="" className="border-b pb-1 mb-1">
            {parts.map((part) => (
              <li
                key={part.label}
                className="flex min-h-6 items-center justify-between gap-2 px-2.5"
              >
                <span className="min-w-0 truncate text-muted-foreground">{part.label}</span>
                <span className="shrink-0 tabular-nums">{part.value}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <ol data-field-chain-rows="">
          {rows.map((row) => (
            <li
              key={row.key}
              data-field-chain-row={row.key}
              data-used={row.used ? '' : undefined}
              data-held={row.held ? '' : undefined}
              className={cn('px-2.5 py-0.5', !row.used && 'text-muted-foreground')}
            >
              <div className="flex min-h-5 items-center gap-1.5">
                <span className="flex size-3 shrink-0 items-center justify-center">
                  {row.used && <Check aria-label="Used" className="size-3 text-info" />}
                </span>
                {row.mark && (
                  <span
                    aria-hidden="true"
                    data-field-chain-mark={row.mark}
                    className="inline-flex size-3 shrink-0 items-center justify-center"
                  >
                    {markGlyph(row.mark, undefined)}
                  </span>
                )}
                <span className={cn('min-w-0 flex-1 truncate', row.used && 'font-medium')}>
                  {row.level}
                </span>
                <span
                  className={cn(
                    'max-w-[50%] shrink-0 truncate tabular-nums',
                    row.held && 'line-through',
                  )}
                >
                  {row.value}
                </span>
              </div>
              {row.held && (
                <p data-field-chain-held="" className="ps-[18px] text-[11px] text-muted-foreground">
                  {row.held}
                </p>
              )}
              {row.formula && (
                <p className="truncate ps-[18px] text-[11px] text-muted-foreground">
                  {row.formula}
                </p>
              )}
              {row.link || row.links?.length ? (
                <div className="flex flex-wrap gap-x-2.5 ps-[18px]">
                  {[...(row.link ? [row.link] : []), ...(row.links ?? [])].map((link) => (
                    <button
                      key={link.label}
                      type="button"
                      data-field-chain-link=""
                      className="cursor-pointer text-[11px] text-info hover:underline"
                      onClick={link.onOpen}
                    >
                      {link.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
      {asking && action?.warning ? (
        <AnchoredCardFooter className="flex-wrap justify-end" data-field-chain-asking="">
          <p role="status" className="w-full px-1.5 pb-1 text-[11px] text-muted-foreground">
            {action.warning}
          </p>
          <Button variant="ghost" size="xs" onClick={() => setAsking(false)}>
            Cancel
          </Button>
          <Button
            variant="outline"
            size="xs"
            data-field-chain-action-confirm=""
            autoFocus
            onClick={run}
          >
            {action.confirmLabel ?? action.label}
          </Button>
        </AnchoredCardFooter>
      ) : onReset || action ? (
        <AnchoredCardFooter>
          {onReset && (
            <Button variant="ghost" size="xs" data-field-chain-reset="" onClick={onReset}>
              {resetIcon ?? <RotateCcw aria-hidden="true" />}
              {resetLabel}
            </Button>
          )}
          {action && (
            <Button
              variant="ghost"
              size="xs"
              data-field-chain-action=""
              onClick={action.warning ? () => setAsking(true) : run}
            >
              {action.icon ?? <Save aria-hidden="true" />}
              {action.label}
            </Button>
          )}
        </AnchoredCardFooter>
      ) : null}
    </div>
  )
}
