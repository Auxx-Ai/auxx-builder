/**
 * A date field: typed text plus a calendar button opening the app's popover (the pattern of the PDF
 * form field's `FieldDatePicker`). The value is an ISO day (`YYYY-MM-DD`) or `''`. The field shows
 * the locale's short form and reads that form or ISO (`date-input-utils.ts`); Enter, leaving the
 * field and a pick in the calendar commit, Escape restores the value. Text that is not a day keeps
 * its draft and marks the field invalid. The focus stays in the field while the calendar is open,
 * so typing still works.
 */
import { CalendarDays } from 'lucide-react'
import { type FocusEvent, useId, useRef, useState } from 'react'
import { cn } from '../lib/utils'
import { Button } from './button'
import { Calendar } from './calendar'
import {
  dateFromIso,
  dateTextPlaceholder,
  formatDateText,
  isoFromDate,
  parseDateText,
} from './date-input-utils'
import { Input } from './input'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './popover'

export interface DateInputProps {
  /** An ISO day (`YYYY-MM-DD`), or `''` for none. */
  value: string
  /** Called with the committed ISO day (or `''` when cleared and not `required`). */
  onValueChange: (value: string) => void
  id?: string
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  /** Marks the field invalid from outside (a refusal of the committed value). */
  'aria-invalid'?: boolean
  disabled?: boolean
  /** Defaults to the locale's form, e.g. `MM/DD/YYYY`. */
  placeholder?: string
  /** An empty field is invalid. */
  required?: boolean
  /** Earliest and latest ISO days that can be chosen or typed. */
  min?: string
  max?: string
  /** The locale of the shown form; the browser's by default. */
  locale?: string
  autoFocus?: boolean
  /** The outer box (field and button). */
  className?: string
  /** The text field. */
  inputClassName?: string
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void
}

export function DateInput({
  value,
  onValueChange,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  disabled,
  placeholder,
  required,
  min,
  max,
  locale,
  autoFocus,
  className,
  inputClassName,
  onBlur,
}: DateInputProps) {
  const input = useRef<HTMLInputElement>(null)
  const calendarId = useId()
  /** The typed text while it differs from the value; null shows the value. */
  const [draft, setDraft] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const parsed = draft === null ? value : parseDateText(draft, locale)
  const outOfRange =
    !!parsed && ((min !== undefined && parsed < min) || (max !== undefined && parsed > max))
  const invalid =
    draft !== null && (parsed === null || (required === true && parsed === '') || outOfRange)
  const form = dateTextPlaceholder(locale)

  const commit = () => {
    if (draft === null || invalid || parsed === null) return
    setDraft(null)
    if (parsed !== value) onValueChange(parsed)
  }

  const selected = dateFromIso(parsed && !invalid ? parsed : value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* The calendar opens under the whole field, not under its button. */}
      <PopoverAnchor asChild>
        <div
          data-slot="date-input"
          className={cn(
            'group/date flex h-7 w-full min-w-0 items-center text-xs',
            disabled && 'opacity-50',
            className,
          )}
        >
          <Input
            ref={input}
            id={id}
            variant="transparent"
            size="sm"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            autoFocus={autoFocus}
            data-field-kind="date"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-describedby={ariaDescribedBy}
            aria-invalid={invalid || ariaInvalid || undefined}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? calendarId : undefined}
            title={invalid ? `Enter a date as ${form} or YYYY-MM-DD` : undefined}
            disabled={disabled}
            placeholder={placeholder ?? form}
            className={cn(
              'h-full min-w-0 flex-1 px-2 text-xs aria-invalid:text-destructive max-sm:text-base',
              inputClassName,
            )}
            value={draft ?? formatDateText(value, locale)}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commit()
                setOpen(false)
              } else if (event.key === 'Escape' && (open || draft !== null)) {
                // The calendar closes first, then the draft goes. In a Radix dialog the dialog's own
                // document listener sees Escape first and closes it while no calendar is open.
                event.preventDefault()
                event.stopPropagation()
                if (open) setOpen(false)
                else setDraft(null)
              } else if (event.key === 'ArrowDown' && event.altKey) {
                event.preventDefault()
                setOpen(true)
              }
            }}
            onBlur={(event) => {
              commit()
              onBlur?.(event)
            }}
          />
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={disabled}
              aria-label={ariaLabel ? `Choose a date for ${ariaLabel}` : 'Choose a date'}
              data-date-input-button=""
              className="mr-0.5 shrink-0 text-muted-foreground"
              // The field keeps the focus, so typed text and the calendar work together.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => input.current?.focus({ preventScroll: true })}
            >
              <CalendarDays />
            </Button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        id={calendarId}
        align="start"
        className="w-auto p-1"
        data-date-input-calendar=""
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Calendar
          mode="single"
          captionLayout="dropdown"
          fixedWeeks
          keepFocus
          selected={selected}
          minDate={min ? dateFromIso(min) : undefined}
          maxDate={max ? dateFromIso(max) : undefined}
          onSelect={(date) => {
            const next = isoFromDate(date)
            setOpen(false)
            setDraft(null)
            if (next !== value) onValueChange(next)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
