/**
 * Light or dark: the preference `general.theme` (General; the old key `auxx-lift-builder:theme` is
 * read once by the move). The menu's Dark mode writes it (`saveDarkMode`); Preferences › General,
 * another tab and, signed in, another device change it through the store, which `restoreTheme`
 * follows from then on.
 */
import { useSyncExternalStore } from 'react'
import { preferenceStore } from '../../shell/preferences/store'

let darkMode = false
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDarkMode() {
  return useSyncExternalStore(
    subscribe,
    () => darkMode,
    () => false,
  )
}

function applyDarkMode(dark: boolean) {
  const changed = dark !== darkMode
  darkMode = dark
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  if (changed) listeners.forEach((listener) => listener())
}

const savedDark = () => {
  try {
    return preferenceStore().get('general.theme') === 'dark'
  } catch {
    return false
  }
}

let following = false

/** Applies the saved theme and follows the preference's changes from then on. */
export function restoreTheme() {
  applyDarkMode(savedDark())
  if (following) return
  following = true
  preferenceStore().subscribe(() => {
    const dark = savedDark()
    if (dark !== darkMode) applyDarkMode(dark)
  })
}

export function saveDarkMode(dark: boolean) {
  applyDarkMode(dark)
  try {
    preferenceStore().set('general.theme', dark ? 'dark' : 'light')
  } catch {
    // Theme switching still works when embedded storage is unavailable.
  }
}
