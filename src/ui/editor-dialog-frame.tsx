/**
 * The editor dialog's frame: the shell, body, messages and footers, without the design draft of
 * `editor-dialog-parts.tsx` (which re-exports these), so the PDF app can use them without the
 * design model.
 */
import type { ReactNode } from 'react'
import { Button } from './components/button'
import { Dialog, DialogContent, DialogFooter, type DialogContentProps } from './components/dialog'
import { Kbd, KbdSubmit } from './components/kbd'
import { ScrollArea } from './components/scroll-area'
import { ErrorMessage } from './error-message'
import { cn } from './lib/utils'

/**
 * The editor's dialog shell: a top-centred dialog with an unpadded card. `innerClassName` replaces
 * the `p-0` default; every other `DialogContent` prop (size, className, handlers) passes through.
 */
export function EditorDialog({
  open,
  onOpenChange,
  innerClassName = 'p-0',
  children,
  ...content
}: Omit<DialogContentProps, 'position'> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent position="tc" innerClassName={innerClassName} {...content}>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The dialog footer under a border. `className` is appended to the shared classes (for example
 * `sm:flex-col sm:items-stretch` when messages stack above the button row).
 */
export function DialogActions({
  className,
  children,
}: {
  className?: string
  children?: ReactNode
}) {
  return (
    <DialogFooter
      className={
        className ? `shrink-0 border-t px-4 py-1 ${className}` : 'shrink-0 border-t px-4 py-1'
      }
    >
      {children}
    </DialogFooter>
  )
}

/** The footer's Close button with its Escape hint. */
export function DialogCloseButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-label="Close" onClick={onClick}>
      Close <Kbd shortcut="esc" variant="ghost" size="sm" />
    </Button>
  )
}

/** The footer's refusal line and, when there is no refusal, its status line. */
export function DialogMessages({ error, status }: { error: string | null; status?: string }) {
  return (
    <>
      <ErrorMessage error={error} className="error" />
      {status && !error && (
        <p role="status" className="muted">
          {status}
        </p>
      )}
    </>
  )
}

export function DialogBody({
  children,
  className = 'p-4',
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <ScrollArea
      className="min-h-0 shrink"
      viewportClassName="max-h-[min(60dvh,calc(100dvh-var(--keyboard-inset,0px)-220px))]"
      noFade
    >
      <div className={cn('flex flex-col gap-3', className)}>{children}</div>
    </ScrollArea>
  )
}

export function DraftFooter({
  onCancel,
  onApply,
  disabled,
  error,
  stale,
  leadingAction,
  applyLabel = 'Apply changes',
}: {
  onCancel: () => void
  onApply: () => void
  disabled: boolean
  error: string
  stale: boolean
  leadingAction?: ReactNode
  /** The submit button's label (default "Apply changes"; a draft of a new type: "Create"). */
  applyLabel?: string
}) {
  return (
    <DialogActions className="sm:flex-col sm:items-stretch">
      {stale && (
        <p role="alert" className="error">
          The design changed. Cancel and reopen this dialog before applying.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {leadingAction && <div className="mr-auto">{leadingAction}</div>}
        <Button variant="ghost" size="sm" aria-label="Cancel" onClick={onCancel}>
          Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
        </Button>
        <Button
          data-dialog-submit
          variant="outline"
          size="sm"
          aria-label={applyLabel}
          onClick={onApply}
          disabled={disabled}
        >
          {applyLabel} <KbdSubmit variant="outline" size="sm" />
        </Button>
      </div>
    </DialogActions>
  )
}
