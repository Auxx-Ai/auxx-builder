/**
 * The chat look shared by the Agent panel and markup comments (PDF comments plan, C10): a pill
 * bubble (the person's own on the right in the info color, others on the left in muted) and the
 * composer card (a borderless textarea over a toolbar row, Enter sends, Shift Enter a new line).
 * Each owner adds its own parts: the Agent panel its copy button, chips, mode and model; comments
 * their author line and menu.
 */
import { ArrowUp } from 'lucide-react'
import { type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, useRef } from 'react'
import { cn } from '../lib/utils'
import { IconButton } from './icon-button'

export function ChatBubble({
  mine,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /** Written by the person using the app: on the right, in the info color. */
  mine: boolean
}) {
  return (
    <div
      className={cn(
        'relative whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5',
        mine ? 'rounded-br-sm bg-info text-info-foreground' : 'rounded-bl-sm bg-muted',
        className,
      )}
      {...props}
    />
  )
}

export function ChatComposer({
  value,
  onValueChange,
  onSend,
  canSend,
  label,
  placeholder,
  rows = 3,
  top,
  toolbar,
  onKeyDown,
  textareaRef,
  textareaClassName,
  autoFocus,
  className,
}: {
  value: string
  onValueChange: (value: string) => void
  /** Enter, when `canSend`. */
  onSend: () => void
  canSend: boolean
  /** The textarea's accessible name. */
  label: string
  placeholder?: string
  rows?: number
  /** Above the textarea (the Agent panel's context chips). */
  top?: ReactNode
  /** The row under the textarea: controls and the send button. */
  toolbar: ReactNode
  /** Keys other than Enter (Escape to cancel). */
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  textareaRef?: Ref<HTMLTextAreaElement>
  textareaClassName?: string
  autoFocus?: boolean
  className?: string
}) {
  const field = useRef<HTMLTextAreaElement | null>(null)
  const setField = (node: HTMLTextAreaElement | null) => {
    field.current = node
    if (typeof textareaRef === 'function') textareaRef(node)
    else if (textareaRef) textareaRef.current = node
  }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (canSend) onSend()
      return
    }
    onKeyDown?.(event)
  }
  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-xl border border-primary-200 bg-primary-50 px-2 py-1.5 focus-within:border-primary-300 dark:bg-muted',
        'cursor-text',
        className,
      )}
      // The whole card is the field: a press on its padding or the toolbar's free space puts the
      // cursor in the text (at the end); the toolbar's controls and the chips keep their presses.
      onMouseDown={(event) => {
        const target = event.target as HTMLElement
        const control = target.closest('button, a, input, select, textarea, [role]')
        if (control && event.currentTarget.contains(control)) return
        event.preventDefault()
        const node = field.current
        if (!node) return
        node.focus()
        node.setSelectionRange(node.value.length, node.value.length)
      }}
    >
      {top}
      <textarea
        ref={setField}
        aria-label={label}
        rows={rows}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={cn(
          'max-h-40 min-h-7 w-full resize-none bg-transparent py-1 text-sm outline-none placeholder:text-primary-500',
          textareaClassName,
        )}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={keyDown}
      />
      <div className="flex items-center gap-0.5">{toolbar}</div>
    </div>
  )
}

/** The composer's round send button (↑). */
export function ChatSendButton({
  label = 'Send',
  disabled,
  onClick,
}: {
  label?: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <IconButton size="icon-xs" variant="info" label={label} disabled={disabled} onClick={onClick}>
      <ArrowUp />
    </IconButton>
  )
}
