/**
 * The selection of one grid (auxxai's `stores/selection-store.ts`, without zustand or immer): the
 * range, the cell being edited, the fill preview and the copied range. One store per grid. Cells
 * never read it: the overlay and the editor draw the selection, so moving it renders no cell.
 */
import { useSyncExternalStore } from 'react'
import type { FillAxis } from './range'
import type { CellAddress, CellRange } from './types'

export interface FillDragState {
  source: CellRange
  preview: CellRange
  axis: FillAxis
}

export interface EditingState extends CellAddress {
  /** The draft the editor opens with: the typed key, or the cell's own value. */
  initial: string
  /** Opened by typing: arrows leave the editor and move, as in Excel's Enter mode. */
  typed: boolean
  /** The host's formula editor is open (`GridField.formula`), and `initial` starts with `=`. */
  formula?: boolean
}

export interface SelectionState {
  range: CellRange | null
  editing: EditingState | null
  fillDrag: FillDragState | null
  copied: CellRange | null
}

export interface SelectionStore {
  get(): SelectionState
  set(patch: Partial<SelectionState>): void
  subscribe(listener: () => void): () => void
}

export function createSelectionStore(): SelectionStore {
  let state: SelectionState = { range: null, editing: null, fillDrag: null, copied: null }
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch) {
      let changed = false
      for (const key of Object.keys(patch) as (keyof SelectionState)[])
        if (patch[key] !== state[key]) changed = true
      if (!changed) return
      state = { ...state, ...patch }
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** One slice of the selection; renders again only when that slice changes. */
export function useSelection<T>(store: SelectionStore, select: (state: SelectionState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(store.get()),
  )
}
