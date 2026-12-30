import { useSyncExternalStore } from 'react'
import { listenAppWindows } from '../../../app-windows/listen'

/** A hook for whether a media query matches, re-rendering when that changes. */
const mediaHook = (media: string) => {
  const matches = () => window.matchMedia(media).matches
  const watch = (listener: () => void) => {
    const query = window.matchMedia(media)
    query.addEventListener('change', listener)
    return () => query.removeEventListener('change', listener)
  }
  return (): boolean => useSyncExternalStore(watch, matches)
}
/** A window taller than wide. */
export const useUpright = mediaHook('(orientation: portrait)')
/** The system's reduced motion setting. */
export const useReducedMotion = mediaHook('(prefers-reduced-motion: reduce)')
/** A window below Tailwind's `lg`: the building stands further right, clear of the text. */
export const useNarrow = mediaHook('(width < 64rem)')

const watchVisibility = (listener: () => void) =>
  listenAppWindows('document', 'visibilitychange', listener)
/** Whether the page is in view (not a background tab or a minimized window). */
export const usePageVisible = (): boolean =>
  useSyncExternalStore(watchVisibility, () => document.visibilityState !== 'hidden')
