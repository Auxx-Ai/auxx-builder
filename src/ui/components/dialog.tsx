import { useDialogSubmit } from './use-dialog-submit'
;('use client')

import { keepKeyboardClosedOnOpen } from '../lib/coarse-pointer'
import { cn } from '../lib/utils'
import { cva, type VariantProps } from 'class-variance-authority'
import { X } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { isElement } from '../../app-windows/dom-guards'
import { TileWindowContext } from '../../app-windows/tile-window-context'
import {
  FirstOpenProvider,
  useFirstOpen,
  useFirstOpened,
  useWindowOnOpen,
  withPortalContainer,
} from './portal-container'
import { NoSectionStateScope } from './section-state-scope'
import * as React from 'react'
import './touch-overlays.css'

/** Whether `target` is inside the app's toasts (`Toaster`, drawn outside every dialog). */
const onToast = (target: EventTarget | null) =>
  isElement(target) && !!target.closest('[data-sonner-toaster]')

// const Dialog = DialogPrimitive.Root
const Dialog: typeof DialogPrimitive.Root = (props) => {
  // A dialog of the app opened from a tile window opens there (tile windows plan, TW7).
  const opened = useWindowOnOpen(props.open)
  const inherited = React.useContext(TileWindowContext)
  const firstOpen = useFirstOpen(props)
  // The provider is always there, so a change of window does not remount the dialog's tree.
  return (
    <TileWindowContext value={opened ?? inherited}>
      {/* tells downstream consumers (like Popover) that they are inside a dialog */}
      <DialogProvider isInsideDialog={true}>
        <FirstOpenProvider value={firstOpen.opened}>
          <DialogPrimitive.Root {...props} onOpenChange={firstOpen.onOpenChange} />
        </FirstOpenProvider>
      </DialogProvider>
    </TileWindowContext>
  )
}
type DialogContextValue = {
  isInsideDialog: boolean
  portalContainerRef: React.RefObject<HTMLDivElement | null> | null
}

export const DialogContext = React.createContext<DialogContextValue>({
  isInsideDialog: false,
  portalContainerRef: null,
})

const DialogProvider = ({ children }: React.PropsWithChildren<{ isInsideDialog: boolean }>) => (
  <DialogContext.Provider
    value={{
      isInsideDialog: true,
      portalContainerRef: null,
    }}
  >
    {children}
  </DialogContext.Provider>
)

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = withPortalContainer(DialogPrimitive.Portal)

const DialogClose = DialogPrimitive.Close

function DialogOverlay({
  className,
  backdropBlur = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay> & { backdropBlur?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        'fixed inset-0 z-50 transition-all duration-100 data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=open]:fade-in',
        backdropBlur && 'backdrop-blur-sm',
        // 'fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
        className,
      )}
      {...props}
    />
  )
}
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

const dialogVariants = cva(
  'relative z-50 grid p-[4px] focus:ring-ring/20 focus:outline-none shadow-xl dark:shadow-black/40 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 sm:rounded-[20px]',
  {
    variants: {
      variant: {
        default: 'border ring-primary-200 bg-black/5 dark:border-neutral-900  dark:text-white',
      },
      position: {
        default: 'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
        bl: 'left-6 bottom-6 data-[state=closed]:slide-out-to-bottom-16 data-[state=open]:slide-in-from-bottom-16',
        bc: 'left-[50%] top-[50%] translate-x-[-50%] bottom-6 data-[state=closed]:slide-out-to-bottom-16 data-[state=open]:slide-in-from-bottom-16',
        br: 'right-6 bottom-6 data-[state=closed]:slide-out-to-bottom-16 data-[state=open]:slide-in-from-bottom-16',
        tc: 'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
      },
      // `w-full` lives on each size token (not the cva base) so the content-sized
      // `content` token can use `w-fit` without a conflicting `w-full`.
      size: {
        default: 'w-full max-w-lg',
        xs: 'w-full max-w-sm',
        sm: 'w-full max-w-md',
        md: 'w-full max-w-lg',
        lg: 'w-full max-w-xl',
        xl: 'w-full max-w-2xl',
        xxl: 'w-full max-w-3xl',
        '3xl': 'w-full max-w-4xl',
        '5xl': 'w-full max-w-5xl',
        fullscreen: 'w-screen h-screen',
        // Shrink-wraps to the widest child (capped at 95vw). Use for dialogs whose
        // width is driven by their content — e.g. an animated `DialogNavPages` body.
        // On mobile it spans full-width (edge-to-edge) like the fixed-size tokens.
        content: 'w-fit max-w-[95vw] max-sm:w-full! max-sm:max-w-full!',
      },
    },
    defaultVariants: { variant: 'default', position: 'default', size: 'default' },
  },
)
//before:content-[''] before:absolute before:-top-[5%] before:left-[10%] before:w-[80%] before:h-[30%] before:-z-0 before:rounded-full before:bg-linear-to-r before:from-[#ffc58b] before:via-[#e1a6ff] before:to-[#352cee] before:opacity-100 before:blur-2xl before:mix-blend-color-dodge before:transition-opacity before:duration-1000 before:delay-1000

