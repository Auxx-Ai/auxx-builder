import { useCallback, useSyncExternalStore } from 'react'
import type { LivePressed, ResolvedAction } from './registry'

type LiveDisabled = ResolvedAction['liveDisabled']
export interface LiveActionState {
  disabled?: boolean
  disabledReason?: string
  liveDisabled?: LiveDisabled
}

/** Read at invocation too: the last painted row may have been enabled on the prior page. */
export function liveActionState<T extends LiveActionState>(action: T): T {
  if (!action.liveDisabled) return action
  const reason = action.liveDisabled.read()
  return { ...action, disabled: reason !== null, disabledReason: reason || undefined }
}

/** Only the rendered action row subscribes; no parent menu or ribbon needs to render. */
export function useLiveActionState<T extends LiveActionState>(action: T): T {
  const source = action.liveDisabled
  const subscribe = useCallback(
    (listener: () => void) => source?.subscribe(listener) ?? (() => {}),
    [source],
  )
  const read = () => (source ? source.read() : null)
  const reason = useSyncExternalStore(subscribe, read, read)
  return source
    ? { ...action, disabled: reason !== null, disabledReason: reason || undefined }
    : action
}

/** The drawn toggle's pressed state, following `livePressed` without a parent render. */
export function useLivePressed(item: { pressed?: boolean; livePressed?: LivePressed }) {
  const source = item.livePressed
  const subscribe = useCallback(
    (listener: () => void) => source?.subscribe(listener) ?? (() => {}),
    [source],
  )
  const read = () => (source ? source.read() : item.pressed)
  return useSyncExternalStore(subscribe, read, read)
}
