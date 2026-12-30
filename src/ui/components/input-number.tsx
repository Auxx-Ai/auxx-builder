// packages/ui/src/components/input-number.tsx (copied from AuxxAI)
'use client'

import { TouchNumericInput } from '../touch-numeric-input'
import { leaveFieldOnEscape } from '../lib/leave-field'
import { cn } from '../lib/utils'
import { ChevronDown, ChevronUp } from 'lucide-react'
import * as React from 'react'
import {
  clampValue,
  decrementValue,
  incrementValue,
  parseNumberFieldText,
} from './input-number-utils'

// ============================================================================
// Types & Interfaces
// ============================================================================

/**
 * Context value provided by NumberInput to all child components
 */
export type NumberValueChange =
  | ((value: number | undefined) => void)
  | ((value: number | undefined) => string | null | undefined)

interface NumberInputContextValue {
  /** Current number value */
  value: number | undefined
  /** Whether the input is disabled */
  disabled?: boolean
  /** Minimum allowed value */
  min?: number
  /** Maximum allowed value */
  max?: number
  /** Step increment/decrement amount */
  step: number
  /** Increment the value by step amount */
  increment: () => void
  /** Decrement the value by step amount */
  decrement: () => void
  /** Set a new value with validation and clamping */
  setValue: NumberValueChange
  /** Register a function to commit pending display value (called by NumberInputField) */
  registerCommitFn: (fn: () => void) => void
  /** Commit any pending typed value before increment/decrement */
  commitPendingValue: () => void
}

/**
 * Props for the NumberInput root component (context provider)
 */
interface NumberInputProps extends React.PropsWithChildren {
  /** Controlled value */
  value?: number
  /** Callback when value changes */
  onValueChange?: NumberValueChange
  /** Minimum allowed value */
  min?: number
  /** Maximum allowed value */
  max?: number
  /** Step increment/decrement amount (default: 1) */
  step?: number
  /** Whether the input is disabled */
  disabled?: boolean
}

/**
 * Props for the NumberInputField component
 */
interface NumberInputFieldProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  numericKind?: 'integer' | 'number'
  numericUnit?: string
  // Value and constraints come from context
}

/**
 * Props for the NumberInputIncrement/Decrement components
 */
interface NumberInputStepperProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  // Uses context for increment/decrement functions
}

/**
 * Props for the NumberInputArrows component
 */
interface NumberInputArrowsProps extends React.HTMLAttributes<HTMLDivElement> {
  // Container div props
}

// ============================================================================
// Context
// ============================================================================

/** Context for NumberInput state and actions */
const NumberInputContext = React.createContext<NumberInputContextValue | undefined>(undefined)

/**
 * Hook to access NumberInput context
 * @throws Error if used outside NumberInput provider
 */
function useNumberInput() {
  const context = React.useContext(NumberInputContext)
  if (!context) {
    throw new Error('NumberInput components must be used within a NumberInput provider')
  }
  return context
}

// ============================================================================
// NumberInput (Root Component)
// ============================================================================

/**
 * NumberInput root component that provides context for number input behavior.
 * This component does NOT render any DOM elements - it only provides context.
 * Always controlled: `value` may be undefined (an empty or "Mixed" field).
 */
