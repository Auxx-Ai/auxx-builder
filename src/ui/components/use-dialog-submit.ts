import { useEffect, type RefObject } from 'react'
import { isHTMLElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'

/**
 * Whether a key pressed on `target` is for the dialog whose card is `content`: the target is in the
 * card, or is the dialog element around it, which has the focus when the dialog opens or the focused
 * control goes. Another dialog, over or under this one, is neither.
 */
const dialogTakesKey = (content: HTMLElement, target: Node) =>
  content.contains(target) || target === content.closest('[role="dialog"], [role="alertdialog"]')

/** AuxxAI dialog keyboard contract, shared by regular and confirmation dialogs. */
export function useDialogSubmit(contentRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.isComposing || event.repeat) return
      const content = contentRef.current
      if (!content || !dialogTakesKey(content, event.target as Node)) return
      if (event.metaKey || event.ctrlKey) {
        const submit = content.querySelector<HTMLButtonElement>(
          '[data-dialog-submit]:not(:disabled), button[type="submit"]:not(:disabled)',
        )
        if (submit && submit.getAttribute('aria-disabled') !== 'true') {
          event.preventDefault()
          event.stopImmediatePropagation()
          // A field that commits on Enter or blur (a number, a date, a cell) commits first: leaving
          // it commits, and the click waits a task so the dialog submits the committed value.
          const focused = content.ownerDocument.activeElement
          if (
            isHTMLElement(focused) &&
            content.contains(focused) &&
            (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA')
          ) {
            focused.blur()
            setTimeout(() => {
              if (submit.isConnected && !submit.disabled) submit.click()
            })
          } else submit.click()
        }
        return
      }
      const target = event.target as HTMLElement
      // Preserve command search, multiline text and focused button/select behavior.
      if (target.closest('[cmdk-root]') || target.tagName !== 'INPUT') return
      const input = target as HTMLInputElement
      if (
        [
          'text',
          'email',
          'password',
          'search',
          'tel',
          'url',
          'number',
          'date',
          'datetime-local',
          'month',
          'time',
          'week',
        ].includes(input.type)
      )
        event.preventDefault()
    }
    // Every app window: the dialog may be open in a popped-out tile's window.
    return listenAppWindows('document', 'keydown', handleKeyDown, true)
  }, [contentRef])
}
