/**
 * A row's formula at rest and open: at rest what it works out to, or the formula as a read line
 * where there is no one result, in red where it cannot run. A click swaps in `FormulaField`,
 * focused; a commit, blur or Escape comes back. Read-only (locked, inherited) the click shows the
 * formula without editing. With no formula yet the field stays open, since there is nothing to
 * read.
 *
 * `FormulaToggle` is the ƒ button such a row has at the right end of its value. With `look="row"`
 * the value at rest and the field open read like the row's other values.
 */
import { AlertCircle } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { IconButton } from '../components/icon-button'
import { cn } from '../lib/utils'
import { FormulaField, type FormulaFieldProps } from './formula-field'
import { FormulaLine } from './formula-line'
import { type FormulaReading, NO_FORMULA_READING } from './formula-reading'
import { useEscapeFirst } from './use-escape-first'

/**
 * The ƒ button, a plain small letter: out of sight until its row (`group/field-row`) is hovered or has
 * focus, always on a touch screen, and the active blue (`--info`) while the row holds a formula.
 * Pressing it goes between a value and a formula.
 */
export function FormulaToggle({
  on,
  holds = on,
  label,
  typed,
  disabled,
  disabledReason,
  onToggle,
  ...data
}: {
  /** The row is in its formula state. */
  on: boolean
  /** It holds a formula, not only asked for one. */
  holds?: boolean
  /** The accessible name, where the tooltip's would not be unique. */
  label?: string
  /** `=` at the start of the value starts a formula here too: the tooltip says so. */
  typed?: boolean
  disabled?: boolean
  disabledReason?: string | null
  onToggle: () => void
} & { [key: `data-${string}`]: string | undefined }) {
  const said = holds ? 'Holds a formula' : on ? 'Use a value' : 'Use a formula'
  const hint = holds
    ? 'Holds a formula. Click to use a value'
    : !on && typed
      ? 'Use a formula (or type =)'
      : said
  return (
    // The wrapper fades, so a disabled button keeps its own look under it and its tooltip.
    <span
      data-slot="formula-toggle"
      className={cn(
        'inline-flex shrink-0 transition-opacity',
        on || holds
          ? 'opacity-100'
          : 'opacity-0 group-hover/field-row:opacity-75 group-focus-within/field-row:opacity-75 pointer-coarse:opacity-75 hover:opacity-100! focus-within:opacity-100!',
      )}
    >
      <IconButton
        {...data}
        size="icon-xs"
        wrap
        variant="ghost"
        className={cn(
          'size-4 rounded-[4px] font-serif text-xs leading-none font-semibold italic',
          holds ? 'text-info hover:text-info' : 'text-muted-foreground hover:text-foreground',
        )}
        label={label ?? said}
        tooltip={hint}
        aria-pressed={on}
        data-holds-formula={holds ? '' : undefined}
        disabled={disabled || !!disabledReason}
        {...(disabledReason ? { disabledReason } : {})}
        onClick={onToggle}
      >
        ƒ
      </IconButton>
    </span>
  )
}

export interface FormulaValueProps
  extends Pick<
    FormulaFieldProps,
    'syntax' | 'tokens' | 'functions' | 'check' | 'placeholder' | 'className' | 'look'
  > {
  /** The field's accessible name; at rest the button's, with what it shows. */
  label: string
  /** The formula as saved; '' for none yet. */
  text: string
  /** Several formulas: no one text, but still something to read at rest. */
  mixed?: boolean
  /** What it works out to. */
  reading?: FormulaReading
  /** The user cannot change it: the click shows the formula only. */
  readOnly?: boolean
  /** Starts open and focused, as when it was just asked for. */
  autoFocus?: boolean
  /** Not called for an unchanged text. Answers the refusal, which keeps the field open, or null. */
  onCommit: (text: string) => string | null
  /** Escape with no formula to come back to: the host's plain control. */
  onCancel?: () => void
  /** Escape is `onCancel` whatever the text, which is not the row's own yet. */
  cancelOnEscape?: boolean
  /** Enter or blur with no formula written: the host may go back to its plain control. */
  onLeaveEmpty?: () => void
}