function NumberInput(props: NumberInputProps) {
  const { value, onValueChange, min, max, step = 1, disabled = false, children } = props

  // Ref to store the commit function from NumberInputField
  const commitFnRef = React.useRef<(() => void) | null>(null)

  /**
   * Register a function to commit pending display value
   * Called by NumberInputField to register its commit function
   */
  const registerCommitFn = React.useCallback((fn: () => void) => {
    commitFnRef.current = fn
  }, [])

  /**
   * Commit any pending typed value before increment/decrement
   * Called by NumberInputIncrement/Decrement before operating
   */
  const commitPendingValue = React.useCallback(() => {
    commitFnRef.current?.()
  }, [])

  /**
   * Set value with validation and clamping
   */
  const setValue = React.useCallback(
    (newValue: number | undefined) => {
      return onValueChange?.(clampValue(newValue, min, max))
    },
    [min, max, onValueChange],
  )

  /**
   * Increment value by step amount
   */
  const increment = React.useCallback(() => {
    if (disabled) return
    const newValue = incrementValue(value, step, max)
    setValue(newValue)
  }, [disabled, value, step, max, setValue])

  /**
   * Decrement value by step amount
   */
  const decrement = React.useCallback(() => {
    if (disabled) return
    const newValue = decrementValue(value, step, min)
    setValue(newValue)
  }, [disabled, value, step, min, setValue])

  const contextValue: NumberInputContextValue = React.useMemo(
    () => ({
      value,
      disabled,
      min,
      max,
      step,
      increment,
      decrement,
      setValue,
      registerCommitFn,
      commitPendingValue,
    }),
    [
      value,
      disabled,
      min,
      max,
      step,
      increment,
      decrement,
      setValue,
      registerCommitFn,
      commitPendingValue,
    ],
  )

  return <NumberInputContext.Provider value={contextValue}>{children}</NumberInputContext.Provider>
}

// ============================================================================
// Held steps
// ============================================================================

/**
 * A value shown at once and committed once later: the number an arrow key steps to while it is
 * held (OS key repeat included), a slider's keyboard value, a name being typed. Every commit of a
 * design edit clones and validates the whole design, so a stream of them freezes the editor;
 * `hold` keeps the latest value and `take` hands it over once (null when nothing is pending).
 */
export interface PendingCommit<T> {
  hold(value: T): void
  /** The value held, if any. */
  peek(): { value: T } | null
  /** The value held, once: the holder is empty afterwards. */
  take(): { value: T } | null
  drop(): void
}

export function pendingCommit<T>(): PendingCommit<T> {
  let pending: { value: T } | null = null
  return {
    hold: (value) => {
      pending = { value }
    },
    peek: () => pending,
    take: () => {
      const taken = pending
      pending = null
      return taken
    },
    drop: () => {
      pending = null
    },
  }
}

/** The keys that step a number field: Arrow Up and Down by `step`, Page Up and Down by ten. */
export function steppedNumber(
  key: string,
  current: number | undefined,
  { step, min, max }: { step: number; min?: number; max?: number },
): number | null {
  switch (key) {
    case 'ArrowUp':
      return incrementValue(current, step, max)
    case 'ArrowDown':
      return decrementValue(current, step, min)
    case 'PageUp':
      return incrementValue(current, step * 10, max)
    case 'PageDown':
      return decrementValue(current, step * 10, min)
    default:
      return null
  }
}

/**
 * A number field's step keys while held: each keydown (OS repeat included) steps from the value
 * already reached, else the typed text, else the saved value, and is only shown; `take` hands the
 * value reached to the field's one commit (key release, Enter or blur).
 */
export function heldNumberSteps() {
  const held = pendingCommit<number>()
  return {
    /** The value a step key shows next, held for the commit; null for any other key. */
    keyDown(
      key: string,
      typed: string,
      saved: number | undefined,
      limits: { step: number; min?: number; max?: number },
    ): number | null {
      const parsed = parseNumberFieldText(typed.trim())
      const from =
        held.peek()?.value ?? (parsed !== null ? clampValue(parsed, limits.min, limits.max) : saved)
      const next = steppedNumber(key, from, limits)
      if (next !== null) held.hold(next)
      return next
    },
    take: held.take,
    drop: held.drop,
  }
}

// ============================================================================
// NumberInputField
// ============================================================================

/**
 * NumberInputField component - the actual input element for number input.
 * Styled to match InputGroupInput and includes keyboard navigation.
 * Use this INSIDE InputGroup components.
 *
 * @example
 * ```tsx
 * <NumberInput value={quantity} onValueChange={setQuantity}>
 *   <InputGroup>
 *     <NumberInputField id="quantity" placeholder="1" />
 *   </InputGroup>
 * </NumberInput>
 * ```
 */
