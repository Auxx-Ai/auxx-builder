import { useMemo, useRef, useState } from 'react'
import type { ExpandChange } from './lib/expand/levels'
import { browserStorage, readJson, readStored, writeJson } from './preference-storage'

/**
 * The sidebar tree rows each design has open or collapsed, by design id, so a reload shows the
 * tree as it was left. Only rows that differ from their default are kept (`true` open, `false`
 * collapsed), so a row that later starts collapsed still does for a design saved before it.
 */
export const TREE_OPEN_KEY = 'auxx-builder-tree-open-v1'
/** Designs remembered at most; the least recently written are dropped first. */
export const TREE_OPEN_DESIGN_LIMIT = 50
/** Sets (keys `set:<id>`) remembered at most, counted apart from designs. */
export const TREE_OPEN_SET_LIMIT = 50
/** Rows remembered per design at most (rows of deleted records stay until dropped). */
export const TREE_OPEN_ROW_LIMIT = 200

export type TreeOpenRows = Record<string, boolean>

function readAll(storage: Pick<Storage, 'getItem'>): Record<string, TreeOpenRows> {
  return readJson(
    storage,
    TREE_OPEN_KEY,
    (value) => {
      const result: Record<string, TreeOpenRows> = {}
      if (!value || typeof value !== 'object' || Array.isArray(value)) return result
      for (const [designId, rows] of Object.entries(value)) {
        if (!rows || typeof rows !== 'object' || Array.isArray(rows)) continue
        const kept: TreeOpenRows = {}
        for (const [rowId, open] of Object.entries(rows))
          if (typeof open === 'boolean') kept[rowId] = open
        result[designId] = kept
      }
      return result
    },
    () => ({}),
  )
}
/** The rows of `designId` that differ from their default; empty when none are remembered. */
export function readTreeOpen(storage: Pick<Storage, 'getItem'>, designId: string): TreeOpenRows {
  return readAll(storage)[designId] ?? {}
}
/** Remembers `rows` as the rows of `designId` that differ from their default. */
export function writeTreeOpen(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  designId: string,
  rows: TreeOpenRows,
): void {
  const all = readAll(storage)
  delete all[designId]
  const rowsKept = Object.entries(rows).slice(-TREE_OPEN_ROW_LIMIT)
  if (rowsKept.length > 0) all[designId] = Object.fromEntries(rowsKept)
  // Sets and designs each keep their own most recently written entries.
  const entries = Object.entries(all)
  const isSet = ([key]: [string, TreeOpenRows]) => key.startsWith('set:')
  const kept = new Set([
    ...entries.filter(isSet).slice(-TREE_OPEN_SET_LIMIT),
    ...entries.filter((entry) => !isSet(entry)).slice(-TREE_OPEN_DESIGN_LIMIT),
  ])
  writeJson(storage, TREE_OPEN_KEY, Object.fromEntries(entries.filter((entry) => kept.has(entry))))
}
/** `rows` with `rowId` set to `open`: dropped when that is its default, else moved last. */
export function setTreeRowOpen(
  rows: TreeOpenRows,
  rowId: string,
  open: boolean,
  openByDefault: boolean,
): TreeOpenRows {
  const { [rowId]: _, ...rest } = rows
  return open === openByDefault ? rest : { ...rest, [rowId]: open }
}

export interface TreeOpen {
  isOpen: (rowId: string) => boolean
  toggle: (rowId: string) => void
  /** Opens or closes `rowId` and saves it, as a choice of the user. */
  setOpen: (rowId: string, open: boolean) => void
  /** Opens and closes several rows as one choice of the user, saved once (the expand keys). */
  apply: (change: ExpandChange) => void
  /**
   * Shows `rowId` open for this mount without saving it (a row opened because what it holds
   * became current). A later toggle of the row is saved as usual.
   */
  reveal: (rowId: string) => void
}

/** The rows that start collapsed: a list, or a rule for rows made on the fly (a set's members). */
export type TreeDefaultCollapsed = readonly string[] | ((rowId: string) => boolean)

/** The open rows of one tree: the saved rows and the rows revealed for this mount. */
export interface TreeOpenState {
  designId: string
  rows: TreeOpenRows
  revealed: ReadonlySet<string>
}

