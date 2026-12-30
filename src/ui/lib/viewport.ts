import { useSyncExternalStore } from 'react'
import { usePhone } from './device-layout'

/** Below this width the app frames fold their side panels away. */
export const NARROW_QUERY = '(max-width: 800px)'

const matches = () => typeof window !== 'undefined' && window.matchMedia(NARROW_QUERY).matches

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(NARROW_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

/**
 * Whether the window is too narrow for a panel beside the document (see `NARROW_QUERY`), or a
 * phone's on its side, following the viewport live.
 */
export function useNarrow(): boolean {
  const narrow = useSyncExternalStore(subscribe, matches, () => false)
  return usePhone() || narrow
}
