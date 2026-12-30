/**
 * The library dialog's **All workspaces** switch: off, the Recents and the smart views list the
 * window's active workspace only (Personal: the personal organization and this device); on, every
 * workspace as before the switcher. Remembered per browser (one choice for every window and app),
 * off by default; the Locations never follow it.
 */
import { useCallback, useState } from 'react'
import { safeLocalStorage } from './lib/safe-storage'

export const LIBRARY_ALL_WORKSPACES_KEY = 'auxx-lift-builder:library-all-workspaces:v1'

/** The stored choice; off when missing, unreadable or anything but `"1"`. */
export const readLibraryAllWorkspaces = (): boolean =>
  safeLocalStorage.get(LIBRARY_ALL_WORKSPACES_KEY) === '1'

/** Remembers the choice; with storage blocked it lasts while the dialog stays mounted. */
const writeLibraryAllWorkspaces = (on: boolean) => {
  if (on) safeLocalStorage.set(LIBRARY_ALL_WORKSPACES_KEY, '1')
  else safeLocalStorage.remove(LIBRARY_ALL_WORKSPACES_KEY)
}

/** The switch's state and its setter, which remembers the choice. */
export function useLibraryAllWorkspaces(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readLibraryAllWorkspaces)
  const set = useCallback((next: boolean) => {
    writeLibraryAllWorkspaces(next)
    setOn(next)
  }, [])
  return [on, set]
}
