import { useReducer, useRef, type ChangeEvent, type KeyboardEvent } from 'react'
import { CommittedTextSession, type CommittedTextOptions } from './committed-text'

/**
 * A text field that keeps a draft while typing, commits on Enter or blur and reverts on Escape
 * (inspector names, angles, scales, sheet and parameter text). The rules live in
 * `CommittedTextSession`; `inputProps` go on the input. Length fields use `useLengthField`, which
 * adds the stale-draft rule of measurement drafts.
 */
export function useCommittedText(options: CommittedTextOptions) {
  const latest = useRef(options)
  latest.current = options
  const session = useRef<CommittedTextSession | null>(null)
  if (!session.current) session.current = new CommittedTextSession(() => latest.current)
  const field = session.current
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  return {
    /** The typed text, or null while the field shows `value`. */
    draft: field.draft,
    error: field.error,
    commitText: (text: string) => {
      field.change(text)
      field.commit()
      rerender()
      return field.error
    },
    commit: () => {
      field.commit()
      rerender()
    },
    cancel: () => {
      field.cancel()
      rerender()
    },
    inputProps: {
      value: field.text,
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        field.change(event.target.value)
        rerender()
      },
      onBlur: () => {
        field.blur()
        rerender()
      },
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        const effect = field.key(event.key, event.nativeEvent.isComposing)
        if (effect.stopPropagation) event.stopPropagation()
        if (effect.preventDefault) event.preventDefault()
        if (effect.acted) rerender()
        if (effect.blur) event.currentTarget.blur()
      },
    },
  }
}
