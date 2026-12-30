/**
 * The app's toasts (the UI style guide's `toast`, bottom right): Sonner's own toasts, unstyled and
 * drawn here as one card (after auxxai's): the background, border and text of the app, only the
 * icon in the kind's colour, the actions as the app's buttons and the close inside the card. A
 * custom toast (`toast.custom`) gets the same card around its content. What stays and grows by
 * itself is not a toast: the background work card (`../background-work/`).
 *
 * Toasts sit above dialogs (Sonner's toaster is above every layer) and stay clickable while one is
 * open: a modal dialog turns pointer events off on the page outside it, so each toast turns them
 * back on, and a press on a toast does not dismiss the dialog (`DialogContent`). A Move, Edit or
 * Delete made in the Drawing register can be undone from its toast without closing the register.
 *
 * Toasts show in the app window that has the focus (tile windows plan, TW7): the main window's
 * `Toaster`, or the `TileWindowToaster` a popped-out tile's window mounts. Sonner keeps one store,
 * and a toaster shows only the toasts named for it (`toasterId`; none: the main window's), so
 * `toast` names the focused tile window's toaster when one has the focus and nothing otherwise
 * (one window: exactly Sonner's `toast`). An update of a shown toast (its `id`) stays where the
 * toast is. With no tile window toaster mounted, every toast is the main window's; the toasts of
 * a tile window that closes move to the main window's toaster.
 */
import { CircleAlert, CircleCheck, Info, Loader2, TriangleAlert, X } from 'lucide-react'
import { type CSSProperties, useEffect, useId } from 'react'
import {
  type ExternalToast,
  Toaster as Sonner,
  toast as sonnerToast,
  type ToasterProps,
} from 'sonner'
import { focusedAppWindow } from '../../app-windows/registry'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { usePhone } from '../lib/device-layout'
import { cn } from '../lib/utils'
import { buttonVariants } from './button'
import './sonner-touch.css'

/** `--width` is Sonner's; `CSSProperties` has no index signature. */
export const TOASTER_STYLE = { '--width': '22rem' } as CSSProperties

const ICONS: ToasterProps['icons'] = {
  success: <CircleCheck className="text-emerald-600" />,
  info: <Info className="text-blue-500" />,
  warning: <TriangleAlert className="text-amber-600" />,
  error: <CircleAlert className="text-red-500" />,
  loading: <Loader2 className="animate-spin text-muted-foreground" />,
  close: <X />,
}

const CLASS_NAMES: NonNullable<ToasterProps['toastOptions']>['classNames'] = {
  // Collapsed behind the front toast, a toast's content is hidden (Sonner does so only when styled).
  // The row wraps so a long action drops below the message rather than squeezing it to one letter
  // per line; two buttons always sit together on their own row. The close keeps the corner.
  toast: cn(
    'pointer-events-auto flex w-(--width) flex-wrap items-start gap-2 rounded-xl border border-border bg-background p-2 text-xs text-foreground shadow-lg',
    'has-[>[data-close-button]]:not-has-[>[data-cancel]]:pe-8',
    // With two buttons the message has the first row, so only the message makes room for the close.
    'has-[>[data-cancel]]:[&>[data-content]]:basis-[calc(100%-1.5rem)] has-[>[data-cancel]]:[&>[data-content]]:pe-6',
    'data-[front=false]:data-[expanded=false]:*:opacity-0',
  ),
  icon: 'relative flex size-4 shrink-0 items-center justify-center mt-1 [&_svg]:size-4',
  content: 'flex min-w-0 flex-1 basis-40 flex-col gap-0.5 py-1',
  title: 'font-medium',
  description: 'text-muted-foreground',
  // A label wider than the card (a condition's name and size) wraps inside its button.
  actionButton: cn(
    buttonVariants({ variant: 'outline', size: 'xs' }),
    'ml-auto h-auto min-h-6 max-w-full whitespace-normal py-0.5 [[data-cancel]+&]:ml-0',
  ),
  cancelButton: cn(buttonVariants({ variant: 'ghost', size: 'xs' }), 'ml-auto'),
  closeButton: cn(
    buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
    "absolute top-2 right-2 text-muted-foreground after:absolute after:-inset-2 after:content-['']",
  ),
}

/** On a phone, over the dock, the action bar and the scene toolbar (`action-bar-phone.tsx`). */
const PHONE_OFFSET = {
  bottom:
    'calc(var(--phone-dock-height, 0px) + var(--phone-action-bar-height, 0px) + var(--phone-toast-inset, 68px))',
  left: 8,
  right: 'calc(var(--phone-dock-width, 0px) + 8px)',
}