const NONE_REVEALED: ReadonlySet<string> = new Set()

function readTreeOpenState(storage: Pick<Storage, 'getItem'>, designId: string): TreeOpenState {
  return { designId, rows: readTreeOpen(storage, designId), revealed: NONE_REVEALED }
}

/**
 * The `TreeOpen` of `view` (the state of this render). Changes build on `latest.current`, not on
 * `view`, so several changes before the next render all land; each is passed to `commit`.
 */
export function treeOpenOf(
  view: TreeOpenState,
  latest: { current: TreeOpenState },
  commit: (state: TreeOpenState) => void,
  defaultCollapsed: TreeDefaultCollapsed,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): TreeOpen {
  const collapsed =
    typeof defaultCollapsed === 'function'
      ? defaultCollapsed
      : (rowId: string) => defaultCollapsed.includes(rowId)
  const openIn = (state: TreeOpenState, rowId: string) =>
    state.revealed.has(rowId) || (state.rows[rowId] ?? !collapsed(rowId))
  const update = (state: TreeOpenState) => {
    latest.current = state
    commit(state)
  }
  // Every row of `changes` set as the user chose, in one update and one write.
  const setRows = (changes: readonly (readonly [string, boolean])[]) => {
    const state = latest.current
    let { rows, revealed } = state
    for (const [rowId, open] of changes) {
      if (openIn({ ...state, rows, revealed }, rowId) === open && !revealed.has(rowId)) continue
      if (revealed.has(rowId)) {
        const rest = new Set(revealed)
        rest.delete(rowId)
        revealed = rest
      }
      rows = setTreeRowOpen(rows, rowId, open, !collapsed(rowId))
    }
    if (rows === state.rows && revealed === state.revealed) return
    update({ designId: state.designId, rows, revealed })
    writeTreeOpen(storage, state.designId, rows)
  }
  const setOpen = (rowId: string, open: boolean) => setRows([[rowId, open]])
  return {
    isOpen: (rowId) => openIn(view, rowId),
    setOpen,
    apply: (change) =>
      setRows([
        ...change.open.map((rowId) => [rowId, true] as const),
        ...change.close.map((rowId) => [rowId, false] as const),
      ]),
    toggle: (rowId) => setOpen(rowId, !openIn(latest.current, rowId)),
    reveal: (rowId) => {
      const state = latest.current
      if (openIn(state, rowId)) return
      update({ ...state, revealed: new Set(state.revealed).add(rowId) })
    },
  }
}

/**
 * The open rows of the sidebar tree of `designId` (a design's id, or `set:<id>` for a set's tree,
 * the same in every app), read from local storage and written back on every change by the user.
 * `defaultCollapsed` names the rows that start collapsed; every other row starts open. Rows
 * revealed are not saved and are forgotten when `designId` changes.
 */
export function useTreeOpen(designId: string, defaultCollapsed: TreeDefaultCollapsed): TreeOpen {
  const [state, setState] = useState(() => readTreeOpenState(browserStorage(), designId))
  // Another design: its own rows, read while rendering so no frame shows the previous design's.
  let view = state
  if (state.designId !== designId) {
    view = readTreeOpenState(browserStorage(), designId)
    setState(view)
  }
  const latest = useRef(view)
  latest.current = view
  // The same object while the open rows are the same: memoized rows compare it.
  return useMemo(
    () => treeOpenOf(view, latest, setState, defaultCollapsed, browserStorage()),
    [view, defaultCollapsed],
  )
}

/**
 * How the Views tree listed floor and ceiling plans before browser organization schemes, one choice
 * for every design: read only for the By level carry-over (`browser-scheme-preference.ts`).
 */
export const PLAN_VIEW_GROUPING_KEY = 'auxx-builder-plan-view-grouping-v1'

/** Floor and ceiling plans flat, or under one sub-header per level. */
type PlanViewGrouping = 'none' | 'level'

export function readPlanViewGrouping(storage: Pick<Storage, 'getItem'>): PlanViewGrouping {
  return readStored(
    storage,
    PLAN_VIEW_GROUPING_KEY,
    (raw) => (raw === 'level' ? 'level' : 'none'),
    () => 'none',
  )
}