const NumberInputField = React.forwardRef<HTMLInputElement, NumberInputFieldProps>(
  ({ className, onKeyDown, onKeyUp, onBlur, numericKind = 'number', ...props }, ref) => {
    const { value, disabled, min, max, step, setValue, registerCommitFn } = useNumberInput()
    // The value a held step key has reached: shown at once, committed once on key release, Enter
    // or blur (a single press commits once too), so OS key repeat does not write every step.
    const [held] = React.useState(heldNumberSteps)

    // Local state to track what the user is typing (allows free typing without clamping)
    const [displayValue, setDisplayValue] = React.useState<string>(
      value !== undefined ? String(value) : '',
    )

    // Sync display value with context value when it changes externally
    React.useEffect(() => {
      setDisplayValue(value !== undefined ? String(value) : '')
    }, [value])

    /**
     * Commit the current display value to context (parse and set)
     * This is called by increment/decrement before they operate
     */
    const commitDisplayValue = React.useCallback(() => {
      const stepped = held.take()
      if (stepped) {
        setValue(stepped.value)
        return
      }
      const inputValue = displayValue.trim()
      if (inputValue === '' || inputValue === '-') {
        setValue(undefined)
        return
      }
      const numValue = parseNumberFieldText(inputValue)
      if (numValue !== null) {
        const clampedValue = clampValue(numValue, min, max)
        setValue(clampedValue)
      }
    }, [held, displayValue, setValue, min, max])

    // Register the commit function with the context
    React.useEffect(() => {
      registerCommitFn(commitDisplayValue)
    }, [registerCommitFn, commitDisplayValue])

    /**
     * Handle keyboard navigation
     */
    const handleKeyDown = React.useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        // Call user's onKeyDown if provided
        onKeyDown?.(e)

        if (disabled) return

        switch (e.key) {
          // Enter commits and Escape reverts the typed text; both stay inside the field so a
          // surrounding dialog neither submits nor closes.
          case 'Enter':
            e.preventDefault()
            e.stopPropagation()
            commitDisplayValue()
            break
          case 'Escape':
            e.preventDefault()
            e.stopPropagation()
            held.drop()
            leaveFieldOnEscape(e.currentTarget, () =>
              setDisplayValue(value !== undefined ? String(value) : ''),
            )
            break
          case 'ArrowUp':
          case 'ArrowDown':
          case 'PageUp':
          case 'PageDown': {
            e.preventDefault()
            const next = held.keyDown(e.key, displayValue, value, { step, min, max })
            if (next !== null) setDisplayValue(String(next))
            break
          }
          case 'Home':
            if (min !== undefined) {
              e.preventDefault()
              held.drop()
              setValue(min)
            }
            break
          case 'End':
            if (max !== undefined) {
              e.preventDefault()
              held.drop()
              setValue(max)
            }
            break
        }
      },
      [
        disabled,
        onKeyDown,
        commitDisplayValue,
        held,
        displayValue,
        setValue,
        value,
        step,
        max,
        min,
      ],
    )

    /** Releasing a key commits the value a held step key reached, once. */
    const handleKeyUp = React.useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        onKeyUp?.(e)
        const stepped = held.take()
        if (stepped) setValue(stepped.value)
      },
      [onKeyUp, held, setValue],
    )

    /**
     * Handle blur - parse, clamp, and sync to context, then call user's onBlur
     */
    const handleBlur = React.useCallback(
      (e: React.FocusEvent<HTMLInputElement>) => {
        // A step key still held: commit the value it reached.
        const stepped = held.take()
        if (stepped) {
          setValue(stepped.value)
          setDisplayValue(String(stepped.value))
          onBlur?.(e)
          return
        }
        // Parse and clamp the value FIRST
        const inputValue = displayValue.trim()
        if (inputValue === '' || inputValue === '-') {
          setValue(undefined)
          setDisplayValue('')
          // Call user's onBlur AFTER value is updated
          onBlur?.(e)
          return
        }

        const numValue = parseNumberFieldText(inputValue)
        if (numValue !== null) {
          // Clamp the value
          const clampedValue = clampValue(numValue, min, max)

          // Update both context and display value immediately
          setValue(clampedValue)
          setDisplayValue(clampedValue !== undefined ? String(clampedValue) : '')
        } else {
          // Invalid input - revert to context value
          setDisplayValue(value !== undefined ? String(value) : '')
        }

        // Call user's onBlur AFTER value is updated
        onBlur?.(e)
      },
      [onBlur, held, displayValue, setValue, min, max, value],
    )

    /**
     * Handle input change - update display value only (no validation/clamping)
     */
    const handleChange = React.useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        // Allow free typing - don't validate or clamp here; typing replaces a stepped value.
        held.drop()
        setDisplayValue(e.target.value)
      },
      [held],
    )

    return (
      <TouchNumericInput
        ref={ref}
        // Text, not `number`: a number input hands over an empty value for `1,250` or `$12`,
        // which the field's grammar reads (parseNumberFieldText). The role stays spinbutton.
        type="text"
        inputMode="decimal"
        numericKind={numericKind}
        onNumericCommit={(text) => {
          const next = text.trim() === '' ? undefined : Number(text)
          const message = next !== value ? setValue(next) : null
          setDisplayValue(text)
          return typeof message === 'string' ? message : null
        }}
        data-slot="input-group-control"
        role="spinbutton"
        autoComplete="off"
        // Enter commits the typed value (handleKeyDown): the on-screen keyboard says so.
        enterKeyHint="done"
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        value={displayValue}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={handleBlur}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        className={cn(
          // Match InputGroupInput styling
          'flex-1 text-center rounded-none border-0 bg-transparent! shadow-none focus-visible:ring-0 focus-visible:outline-none focus:ring-0 focus:outline-none dark:bg-transparent!',
          // Text sizing
          'text-sm',
          className,
        )}
        {...props}
      />
    )
  },
)
NumberInputField.displayName = 'NumberInputField'

