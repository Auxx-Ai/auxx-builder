/**
 * The month calendar, ported from AuxxAI (`packages/ui/src/components/calendar`, its own
 * replacement of `react-day-picker`): a fluid, container-queried grid with single or range
 * selection, several months side by side, a plain label or the date-time-picker caption
 * (`captionLayout="dropdown"`: the `MMMM yyyy ⌄` button flips to a two-column month/year list)
 * and full keyboard navigation (roving tabindex, arrows, Home/End, PageUp/PageDown, Shift for
 * years). Every part carries a `data-slot`, and day state is in data attributes (`data-today`,
 * `data-selected`, `data-outside`, `data-disabled`, `data-range-*`).
 *
 * Builder additions: `keepFocus` (no part takes the focus, so a text input beside the calendar
 * stays in editing: the date picker of PDF form date fields), and AuxxAI's `secondary-*` ramp and
 * `no-scrollbar` utility mapped onto this repository's tokens.
 */
import {
  addDays,
  addMonths,
  format,
  isBefore,
  isSameMonth,
  isToday,
  setMonth as setMonthOfDate,
  setYear,
  startOfWeek,
  subMonths,
} from 'date-fns'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react'
import * as React from 'react'
import { cn } from '../lib/utils'
import { buttonVariants } from './button'
import {
  type DateRange,
  getMonthWeeks,
  isInRange,
  isRangeEnd,
  isRangeStart,
  isDayDisabled as resolveDayDisabled,
  toDayKey,
} from './calendar-utils'
import { useCalendarKeyboard } from './use-calendar-keyboard'

export type { DateRange } from './calendar-utils'

type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** Which body is rendered under the caption of the first month. */
type CalendarView = 'days' | 'year-month'

interface CalendarBaseProps {
  /** Displayed (anchor) month. Controlled: pass together with `onMonthChange`. */
  month?: Date
  /** Uncontrolled initial month. Falls back to `selected` (or its `.from`), then today. */
  defaultMonth?: Date
  /** Fires whenever the displayed month changes: navigation, keyboard paging, month/year pick. */
  onMonthChange?: (month: Date) => void
  /** Months rendered side by side. Default 1. */
  numberOfMonths?: number
  /** 0 = Sunday. Default 0. */
  weekStartsOn?: WeekStart
  /** Predicate for disabled days, combined with `minDate`/`maxDate`. */
  disabled?: (date: Date) => boolean
  minDate?: Date
  maxDate?: Date
  /** Days of the adjacent months in the first and last week. Default true; off with several months. */
  showOutsideDays?: boolean
  /** Always six week rows, so the height never changes between months. Default false. */
  fixedWeeks?: boolean
  hideNavigation?: boolean
  /** `'label'`: a static centered caption (default). `'dropdown'`: the date-time-picker header. */
  captionLayout?: 'label' | 'dropdown'
  /** Focus the roving-tabindex day button on mount. */
  autoFocus?: boolean
  /**
   * No part takes the focus on a press (and a pick does not move it), so an input that has the
   * focus keeps it. The keyboard navigation of the grid is then unused.
   */
  keepFocus?: boolean
  /** Extra content rendered inside the day button (dots, indicators). */
  renderDay?: (day: { date: Date; outside: boolean }) => React.ReactNode
  /** Named predicates → `data-<kebab-name>` attributes on the day cell. */
  modifiers?: Record<string, (date: Date) => boolean>
  className?: string
}

interface CalendarSingleProps extends CalendarBaseProps {
  mode?: 'single'
  selected?: Date
  onSelect?: (date: Date) => void
}

interface CalendarRangeProps extends CalendarBaseProps {
  mode: 'range'
  selected?: DateRange
  onSelect?: (range: DateRange) => void
}

/** Discriminated on `mode`. Clicking a day always selects it (no deselection). */
export type CalendarProps = CalendarSingleProps | CalendarRangeProps

interface CalendarContextValue {
  mode: 'single' | 'range'
  weekStartsOn: WeekStart
  selectedDate?: Date
  selectedRange?: DateRange
  /** Hover preview range (range mode, `from` set and `to` unset). */
  previewRange?: DateRange
  /** `toDayKey` of the day that owns `tabIndex=0`. */
  tabbableKey: string
  isDayDisabled: (date: Date) => boolean
  modifiers?: Record<string, (date: Date) => boolean>
  renderDay?: (day: { date: Date; outside: boolean }) => React.ReactNode
  onDaySelect: (date: Date) => void
  onDayFocus: (date: Date) => void
  onDayHoverStart: (date: Date) => void
  onDayHoverEnd: () => void
}