/** Fixed, max-width dialog size tokens (excludes `fullscreen`/`content`). */
export type DialogSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl' | '3xl' | '5xl'

/**
 * rem widths matching each `DialogSize` token's `max-w-*` class in
 * `dialogVariants` above. Hand-synced — Tailwind JIT needs the literal class
 * strings, so these can't be derived from the map. Keep the two in step.
 */
export const dialogSizeRem: Record<DialogSize, number> = {
  xs: 24, // max-w-sm
  sm: 28, // max-w-md
  md: 32, // max-w-lg
  lg: 36, // max-w-xl
  xl: 42, // max-w-2xl
  xxl: 48, // max-w-3xl
  '3xl': 56, // max-w-4xl
  '5xl': 64, // max-w-5xl
}

export interface DialogContentProps
  extends React.ComponentProps<typeof DialogPrimitive.Content>,
    VariantProps<typeof dialogVariants> {
  /** Whether to show the close button. Defaults to true */
  showClose?: boolean
  innerClassName?: string
  /** Keep the scene visible when a dialog reviews a geometry preview. */
  overlayClassName?: string
  /**
   * Opt in to a full-height mobile sheet: on `max-sm` the dialog fills the
   * viewport (`100dvh`, less the on-screen keyboard) with the footer pinned to
   * the bottom and the body scrolling between a fixed header and footer. The
   * opted-in dialog must mark its own scrolling body
   * `flex-1 min-h-0 overflow-y-auto` (the `{children}` are arbitrary). Desktop
   * (`sm+`) is unchanged. Defaults to false.
   */
  mobileFullHeight?: boolean
  /**
   * Blur what is behind the dialog (default). False for a long list that must scroll smoothly: the
   * blur is redrawn on every frame.
   */
  backdropBlur?: boolean
}

