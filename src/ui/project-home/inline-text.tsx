/**
 * A text edited in place on a Home card: Enter (or leaving the field) commits, Escape cancels; a
 * blank text is no change. `multiline`: a textarea, where Enter commits and Shift+Enter breaks the
 * line.
 */
import { type KeyboardEvent, useState } from 'react'
import { Input } from '../components/input'
import { Textarea } from '../components/textarea'

export function InlineText({
  value,
  label,
  multiline,
  placeholder,
  onCommit,
  onCancel,
}: {
  value: string
  label: string
  multiline?: boolean
  placeholder?: string
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(value)
  const commit = () => {
    const trimmed = text.trim()
    if (trimmed && trimmed !== value) onCommit(trimmed)
    else onCancel()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      commit()
    }
  }
  return multiline ? (
    <Textarea
      autoFocus
      aria-label={label}
      placeholder={placeholder}
      className="min-h-14 text-xs"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  ) : (
    <Input
      autoFocus
      size="sm"
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  )
}
