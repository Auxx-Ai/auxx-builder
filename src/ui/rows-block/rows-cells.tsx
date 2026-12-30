/**
 * The cells of a Rows block (`rows-block.tsx`): each one fills its grid track, with a line at its right
 * and a focus ring inside it. A caller's own control goes in `RowsCell`.
 */
import type { ComponentProps, ReactNode } from 'react'
import { useState } from 'react'
import { Checkbox } from '../components/checkbox'
import { cn } from '../lib/utils'

/** A cell's box: the whole track's height, a line at its right, the focus ring inside. */
export const ROWS_CELL_CLASS =
  'relative flex h-full min-w-0 items-center border-r px-1.5 dark:border-[#404754]/20 focus-within:rounded-[3px] focus-within:ring-1 focus-within:ring-info focus-within:ring-inset'

const CELL_INPUT_CLASS =
  'h-full w-full min-w-0 border-0 bg-transparent p-0 text-xs tabular-nums outline-none disabled:cursor-default'

/** `data-*` attributes put on a cell's control, for tests and the caller's own lookups. */
export type RowsCellData = Readonly<Record<`data-${string}`, string>>

/** A cell for any control: a choice's dropdown, a button. */
export function RowsCell({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn(ROWS_CELL_CLASS, className)} {...props} />
}

/**
 * A typed cell: `rest`, its reading at rest, until focused; then `edit`, the value as it is typed. A
 * blur or Enter commits a changed text; Escape drops it. The refusal `commit` returns shows in red,
 * with its words as the box's title, until the next commit.
 */
export function RowsTextCell({
  label,
  rest,
  edit = rest,
  muted = false,
  overtyped = false,
  error: cellError,
  disabled = false,
  align = 'start',
  inputMode,
  placeholder,
  dataProps,
  commit,
}: {
  /** The box's accessible name, such as `W, row 1`. */
  label: string
  rest: string
  /** Shown while focused; `rest` when absent. */
  edit?: string | undefined
  /** The value follows something else (a default, an inherited row): it reads muted at rest. */
  muted?: boolean | undefined
  /** Typed over what it would follow: a small dot at the cell's left. */
  overtyped?: boolean | undefined
  /** An error of the saved value, shown as a typed refusal is. */
  error?: string | undefined
  disabled?: boolean | undefined
  align?: 'start' | 'end' | undefined
  inputMode?: ComponentProps<'input'>['inputMode']
  placeholder?: string | undefined
  dataProps?: RowsCellData | undefined
  /** The text as it was typed; a refusal, or null. Not called when the text did not change. */
  commit: (text: string) => string | null
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const shownError = error ?? cellError ?? null
  const finish = () => {
    if (draft === null) return
    const text = draft
    setDraft(null)
    setError(text === edit ? null : commit(text))
  }
  return (
    <span className={ROWS_CELL_CLASS} data-rows-overtyped={overtyped ? '' : undefined}>
      {overtyped && (
        <span
          aria-hidden="true"
          className="absolute top-3 left-0.5 size-1 rounded-full bg-info"
          data-rows-mark=""
        />
      )}
      <input
        aria-label={label}
        aria-invalid={shownError ? true : undefined}
        title={shownError ?? undefined}
        className={cn(
          CELL_INPUT_CLASS,
          align === 'end' && 'text-right',
          muted && draft === null && 'text-muted-foreground',
          shownError && 'text-destructive',
        )}
        disabled={disabled}
        value={draft ?? rest}
        {...(inputMode ? { inputMode } : {})}
        {...(placeholder !== undefined ? { placeholder } : {})}
        {...dataProps}
        onFocus={() => setDraft(edit)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={finish}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            event.stopPropagation()
            setDraft(null)
            setError(null)
            // No commit: the draft is gone before the blur reads it.
            const box = event.currentTarget
            box.ownerDocument.defaultView?.requestAnimationFrame(() => box.blur())
          }
        }}
      />
    </span>
  )
}

/** A yes/no cell: the house checkbox, faded when the value follows something else. */
export function RowsCheckboxCell({
  label,
  checked,
  disabled = false,
  muted = false,
  dataProps,
  onCheckedChange,
}: {
  label: string
  checked: boolean | 'indeterminate'
  disabled?: boolean | undefined
  muted?: boolean | undefined
  dataProps?: RowsCellData | undefined
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <span className={ROWS_CELL_CLASS}>
      <Checkbox
        aria-label={label}
        {...dataProps}
        disabled={disabled}
        checked={checked}
        className={cn(muted && 'opacity-60')}
        onCheckedChange={(on) => onCheckedChange(on === true)}
      />
    </span>
  )
}

/** A read-only cell: muted text, `–` when blank or in error, the error or the text as its title. */
export function RowsOutputCell({
  label,
  text,
  error,
  title,
  dataProps,
}: {
  label: string
  text: ReactNode
  error?: string | undefined
  /** The hover text; the error, or `text` when it is a string, when absent. */
  title?: string | undefined
  dataProps?: RowsCellData | undefined
}) {
  const blank = text === '' || text === null || text === undefined
  return (
    <span className={ROWS_CELL_CLASS}>
      <output
        aria-label={label}
        title={error ?? title ?? (typeof text === 'string' ? text : undefined)}
        {...dataProps}
        className={cn(
          'truncate text-xs tabular-nums text-muted-foreground',
          error && 'text-destructive',
        )}
      >
        {error || blank ? '–' : text}
      </output>
    </span>
  )
}
