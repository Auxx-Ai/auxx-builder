import {
  Children,
  isValidElement,
  type ComponentProps,
  type FocusEventHandler,
  type HTMLInputTypeAttribute,
  type ReactElement,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { ownerWindow } from '../app-windows/owner'
import { DateInput, type DateInputProps } from './components/date-input'
import { Input } from './components/input'
import {
  NumberInput,
  NumberInputArrows,
  NumberInputField,
  type NumberValueChange,
} from './components/input-number'
import { RadioTab, RadioTabItem } from './components/radio-tab'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/select'
import { cn } from './lib/utils'
import './field-panel.css'

type InputProps = Omit<ComponentProps<typeof Input>, 'type'> & {
  /**
   * No `boolean`: a yes/no in a field row is the app's `Checkbox` (or `CheckboxField`), never a
   * native checkbox stretched to the cell.
   */
  kind?: 'text' | 'length' | 'angle'
  /** Never `number`: numbers use `kind="number"` (the house number field). */
  type?: Exclude<HTMLInputTypeAttribute, 'number'>
}
type NumberProps = Pick<
  ComponentProps<typeof NumberInputField>,
  'id' | 'aria-label' | 'aria-describedby' | 'placeholder' | 'className' | 'onFocus' | 'onBlur'
> & {
  kind: 'number'
  /** `undefined` shows an empty field (or the placeholder, e.g. "Mixed"). */
  value: number | undefined
  /** Called on Enter, blur, the arrows and arrow keys; typed text is clamped to `min`/`max`. */
  onValueChange: NumberValueChange
  integer?: boolean
  min?: number
  max?: number
  step?: number
  /** Muted suffix inside the field, e.g. "px" or "°". */
  unit?: string
  disabled?: boolean
}
type SelectProps = Pick<
  ComponentProps<typeof SelectTrigger>,
  | 'id'
  | 'aria-label'
  | 'aria-labelledby'
  | 'aria-describedby'
  | 'aria-invalid'
  | 'disabled'
  | 'className'
> & {
  kind: 'select'
  /** Typed for any element: the radio variant reports focus from its group. */
  onFocus?: FocusEventHandler<HTMLElement>
  onBlur?: FocusEventHandler<HTMLElement>
  /**
   * `radio` lays the choices out as tabs filling the row, falling back to the dropdown when they
   * don't fit (or there are more than six). An `<option>` may hold an icon, text or both; give
   * icon-only options a `title` for the tooltip, the dropdown and screen readers. Its
   * `className` sizes the whole control (e.g. `flex-1` to share a row with other fields).
   */
  variant?: 'dropdown' | 'radio'
  value: string | number
  onValueChange: (value: string) => void
  children: ReactNode
  /** Additional choices are built only while the dropdown is open (not used by `radio`). */
  loadOptions?: () => ReactNode
}

type OptionElement = ReactElement<{
  value?: string | number
  disabled?: boolean
  title?: string
  children?: ReactNode
}>

type DateProps = Omit<DateInputProps, 'inputClassName' | 'onBlur'> & {
  /** An ISO day (`YYYY-MM-DD`) or `''`; text in the locale's short form or ISO, plus a calendar. */
  kind: 'date'
}

/** Presentation-only dispatch. Callers own conversion, drafts and commands. */
export function FieldInputAdapter(props: InputProps | SelectProps | NumberProps | DateProps) {
  if (props.kind === 'date') {
    const { kind: _kind, className, ...dateProps } = props
    return <DateInput className={cn('builder-field-input', className)} {...dateProps} />
  }
  if (props.kind === 'number') {
    const {
      kind,
      value,
      onValueChange,
      min,
      max,
      step,
      unit,
      integer,
      disabled,
      className,
      ...fieldProps
    } = props
    return (
      <NumberInput
        value={value}
        onValueChange={onValueChange}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
      >
        <div
          data-steppers={disabled ? undefined : ''}
          className={cn(
            'builder-field-input group/number flex h-7 w-full min-w-0 items-center text-xs',
            disabled && 'opacity-50',
            className,
          )}
        >
          <NumberInputField
            data-field-kind={kind}
            numericKind={integer ? 'integer' : 'number'}
            numericUnit={unit}
            inputMode="decimal"
            className="h-full min-w-0 px-2 text-left text-xs max-sm:text-base"
            {...fieldProps}
          />
          {unit && <span className="muted shrink-0 pr-1 text-xs">{unit}</span>}
          {!disabled && (
            <NumberInputArrows className="opacity-0 transition-opacity group-focus-within/number:opacity-100 group-hover/number:opacity-100" />
          )}
        </div>
      </NumberInput>
    )
  }
  if (props.kind === 'select')
    return props.variant === 'radio' ? (
      <FieldRadioInput {...props} />
    ) : (
      <FieldSelectInput {...props} />
    )
  const { kind = 'text', className, type, size = 'sm', ...inputProps } = props
  return (
    <Input
      variant="transparent"
      size={size}
      className={cn('builder-field-input', className)}
      data-field-kind={kind}
      numericKind={kind === 'length' || kind === 'angle' ? kind : undefined}
      type={type ?? 'text'}
      {...inputProps}
    />
  )
}

function optionValue(option: OptionElement) {
  return String(option.props.value ?? option.props.children)
}

/** Matches the tab metrics below so the hidden copy measures what the tabs need. */
const RADIO_ITEM_CLASS = 'min-w-0 gap-1.5 px-2 text-xs [&>span]:truncate'

/**
 * Equal-width tabs filling the row; when the widest choice times the count no longer fits, the
 * same choices render as the dropdown. A hidden copy keeps measuring the tabs' natural width.
 */
function FieldRadioInput(props: SelectProps) {
  const {
    kind: _kind,
    variant: _variant,
    value,
    onValueChange,
    children,
    loadOptions: _loadOptions,
    className,
    disabled,
    ...groupProps
  } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(true)
  const options = Children.toArray(children).filter(isValidElement) as OptionElement[]

  useLayoutEffect(() => {
    const root = rootRef.current
    const measure = measureRef.current
    if (!root || !measure) return
    const update = () => {
      const widths = Array.from(measure.children, (item) => (item as HTMLElement).offsetWidth)
      // The tabs are equal-width grid columns inside the track's 2px padding; RadioTab lays out six.
      setFits(widths.length <= 6 && Math.max(0, ...widths) * widths.length + 4 <= root.clientWidth)
    }
    update()
    const observer = new (ownerWindow(root).ResizeObserver)(update)
    observer.observe(root)
    observer.observe(measure)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={rootRef} className={cn('relative w-full min-w-0', className)}>
      <div
        ref={measureRef}
        aria-hidden
        className="pointer-events-none invisible absolute top-0 left-0 flex w-max font-medium [&_svg]:size-4"
      >
        {options.map((option) => (
          <span
            key={optionValue(option)}
            className={cn('inline-flex shrink-0 items-center whitespace-nowrap', RADIO_ITEM_CLASS)}
          >
            {option.props.children}
          </span>
        ))}
      </div>
      {fits ? (
        <RadioTab
          variant="field"
          size="sm"
          className="builder-field-input h-7"
          radioGroupClassName="w-full"
          value={String(value)}
          onValueChange={onValueChange}
          disabled={disabled}
          {...groupProps}
        >
          {options.map((option) => {
            const { title, children: content } = option.props
            return (
              <RadioTabItem
                key={optionValue(option)}
                value={optionValue(option)}
                className={RADIO_ITEM_CLASS}
                data-option-value={optionValue(option)}
                disabled={disabled || option.props.disabled}
                tooltip={title}
              >
                {content}
                {isIconOnly(option) && <span className="sr-only">{title}</span>}
              </RadioTabItem>
            )
          })}
        </RadioTab>
      ) : (
        <FieldSelectInput {...props} variant="dropdown" className={undefined}>
          {options.map((option) => (
            <option
              key={optionValue(option)}
              value={optionValue(option)}
              disabled={option.props.disabled}
            >
              {option.props.children}
              {isIconOnly(option) && option.props.title}
            </option>
          ))}
        </FieldSelectInput>
      )}
    </div>
  )
}

/** An option without text of its own: its `title` names it. */
function isIconOnly(option: OptionElement) {
  return !!option.props.title && typeof option.props.children !== 'string'
}

function FieldSelectInput(props: SelectProps) {
  const [open, setOpen] = useState(false)
  const {
    kind: _kind,
    variant: _variant,
    value,
    onValueChange,
    children,
    loadOptions,
    className,
    disabled,
    ...triggerProps
  } = props
  // Prefix every value so the legitimate empty-choice row is supported by Radix.
  const options = Children.toArray([children, open ? loadOptions?.() : null]).filter(
    isValidElement,
  ) as OptionElement[]
  return (
    <Select
      value={`option:${value}`}
      onValueChange={(next) => onValueChange(next.slice('option:'.length))}
      disabled={disabled}
      onOpenChange={setOpen}
    >
      <SelectTrigger
        variant="transparent"
        size="sm"
        className={cn('builder-field-input', className)}
        {...triggerProps}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="builder-field-options">
        {options.map((option) => {
          const value = optionValue(option)
          return (
            <SelectItem
              key={value}
              value={`option:${value}`}
              data-option-value={value}
              disabled={option.props.disabled}
            >
              {option.props.children}
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}
