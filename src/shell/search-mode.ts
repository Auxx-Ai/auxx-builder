/**
 * A sidebar search's search mode: on while the sidebar's search field holds a query, also after the
 * focus has gone back to the work; it ends with Esc, by clearing the field or by closing the
 * sidebar. The app sets it from its query (`setQuery`); its keymap's search-mode bindings (`while:
 * 'search'`) follow it through `bindKeyMode`.
 *
 * Find next and Find previous step through the hits of the target that registered last with the
 * highest priority (`registerTarget`). The target publishes its counter (`3 of 47`) and the last
 * step's wrap note, which the field's counter and a status chip read.
 *
 * One store per app (`createSearchMode(scope)`): the PDF app's (`src/pdf/app/search-mode.ts`) and
 * the estimate's (`src/estimator/app/estimate-search-mode.ts`). Kept free of React but for the
 * hooks.
 */
import { useSyncExternalStore } from 'react'
import { type KeyScope, setKeyModeActive } from './actions/keys'
import type { FindCount, FindStep, FindWrap } from '../ui/find-stepping'

export interface SearchModeState {
  /** Search mode is on: the field holds a query. */
  active: boolean
  /** The query, trimmed; '' when off. */
  query: string
  /** The current target's counter; null: no target (no hits yet). */
  count: FindCount | null
  /** The last step wrapped round (FN11): the chip's note for a moment; null otherwise. */
  wrap: FindWrap
  /** The field's search options, kept from one search to the next (never saved). */
  options: SearchFieldOptions
}

/**
 * The search field's options: Match case and Whole word (its toggles) and Include earlier
 * revisions (its options menu, where the app can search them).
 */
export interface SearchFieldOptions {
  matchCase: boolean
  wholeWord: boolean
  includeEarlier: boolean
}

export const NO_SEARCH_OPTIONS: SearchFieldOptions = Object.freeze({
  matchCase: false,
  wholeWord: false,
  includeEarlier: false,
})

/** A search's stepping, as Find next and Find previous reach it. */
export interface FindTarget {
  /** Steps to the next (`1`) or previous (`-1`) hit and shows it; null: no hit to go to. */
  step(step: 1 | -1): FindStep | null
}

/** How long the wrap note stays in the chip, ms. */
export const FIND_WRAP_NOTE_MS = 2000

const OFF: SearchModeState = Object.freeze({
  active: false,
  query: '',
  count: null,
  wrap: null,
  options: NO_SEARCH_OPTIONS,
})

const sameCount = (a: FindCount | null, b: FindCount | null): boolean =>
  a === b ||
  (!!a && !!b && a.current === b.current && a.total === b.total && a.partial === b.partial)

export interface SearchMode {
  /** Search mode now. */
  get(): SearchModeState
  /** Search mode is on (FN3): what the keymap's `while: 'search'` bindings ask. */
  isActive(): boolean
  /** Hears every change of search mode, its counter and its note. */
  subscribe(listener: () => void): () => void
  /**
   * Search mode as the scope's `search` key mode (FN2, FN15): set now and on every change. The app
   * binds it while mounted; the returned unbinding turns the mode off.
   */
  bindKeyMode(): () => void
  /** The app's query (null or blank: off). A new query drops the wrap note. */
  setQuery(query: string | null): void
  /** Changes some of the search field's options. */
  setOptions(change: Partial<SearchFieldOptions>): void
  /** What ends search mode (Esc); returns the unregistration. */
  setEnd(end: (() => void) | null): () => void
  /** Ends search mode (Esc); false when it was not on. */
  end(): boolean
  /**
   * A target's stepping (`priority`: higher wins, the last registered among equals). Returns the
   * unregistration; `publish` sets the counter the field and the chip show while it is the target.
   */
  registerTarget(
    target: FindTarget,
    priority: number,
  ): { publish(count: FindCount | null): void; unregister(): void }
  /** Find next (`1`) or previous (`-1`) in search mode: false when off or with no hit. */
  step(step: 1 | -1): boolean
  /** The wrap of a step: its note stays for `FIND_WRAP_NOTE_MS`; null drops it. */
  noteWrap(wrap: FindWrap): void
  /** For tests: back to off, no targets. */
  reset(): void
}