export function FormulaValue({
  label,
  text,
  mixed,
  reading = NO_FORMULA_READING,
  readOnly,
  autoFocus,
  syntax,
  tokens,
  functions,
  check,
  placeholder,
  className,
  look = 'box',
  onCommit,
  onCancel,
  cancelOnEscape,
  onLeaveEmpty,
}: FormulaValueProps) {
  const [open, setOpen] = useState(!!autoFocus)
  const root = useRef<HTMLDivElement>(null)
  const rest = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  const empty = !text && !mixed
  const editing = !readOnly && (open || empty)
  const close = (focus: boolean) => {
    refocus.current = focus
    setOpen(false)
  }
  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    rest.current?.focus()
  }, [editing])
  useEscapeFirst(root, !editing && open ? () => close(true) : undefined)
  const problem = useMemo(
    () => (text ? check?.(text)?.find((entry) => entry.level !== 'warning')?.message : undefined),
    [check, text],
  )
  const failure = problem ?? (reading.kind === 'error' ? reading.message : undefined)
  if (editing)
    return (
      <div ref={root} className={cn('w-full min-w-0 flex-1', className)}>
        <FormulaField
          aria-label={label}
          value={text}
          syntax={syntax}
          functions={functions}
          tokens={tokens}
          check={check}
          problems="underline"
          showUses={false}
          autoFocus={open}
          placeholder={placeholder}
          commitUnchanged
          look={look}
          onEscape={empty || cancelOnEscape ? onCancel : () => close(true)}
          onCommit={(next) => {
            if (next === text) {
              close(false)
              if (empty) onLeaveEmpty?.()
              return null
            }
            const refusal = onCommit(next)
            if (!refusal) close(false)
            return refusal
          }}
        />
      </div>
    )
  const shown =
    !open && !failure && (reading.kind === 'value' || reading.kind === 'range')
      ? reading.text
      : null
  const state = open
    ? 'formula'
    : failure
      ? 'error'
      : reading.kind === 'value' || reading.kind === 'range'
        ? reading.kind
        : mixed
          ? 'value'
          : 'line'
  const said = shown ?? (mixed && !text ? 'Mixed' : text)
  return (
    <div ref={root} className={cn('w-full min-w-0 flex-1', className)}>
      <button
        ref={rest}
        type="button"
        aria-label={`${label}: ${said}`}
        aria-expanded={readOnly ? open : undefined}
        title={
          failure ??
          (reading.kind === 'range'
            ? `Across ${reading.count} values. Show the formula`
            : 'Show the formula')
        }
        data-formula-value={state}
        className={cn(
          'flex min-h-7 w-full min-w-0 items-center gap-1 rounded-md border text-left text-xs focus-visible:outline-none',
          look === 'row'
            ? // Borderless like the row's other values; only the ƒ and a click tell it is a formula.
              'cursor-text border-transparent bg-transparent px-[7px] py-[3px] focus-visible:border-info [&_[data-formula-line]]:font-sans'
            : 'border-border bg-background px-1.5 hover:bg-accent focus-visible:border-blue-500',
          failure && (look === 'row' ? 'text-destructive' : 'border-destructive text-destructive'),
        )}
        onClick={() => setOpen(readOnly ? !open : true)}
        onBlur={() => {
          if (readOnly) setOpen(false)
        }}
      >
        {failure && <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" />}
        {shown !== null ? (
          <span className="min-w-0 flex-1 truncate tabular-nums">{shown}</span>
        ) : mixed && !text ? (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">Mixed</span>
        ) : (
          <FormulaLine
            text={text}
            syntax={syntax}
            tokens={tokens}
            // As the open editor does, so a long formula reads whole.
            wrap={look === 'row'}
          />
        )}
      </button>
    </div>
  )
}
