/**
 * `listenAppEvent` as a React hook: listens for the app event `type` while the component is
 * mounted and `handler` is not null. The latest `handler` runs, so it need not be stable.
 */
import { useEffect, useEffectEvent } from 'react'
import { listenAppEvent } from './app-events'

export function useAppEventListener(type: string, handler: ((event: Event) => void) | null): void {
  const onEvent = useEffectEvent((event: Event) => handler?.(event))
  const active = handler !== null
  useEffect(() => {
    if (!active) return
    return listenAppEvent(type, (event) => onEvent(event))
  }, [type, active])
}