// ============================================================================
// NumberInputIncrement
// ============================================================================

/**
 * NumberInputIncrement component - button to increment the value.
 * Use this inside InputGroupAddon for explicit increment control.
 *
 * @example
 * ```tsx
 * <NumberInput value={quantity} onValueChange={setQuantity}>
 *   <InputGroup>
 *     <NumberInputField />
 *     <InputGroupAddon align="inline-end">
 *       <NumberInputIncrement />
 *     </InputGroupAddon>
 *   </InputGroup>
 * </NumberInput>
 * ```
 */
const NumberInputIncrement = React.forwardRef<HTMLButtonElement, NumberInputStepperProps>(
  ({ className, onClick, children, ...props }, ref) => {
    const { increment, disabled, value, max, commitPendingValue } = useNumberInput()

    const handleClick = React.useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(e)
        if (!e.defaultPrevented) {
          // Commit any typed value before incrementing
          commitPendingValue()
          increment()
        }
      },
      [onClick, commitPendingValue, increment],
    )

    // Disable button if at max value
    const isDisabled = disabled || (max !== undefined && value !== undefined && value >= max)

    return (
      <button
        ref={ref}
        type="button"
        onClick={handleClick}
        disabled={isDisabled}
        className={cn(
          'flex items-center justify-center size-5.5 rounded cursor-default',
          'text-muted-foreground hover:text-foreground hover:bg-neutral-200 dark:hover:bg-neutral-800',
          'transition-colors',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          className,
        )}
        aria-label="Increment"
        {...props}
      >
        {children}
      </button>
    )
  },
)
NumberInputIncrement.displayName = 'NumberInputIncrement'