/** A search mode for the app of key scope `scope` (its `search` key mode). */
export function createSearchMode(scope: KeyScope): SearchMode {
  let state: SearchModeState = OFF
  const listeners = new Set<() => void>()
  interface Registered {
    target: FindTarget
    priority: number
    order: number
    count: FindCount | null
  }
  const targets: Registered[] = []
  let registrations = 0
  let wrapTimer: ReturnType<typeof setTimeout> | null = null
  let endHandler: (() => void) | null = null

  const set = (next: Partial<SearchModeState>): void => {
    const merged = { ...state, ...next }
    if (
      merged.active === state.active &&
      merged.query === state.query &&
      sameCount(merged.count, state.count) &&
      merged.wrap === state.wrap &&
      merged.options === state.options
    )
      return
    state = merged
    for (const listener of [...listeners]) listener()
  }
  const currentTarget = (): Registered | null => {
    let best: Registered | null = null
    for (const each of targets)
      if (
        !best ||
        each.priority > best.priority ||
        (each.priority === best.priority && each.order > best.order)
      )
        best = each
    return best
  }
  const clearWrap = (): void => {
    if (wrapTimer !== null) clearTimeout(wrapTimer)
    wrapTimer = null
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const setQuery = (query: string | null): void => {
    const trimmed = query?.trim() ?? ''
    if (trimmed === state.query && (trimmed !== '') === state.active) return
    clearWrap()
    set({ active: trimmed !== '', query: trimmed, wrap: null })
  }

  return {
    get: () => state,
    isActive: () => state.active,
    subscribe,
    bindKeyMode() {
      const sync = () => setKeyModeActive(scope, 'search', state.active)
      sync()
      const unsubscribe = subscribe(sync)
      return () => {
        unsubscribe()
        setKeyModeActive(scope, 'search', false)
      }
    },
    setQuery,
    setOptions(change) {
      const options = { ...state.options, ...change }
      const same = (Object.keys(options) as (keyof SearchFieldOptions)[]).every(
        (key) => options[key] === state.options[key],
      )
      if (!same) set({ options })
    },
    setEnd(end) {
      endHandler = end
      return () => {
        if (endHandler === end) endHandler = null
      }
    },
    end() {
      if (!state.active) return false
      if (endHandler) endHandler()
      else setQuery(null)
      return true
    },
    registerTarget(target, priority) {
      const entry: Registered = { target, priority, order: ++registrations, count: null }
      targets.push(entry)
      const refresh = () => set({ count: currentTarget()?.count ?? null })
      refresh()
      return {
        publish(count) {
          entry.count = count
          refresh()
        },
        unregister() {
          const at = targets.indexOf(entry)
          if (at >= 0) targets.splice(at, 1)
          refresh()
        },
      }
    },
    step(step) {
      if (!state.active) return false
      return !!currentTarget()?.target.step(step)
    },
    noteWrap(wrap) {
      clearWrap()
      set({ wrap })
      if (wrap)
        wrapTimer = setTimeout(() => {
          wrapTimer = null
          set({ wrap: null })
        }, FIND_WRAP_NOTE_MS)
    },
    reset() {
      clearWrap()
      targets.length = 0
      endHandler = null
      state = OFF
      listeners.clear()
    },
  }
}

/** A search mode in a component (the field's counter, a status chip). */
export function useSearchMode(mode: SearchMode): SearchModeState {
  return useSyncExternalStore(mode.subscribe, mode.get, mode.get)
}

/** The search field's options in a component (the field's toggles, the results). */
export function useSearchOptions(mode: SearchMode): SearchFieldOptions {
  const read = () => mode.get().options
  return useSyncExternalStore(mode.subscribe, read, read)
}
