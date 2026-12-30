/**
 * The sheet picker in the real `Popover`: 460 px, 420 more with the preview, at most 600 px high or
 * the height available. It takes every `SheetPicker` prop and resets with each opening.
 *
 * ```tsx
 * <SheetPickerPopover open={open} onOpenChange={setOpen} anchor={buttonRef} {...pickerProps} />
 * ```
 *
 * - **`anchor`:** an element, a ref to one, or a point `{ x, y }` in the window's coordinates. With
 *   `children` instead, they are the anchor (`PopoverAnchor asChild`, around a trigger).
 * - **From a menu:** set `open` in the menu row's `onSelect`, nothing more. A Radix menu's focus trap
 *   holds until the menu is gone, takes the focus back from whatever opened during it, and a popover
 *   then closes at once (see `overlay-menu.tsx`). So the popover opens only once no menu is left, plus
 *   a frame for the focus the menu hands back (at most `MENU_WAIT_MS` later), and focuses its search
 *   field itself.
 * - **Esc** clears the query first, then closes. A click outside closes; losing the focus does not.
 * - **Over a dialog** it works as any popover there (the content takes pointer events itself), when
 *   rendered inside the `DialogContent`, outside anything of the dialog's that handles keys. The
 *   dialog's focus trap gives way only once the popover's focus scope is up, so the search field
 *   takes the focus again then (`onOpenAutoFocus`): the picker's own focus on mount is taken back.
 */
import { Popover as PopoverPrimitive } from 'radix-ui'
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { Popover, PopoverAnchor, PopoverContent } from '../../ui/components/popover'
import { SheetPicker, type SheetPickerHandle, type SheetPickerProps } from './sheet-picker'

/** The longest it waits for a menu to go, ms: past this another menu is simply open. */
const MENU_WAIT_MS = 500

export type SheetPickerAnchor = Element | RefObject<Element | null> | { x: number; y: number }

export interface SheetPickerPopoverProps extends Omit<SheetPickerProps, 'handleRef'> {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor?: SheetPickerAnchor
  /** The anchor, when it is an element of the caller's own (a trigger). */
  children?: ReactNode
  align?: ComponentProps<typeof PopoverPrimitive.Content>['align']
  side?: ComponentProps<typeof PopoverPrimitive.Content>['side']
}

const emptyRect = (x: number, y: number) => DOMRect.fromRect({ x, y, width: 0, height: 0 })

/** What Radix measures: the anchor as it is at each measure. */
function rectOf(anchor: SheetPickerAnchor | undefined): DOMRect {
  if (!anchor) return emptyRect(0, 0)
  if ('x' in anchor && 'y' in anchor && !('getBoundingClientRect' in anchor))
    return emptyRect(anchor.x, anchor.y)
  const element = 'current' in anchor ? anchor.current : (anchor as Element)
  return element?.getBoundingClientRect() ?? emptyRect(0, 0)
}

/** `open`, once no menu's focus trap holds (see the file comment). */
function useOpenAfterMenus(open: boolean): boolean {
  const { window: win } = useTileWindow()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!open) {
      setReady(false)
      return
    }
    const started = win.performance.now()
    let frame = 0
    const wait = () => {
      const menu = win.document.querySelector('[data-state="open"][role="menu"]')
      const closing = win.document.querySelector('[data-state="closed"][role="menu"]')
      if ((menu || closing) && win.performance.now() - started < MENU_WAIT_MS) {
        frame = win.requestAnimationFrame(wait)
        return
      }
      frame = win.requestAnimationFrame(() => setReady(true))
    }
    frame = win.requestAnimationFrame(wait)
    return () => win.cancelAnimationFrame(frame)
  }, [open, win])
  return open && ready
}

export function SheetPickerPopover({
  open,
  onOpenChange,
  anchor,
  children,
  align = 'start',
  side = 'bottom',
  ...picker
}: SheetPickerPopoverProps) {
  const shown = useOpenAfterMenus(open)
  const handle = useRef<SheetPickerHandle>(null)
  const latestAnchor = useRef(anchor)
  latestAnchor.current = anchor
  const virtualRef = useMemo(
    () => ({ current: { getBoundingClientRect: () => rectOf(latestAnchor.current) } }),
    [],
  )
  return (
    <Popover
      open={shown}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      {children ? (
        <PopoverAnchor asChild>{children}</PopoverAnchor>
      ) : (
        <PopoverAnchor virtualRef={virtualRef} />
      )}
      <PopoverContent
        align={align}
        side={side}
        collisionPadding={8}
        className="h-[min(600px,var(--radix-popover-content-available-height))] w-auto max-w-[var(--radix-popover-content-available-width)] overflow-hidden p-0"
        data-sheet-picker-popover
        // Over a modal dialog: its scroll lock would stop a touch scroll (the dialog stops the wheel).
        onTouchMove={(event) => event.stopPropagation()}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          handle.current?.focus()
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (handle.current?.escape()) event.preventDefault()
        }}
      >
        <SheetPicker {...picker} handleRef={handle} />
      </PopoverContent>
    </Popover>
  )
}