// ============================================================================
// NumberInputDecrement
// ============================================================================

/**
 * NumberInputDecrement component - button to decrement the value.
 * Use this inside InputGroupAddon for explicit decrement control.
 *
 * @example
 * ```tsx
 * <NumberInput value={quantity} onValueChange={setQuantity}>
 *   <InputGroup>
 *     <InputGroupAddon align="inline-start">
 *       <NumberInputDecrement />
 *     </InputGroupAddon>
 *     <NumberInputField />
 *   </InputGroup>
 * </NumberInput>
 * ```
 */
const NumberInputDecrement = React.forwardRef<HTMLButtonElement, NumberInputStepperProps>(
  ({ className, onClick, children, ...props }, ref) => {
    const { decrement, disabled, value, min, commitPendingValue } = useNumberInput()

    const handleClick = React.useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(e)
        if (!e.defaultPrevented) {
          // Commit any typed value before decrementing
          commitPendingValue()
          decrement()
        }
      },
      [onClick, commitPendingValue, decrement],
    )

    // Disable button if at min value
    const isDisabled = disabled || (min !== undefined && value !== undefined && value <= min)

    return (
      <button
        ref={ref}
        type="button"
        onClick={handleClick}
        disabled={isDisabled}
        className={cn(
          'flex items-center justify-center size-5.5 rounded cursor-default',
          'text-muted-foreground hover:text-foreground hover:bg-neutral-200 dark:hover:bg-neutral-800',
          'transition-colors',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          className,
        )}
        aria-label="Decrement"
        {...props}
      >
        {children}
      </button>
    )
  },
)
NumberInputDecrement.displayName = 'NumberInputDecrement'

// ============================================================================
// NumberInputArrows
// ============================================================================

/**
 * NumberInputArrows component - compact vertical stepper with up/down arrows.
 * Place at the end of an InputGroup for native-like number input controls.
 *
 * @example
 * ```tsx
 * <NumberInput value={count} onValueChange={setCount}>
 *   <InputGroup>
 *     <NumberInputField />
 *     <NumberInputArrows />
 *   </InputGroup>
 * </NumberInput>
 * ```
 */
const NumberInputArrows = React.forwardRef<HTMLDivElement, NumberInputArrowsProps>(
  ({ className, ...props }, ref) => {
    /**
     * Prevent mousedown from stealing focus from the input field.
     * Without this, clicking arrows causes: blur (saves old value) → click (increments)
     * which results in the wrong value being saved.
     */
    const preventFocusLoss = (e: React.MouseEvent) => e.preventDefault()

    return (
      <div
        ref={ref}
        className={cn(
          'flex h-full flex-col border-l border-primary-200 overflow-hidden rounded-r-[var(--radius)]',
          className,
        )}
        {...props}
      >
        <NumberInputIncrement
          onMouseDown={preventFocusLoss}
          className={cn(
            // Reset default size-5.5 and rounded
            'size-auto rounded-none',
            // Half height, fixed width
            'h-1/2 w-6',
            // Round top-right corner to match InputGroup
            'rounded-tr-[calc(var(--radius)-5px)]',
            // Separator between buttons
            'border-b border-primary-200',
          )}
        >
          <ChevronUp className="size-3" />
        </NumberInputIncrement>

        <NumberInputDecrement
          onMouseDown={preventFocusLoss}
          className={cn(
            // Reset default size-5.5 and rounded
            'size-auto rounded-none',
            // Half height, fixed width
            'h-1/2 w-6',
            // Round bottom-right corner to match InputGroup
            'rounded-br-[calc(var(--radius)-5px)]',
          )}
        >
          <ChevronDown className="size-3" />
        </NumberInputDecrement>
      </div>
    )
  },
)
NumberInputArrows.displayName = 'NumberInputArrows'

// ============================================================================
// Exports
// ============================================================================

export { NumberInput, NumberInputField, NumberInputArrows }
