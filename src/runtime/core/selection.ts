/**
 * The editor's selection state, as `useEditorSelection` (`src/app/use-editor-selection.ts`) holds
 * it: the selected ids (the last one is `selected`, the active item), the views checked in the
 * Views tree, Select multiple, and the item whose wall distances show. The setters take a value or
 * an updater function, as the hook's React setters do, and keep the same rules:
 *
 * - every selection passes the guard (`selectionGuard.current`, group edit mode), with the list it
 *   would replace; a refused one leaves the selection as it is and reports the reason in a
 *   microtask (as the hook does, where the report could not run inside the state update);
 * - a selection or checked-view list of the same ids keeps the current list, so selecting what is
 *   selected notifies nothing.
 */
import { applyUpdate, type Setter, settableCell, type Update } from './cell-setter'
import type { Store, StoreCell, StoreDerived } from './store'

/**
 * Why a selection is refused, or null: asked of every selection the editor sets, with the
 * selection it would replace.
 */
export type SelectionGuard = (next: readonly string[], current: readonly string[]) => string | null

/** The rule every selection passes and where a refusal is shown. */
export interface SelectionGuardHook {
  allows: SelectionGuard
  refused: (reason: string) => void
}

/** Whether two id lists hold the same ids in the same order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a === b || (a.length === b.length && a.every((id, index) => id === b[index]))
}

/**
 * `next` applied to `current` under `guard`: a refused selection keeps `current` and reports the
 * reason through `refused`; a selection of the same ids keeps the current list.
 */
export function guardedSelection(
  current: string[],
  next: Update<string[]>,
  guard: SelectionGuard | null,
  refused: (reason: string) => void,
): string[] {
  const value = applyUpdate(current, next)
  if (sameIds(value, current)) return current
  const reason = guard?.(value, current) ?? null
  if (reason === null) return value
  refused(reason)
  return current
}

export interface SelectionSlice {
  readonly selection: StoreCell<string[]>
  /** The active item: the last selected id, or null. */
  readonly selected: StoreDerived<string | null>
  readonly checkedViewIds: StoreCell<string[]>
  readonly selectMultiple: StoreCell<boolean>
  readonly clearanceItem: StoreCell<string | null>
  /** Sets the selection through the guard. */
  readonly setSelection: Setter<string[]>
  /** Sets the selection past the guard (a session's own Finish and Cancel). */
  readonly setSelectionUnguarded: Setter<string[]>
  /** The guard hook point: the editor sets `current` (null: every selection is allowed). */
  readonly selectionGuard: { current: SelectionGuardHook | null }
  readonly setCheckedViewIds: Setter<string[]>
  readonly setSelectMultiple: Setter<boolean>
  readonly setClearanceItem: Setter<string | null>
  /** Selects one item (or nothing) on the Properties tab, with no wall distances shown. */
  setSelected(id: string | null): void
}

export function createSelection(
  store: Store,
  { setPropertyTab }: { setPropertyTab: (tab: string) => void },
): SelectionSlice {
  const selection = store.cell<string[]>([], 'selection.selection')
  const selected = store.derived(
    'selection.selected',
    [selection],
    () => selection.get()[selection.get().length - 1] ?? null,
  )
  const checkedViewIds = store.cell<string[]>([], 'selection.checkedViewIds')
  const [selectMultiple, setSelectMultiple] = settableCell(store, false, 'selection.selectMultiple')
  const [clearanceItem, setClearanceItem] = settableCell<string | null>(
    store,
    null,
    'selection.clearanceItem',
  )
  const selectionGuard: { current: SelectionGuardHook | null } = { current: null }
  const setSelection: Setter<string[]> = (next) => {
    const guard = selectionGuard.current
    selection.set(
      guardedSelection(selection.get(), next, guard?.allows ?? null, (reason) => {
        queueMicrotask(() => guard!.refused(reason))
      }),
    )
  }
  const setSelectionUnguarded: Setter<string[]> = (next) =>
    selection.set(applyUpdate(selection.get(), next))
  const setCheckedViewIds: Setter<string[]> = (next) => {
    const current = checkedViewIds.get()
    const value = applyUpdate(current, next)
    if (!sameIds(value, current)) checkedViewIds.set(value)
  }
  return {
    selection,
    selected,
    checkedViewIds,
    selectMultiple,
    clearanceItem,
    setSelection,
    setSelectionUnguarded,
    selectionGuard,
    setCheckedViewIds,
    setSelectMultiple,
    setClearanceItem,
    setSelected(id) {
      store.batch(() => {
        setPropertyTab('properties')
        setClearanceItem(null)
        setSelection(id ? [id] : [])
      })
    },
  }
}
