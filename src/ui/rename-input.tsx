import { Check, X } from 'lucide-react'
import { type MouseEventHandler, useState } from 'react'
import { Button } from './components/button'
import { Input } from './components/input'
import { cn } from './lib/utils'

/**
 * The inline rename of a tree row (types dialog, design library): the name field goes into the
 * row's title (`RenameField`) and Accept and Cancel into its actions (`RenameActions`); the row
 * owner keeps the name and decides what accepting does. The field takes focus and selects its
 * text; Escape cancels and stays inside the field, Enter accepts a non-blank name. Also the name
 * field a click on a gridline bubble opens over the canvas (`invalid`, `onBlur`, `className`).
 */
export function RenameField({
  label,
  numericKind,
  onNumericCommit,
  value,
  disabled,
  canAccept = true,
  onChange,
  onClick,
  onAccept,
  onCancel,
  onBlur,
  invalid,
  title,
  className,
}: {
  label: string
  numericKind?: 'length'
  onNumericCommit?: (text: string) => string | null
  value: string
  disabled?: boolean
  /** The owner refused the name: the field shows the invalid state (the reason in `title`). */
  invalid?: boolean
  title?: string
  className?: string
  onBlur?: () => void
  /** Enter accepts only while this holds (and the name is not blank). */
  canAccept?: boolean
  onChange: (value: string) => void
  onClick?: MouseEventHandler<HTMLInputElement>
  onAccept: () => void
  onCancel: () => void
}) {
  return (
    <Input
      autoFocus
      data-rename-field
      numericKind={numericKind}
      onNumericCommit={onNumericCommit}
      aria-label={label}
      value={value}
      disabled={disabled}
      aria-invalid={invalid || undefined}
      title={title}
      className={cn('h-6 min-w-0 px-1.5 py-0 text-sm', className)}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onBlur}
      onFocus={(event) => event.target.select()}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }
        if (event.key === 'Enter' && value.trim() && canAccept) {
          event.preventDefault()
          onAccept()
        }
      }}
    />
  )
}

/**
 * The inline rename of one row at a time in a tree whose rows are records: `start` opens the field
 * on row `id` with the name to type over, and `row` gives that row its title field and its Accept
 * and Cancel actions (null for every other row). Accepting asks `rename`, whose refusal stays on
 * the field as its invalid state; an unchanged name closes the field without asking. `ended`, when
 * given, hears of a field closed without a rename (Cancel, Escape, or the name unchanged).
 */
export function useRowRename(
  rename: (id: string, name: string) => string | null,
  ended?: (id: string) => void,
) {
  const [renaming, setRenaming] = useState<{
    id: string
    name: string
    initial: string
    error?: string
  } | null>(null)
  const cancel = () => {
    if (renaming) ended?.(renaming.id)
    setRenaming(null)
  }
  const accept = () => {
    if (!renaming) return
    const name = renaming.name.trim()
    if (name === renaming.initial) return cancel()
    const error = rename(renaming.id, name)
    setRenaming(error ? { ...renaming, error } : null)
  }
  return {
    activeId: renaming?.id,
    start: (id: string, name: string) => setRenaming({ id, name, initial: name }),
    row: (id: string, label: string) =>
      renaming?.id === id
        ? {
            titleContent: (
              <RenameField
                label={label}
                value={renaming.name}
                invalid={!!renaming.error}
                title={renaming.error}
                onChange={(name) => setRenaming({ ...renaming, name, error: undefined })}
                onClick={(event) => event.stopPropagation()}
                onAccept={accept}
                onCancel={cancel}
              />
            ),
            actions: <RenameActions value={renaming.name} onAccept={accept} onCancel={cancel} />,
          }
        : null,
  }
}

/** Accept (disabled for a blank name) and Cancel of an inline rename; see `RenameField`. */
export function RenameActions({
  value,
  acceptDisabled,
  cancelDisabled,
  busy,
  onAccept,
  onCancel,
}: {
  value: string
  acceptDisabled?: boolean
  cancelDisabled?: boolean
  /** The rename runs (its words, "Renaming …"): a spinner of the same size stands in for Accept. */
  busy?: string
  onAccept: () => void
  onCancel: () => void
}) {
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={busy ?? 'Accept rename'}
        loading={busy !== undefined}
        disabled={busy !== undefined || acceptDisabled || !value.trim()}
        onClick={onAccept}
      >
        <Check />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Cancel rename"
        disabled={cancelDisabled}
        onClick={onCancel}
      >
        <X />
      </Button>
    </>
  )
}
