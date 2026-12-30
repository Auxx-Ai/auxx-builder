/** One list's row selection in React state (`row-selection-model.ts`), for the sidebars of every app. */
import { type MouseEvent, useMemo, useRef, useState } from 'react'
import type { RowCheckModifiers } from './components/tree-row'
import {
  EMPTY_ROW_SELECTION,
  type RowSelection,
  checkedRange,
  checkedSelection,
  clickedSelection,
  prunedSelection,
} from './row-selection-model'

/** One list's row selection, dropping rows that leave the list (`order`). */
export function useRowSelection(order: readonly string[]) {
  const [state, setState] = useState<RowSelection>(EMPTY_ROW_SELECTION)
  return useHeldRowSelection(order, state, setState)
}

/**
 * `useRowSelection` over a selection the caller holds (`state`, `setState`): a store shared by two
 * views of one list.
 */
export function useHeldRowSelection<Setter extends (next: RowSelection) => void>(
  order: readonly string[],
  state: RowSelection,
  setState: Setter,
) {
  const selection = prunedSelection(order, state)
  const ids = useMemo(() => new Set(selection.ids), [selection.ids])
  return {
    selection,
    ids,
    /** Several rows are selected: every row shows its checkbox (one selected row shows its own). */
    selecting: selection.ids.length > 1,
    set: setState,
    click: (id: string, event: MouseEvent) =>
      setState(
        clickedSelection(order, selection, id, {
          shift: event.shiftKey,
          toggle: event.metaKey || event.ctrlKey,
        }),
      ),
    /** Selects `id` as a click would, from a key (an arrow key moving through the list). */
    select: (id: string, options: { shift?: boolean; toggle?: boolean } = {}) =>
      setState(
        clickedSelection(order, selection, id, {
          shift: options.shift ?? false,
          toggle: options.toggle ?? false,
        }),
      ),
    /** A row's checkbox; `modifiers.shift` (a Shift-click) sets the range from the anchor. */
    check: (id: string, checked: boolean, modifiers?: RowCheckModifiers) =>
      setState(checkedSelection(order, selection, id, checked, modifiers?.shift)),
  }
}

/** A plain click: no modifier that adds to the selection. */
export const plainClick = (event: MouseEvent) => !event.shiftKey && !event.metaKey && !event.ctrlKey

/**
 * Shift-click ranges for a list whose checked rows live in the caller's own state (a `Set`, an
 * array): `rows(id, checked, modifiers)` returns the rows a checkbox click sets, `id` alone or the
 * range from the last row checked (`checkedRange`), and moves the anchor to `id`.
 */
export function useCheckRange(order: readonly string[] | (() => readonly string[])) {
  const anchor = useRef<string | null>(null)
  return {
    rows: (id: string, checked: boolean, modifiers?: RowCheckModifiers): string[] => {
      const rows = modifiers?.shift
        ? checkedRange(typeof order === 'function' ? order() : order, anchor.current, id, true)
        : [id]
      if (checked || modifiers?.shift) anchor.current = id
      return rows
    },
  }
}
