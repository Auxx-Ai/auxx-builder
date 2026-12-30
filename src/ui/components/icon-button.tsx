import { Button, type ButtonProps } from './button'
import { SimpleTooltip, type SimpleTooltipProps } from './tooltip'

export interface IconButtonProps extends Omit<ButtonProps, 'aria-label' | 'title'> {
  /** The button's accessible name (`aria-label`). */
  label?: string
  /** Tooltip text; defaults to `label`. */
  tooltip?: string
  /** Tooltip content in place of the text (several lines, for example). */
  tooltipContent?: SimpleTooltipProps['contentComponent']
  /**
   * Why the action is unavailable. When set it replaces the tooltip text and, unless `disabled`
   * is given, disables the button.
   */
  disabledReason?: string
  /** Keyboard shortcut chip(s) shown in the tooltip. */
  shortcut?: SimpleTooltipProps['shortcut']
  /**
   * Wrap the button in `<span className="inline-flex">`: a disabled button gets no pointer events,
   * so the span keeps its tooltip.
   */
  wrap?: boolean
  /** Passed to `SimpleTooltip`; on by default so the click reaches the button. */
  allowInteraction?: boolean
  /** The tooltip's side (`SimpleTooltip`'s default when absent). */
  side?: SimpleTooltipProps['side']
}

/**
 * A button with a tooltip: `SimpleTooltip` around a `Button` whose accessible name is `label`.
 * Size and variant default to the icon-button pair `icon-sm` / `ghost` and are passed through.
 */
export function IconButton({
  label,
  tooltip,
  tooltipContent,
  disabledReason,
  shortcut,
  wrap = false,
  allowInteraction = true,
  side,
  size = 'icon-sm',
  variant = 'ghost',
  disabled,
  ...props
}: IconButtonProps) {
  const button = (
    <Button
      size={size}
      variant={variant}
      aria-label={label}
      disabled={disabled ?? (disabledReason !== undefined ? !!disabledReason : undefined)}
      {...props}
    />
  )
  return (
    <SimpleTooltip
      content={disabledReason ?? tooltip ?? label}
      contentComponent={disabledReason ? undefined : tooltipContent}
      shortcut={shortcut}
      allowInteraction={allowInteraction}
      {...(side && { side })}
    >
      {wrap ? <span className="inline-flex">{button}</span> : button}
    </SimpleTooltip>
  )
}
