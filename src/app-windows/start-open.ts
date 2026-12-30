/**
 * A window made for a file (document windows) reads it before it can show it: until the open is
 * handed to the apps, Home is replaced by the loading frame of the app the file opens in
 * (`startOpenApp`), instead of flashing Home or a blank page (`useStartOpenPending`). The desktop's
 * document files begin and end it (`DesktopDocumentFiles.connect`).
 */
import { useSyncExternalStore } from 'react'

/** The file being read, or null. */
let pending: string | null = null
const listeners = new Set<() => void>()

function set(value: string | null): void {
  if (pending === value) return
  pending = value
  for (const listener of [...listeners]) listener()
}

/** The window's start file `path` is being read. */
export const beginStartOpen = (path: string): void => set(path)
/** The start file was handed to the apps, or failed. */
export const endStartOpen = (): void => set(null)

/** The start file being read, or null. */
export function startOpenPending(): string | null {
  return pending
}

/** The start file being read, or null; follows the read. */
export function useStartOpenPending(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    startOpenPending,
    () => null,
  )
}

/** The app a start file opens in: the PDF app for a `.pdf`, else the builder (an `.auxx`). */
export function startOpenApp(path: string): 'pdf' | 'design' {
  return /\.pdf$/i.test(path) ? 'pdf' : 'design'
}
