/**
 * The `commit` field's input (`StatusField` kind `commit`): a text committed on Enter or blur,
 * Escape restoring the value in use. Drawn by the tool bar (`tool-status-bar.tsx`) and by bars and
 * panels that draw one on their own.
 */
import { useEffect, useRef, useState } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { Input } from '../../ui/components/input'
import { ActionBarField } from './action-bar-field'
import type { FieldText } from './tool-status-bar'

/** What a commit field does with its text, besides committing it (the `commit` field's options). */
export interface CommitInputOptions {
  value: string
  /** Null: the text does not read. */
  parse: (text: string) => unknown | null
  onCommit: (text: string) => void
  /** Each edit whose text reads, as it is typed (`live`); it commits nothing. */
  onLive?: (text: string) => void
  /** After Enter committed the text (or found it unchanged): the field's Enter command. */
  onEnter?: () => void
  /** After Escape dropped the text and the field blurred: the field's Escape command. */
  onEscape?: () => void
}

/**
 * The edits and keys of a commit field over its typed text (`session.text`, null: the value in
 * use is shown). The text is read from `session`, not a render's closure, so the blur that Escape
 * causes finds it dropped and commits nothing.
 */
export function commitInputActions(
  session: { text: string | null },
  setText: (text: string | null) => void,
  options: CommitInputOptions,
) {
  const { value, parse, onCommit } = options
  const set = (text: string | null) => {
    session.text = text
    setText(text)
  }
  const commit = () => {
    const text = session.text
    if (text !== null && text.trim() !== value && parse(text) !== null) onCommit(text)
    set(null)
  }
  return {
    change: (text: string) => {
      set(text)
      if (options.onLive && parse(text) !== null) options.onLive(text)
    },
    /** Enter; false: the text does not read, it stays. */
    enter: (): boolean => {
      if (options.onEnter && session.text !== null && parse(session.text) === null) return false
      commit()
      options.onEnter?.()
      return true
    },
    /** Escape: the text is dropped, `blur` leaves the field, then the field's Escape command. */
    escape: (blur: () => void) => {
      set(null)
      blur()
      options.onEscape?.()
    },
    blur: commit,
  }
}

/**
 * A text input committed on Enter or blur; Escape restores; invalid text is marked. The `commit`
 * field's input, exported for bars and panels that draw one on their own. `held`: the text is the
 * caller's (a character typed on the canvas starts it); `focus`: the field takes the focus, its
 * text selected, when this turns true.
 */
export function StatusCommitInput({
  label,
  name,
  value,
  parse,
  onCommit,
  onLive,
  onEnter,
  onEscape,
  disabled,
  focus,
  held,
  numericKind = label === 'Slope' ? 'slope' : 'length',
}: Omit<CommitInputOptions, 'value'> & {
  label: string
  name: string
  value: string
  disabled?: boolean
  focus?: boolean
  held?: FieldText
  numericKind?: 'length' | 'slope'
}) {
  const own = useState<string | null>(null)
  const text = held ? held.text : own[0]
  const setText = held ? held.setText : own[1]
  const session = useRef<{ text: string | null }>({ text })
  session.current.text = text
  const ownRef = useRef<HTMLInputElement>(null)
  const inputRef = held?.inputRef ?? ownRef
  useEffect(() => {
    if (!focus) return
    const input = inputRef.current
    if (!input) return
    const frame = ownerWindow(input).requestAnimationFrame(() => {
      input.focus()
      input.select()
    })
    return () => ownerWindow(input).cancelAnimationFrame(frame)
  }, [focus, inputRef])
  const actions = commitInputActions(session.current, setText, {
    value,
    parse,
    onCommit,
    ...(onLive ? { onLive } : {}),
    ...(onEnter ? { onEnter } : {}),
    ...(onEscape ? { onEscape } : {}),
  })
  const shown = text ?? value
  const valid = text === null || parse(text) !== null
  return (
    <ActionBarField label={label}>
      <Input
        ref={inputRef}
        size="sm"
        numericKind={numericKind}
        onNumericCommit={(next) => {
          if (parse(next) === null) return 'Enter a valid value'
          if (next.trim() !== value) onCommit(next)
          setText(null)
          onEnter?.()
          return null
        }}
        aria-label={name}
        value={shown}
        disabled={disabled}
        aria-invalid={!valid}
        onFocus={(event) => event.target.select()}
        onBlur={actions.blur}
        onChange={(event) => actions.change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // Back to the value in use; the next Escape reaches the session (or `onEscape` now).
            event.preventDefault()
            event.stopPropagation()
            const input = event.currentTarget
            actions.escape(() => input.blur())
          } else if (event.key === 'Enter') {
            event.preventDefault()
            event.stopPropagation()
            const input = event.currentTarget
            if (actions.enter() && onEnter) input.blur()
          }
        }}
      />
    </ActionBarField>
  )
}
