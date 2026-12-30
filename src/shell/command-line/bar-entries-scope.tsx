/**
 * One bar on screen, one published owner (R2): a bar may draw several field rows (a tool bar's
 * options and its inline fields, a modify tool's two rows around its own inputs), and each row
 * registers its entries with the bar's scope, which publishes them together under one owner while
 * the bar is mounted. A row outside any bar publishes on its own.
 */
import { createContext, useContext, useEffect, useId, useState } from 'react'
import { type BarCommandEntry, publishBarEntries } from './contracts'

/** A bar's collector of its rows' entries. */
export interface BarEntriesScope {
  /** Sets (or with null removes) the entries of one row of the bar. */
  set: (part: string, entries: readonly BarCommandEntry[] | null) => void
  /** The bar's own entries after its rows' (Cancel and Accept). */
  setTail: (entries: readonly BarCommandEntry[]) => void
  /** Publishes while mounted; returns the unpublish. */
  mount: () => () => void
}

export function createBarEntriesScope(owner: string): BarEntriesScope {
  const parts = new Map<string, readonly BarCommandEntry[]>()
  let tail: readonly BarCommandEntry[] = []
  let mounted = false
  let unpublish: (() => void) | null = null
  const flush = () => {
    if (!mounted) return
    unpublish = publishBarEntries(owner, [...[...parts.values()].flat(), ...tail])
  }
  return {
    set: (part, entries) => {
      if (entries) parts.set(part, entries)
      else parts.delete(part)
      flush()
    },
    setTail: (entries) => {
      tail = entries
      flush()
    },
    mount: () => {
      mounted = true
      flush()
      return () => {
        mounted = false
        unpublish?.()
        unpublish = null
      }
    },
  }
}

const BarEntriesScopeContext = createContext<BarEntriesScope | null>(null)

/** Provides a bar's scope to its rows. */
export const BarEntriesScopeProvider = BarEntriesScopeContext.Provider

/**
 * A bar's own scope, published under an owner stable for the bar's life while `enabled`; the most
 * recently mounted bar is the one on screen (`publishBarEntries`).
 */
export function useBarEntriesScope(enabled = true): BarEntriesScope {
  const owner = useId()
  const [scope] = useState(() => createBarEntriesScope(`bar${owner}`))
  useEffect(() => (enabled ? scope.mount() : undefined), [scope, enabled])
  return scope
}

/**
 * The scope of the bar around, or a scope of its own published while mounted when no bar is around
 * (a bar's root: `EditorActionStatus`, the insertion and selection bars). Provide it to the bar's
 * rows with `BarEntriesScopeProvider`.
 */
export function useBarEntriesHost(): BarEntriesScope {
  const parent = useContext(BarEntriesScopeContext)
  const own = useBarEntriesScope(!parent)
  return parent ?? own
}

/**
 * Registers a row's entries (memoized) with the bar around it, or publishes them on their own
 * when no bar is around; null registers nothing. Returns the scope (a bar's root provides it).
 */
export function useBarEntriesPart(entries: readonly BarCommandEntry[] | null): BarEntriesScope {
  const scope = useBarEntriesHost()
  const part = useId()
  useEffect(() => {
    scope.set(part, entries)
  }, [scope, part, entries])
  useEffect(() => () => scope.set(part, null), [scope, part])
  return scope
}
