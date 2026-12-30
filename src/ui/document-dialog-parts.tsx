/**
 * The editor dialog anatomy for the walled-off apps' dialogs (UI style guide): a top-centred
 * unpadded card, `DialogNav`, a bounded body and the footer with messages, Cancel and the outline
 * primary. Shared by the PDF app (`PdfDialog…`) and the Estimator; a narrower copy of
 * `editor-dialog-parts.tsx` (listed for merging), whose design draft helpers bring the design model
 * into a chunk. Design-free.
 *
 * Steps and tabs: `page` turns the body into `DialogNavPages` in a `size="content"` card (children
 * are `DialogNavPage`s, each with its own size), and `crumbs`/`onBack` replace the single title
 * crumb, so a wizard or a tabbed editor keeps this frame.
 */
import type { ReactNode, Ref } from 'react'
import { isElement } from '../app-windows/dom-guards'
import { Button } from './components/button'
import { Dialog, DialogContent, DialogFooter, type DialogSize } from './components/dialog'
import { DialogNav, type DialogNavCrumb, DialogNavPages } from './components/dialog-nav'
import { Kbd, KbdSubmit } from './components/kbd'
import { ScrollArea } from './components/scroll-area'
import { cn } from './lib/utils'

/**
 * A pointer or focus event on an open popover, menu or picker. Radix tells such a layer from the
 * outside by the React tree, so one drawn by a tree outside the dialog's but shown in it (an app's
 * settings pages portalled into the shell's settings dialog, `ShellSettingsPages`) would count as
 * outside, and picking from it would close the dialog. It is the dialog's: the click stays in.
 */
const inOtherPopper = (target: EventTarget | null) =>
  isElement(target) && !!target.closest('[data-radix-popper-content-wrapper]')

export function DocumentDialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'sm',
  crumbs,
  heading,
  onBack,
  backDisabled,
  navActions,
  page,
  dismissable = true,
  onEscapeKeyDown,
  contentRef,
  contentData,
  backdropBlur,
  children,
}: {
  /** False: nothing blurred behind the dialog (`DialogContent`). */
  backdropBlur?: boolean
  /** The card's element (a drop target while the dialog is open). */
  contentRef?: Ref<HTMLDivElement>
  /** `data-*` attributes forwarded to `DialogContent` (e.g. `data-testid`). */
  contentData?: Readonly<Record<`data-${string}`, string>>
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  /** The card's width; `'content'` (always with `page`) follows the active page's size. */
  size?: DialogSize | 'content'
  /** The nav's crumbs (steps, or tabs with `active` + `onClick`); the title alone by default. */
  crumbs?: DialogNavCrumb[]
  /** A fixed label before the crumbs (the dialog's name when the crumbs are its tabs). */
  heading?: ReactNode
  /** Shows "‹ Back" in the nav (a wizard past its first step). */
  onBack?: () => void
  backDisabled?: boolean
  /** The nav's right-hand slot (a step count). */
  navActions?: ReactNode
  /**
   * The active page: the children are `DialogNavPage`s, shown one at a time with the size and
   * height animation of `DialogNavPages`. Put the `DocumentDialogActions` inside each page (its
   * labels change per step) or after the pages.
   */
  page?: string
  /** False while busy: Escape and a click outside do not close the dialog. */
  dismissable?: boolean
  /** Escape before it closes the dialog; `preventDefault` keeps it open (a drilled-in page goes back). */
  onEscapeKeyDown?: (event: KeyboardEvent) => void
  children: ReactNode
}) {
  const paged = page !== undefined
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        position="tc"
        innerClassName="p-0"
        size={paged ? 'content' : size}
        {...(backdropBlur === undefined ? {} : { backdropBlur })}
        {...contentData}
        onEscapeKeyDown={dismissable ? onEscapeKeyDown : (event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (!dismissable || inOtherPopper(event.target)) event.preventDefault()
        }}
      >
        <DialogNav
          title={title}
          description={description}
          heading={heading}
          crumbs={crumbs ?? [{ label: title }]}
          onBack={onBack}
          backDisabled={backDisabled}
          actions={navActions}
        />
        {paged ? (
          // The footer (`DocumentDialogActions`) pads itself; no second gutter.
          <DialogNavPages value={page} footerGutter={false}>
            {children}
          </DialogNavPages>
        ) : (
          children
        )}
      </DialogContent>
    </Dialog>
  )
}

