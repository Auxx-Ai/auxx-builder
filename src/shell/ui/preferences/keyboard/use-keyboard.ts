/**
 * The Keyboard page's data in components: every app's table (`loadKeyTables`, the apps not loaded
 * yet through their loaders), the keyboard state in the preferences store, the rows, and one
 * writer. Re-read on every change of the store or the tables.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  type KeyboardRow,
  type KeyboardState,
  keyboardRows,
  keyboardState,
  writeKeyboardState,
} from '../../../keyboard/editing'
import {
  type KeyTables,
  keyTables,
  loadKeyTables,
  subscribeKeyTables,
} from '../../../keyboard/tables'
import { type PreferenceStore, preferenceStore } from '../../../preferences/store'

/** Every app's table: the loaded ones at once, the others once their loaders answer. */
export function useKeyTables(): { tables: KeyTables; loading: boolean } {
  const [tables, setTables] = useState<KeyTables>(() => keyTables())
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    const refresh = () => live && setTables(keyTables())
    const stop = subscribeKeyTables(refresh)
    loadKeyTables()
      .then((loaded) => live && setTables(loaded))
      .catch(() => undefined)
      .finally(() => live && setLoading(false))
    return () => {
      live = false
      stop()
    }
  }, [])
  return { tables, loading }
}

export interface KeyboardData {
  readonly tables: KeyTables
  readonly loading: boolean
  readonly state: KeyboardState
  readonly rows: readonly KeyboardRow[]
  /** Writes a new state (one preference write; Replace is one, KB4). */
  readonly write: (next: KeyboardState) => void
  readonly store: PreferenceStore
}

/** The tables, the state, the rows and the writer. */
export function useKeyboardData(store: PreferenceStore = preferenceStore()): KeyboardData {
  const { tables, loading } = useKeyTables()
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  // The snapshot is the store's version: a new one is a new state.
  const state = useMemo(() => keyboardState(store), [store, snapshot])
  const rows = useMemo(() => keyboardRows(tables, state), [tables, state])
  const write = useCallback((next: KeyboardState) => writeKeyboardState(store, next), [store])
  return { tables, loading, state, rows, write, store }
}
