/**
 * The markup selection of one presentation (PDF-2 brief, P2-g): which markups are selected and
 * which one the pointer hovers. One store per presentation (`pdfSelectionStore`), read by the page
 * view (halos), the tools, the grips and modify tools (`P2-j`) and the Inspector (`P2-k`); written
 * by the page interactions (click, Shift/⌘ click, Tab, marquee, touch tap) and by commands that
 * select what they made (paste, Select all).
 *
 * The selection is session state: it is never saved and has no undo entry. The store holds ids
 * only; a deleted markup leaves the selection when the page view calls `retain`.
 *
 * Markup groups (P4-f): picks (click, marquee, touch tap) go through `selectPicked`, which widens
 * each picked markup to its selection unit (its top-level group, or inside Edit group the group
 * directly under the edited one: `selectionUnitIds`) from the records the pane gives with
 * `setGroupRecords`. `select` keeps ids as given (the Markups List, commands). Edit group
 * (`editGroupId`) is session state too: `editGroup(id)` enters it with nothing selected,
 * `editGroup(null)` leaves it with the edited group selected; it leaves on its own when the group
 * is gone (`setGroupRecords`).
 *
 * The markup a session edits (Edit sketch, Fill area on an Area, Crop) is out of the selection while
 * the session runs (`setUnselectable`), whichever route tries to select it: the session draws it and
 * holds its own copy, and every selection command (Delete, Cut, the Inspector) reads the selection.
 */
import { useMemo, useSyncExternalStore } from 'react'
import {
  type GroupRecords,
  pdfGroupIndex,
  selectionUnitGroup,
  selectionUnitIds,
} from '../commands/group-rules'

/**
 * How picked ids merge into the selection: alone, added, removed or toggled (the held modifiers by
 * the PDF app's selection keys, the preference `selection.modifiers` for `'pdf'`: `pickModifier`
 * and `marqueeModifier` in `scene/touch-select.ts` with `'pdf'`).
 */
export type PdfSelectionModifier = 'replace' | 'add' | 'remove' | 'toggle'

export interface PdfSelectionState {
  /** Selected markup ids, in the order they were selected. */
  readonly ids: readonly string[]
  /** The markup a click would select (hover or the Tab candidate); null over nothing. */
  readonly hoveredId: string | null
  /** The whole Linear string a Tab candidate would select. */
  readonly hoveredStringIds?: readonly string[] | null
  /** The group open in Edit group; null or absent: none. */
  readonly editGroupId?: string | null
}

export const EMPTY_PDF_SELECTION: PdfSelectionState = Object.freeze({
  ids: Object.freeze([]) as readonly string[],
  hoveredId: null,
})

export type PdfSelectionAction =
  | { type: 'select'; ids: readonly string[]; modifier?: PdfSelectionModifier }
  | { type: 'clear' }
  | { type: 'hover'; id: string | null; string?: readonly string[] | null }
  /** Keeps only the ids `exists` accepts (markups deleted, undone or on hidden layers leave). */
  | { type: 'retain'; exists: (id: string) => boolean }
  /** Enters Edit group of `groupId` (nothing selected), or leaves it (`null`, `select` selected). */
  | { type: 'edit-group'; groupId: string | null; select?: readonly string[] }

/** `ids` merged into `current` with `modifier`; duplicates dropped, order of selection kept. */
export function mergeSelection(
  current: readonly string[],
  ids: readonly string[],
  modifier: PdfSelectionModifier = 'replace',
): string[] {
  const unique = [...new Set(ids)]
  if (modifier === 'replace') return unique
  if (modifier === 'add') {
    const have = new Set(current)
    return [...current, ...unique.filter((id) => !have.has(id))]
  }
  if (modifier === 'remove') {
    const removed = new Set(unique)
    return current.filter((id) => !removed.has(id))
  }
  const toggled = new Set(unique)
  const have = new Set(current)
  return [...current.filter((id) => !toggled.has(id)), ...unique.filter((id) => !have.has(id))]
}

/** `ids` without the markup a running session edits (`setUnselectable`). */
export const withoutSessionMarkup = (ids: readonly string[], sessionMarkupId?: string | null) =>
  sessionMarkupId && ids.includes(sessionMarkupId)
    ? ids.filter((id) => id !== sessionMarkupId)
    : ids

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