export function Toaster(props: ToasterProps) {
  const phone = usePhone()
  return (
    <Sonner
      theme="light"
      position={phone ? 'bottom-center' : 'bottom-right'}
      {...(phone && { offset: PHONE_OFFSET, mobileOffset: PHONE_OFFSET, visibleToasts: 2 })}
      closeButton
      icons={ICONS}
      style={TOASTER_STYLE}
      toastOptions={{ unstyled: true, classNames: CLASS_NAMES }}
      {...props}
    />
  )
}

/** The toasters of the tile windows (`TileWindowToaster`), by window. */
const tileToasters = new Map<Window, string>()

/**
 * Names `id` as the toaster of tile window `win` (`TileWindowToaster` does it while mounted); the
 * returned function takes it back and moves the toasts still shown there to the main window's
 * toaster (same `id`, so their later updates follow).
 */
export function registerTileToaster(win: Window, id: string): () => void {
  tileToasters.set(win, id)
  return () => {
    if (tileToasters.get(win) === id) tileToasters.delete(win)
    moveToMainToaster(id)
  }
}

/** The toast kinds that keep their kind when updated (Sonner's `message` resets it). */
const KINDS = ['success', 'info', 'warning', 'error', 'loading'] as const

/** Re-issues the shown toasts of toaster `toasterId` without a toaster: the main window's. */
function moveToMainToaster(toasterId: string): void {
  for (const shown of sonnerToast.getToasts()) {
    if (!('toasterId' in shown) || shown.toasterId !== toasterId) continue
    // An update of a shown toast merges into it: only the toaster changes.
    const data = { id: shown.id, toasterId: undefined }
    const kind = KINDS.find((entry) => entry === shown.type)
    if ('jsx' in shown && shown.jsx) {
      const jsx = shown.jsx as ReturnType<Parameters<Toast['custom']>[0]>
      sonnerToast.custom(() => jsx, data)
    } else if (kind) sonnerToast[kind](shown.title as Message, data)
    else sonnerToast.message(shown.title as Message, data)
  }
}

/** The toaster of the tile window that has the focus; undefined: the main window's. */
function focusedTileToaster(): string | undefined {
  const win = focusedAppWindow()
  return win && tileToasters.get(win)
}

/**
 * `data` named for the focused tile window's toaster; unchanged when no tile window has the focus,
 * when it names a toaster already, and for an update of a shown toast, which keeps its toaster.
 */
function routed<D extends { id?: number | string; toasterId?: string }>(
  data: D | undefined,
): D | undefined {
  if (data?.toasterId !== undefined) return data
  const id = data?.id
  const shown = id === undefined ? undefined : sonnerToast.getToasts().find((t) => t.id === id)
  const toasterId = shown
    ? 'toasterId' in shown
      ? shown.toasterId
      : undefined
    : focusedTileToaster()
  return toasterId === undefined ? data : ({ ...data, toasterId } as D)
}

type Toast = typeof sonnerToast
type Message = Parameters<Toast>[0]

/** Sonner's `toast`, shown in the focused app window (see above). */
export const toast: Toast = Object.assign(
  (message: Message, data?: ExternalToast) => sonnerToast(message, routed(data)),
  {
    success: (message: Message, data?: ExternalToast) => sonnerToast.success(message, routed(data)),
    info: (message: Message, data?: ExternalToast) => sonnerToast.info(message, routed(data)),
    warning: (message: Message, data?: ExternalToast) => sonnerToast.warning(message, routed(data)),
    error: (message: Message, data?: ExternalToast) => sonnerToast.error(message, routed(data)),
    message: (message: Message, data?: ExternalToast) => sonnerToast.message(message, routed(data)),
    loading: (message: Message, data?: ExternalToast) => sonnerToast.loading(message, routed(data)),
    custom: (jsx: Parameters<Toast['custom']>[0], data?: ExternalToast) =>
      sonnerToast.custom(jsx, routed(data)),
    promise: <ToastData,>(
      promise: Parameters<typeof sonnerToast.promise<ToastData>>[0],
      data?: Parameters<typeof sonnerToast.promise<ToastData>>[1],
    ) => sonnerToast.promise<ToastData>(promise, routed(data)),
    dismiss: sonnerToast.dismiss,
    getHistory: sonnerToast.getHistory,
    getToasts: sonnerToast.getToasts,
  },
)

/**
 * The toaster of a popped-out tile's window: mounted by the tile window (`TW-C`) inside its
 * `TileWindowContext`, it shows the toasts made while that window has the focus.
 */
export function TileWindowToaster(props: Omit<ToasterProps, 'id'>) {
  const id = useId()
  const { window: win } = useTileWindow()
  useEffect(() => registerTileToaster(win, id), [win, id])
  return <Toaster {...props} id={id} />
}
