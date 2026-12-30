/**
 * The house cells of a `DataTable` (`data-table.tsx`): a text cell edited in place, a choice cell,
 * a number cell and a date cell, each with the table's cell look. Design-free (no design model,
 * families or PDF types), so every chunk may use them: Builder's parameter table and graphics
 * table, PDF and the Estimator. The parameter editor's design-typed cells (`ValueCell`) build on
 * these in `parameter-editor/cells.tsx`.
 */
import {
  type ChangeEvent,
  type FocusEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { NumberValueChange } from './components/input-number'
import { DATA_TABLE_CELL_CLASS } from './data-table'
import { FieldInputAdapter } from './field-input-adapter'
import { cn } from './lib/utils'

/** A cell whose control has the table's cell look in place of its own (a select, a material). */
export const DATA_TABLE_CONTROL_CELL_CLASS = cn(DATA_TABLE_CELL_CLASS, 'justify-start font-normal')

/** A cell that is a field all the time (a number, a date): the cell's hover and focus ring. */
const FIELD_CELL_CLASS =
  'h-7 rounded-md transition-colors hover:bg-primary-200/60 focus-within:ring-1 focus-within:ring-inset focus-within:ring-info [&_input]:px-1.5'

/**
 * A text cell of the table: it shows its value, and a click (or Enter or F2 on the focused cell)
 * edits it in place. Enter or leaving the field commits (a refusal keeps the field and the typed
 * text open); Escape restores the value. `display` is what the cell shows when that is not the
 * text it is edited as (a length with its unit).
 */
export function TextCell({
  label,
  value,
  display = value,
  placeholder,
  prefix,
  muted,
  disabled,
  noTitle,
  kind = 'text',
  onCommit,
  onRefusalChange,
}: {
  label: string
  value: string
  display?: string
  placeholder?: string
  prefix?: ReactNode
  /** Drawn muted (a default, as an inherited graphics value). */
  muted?: boolean
  disabled?: boolean
  /** No native title: the cell has a tooltip of its own. */
  noTitle?: boolean
  kind?: 'text' | 'length' | 'angle' | 'scalar'
  /** Returns the refusal, or null when accepted. */
  onCommit: (text: string) => string | null | Promise<string | null>
  /**
   * The field holds a refused text (`reason`), or no longer does (null: accepted, changed, or the
   * edit ended): a draft's dialog keeps its OK disabled meanwhile.
   */
  onRefusalChange?: (reason: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const cell = useRef<HTMLButtonElement>(null)
  // An edit ended by a key returns the focus to the cell; one ended by leaving the field does not.
  const refocus = useRef(false)
  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    cell.current?.focus()
  }, [editing])
  if (editing)
    return (
      <TextCellEditor
        label={label}
        value={value}
        placeholder={placeholder}
        prefix={prefix}
        kind={kind}
        onCommit={onCommit}
        onRefusalChange={onRefusalChange}
        onDone={(byKey) => {
          if (byKey) refocus.current = true
          setEditing(false)
        }}
      />
    )
  return (
    <button
      ref={cell}
      type="button"
      aria-label={label}
      title={noTitle ? undefined : display || placeholder}
      data-value-cell
      data-inherited={muted || undefined}
      disabled={disabled}
      className={DATA_TABLE_CELL_CLASS}
      onClick={() => setEditing(true)}
      onKeyDown={(event) => {
        if (event.key !== 'F2') return
        event.preventDefault()
        setEditing(true)
      }}
    >
      {prefix}
      <span className="truncate">{display}</span>
    </button>
  )
}

/** The field of a `TextCell` while it is edited: as tall as the cell, so the row does not move. */
function TextCellEditor({
  label,
  value,
  placeholder,
  prefix,
  kind,
  onCommit,
  onRefusalChange,
  onDone,
}: {
  label: string
  value: string
  placeholder?: string
  prefix?: ReactNode
  kind: 'text' | 'length' | 'angle' | 'scalar'
  onCommit: (text: string) => string | null | Promise<string | null>
  onRefusalChange?: (reason: string | null) => void
  /** The edit ended, by a key (Enter, Escape) or by leaving the field. */
  onDone: (byKey: boolean) => void
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const refusalChange = useRef(onRefusalChange)
  refusalChange.current = onRefusalChange
  useEffect(() => refusalChange.current?.(error), [error])
  // The edit ended (accepted, or Escape restored the value): nothing is refused any more.
  useEffect(() => () => refusalChange.current?.(null), [])
  const accept = async (byKey: boolean) => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    try {
      const refusal = await onCommit(draft)
      setError(refusal)
      if (!refusal) onDone(byKey)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'The edit could not be prepared.')
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }
  return (
    <div className="flex min-w-0 items-center gap-1 ps-1.5">
      {prefix}
      <FieldInputAdapter
        autoFocus
        kind={kind === 'scalar' ? 'text' : kind}
        numericKind={kind === 'scalar' ? 'number' : undefined}
        aria-label={label}
        aria-invalid={!!error}
        title={error ?? undefined}
        aria-busy={pending}
        onNumericCommit={async (text) => {
          const refusal = await onCommit(text)
          setError(refusal)
          if (!refusal) onDone(true)
          return refusal
        }}
        readOnly={pending}
        placeholder={placeholder}
        className="min-w-0 flex-1 px-1.5"
        value={draft}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onFocus={(event: FocusEvent<HTMLInputElement>) => event.target.select()}
        onBlur={() => {
          void accept(false)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape' || event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            if (pendingRef.current) return
            if (event.key === 'Escape') onDone(true)
            else void accept(true)
          }
        }}
      />
    </div>
  )
}

