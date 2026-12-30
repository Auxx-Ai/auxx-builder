import type { LabelHTMLAttributes, ReactNode } from 'react'
import { cn } from '../../ui/lib/utils'

/**
 * Input width of an action bar field: a length ("1′-6″"), a count ("3"), a number with steppers
 * (a count plus the 24 px arrows) or a select.
 */
export type ActionBarFieldWidth = 'length' | 'count' | 'number' | 'select'

export interface ActionBarFieldProps
  extends Omit<LabelHTMLAttributes<HTMLLabelElement>, 'children'> {
  /** Visible label before the input ("Distance", "Count", "Offset"); absent: the slot only. */
  label?: ReactNode
  /** Width of the input or select trigger in the slot (default `length`). */
  width?: ActionBarFieldWidth
  /** The input (and any menu beside it). It keeps its own parse, commit and key handling. */
  children: ReactNode
}

/**
 * One labelled input in the action bar's options row: label, input slot, fixed height and a width
 * per kind. Layout only; the input inside owns its value logic. Extra props (data attributes,
 * title, event handlers) go to the `<label>`.
 */
export function ActionBarField({
  label,
  width = 'length',
  className,
  children,
  ...props
}: ActionBarFieldProps) {
  return (
    <label className={cn('action-bar-field', className)} data-width={width} {...props}>
      {label && <span className="action-bar-field-label">{label}</span>}
      {children}
    </label>
  )
}
