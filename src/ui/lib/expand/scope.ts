/**
 * The contract between a list and the expand and collapse keys: a list registers an `ExpandSource`
 * with `useExpandScope` and spreads the attributes it returns on its element; `./target.ts` finds
 * that element from the pointer or the focus and asks the source. The list keeps its state where it
 * likes: `useExpandState` is the small store for a host with a local set, and any other host writes
 * `apply` itself.
 *
 * Module-level on purpose: tile windows are other documents of the same page, so one registry
 * serves every window, by the id the element carries.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  type ExpandChange,
  type ExpandCommand,
  type ExpandNode,
  type ExpandSetKind,
  withExpandChange,
} from './levels'

/** The attribute a list's element carries; its value is the registered id. */
export const EXPAND_SCOPE_ATTRIBUTE = 'data-expand-scope'
/** Marks a sidebar section's scope, which an inner list takes over in its body. */
export const EXPAND_SECTION_ATTRIBUTE = 'data-expand-section'
/** A section's header: there the section is the target even with a list in its body. */
export const EXPAND_HEADER_ATTRIBUTE = 'data-expand-header'
/** On the line of a row with children: its value is the row's `ExpandNode.id` (`TreeRow.expandId`). */
export const EXPAND_ROW_ATTRIBUTE = 'data-expand-row'

/** The press a source applies. */
export interface ExpandPress {
  readonly command: ExpandCommand
  /** The row it acts under (a focused row with children); null: the whole list. */
  readonly rootId: string | null
}

/** What a list gives the keys. Read at the press, so it costs nothing while nobody presses. */
export interface ExpandSource {
  /**
   * The rows as they stand now: in a filtered list the rows shown, with the state that list is
   * showing (a search's own collapsed set, not the saved one).
   */
  nodes(): readonly ExpandNode[]
  /** Opens and closes rows, all in one update. */
  apply(change: ExpandChange, press: ExpandPress): void
  /**
   * The row the keyboard is on where the DOM focus does not say (the grid's active cell). Absent:
   * the focused element's `data-expand-row`.
   */
  focusedRow?(): string | null
}

/** Spread on the list's element. Empty for no source. */
export type ExpandScopeProps = Readonly<Record<`data-${string}`, string | undefined>>

const NO_SCOPE_PROPS: ExpandScopeProps = Object.freeze({})

const scopes = new Map<string, { readonly current: ExpandSource }>()

/** Registers a source under `id`; returns the removal. `useExpandScope` is the usual way in. */
export function registerExpandScope(id: string, source: { readonly current: ExpandSource }) {
  scopes.set(id, source)
  return () => {
    if (scopes.get(id) === source) scopes.delete(id)
  }
}

export const expandSourceOf = (id: string | null | undefined) =>
  id ? scopes.get(id)?.current : undefined

/**
 * Registers a list while mounted and returns the attributes for its element. The newest `source`
 * is read at each press, so it may close over this render's rows. Null: not a target (a grid whose
 * host did not ask for the keys). `section` marks a sidebar section (`SectionRow`).
 */
export function useExpandScope(
  source: ExpandSource | null,
  kind: 'list' | 'section' = 'list',
): ExpandScopeProps {
  const id = useId()
  const latest = useRef<ExpandSource | null>(source)
  latest.current = source
  const registered = source !== null
  useEffect(() => {
    if (!registered) return
    return registerExpandScope(id, latest as { readonly current: ExpandSource })
  }, [id, registered])
  return useMemo(
    () =>
      registered
        ? {
            [EXPAND_SCOPE_ATTRIBUTE]: id,
            ...(kind === 'section' ? { [EXPAND_SECTION_ATTRIBUTE]: '' } : {}),
          }
        : NO_SCOPE_PROPS,
    [id, kind, registered],
  )
}

/** A host's local set of rows and the writes on it (`useExpandState`). */
export interface ExpandState {
  /** The ids held: the collapsed rows, or the open rows (`kind`). Stable until it changes. */
  readonly ids: ReadonlySet<string>
  readonly isOpen: (id: string) => boolean
  readonly setOpen: (id: string, open: boolean) => void
  readonly toggle: (id: string) => void
  /** Takes an `ExpandChange` (an `ExpandSource.apply`). */
  readonly apply: (change: ExpandChange) => void
  /** Back to an empty set (a search starts over). */
  readonly clear: () => void
}

const NO_IDS: ReadonlySet<string> = new Set()

/**
 * What replaces a host's `useState<Set<string>>`. `kind`: what the set holds, `collapsed` (rows open
 * by default) or `open` (rows closed by default). Every write works from the set as it stands, so
 * several in one tick add up.
 */
export function useExpandState(
  kind: ExpandSetKind = 'collapsed',
  initial: Iterable<string> = NO_IDS,
): ExpandState {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(initial))
  const apply = useCallback(
    (change: ExpandChange) => setIds((current) => withExpandChange(current, kind, change)),
    [kind],
  )
  const setOpen = useCallback(
    (id: string, open: boolean) =>
      apply(open ? { open: [id], close: [] } : { open: [], close: [id] }),
    [apply],
  )
  const toggle = useCallback(
    (id: string) =>
      setIds((current) => {
        const next = new Set(current)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    [],
  )
  const clear = useCallback(() => setIds((current) => (current.size ? NO_IDS : current)), [])
  return useMemo(
    () => ({
      ids,
      isOpen: (id) => ids.has(id) === (kind === 'open'),
      setOpen,
      toggle,
      apply,
      clear,
    }),
    [ids, kind, setOpen, toggle, apply, clear],
  )
}
