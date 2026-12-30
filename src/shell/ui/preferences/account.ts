/**
 * Who the Preferences section says it syncs to: the section heading's cloud or device icon and each
 * page's *Synced to …* or *Saved on this device · Sign in to sync*. Signed in is the preference
 * store's account (`setAccount`, UP3); its name is lent by the cloud side
 * (`setPreferencesAccountName`, `UP-3a`'s sync port), as the shell imports no cloud code. Signed
 * out until the sync attaches.
 */
import { useSyncExternalStore } from 'react'
import { type PreferenceStore, preferenceStore } from '../../preferences'

let accountName: string | null = null
const listeners = new Set<() => void>()

/** The signed-in person's email or name, shown as *Synced to …*; null signed out. */
export function setPreferencesAccountName(name: string | null): void {
  if (name === accountName) return
  accountName = name
  for (const listener of [...listeners]) listener()
}

const subscribeName = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const nameSnapshot = () => accountName

/** Where preferences are saved: the account (with its name, when lent) or this device. */
export type PreferencesSaveTarget = { kind: 'account'; name: string | null } | { kind: 'device' }

export function usePreferencesSaveTarget(
  store: PreferenceStore = preferenceStore(),
): PreferencesSaveTarget {
  const userId = useSyncExternalStore(store.subscribe, store.accountUserId, store.accountUserId)
  const name = useSyncExternalStore(subscribeName, nameSnapshot, nameSnapshot)
  return userId === undefined ? { kind: 'device' } : { kind: 'account', name }
}
