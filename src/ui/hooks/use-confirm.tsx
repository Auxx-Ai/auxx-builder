// Adapted from AuxxAI apps/web/src/hooks/use-confirm.tsx
'use client'

import { Button } from '../components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/dialog'
import { Kbd, KbdSubmit } from '../components/kbd'
import { memo, useCallback, useState, useSyncExternalStore } from 'react'

interface ConfirmOptions {
  title?: string
  description?: string
  confirmText?: string
  cancelText?: string
  /**
   * Optional third choice between Cancel and Confirm (e.g. "Skip this and future visits") —
   * resolves the promise with `'alternate'`. Both truthy results mean the user proceeded;
   * callers that never pass this keep the plain boolean contract.
   */
  alternateText?: string
  destructive?: boolean
}

/** `true` = primary confirm, `'alternate'` = the optional third button, `false` = canceled. */
export type ConfirmResult = boolean | 'alternate'

type ConfirmCallback = (value: ConfirmResult) => void

interface ConfirmState {
  open: boolean
  options: ConfirmOptions
  callback: ConfirmCallback | null
}

/** One `useConfirm`'s dialog state, outside React so its owner does not re-render to show it. */
function createConfirmStore() {
  let state: ConfirmState = { open: false, options: {}, callback: null }
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(next: ConfirmState) {
      state = next
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
type ConfirmStore = ReturnType<typeof createConfirmStore>

function ConfirmDialogView({ store }: { store: ConfirmStore }) {
  const { open, options, callback } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const resolveWith = (value: ConfirmResult) => {
    store.set({ ...store.get(), open: false, callback: null })
    callback?.(value)
  }
  const handleConfirm = () => resolveWith(true)
  const handleCancel = () => resolveWith(false)
  return (
    <Dialog open={open} onOpenChange={(open) => !open && handleCancel()}>
      <DialogContent
        size="sm"
        position="tc"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            handleCancel()
          }
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          handleCancel()
        }}
      >
        <DialogHeader>
          <DialogTitle data-testid="confirmation-modal-title">{options.title}</DialogTitle>
          {options.description && (
            <DialogDescription data-testid="confirmation-modal-description">
              {options.description}
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0 pt-2 sm:pt-0">
          <Button
            size="sm"
            variant="ghost"
            aria-label={options.cancelText}
            onClick={handleCancel}
            data-testid="confirmation-modal-cancel-button"
          >
            {options.cancelText} <Kbd shortcut="esc" variant="ghost" size="sm" />
          </Button>
          {options.alternateText && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => resolveWith('alternate')}
              data-testid="confirmation-modal-alternate-button"
            >
              {options.alternateText}
            </Button>
          )}
          <Button
            data-dialog-submit
            size="sm"
            variant={options.destructive ? 'destructive' : 'outline'}
            onClick={handleConfirm}
            data-testid="confirmation-modal-confirm-button"
          >
            {options.confirmText}{' '}
            <KbdSubmit variant={options.destructive ? 'default' : 'outline'} size="sm" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Hook for creating confirmation dialogs before performing destructive actions. The dialog's
 * state lives in a store of its own, so `confirm` re-renders only the dialog, and the owner's
 * renders (the design editor renders on each pointer move of a drawing tool) skip it.
 */
export function useConfirm() {
  const [store] = useState(createConfirmStore)

  // Consumers (e.g. useEntityInstanceOperations) put `confirm` in callback dep arrays; an
  // unstable identity there cascades into the records-table column defs (primaryCellRender) and
  // re-renders the whole grid on unrelated updates.
  const confirm = useCallback(
    (options: ConfirmOptions = {}): Promise<ConfirmResult> =>
      new Promise((resolve) => {
        store.set({
          open: true,
          options: {
            title: options.title || 'Confirm',
            description: options.description || 'Are you sure?',
            confirmText: options.confirmText || 'Confirm',
            cancelText: options.cancelText || 'Cancel',
            alternateText: options.alternateText,
            destructive: options.destructive || false,
          },
          callback: resolve,
        })
      }),
    [store],
  )

  // Called as a function (`{ConfirmDialog()}`) or rendered (`<ConfirmDialog />`): either way an
  // element of one memoized type with no props, which its owner's renders leave alone.
  const [ConfirmDialog] = useState(() => {
    const Stable = memo(function ConfirmDialog() {
      return <ConfirmDialogView store={store} />
    })
    return () => <Stable />
  })

  return [confirm, ConfirmDialog] as const
}