function DialogContent({
  className,
  innerClassName,
  overlayClassName,
  variant = 'default',
  size,
  position,
  showClose = true,
  mobileFullHeight = false,
  backdropBlur = true,
  children,
  onOpenAutoFocus,
  onPointerDownOutside,
  onInteractOutside,
  ...props
}: DialogContentProps) {
  const portalContainerRef = React.useRef<HTMLDivElement>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)

  useDialogSubmit(contentRef)

  if (!useFirstOpened()) return null
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} backdropBlur={backdropBlur} />
      <div
        data-slot="dialog-frame"
        className={cn(
          'fixed inset-0 z-50 flex items-center justify-center overflow-hidden p-4',
          // The on-screen keyboard covers `--keyboard-inset` at the bottom
          // (ui/lib/use-visual-viewport.ts; 0 with a mouse): the card is centred in
          // what is left above it.
          'pb-[calc(1rem+var(--keyboard-inset,0px))]',
          position === 'tc' && 'items-start sm:pt-10',
          // No gutter on a phone: the card reaches the screen edges (and a
          // full-height sheet the true bottom edge, no pb beyond the keyboard).
          'max-sm:p-0 max-sm:pb-[var(--keyboard-inset,0px)]',
        )}
        onWheel={(e) => e.stopPropagation()}
        // React synthetic events propagate through the REACT tree, not the DOM
        // tree, so a keystroke inside this portal still bubbles to whatever
        // rendered <Dialog> — e.g. a dnd-kit KeyboardSensor `onKeyDown` on a
        // table header cell, which swallows Space/Enter and then starts a
        // keyboard drag while the user is typing in a dialog field. A modal
        // owns its keys; nothing outside it should see them. Radix's own Escape
        // handling is a native `document` listener in DismissableLayer, so
        // dismissal is unaffected. Mirrors the `onWheel` stop above.
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogPrimitive.Content
          data-slot="dialog-content"
          data-position={position ?? 'default'}
          className={cn(
            backdropBlur && 'backdrop-blur-sm',
            dialogVariants({ variant, size, position, className }),
            'max-sm:inset-auto max-sm:translate-x-0 max-sm:translate-y-0',
            // Flip grid→flex on mobile so the card stretches to a taller container
            // (a grid child with h-full won't stretch unless the row is 1fr).
            // The sheet ends at the keyboard, so its pinned footer stays above it.
            mobileFullHeight &&
              'max-sm:h-[calc(100dvh-var(--keyboard-inset,0px))] max-sm:flex max-sm:p-0',
          )}
          onOpenAutoFocus={(event) => {
            onOpenAutoFocus?.(event)
            keepKeyboardClosedOnOpen(event)
          }}
          // A toast's action (Undo of the step the dialog just made) is clicked over an open
          // dialog: a press on a toast does not close the dialog (`onToast`, sonner.tsx).
          onPointerDownOutside={(event) => {
            if (onToast(event.target)) event.preventDefault()
            else onPointerDownOutside?.(event)
          }}
          onInteractOutside={(event) => {
            if (onToast(event.target)) event.preventDefault()
            else onInteractOutside?.(event)
          }}
          {...props}
        >
          {/* A dialog opened from an Inspector does not remember its sections (panel state, P5). */}
          <DialogContext.Provider value={{ isInsideDialog: true, portalContainerRef }}>
            <NoSectionStateScope>
              <div
                ref={contentRef}
                className={cn(
                  'bg-background ring-1 ring-ring/20 dark:bg-primary-100 p-4 relative rounded-[16px] flex flex-col min-h-0 overflow-hidden',
                  mobileFullHeight && 'max-sm:flex-1 max-sm:rounded-none',
                  innerClassName,
                  // Full-height sheet reaches the screen edges, so keep its content
                  // clear of the notch / Dynamic Island / home-indicator. The card
                  // paints its own bg, so it stays filled under the inset. Placed
                  // after innerClassName so the safe insets win over its padding.
                  mobileFullHeight && 'max-sm:pt-safe max-sm:pb-safe max-sm:pl-safe max-sm:pr-safe',
                )}
              >
                {children}
                {showClose && (
                  <DialogPrimitive.Close className="absolute size-7 rounded-full z-20 flex items-center justify-center shrink-0 right-1 top-1 opacity-70 ring-offset-background transition-opacity hover:bg-primary-100 dark:hover:bg-primary-200 hover:opacity-100 focus:outline-hidden focus:ring-1 focus:ring-inset focus:ring-ring disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground">
                    <X className="size-4 shrink-0" />
                    <span className="sr-only">Close</span>
                  </DialogPrimitive.Close>
                )}
              </div>
              {/* Portal container for nested popovers/tippy inside dialog */}
              <div
                ref={portalContainerRef}
                data-dialog-portal-container
                className="fixed inset-0 pointer-events-none z-[100] overflow-visible"
              />
            </NoSectionStateScope>
          </DialogContext.Provider>
        </DialogPrimitive.Content>
      </div>
    </DialogPortal>
  )
}
// const DialogContent = React.forwardRef< React.ElementRef<typeof DialogPrimitive.Content>,
//   React.ComponentProps<typeof DialogPrimitive.Content> >(({ className, children, ...props }, ref)
//   => ( <DialogPortal> <DialogOverlay /> <DialogPrimitive.Content ref={ref} className={cn( 'fixed
//   left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4
//   border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in
//   data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0
//   data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95
//   data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]
//   data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]
//   sm:rounded-lg', className )} {...props}> {children} <DialogPrimitive.Close className='absolute
//   right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100
//   focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2
//   disabled:pointer-events-none data-[state=open]:bg-accent
//   data-[state=open]:text-muted-foreground'> <X className='h-4 w-4' /> <span
//   className='sr-only'>Close</span> </DialogPrimitive.Close> </DialogPrimitive.Content>
//   </DialogPortal>)) DialogContent.displayName = DialogPrimitive.Content.displayName

function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col space-y-1.5 text-center sm:text-left mb-4', className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        // `max-sm:mt-auto` pins the footer to the bottom of a full-height flex
        // card; in a content-height card there's no free space, so it's a no-op.
        'pt-4 flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 max-sm:mt-auto',
        className,
      )}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('text-lg font-semibold leading-none tracking-tight', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