/** The pure step of the store; returns `state` itself when nothing changes. */
export function reduceSelection(
  state: PdfSelectionState,
  action: PdfSelectionAction,
): PdfSelectionState {
  switch (action.type) {
    case 'select': {
      const ids = mergeSelection(state.ids, action.ids, action.modifier)
      return sameIds(ids, state.ids) ? state : { ...state, ids }
    }
    case 'clear':
      return state.ids.length ? { ...state, ids: [] } : state
    case 'hover': {
      if (
        state.hoveredId === action.id &&
        sameIds(state.hoveredStringIds ?? [], action.string ?? [])
      )
        return state
      const { hoveredStringIds: _left, ...rest } = state
      return {
        ...rest,
        hoveredId: action.id,
        ...(action.string?.length ? { hoveredStringIds: action.string } : {}),
      }
    }
    case 'retain': {
      const kept = state.ids.filter(action.exists)
      // The same array when no id left: a hovered markup going says nothing of the selected ones.
      const ids = kept.length === state.ids.length ? state.ids : kept
      const hoveredId =
        state.hoveredId !== null && !action.exists(state.hoveredId) ? null : state.hoveredId
      return ids === state.ids && hoveredId === state.hoveredId
        ? state
        : { ...state, ids, hoveredId }
    }
    case 'edit-group': {
      const editGroupId = action.groupId
      const ids = action.select ? [...new Set(action.select)] : []
      if ((state.editGroupId ?? null) === editGroupId && sameIds(ids, state.ids)) return state
      return { ...state, ids, editGroupId }
    }
  }
}

/**
 * `picked` markup ids widened to their selection units and merged with `modifier`: toggling a
 * unit removes it when all of it is selected, else adds what is missing.
 */
export function mergePickedSelection(
  current: readonly string[],
  picked: readonly string[],
  modifier: PdfSelectionModifier,
  unitOf: (id: string) => readonly string[],
): string[] {
  const units: (readonly string[])[] = []
  const seen = new Set<string>()
  for (const id of picked) {
    if (seen.has(id)) continue
    const unit = unitOf(id)
    for (const member of unit) seen.add(member)
    seen.add(id)
    units.push(unit)
  }
  if (modifier !== 'toggle') return mergeSelection(current, units.flat(), modifier)
  const have = new Set(current)
  const remove = new Set<string>()
  const add: string[] = []
  for (const unit of units) {
    if (unit.every((id) => have.has(id))) for (const id of unit) remove.add(id)
    else add.push(...unit.filter((id) => !have.has(id)))
  }
  return [...current.filter((id) => !remove.has(id)), ...new Set(add)]
}

export interface PdfSelectionStore {
  get(): PdfSelectionState
  subscribe(listener: () => void): () => void
  dispatch(action: PdfSelectionAction): void
  /** Keeps markup `id` out of the selection from now on, dropping it if selected; null: none. */
  setUnselectable(id: string | null): void
  /** Selects `ids` (default: alone). */
  select(ids: readonly string[], modifier?: PdfSelectionModifier): void
  clear(): void
  setHovered(id: string | null, string?: readonly string[] | null): void
  /** Whether `id` is selected. */
  has(id: string): boolean
  /**
   * Picked markups (click, marquee, tap), each widened to its selection unit (its group). Without
   * group records, as `select`.
   */
  selectPicked(ids: readonly string[], modifier?: PdfSelectionModifier): void
  /** The markup ids a pick of `id` selects (its unit), for halos and hover. */
  unitOf(id: string): readonly string[]
  /** The group a pick of `id` selects as one (Edit group opens it), or null for the markup alone. */
  unitGroupOf(id: string): string | null
  /** The document's groups and markups (the pane, on every change); leaves a gone edited group. */
  setGroupRecords(records: GroupRecords | null): void
  /** Enters Edit group of `groupId`, selecting `select` (default nothing); `null` leaves it. */
  editGroup(groupId: string | null, select?: readonly string[]): void
  /**
   * Leaves Edit group one level (into the parent group's Edit group, or out), with the edited group
   * selected as a unit; false when no group is edited.
   */
  leaveEditGroup(): boolean
  /** Whether markup `id` is in the group open in Edit group (any depth); false when none is. */
  inEditedGroup(id: string): boolean
}

