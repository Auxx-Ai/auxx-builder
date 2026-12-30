/**
 * The phone shell's one open sheet (phone and tablet layout, PT2): the dock opens it, a command or
 * a side panel closes it. A module store, so a reveal from Search and the dock's buttons reach it
 * without the apps knowing of the phone's layout.
 */
import { useSyncExternalStore } from 'react'

export type PhoneSheetKind = 'tools' | 'view'

export interface PhoneSheetState {
  kind: PhoneSheetKind
  /** The Tools sheet's tab; absent: the app's saved tab. */
  tab?: string
}

let current: PhoneSheetState | null = null
const listeners = new Set<() => void>()

const set = (next: PhoneSheetState | null) => {
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

export const openPhoneSheet = (kind: PhoneSheetKind, tab?: string) =>
  set({ kind, ...(tab !== undefined ? { tab } : {}) })
export const closePhoneSheet = () => set(null)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const usePhoneSheet = (): PhoneSheetState | null =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )

/** Where the View sheet shows an app's own display controls (`PhoneViewExtra`), while it is open. */
let extraHost: HTMLElement | null = null
const extraListeners = new Set<() => void>()

export const setPhoneViewExtraHost = (element: HTMLElement | null) => {
  extraHost = element
  for (const listener of extraListeners) listener()
}

const subscribeExtra = (listener: () => void) => {
  extraListeners.add(listener)
  return () => {
    extraListeners.delete(listener)
  }
}

export const usePhoneViewExtraHost = (): HTMLElement | null =>
  useSyncExternalStore(
    subscribeExtra,
    () => extraHost,
    () => null,
  )

/** A phone on its side has its dock as a rail at the right edge; the same rule as `phone.css`. */
export const PHONE_SIDEWAYS_QUERY = '(orientation: landscape) and (max-height: 500px)'

const subscribeSideways = (listener: () => void) => {
  const query = window.matchMedia(PHONE_SIDEWAYS_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

export const usePhoneSideways = (): boolean =>
  useSyncExternalStore(
    subscribeSideways,
    () => window.matchMedia(PHONE_SIDEWAYS_QUERY).matches,
    () => false,
  )