const CalendarContext = React.createContext<CalendarContextValue | null>(null)

function useCalendarContext(): CalendarContextValue {
  const ctx = React.useContext(CalendarContext)
  if (!ctx) throw new Error('Calendar parts must be rendered inside <Calendar>')
  return ctx
}

function selectedAnchor(props: CalendarProps): Date | undefined {
  return props.mode === 'range' ? props.selected?.from : props.selected
}

const preventDefault = (event: { preventDefault(): void }) => event.preventDefault()

export function Calendar(props: CalendarProps) {
  const {
    month: monthProp,
    defaultMonth,
    onMonthChange,
    numberOfMonths: numberOfMonthsProp,
    weekStartsOn = 0,
    disabled,
    minDate,
    maxDate,
    showOutsideDays: showOutsideDaysProp,
    fixedWeeks = false,
    hideNavigation = false,
    captionLayout = 'label',
    autoFocus,
    keepFocus = false,
    renderDay,
    modifiers,
    className,
  } = props

  const mode: 'single' | 'range' = props.mode === 'range' ? 'range' : 'single'
  const selectedDate = props.mode !== 'range' ? props.selected : undefined
  const selectedRange = props.mode === 'range' ? props.selected : undefined

  const isMonthControlled = monthProp !== undefined
  const [internalMonth, setInternalMonth] = React.useState<Date>(
    () => monthProp ?? defaultMonth ?? selectedAnchor(props) ?? new Date(),
  )
  const month = monthProp ?? internalMonth

  const goToMonth = (next: Date) => {
    if (!isMonthControlled) setInternalMonth(next)
    onMonthChange?.(next)
  }

  const [view, setView] = React.useState<CalendarView>('days')
  const [hoveredDate, setHoveredDate] = React.useState<Date | undefined>(undefined)

  const numberOfMonths = Math.max(numberOfMonthsProp ?? 1, 1)
  const showOutsideDays = numberOfMonths > 1 ? false : (showOutsideDaysProp ?? true)

  const months = React.useMemo(
    () => Array.from({ length: numberOfMonths }, (_, i) => addMonths(month, i)),
    [month, numberOfMonths],
  )

  const isDisabled = React.useCallback(
    (date: Date) => resolveDayDisabled(date, { disabled, minDate, maxDate }),
    [disabled, minDate, maxDate],
  )

  const previewRange = React.useMemo<DateRange | undefined>(() => {
    if (mode !== 'range' || !selectedRange?.from || selectedRange.to || !hoveredDate) {
      return undefined
    }
    return isBefore(hoveredDate, selectedRange.from)
      ? { from: hoveredDate, to: hoveredDate }
      : { from: selectedRange.from, to: hoveredDate }
  }, [mode, selectedRange, hoveredDate])

  const containerRef = React.useRef<HTMLDivElement>(null)

  const { tabbableDate, onGridKeyDown, setFocusedDate } = useCalendarKeyboard({
    containerRef,
    month,
    numberOfMonths,
    weekStartsOn,
    anchorDate: selectedAnchor(props),
    isDayDisabled: isDisabled,
    onMonthChange: goToMonth,
    autoFocus: autoFocus && !keepFocus,
  })

  function handleDaySelect(date: Date) {
    if (isDisabled(date)) return
    if (props.mode === 'range') {
      const current = props.selected
      const next: DateRange =
        !current?.from || current.to || isBefore(date, current.from)
          ? { from: date }
          : { from: current.from, to: date }
      props.onSelect?.(next)
    } else {
      props.onSelect?.(date)
    }
    if (!keepFocus) setFocusedDate(date)
  }

  const contextValue: CalendarContextValue = {
    mode,
    weekStartsOn,
    selectedDate,
    selectedRange,
    previewRange,
    tabbableKey: toDayKey(tabbableDate),
    isDayDisabled: isDisabled,
    modifiers,
    renderDay,
    onDaySelect: handleDaySelect,
    onDayFocus: setFocusedDate,
    onDayHoverStart: setHoveredDate,
    onDayHoverEnd: () => setHoveredDate(undefined),
  }

  const navButton = cn(
    buttonVariants({ variant: 'outline' }),
    'pointer-events-auto h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100',
  )

  return (
    <CalendarContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        data-slot="calendar"
        onPointerDown={keepFocus ? preventDefault : undefined}
        onMouseDown={keepFocus ? preventDefault : undefined}
        // A definite width, so the calendar renders inside width-fitting containers (`w-auto`
        // popovers), where the fluid `w-full`/`aspect-square` day cells would collapse: each
        // month claims at least 14rem plus the gaps between months.
        style={{ minWidth: `calc(${numberOfMonths} * 14rem + ${numberOfMonths - 1} * 1rem)` }}
        className={cn('@container relative select-none', className)}
      >
        {!hideNavigation && captionLayout === 'label' && (
          <div
            data-slot="nav"
            className="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between"
          >
            <button
              type="button"
              data-slot="nav-button"
              data-direction="prev"
              aria-label="Previous month"
              onClick={() => goToMonth(subMonths(month, 1))}
              className={navButton}
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              data-slot="nav-button"
              data-direction="next"
              aria-label="Next month"
              onClick={() => goToMonth(addMonths(month, 1))}
              className={navButton}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
        <div data-slot="months" className="flex gap-4">
          {months.map((m, index) => {
            const isFirst = index === 0
            const showYearMonth = isFirst && captionLayout === 'dropdown' && view === 'year-month'
            return (
              <div key={toDayKey(m)} data-slot="month" className="min-w-0 flex-1">
                <CalendarCaption
                  month={m}
                  layout={isFirst ? captionLayout : 'label'}
                  view={isFirst ? view : 'days'}
                  onToggleView={() => setView((v) => (v === 'days' ? 'year-month' : 'days'))}
                  onPrev={() => goToMonth(subMonths(month, 1))}
                  onNext={() => goToMonth(addMonths(month, 1))}
                  hideNavigation={hideNavigation}
                />
                {showYearMonth ? (
                  <YearMonthView
                    month={m}
                    onSelectMonth={(monthIndex) => {
                      goToMonth(setMonthOfDate(month, monthIndex))
                      setView('days')
                    }}
                    onSelectYear={(year) => goToMonth(setYear(month, year))}
                  />
                ) : (
                  <MonthGrid
                    month={m}
                    showOutsideDays={showOutsideDays}
                    fixedWeeks={fixedWeeks}
                    onKeyDown={onGridKeyDown}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
    </CalendarContext.Provider>
  )
}

/**
 * Month caption. `'label'`: a plain centered `MMMM yyyy` (the root lays its own prev/next
 * buttons over it). `'dropdown'`: a label button that opens the month/year list, plus its own
 * up/down chevrons.
 */
function CalendarCaption(props: {
  month: Date
  layout: 'label' | 'dropdown'
  view: CalendarView
  onToggleView(): void
  onPrev(): void
  onNext(): void
  hideNavigation: boolean
}) {
  if (props.layout === 'dropdown') {
    const isYearMonth = props.view === 'year-month'
    return (
      <div data-slot="caption" className="flex h-10 items-center border-b px-1 pe-1.5">
        <div className="flex-1">
          <button
            type="button"
            aria-expanded={isYearMonth}
            onClick={props.onToggleView}
            className="flex items-center gap-x-0.5 rounded-xl px-2 py-1.5 text-sm font-semibold text-primary-900 hover:bg-primary-100"
          >
            <span data-slot="caption-label">{format(props.month, 'MMMM yyyy')}</span>
            {isYearMonth ? (
              <ChevronUp className="size-4 text-muted-foreground" />
            ) : (
              <ChevronDown className="size-4 text-muted-foreground" />
            )}
          </button>
        </div>
        {!props.hideNavigation && !isYearMonth && (
          <div data-slot="nav" className="flex items-center">
            <button
              type="button"
              data-slot="nav-button"
              data-direction="prev"
              onClick={props.onPrev}
              className="rounded-xl p-1.5 hover:bg-primary-100"
              aria-label="Previous month"
            >
              <ChevronUp className="size-[18px] text-primary-600" />
            </button>
            <button
              type="button"
              data-slot="nav-button"
              data-direction="next"
              onClick={props.onNext}
              className="rounded-xl p-1.5 hover:bg-primary-100"
              aria-label="Next month"
            >
              <ChevronDown className="size-[18px] text-primary-600" />
            </button>
          </div>
        )}
      </div>
    )
  }
  return (
    <div data-slot="caption" className="relative flex h-9 items-center justify-center">
      <span data-slot="caption-label" className="text-sm font-medium">
        {format(props.month, 'MMMM yyyy')}
      </span>
    </div>
  )
}

/** Weekday header row and week rows of one month, honoring `weekStartsOn`. */
function MonthGrid(props: {
  month: Date
  showOutsideDays: boolean
  fixedWeeks: boolean
  onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void
}) {
  const { month, showOutsideDays, fixedWeeks } = props
  const { weekStartsOn } = useCalendarContext()
  const weeks = React.useMemo(
    () => getMonthWeeks(month, weekStartsOn, fixedWeeks),
    [month, weekStartsOn, fixedWeeks],
  )
  const weekdays = React.useMemo(() => {
    const start = startOfWeek(month, { weekStartsOn })
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(start, i)
      return { key: i, short: format(date, 'EEEEEE'), full: format(date, 'EEEE') }
    })
  }, [month, weekStartsOn])

  return (
    <div
      data-slot="month-grid"
      role="grid"
      aria-label={format(month, 'MMMM yyyy')}
      onKeyDown={props.onKeyDown}
      className="w-full px-2 outline-none"
    >
      <div data-slot="weekdays" role="row" className="grid grid-cols-7">
        {weekdays.map((day) => (
          <div
            key={day.key}
            data-slot="weekday"
            role="columnheader"
            aria-label={day.full}
            className="flex items-center justify-center py-1 text-xs font-normal text-muted-foreground @max-[14rem]:text-[0.65rem]"
          >
            {day.short}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div
          key={toDayKey(week[0] as Date)}
          data-slot="week"
          role="row"
          className="grid grid-cols-7"
        >
          {week.map((date) => (
            <CalendarDayCell
              key={toDayKey(date)}
              date={date}
              outside={!isSameMonth(date, month)}
              showOutsideDays={showOutsideDays}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function kebabCase(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

/**
 * One day: a `data-slot="day"` cell around a `data-slot="day-button"`. Disabled days stay
 * focusable buttons (`aria-disabled`, not `disabled`), so the keyboard can land on them; only
 * click, Enter and Space are inert.
 */
function CalendarDayCell(props: { date: Date; outside: boolean; showOutsideDays: boolean }) {
  const { date, outside } = props
  const ctx = useCalendarContext()

  if (outside && !props.showOutsideDays) {
    return (
      <div
        data-slot="day"
        role="gridcell"
        data-outside
        className="aspect-square w-full min-w-0 p-0"
      />
    )
  }

  const today = isToday(date)
  const disabled = ctx.isDayDisabled(date)
  const dayKey = toDayKey(date)
  const isRangeMode = ctx.mode === 'range'

  const selected = isRangeMode
    ? !!ctx.selectedRange && !ctx.selectedRange.to && toDayKey(ctx.selectedRange.from) === dayKey
    : !!ctx.selectedDate && toDayKey(ctx.selectedDate) === dayKey
  const rangeStart = isRangeMode && !!ctx.selectedRange?.to && isRangeStart(date, ctx.selectedRange)
  const rangeEnd = isRangeMode && isRangeEnd(date, ctx.selectedRange)
  const rangeMiddle =
    isRangeMode &&
    !!ctx.selectedRange?.to &&
    isInRange(date, ctx.selectedRange) &&
    !rangeStart &&
    !rangeEnd
  const rangePreview = isRangeMode && isInRange(date, ctx.previewRange)

  const modifierAttrs: Record<string, boolean> = {}
  for (const [name, predicate] of Object.entries(ctx.modifiers ?? {})) {
    if (predicate(date)) modifierAttrs[`data-${kebabCase(name)}`] = true
  }

  const rangeRounding = rangeMiddle
    ? 'rounded-none'
    : rangeStart && rangeEnd
      ? undefined
      : rangeStart
        ? 'rounded-l-md rounded-r-none'
        : rangeEnd
          ? 'rounded-l-none rounded-r-md'
          : undefined

  return (
    <div
      data-slot="day"
      role="gridcell"
      aria-selected={isRangeMode ? rangeStart || rangeEnd || undefined : undefined}
      data-today={today || undefined}
      data-selected={selected || undefined}
      data-outside={outside || undefined}
      data-disabled={disabled || undefined}
      data-range-start={rangeStart || undefined}
      data-range-middle={rangeMiddle || undefined}
      data-range-end={rangeEnd || undefined}
      data-range-preview={rangePreview || undefined}
      {...modifierAttrs}
      className="group/day relative aspect-square w-full min-w-0 p-0"
    >
      <button
        type="button"
        data-slot="day-button"
        data-day={dayKey}
        aria-label={format(date, 'EEEE, MMMM d, yyyy')}
        tabIndex={ctx.tabbableKey === dayKey ? 0 : -1}
        aria-disabled={disabled || undefined}
        aria-pressed={!isRangeMode ? selected : undefined}
        onClick={() => {
          if (!disabled) ctx.onDaySelect(date)
        }}
        onFocus={() => ctx.onDayFocus(date)}
        onMouseEnter={() => ctx.onDayHoverStart(date)}
        onMouseLeave={ctx.onDayHoverEnd}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && !disabled) {
            event.preventDefault()
            ctx.onDaySelect(date)
          }
        }}
        className={cn(
          buttonVariants({ variant: 'ghost' }),
          'absolute inset-0 size-full rounded-md p-0 text-sm font-normal tabular-nums @max-[14rem]:text-xs',
          outside && 'text-primary-300',
          today && 'rounded-lg bg-accent-100 font-semibold text-info hover:bg-accent-200',
          rangePreview && 'bg-accent/50',
          rangeMiddle && 'bg-accent text-accent-foreground',
          (rangeStart || rangeEnd) && 'bg-primary-200 text-primary-400',
          rangeRounding,
          disabled && 'cursor-default text-muted-foreground opacity-50 hover:bg-transparent',
          selected &&
            'bg-info text-white hover:bg-info! hover:text-white focus:bg-info focus:text-white',
        )}
      >
        <span>{date.getDate()}</span>
        {ctx.renderDay?.({ date, outside })}
      </button>
    </div>
  )
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** Years listed on either side of the current year. */
const YEAR_RANGE = 100

const SCROLL_LIST =
  'relative flex max-h-[15rem] flex-col gap-y-0.5 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

/**
 * Two-column scrollable month/year list (the date-time-picker's). Picking a month returns to
 * the day grid; picking a year stays here (pick the year, then the month).
 */
function YearMonthView(props: {
  month: Date
  onSelectMonth(monthIndex: number): void
  onSelectYear(year: number): void
}) {
  const selectedMonth = props.month.getMonth()
  const selectedYear = props.month.getFullYear()
  const years = React.useMemo(() => {
    const current = new Date().getFullYear()
    return Array.from({ length: YEAR_RANGE * 2 + 1 }, (_, i) => current - YEAR_RANGE + i)
  }, [])

  return (
    <div data-slot="year-month-view" className="grid grid-cols-2 gap-x-1 p-2">
      <ul className={SCROLL_LIST}>
        {MONTH_NAMES.map((name, index) => (
          <OptionRow
            key={name}
            isSelected={selectedMonth === index}
            onClick={() => props.onSelectMonth(index)}
          >
            {name}
          </OptionRow>
        ))}
      </ul>
      <ul className={SCROLL_LIST}>
        {years.map((year) => (
          <OptionRow
            key={year}
            isSelected={selectedYear === year}
            onClick={() => props.onSelectYear(year)}
          >
            {year}
          </OptionRow>
        ))}
      </ul>
    </div>
  )
}

/** A month or year row; scrolls its list to itself once if it is selected when it mounts. */
function OptionRow(props: { isSelected: boolean; onClick(): void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLLIElement>(null)

  // Once, on mount.
  React.useEffect(() => {
    // Instant, not smooth (a smooth scroll on open reads as jank), and only the list scrolls:
    // `scrollIntoView` would also scroll the page or the canvas behind the popover.
    const row = ref.current
    const list = row?.parentElement
    if (props.isSelected && row && list) {
      list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
    }
  }, [])

  return (
    <li ref={ref}>
      <button
        type="button"
        aria-pressed={props.isSelected}
        onClick={props.onClick}
        className={cn(
          'flex w-full cursor-pointer items-center justify-center rounded-md px-1.5 py-1 text-sm font-medium tabular-nums transition-colors',
          props.isSelected ? 'bg-primary-100 text-primary-900' : 'text-primary-600 hover:bg-accent',
        )}
      >
        {props.children}
      </button>
    </li>
  )
}
