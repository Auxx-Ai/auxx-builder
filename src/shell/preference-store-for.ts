/**
 * The preferences store behind a storage-taking reader or writer: the old preference modules keep
 * their `(storage)` signatures, so their callers do not change. The browser's storage is the
 * browser's store (`preferenceStore()`, shared, followed by `usePreference`); any other storage (a
 * test's, a draft's) gets a store of its own over it, made on each call, so what it reads is always
 * what that storage holds.
 */
import { browserStorage } from './preference-values'
import { createPreferenceStore, type PreferenceStore, preferenceStore } from './preferences'

type AnyStorage = Partial<Pick<Storage, 'getItem' | 'setItem'>>

export function preferenceStoreFor(storage: AnyStorage): PreferenceStore {
  if (storage === browserStorage()) return preferenceStore()
  return createPreferenceStore({
    storage: {
      getItem: (key) => {
        if (!storage.getItem) throw new Error('No reads')
        return storage.getItem(key)
      },
      setItem: (key, value) => {
        if (!storage.setItem) throw new Error('No writes')
        storage.setItem(key, value)
      },
    },
  })
}