/** A choice cell of the table: a select whose trigger has the cell look. `<option>` children. */
export function SelectCell({
  label,
  value,
  disabled,
  onValueChange,
  children,
}: {
  label: string
  value: string
  disabled?: boolean
  onValueChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <FieldInputAdapter
      kind="select"
      aria-label={label}
      value={value}
      disabled={disabled}
      // The chevron shows with the hover, so a row of cells reads as values.
      className={cn(
        DATA_TABLE_CONTROL_CELL_CLASS,
        'justify-between [&>svg]:opacity-0 hover:[&>svg]:opacity-50 focus-visible:[&>svg]:opacity-50 data-[state=open]:[&>svg]:opacity-50',
      )}
      onValueChange={onValueChange}
    >
      {children}
    </FieldInputAdapter>
  )
}

/**
 * A number cell of the table: the house number field (`FieldInputAdapter kind="number"`, the
 * spreadsheet grammar: `1,250`, `-3`, `$12`) with the cell look, right-aligned by default. Enter,
 * leaving the cell, the arrow keys and the steppers commit; `undefined` is an empty cell.
 */
export function NumberCell({
  label,
  value,
  onValueChange,
  placeholder,
  unit,
  integer,
  min,
  max,
  step,
  muted,
  disabled,
  align = 'end',
  className,
}: {
  label: string
  value: number | undefined
  /** May return a refusal (shown by the touch sheet) as the field does. */
  onValueChange: NumberValueChange
  placeholder?: string
  /** Muted suffix inside the cell (`h`, `$`, `%`). */
  unit?: string
  integer?: boolean
  min?: number
  max?: number
  step?: number
  muted?: boolean
  disabled?: boolean
  /** Where the number sits; quantities and money read best at the end. */
  align?: 'start' | 'end'
  className?: string
}) {
  return (
    <div data-value-cell data-inherited={muted || undefined} className={cn('min-w-0', className)}>
      <FieldInputAdapter
        kind="number"
        aria-label={label}
        value={value}
        onValueChange={onValueChange}
        placeholder={placeholder}
        unit={unit}
        integer={integer}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className={cn(
          FIELD_CELL_CLASS,
          'tabular-nums',
          align === 'end' && '[&_input]:text-right',
          muted && 'opacity-55',
        )}
      />
    </div>
  )
}

/**
 * A date cell of the table: the house date field (`FieldInputAdapter kind="date"`: the locale's
 * short form or ISO, and a calendar) with the cell look. The value is an ISO day or `''`.
 */
export function DateCell({
  label,
  value,
  onValueChange,
  required,
  min,
  max,
  muted,
  disabled,
  className,
}: {
  label: string
  /** An ISO day (`YYYY-MM-DD`) or `''`. */
  value: string
  onValueChange: (value: string) => void
  required?: boolean
  min?: string
  max?: string
  muted?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <div data-value-cell data-inherited={muted || undefined} className={cn('min-w-0', className)}>
      <FieldInputAdapter
        kind="date"
        aria-label={label}
        value={value}
        onValueChange={onValueChange}
        required={required}
        min={min}
        max={max}
        disabled={disabled}
        className={cn(FIELD_CELL_CLASS, muted && 'opacity-55')}
      />
    </div>
  )
}
