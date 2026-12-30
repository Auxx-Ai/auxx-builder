import { useSyncExternalStore } from 'react'
import { type BarCommandEntry, barEntries, subscribeBarEntries } from './contracts'

/** The entries of the action bar on screen (the box reads them). */
export const useBarEntries = (): readonly BarCommandEntry[] =>
  useSyncExternalStore(subscribeBarEntries, barEntries, barEntries)