export function DocumentDialogBody({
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

/**
 * The footer: an optional leading action at the far left (a destructive Delete with `useConfirm`,
 * UI3; a side action such as Import), the refusal (no line of its own, so the dialog does not
 * change height when it appears), then Cancel (ghost, Esc) and the primary (outline, ⌘↵) at the
 * far right. `busy` shows the primary loading and disables the actions. Without a primary the
 * footer is close-only: one ghost "Close" (or `cancelLabel`, e.g. "Done") with Esc.
 * `secondaryAction` is an outline button between Cancel and the primary: Apply in a Cancel / Apply
 * / OK footer (the View templates dialog), where Apply commits and keeps the dialog open.
 */
export function DocumentDialogActions({
  error,
  leadingAction,
  cancelLabel,
  cancelData,
  onCancel,
  submitLabel,
  submitData,
  onSubmit,
  submitDisabled,
  submitVariant = 'outline',
  secondaryAction,
  busy = false,
}: {
  error?: string | null
  /** Far left, before the refusal: a `Button` (destructive or outline, `size="sm"`). */
  leadingAction?: ReactNode
  /** "Cancel" with a primary, "Close" without. */
  cancelLabel?: string
  /** `data-*` attributes of the cancel button. */
  cancelData?: Readonly<Record<`data-${string}`, string>>
  onCancel?: () => void
  /** Without a primary, the footer has Close only. */
  submitLabel?: string
  /** `data-*` attributes of the submit button. */
  submitData?: Readonly<Record<`data-${string}`, string>>
  onSubmit?: () => void
  submitDisabled?: boolean
  /** `destructive` for a primary that deletes (a confirmation dialog's Delete). */
  submitVariant?: 'outline' | 'destructive'
  /** Between Cancel and the primary (Apply): an outline button. */
  secondaryAction?: {
    label: string
    onClick: () => void
    disabled?: boolean
    /** `data-*` attributes of the button. */
    data?: Readonly<Record<`data-${string}`, string>>
  }
  /** The primary runs: it shows a spinner, and the actions are disabled. */
  busy?: boolean
}) {
  const submit = !!submitLabel && !!onSubmit
  const cancel = cancelLabel ?? (submit ? 'Cancel' : 'Close')
  return (
    <DialogFooter className="shrink-0 flex-row items-center gap-3 border-t px-4 py-1 sm:space-x-0">
      {leadingAction && (
        <div className="flex shrink-0 items-center gap-2" data-dialog-leading-action="">
          {leadingAction}
        </div>
      )}
      {error && (
        // Bounded: a long refusal (every validation error of an import) scrolls on its own and
        // never pushes Cancel and the primary out of the dialog.
        <p
          role="alert"
          className="error m-0 max-h-16 min-w-0 flex-1 overflow-y-auto text-left break-words"
        >
          {error}
        </p>
      )}
      <div className="ml-auto flex shrink-0 items-center justify-end gap-2">
        {onCancel && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={cancel}
            disabled={busy && submit}
            onClick={onCancel}
            {...cancelData}
          >
            {cancel} <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
        )}
        {secondaryAction && (
          <Button
            variant="outline"
            size="sm"
            disabled={secondaryAction.disabled || busy}
            onClick={secondaryAction.onClick}
            {...secondaryAction.data}
          >
            {secondaryAction.label}
          </Button>
        )}
        {submit && (
          <Button
            data-dialog-submit
            variant={submitVariant}
            size="sm"
            aria-label={submitLabel}
            loading={busy}
            loadingText={submitLabel}
            disabled={submitDisabled || busy}
            onClick={onSubmit}
            {...submitData}
          >
            {submitLabel}{' '}
            <KbdSubmit variant={submitVariant === 'outline' ? 'outline' : 'inline'} size="sm" />
          </Button>
        )}
      </div>
    </DialogFooter>
  )
}
