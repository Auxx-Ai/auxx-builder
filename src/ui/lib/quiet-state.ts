/**
 * `useState` for an answer that is usually the same as the last, heard from a key, a pointer or a
 * library read. React only bails out before rendering when the component has no update behind it;
 * in the moments after a commit a same-value update still calls the component once, and for a
 * component the size of `PdfApp` that call is the cost. So the answer is compared here, against the
 * last one sent, and an unchanged one never reaches React.
 */
import { type Dispatch, type SetStateAction, useRef, useState } from 'react'

/**
 * The setter over `last`, the last value sent to `dispatch`, which it must be the only way of
 * reaching. An updater reads that value, as React's queue would. Exported for tests.
 */
export function quietSetter<T>(
  last: { current: T },
  dispatch: (value: T) => void,
): Dispatch<SetStateAction<T>> {
  return (action) => {
    const next = typeof action === 'function' ? (action as (current: T) => T)(last.current) : action
    if (Object.is(next, last.current)) return
    last.current = next
    dispatch(next)
  }
}

/** `useState` whose setter does nothing for an unchanged value. Its identity is stable too. */
export function useQuietState<T>(initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(initial)
  const last = useRef(initial)
  const setter = useRef<Dispatch<SetStateAction<T>> | null>(null)
  setter.current ??= quietSetter(last, setValue as (value: T) => void)
  return [value, setter.current]
}
