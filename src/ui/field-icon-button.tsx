import { IconButton, type IconButtonProps } from './components/icon-button'
import { cn } from './lib/utils'

/**
 * An icon action on a field's value (Go to a level's plan, Edit material, Turn 90°), in a column of
 * its own after the value: pass it in `FieldPanelRow`'s `trailing`, one per cell, never inside the
 * value cell. A ghost button filling the 28 px cell with a 14 px icon, always shown, muted until
 * hovered; at the panel's rounded corners it takes the row tint's radius (`field-panel.css`).
 * Decided from the field icon buttons mockup.
 */
export function FieldIconButton({
  className,
  ...props
}: Omit<IconButtonProps, 'size' | 'variant'>) {
  return (
    <IconButton
      {...FIELD_ICON_BUTTON_PROPS}
      className={cn(FIELD_ICON_BUTTON_CLASS, className)}
      {...props}
    />
  )
}

/** The look of `FieldIconButton` for a plain `Button` where a wrapper must own it (a popover's trigger). */
export const FIELD_ICON_BUTTON_CLASS =
  'size-full min-h-7 rounded-none text-muted-foreground hover:text-foreground'

/** With `FIELD_ICON_BUTTON_CLASS`: the size, variant and the hook `field-panel.css` rounds. */
export const FIELD_ICON_BUTTON_PROPS = {
  size: 'icon-xs',
  variant: 'ghost',
  'data-field-icon-button': '',
} as const
