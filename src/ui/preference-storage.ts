import { useEffect, useState } from 'react'
import { browserStorage } from '../shell/preference-values'

// The guarded reader and writer live in the shell, so code without React reads them.
export {
  browserStorage,
  browserTabStorage,
  readJson,
  readStored,
  removeStored,
  writeJson,
  writeStored,
} from '../shell/preference-values'

/**
 * A preference held in state, read from local storage once on mount and written back after every
 * change (and once on mount), through the guarded reader and writer of the preference.
 */
export function usePersistedPreference<T>(
  read: (storage: Pick<Storage, 'getItem'>) => T,
  write: (storage: Pick<Storage, 'setItem'>, value: T) => void,
) {
  const state = useState(() => read(browserStorage()))
  const [value] = state
  useEffect(() => {
    write(browserStorage(), value)
  }, [value])
  return state
}
