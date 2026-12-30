import { AlertTriangle } from 'lucide-react'
import { useRef, useState } from 'react'
import { cn } from './lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from './components/tooltip'

/**
 * Whether the reason shows after a press on the icon, or null when the press leaves it alone. A
 * finger or a pen has no hover, so its tap opens the reason and a second tap closes it; a mouse
 * keeps the tooltip's own behaviour (shown on hover, closed by a click).
 */
export function reasonOpenAfterPress(pointerType: string, wasOpen: boolean): boolean | null {
  return pointerType === 'mouse' ? null : !wasOpen
}

/**
 * The reason a menu or command row is disabled: a warning icon at the end of the row, before the
 * shortcut, with the reason in its tooltip. Renders nothing without a reason.
 *
 * A disabled row takes no pointer events (`data-disabled:pointer-events-none`), so the icon takes
 * its own; the row stays disabled, and a click on the icon does not reach it. Disabled rows are
 * skipped by the arrow keys, so the reason is also the icon's name (`role="img"` with
 * `aria-label`), which a row named from its content reads after its label.
 *
 * A tooltip does not open on a tap, so a tap on the icon opens the reason itself; a tap outside
 * closes it, as the tooltip does.
 */
export function DisabledReasonIcon({ reason, className }: { reason?: string; className?: string }) {
  const [open, setOpen] = useState(false)
  // The press in progress: the tooltip closes on pointer down, so the toggle reads the state before.
  const press = useRef<{ pointerType: string; wasOpen: boolean } | null>(null)
  if (!reason) return null
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={reason}
          data-disabled-reason={reason}
          className={cn(
            'pointer-events-auto flex shrink-0 items-center text-yellow-600 dark:text-yellow-400',
            className,
          )}
          onPointerDown={(event) => {
            press.current = { pointerType: event.pointerType, wasOpen: open }
          }}
          onPointerUp={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            const next = press.current
              ? reasonOpenAfterPress(press.current.pointerType, press.current.wasOpen)
              : null
            press.current = null
            if (next === null) return
            // Keeps the trigger's own click handler, which closes the tooltip, out of it.
            event.preventDefault()
            setOpen(next)
          }}
        >
          <AlertTriangle className="size-4" />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <div className="max-w-xs">{reason}</div>
      </TooltipContent>
    </Tooltip>
  )
}