export function createPdfSelectionStore(
  initial: PdfSelectionState = EMPTY_PDF_SELECTION,
): PdfSelectionStore {
  let state = initial
  let selected: ReadonlySet<string> | null = null
  let records: GroupRecords | null = null
  let unselectable: string | null = null
  const unitOf = (id: string): readonly string[] =>
    records ? selectionUnitIds(records, id, state.editGroupId ?? null) : [id]
  const listeners = new Set<() => void>()
  const dispatch = (given: PdfSelectionAction) => {
    const action: PdfSelectionAction =
      given.type === 'select'
        ? { ...given, ids: withoutSessionMarkup(given.ids, unselectable) }
        : given.type === 'edit-group' && given.select
          ? { ...given, select: withoutSessionMarkup(given.select, unselectable) }
          : given
    const next = reduceSelection(state, action)
    if (next === state) return
    if (next.ids !== state.ids) selected = null
    state = next
    for (const listener of [...listeners]) listener()
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispatch,
    setUnselectable(id) {
      unselectable = id
      if (id) dispatch({ type: 'retain', exists: (other) => other !== id })
    },
    select: (ids, modifier) => dispatch({ type: 'select', ids, modifier }),
    clear: () => dispatch({ type: 'clear' }),
    setHovered: (id, string) => dispatch({ type: 'hover', id, string }),
    has(id) {
      selected ??= new Set(state.ids)
      return selected.has(id)
    },
    selectPicked(ids, modifier = 'replace') {
      const next = mergePickedSelection(state.ids, ids, modifier, unitOf)
      dispatch({ type: 'select', ids: next })
    },
    unitOf,
    unitGroupOf: (id) =>
      records ? selectionUnitGroup(records, id, state.editGroupId ?? null) : null,
    setGroupRecords(next) {
      records = next
      const editing = state.editGroupId ?? null
      if (editing && !(next && pdfGroupIndex(next).groups.has(editing)))
        dispatch({ type: 'edit-group', groupId: null, select: state.ids })
    },
    editGroup(groupId, select) {
      dispatch({ type: 'edit-group', groupId, select: select ?? [] })
    },
    leaveEditGroup() {
      const editing = state.editGroupId ?? null
      if (!editing) return false
      const index = records ? pdfGroupIndex(records) : null
      const parent = index?.groups.get(editing)?.parentGroupId ?? null
      const members = index?.markupIds(editing) ?? []
      const select = records && members.length ? selectionUnitIds(records, members[0], parent) : []
      dispatch({ type: 'edit-group', groupId: parent, select })
      return true
    },
    inEditedGroup(id) {
      const editing = state.editGroupId ?? null
      if (!editing || !records) return false
      const index = pdfGroupIndex(records)
      const groupId = index.groupOf.get(id)
      return !!groupId && index.ancestry(groupId).includes(editing)
    },
  }
}

const stores = new Map<string, PdfSelectionStore>()

/** The selection store of presentation `presentationId`, created on first use. */
export function pdfSelectionStore(presentationId: string): PdfSelectionStore {
  let store = stores.get(presentationId)
  if (!store) {
    store = createPdfSelectionStore()
    stores.set(presentationId, store)
  }
  return store
}

/** Drops the store of a closed presentation. */
export function releasePdfSelectionStore(presentationId: string): void {
  stores.delete(presentationId)
}

const noStore = {
  subscribe: () => () => {},
  get: () => EMPTY_PDF_SELECTION,
}

/** The store's state, re-rendering on change; the empty selection without a store. */
export function usePdfSelection(store: PdfSelectionStore | null | undefined): PdfSelectionState {
  const source = store ?? noStore
  return useSyncExternalStore(source.subscribe, source.get, source.get)
}

/** A selection without its hover: which markups are selected and the group open in Edit group. */
export interface PdfSelectionContent {
  readonly ids: readonly string[]
  readonly editGroupId: string | null
}

/**
 * A snapshot of `source`'s selection without its hover: the same object until the ids or the edited
 * group change, so a hover action notifies its subscriber and renders nothing.
 */
export function pdfSelectionContentSnapshot(
  source: Pick<PdfSelectionStore, 'get'>,
): () => PdfSelectionContent {
  let snapshot: PdfSelectionContent | null = null
  return () => {
    const { ids, editGroupId = null } = source.get()
    if (snapshot?.ids !== ids || snapshot.editGroupId !== editGroupId)
      snapshot = { ids, editGroupId }
    return snapshot
  }
}

/**
 * `usePdfSelection` for what does not show hover: `PdfApp` and the layers that read the ids. A hover
 * changes on every pointer crossing of a markup, and what renders for it renders then.
 */
export function usePdfSelectionContent(
  store: PdfSelectionStore | null | undefined,
): PdfSelectionContent {
  const source = store ?? noStore
  const read = useMemo(() => pdfSelectionContentSnapshot(source), [source])
  return useSyncExternalStore(source.subscribe, read, read)
}
