/**
 * The Changes tile's header: the issue dropdown's choice, On page and the search, and the row `]` /
 * `[` last stepped to. Kept for the app session outside the tile, since the clouds on the canvas
 * show the dropdown's choice and `]` / `[` step through the tile's rows with the tile closed too.
 * Not saved.
 */
import { useSyncExternalStore } from 'react'
import { LATEST_CHANGES, type ProjectChangesChoice } from '../compare/project-compare'

export interface ProjectChangesState {
  choice: ProjectChangesChoice
  /** Narrowed to the sheet in view (follows the scroll while on). */
  onPage: boolean
  search: string
  /** The region row `]` / `[` framed last (`ChangeRegionRow.key`), or null. */
  lastKey: string | null
  /** Drawing changes and Markups to check collapsed. */
  collapsed: { drawing: boolean; check: boolean }
}

const INITIAL: ProjectChangesState = Object.freeze({
  choice: LATEST_CHANGES,
  onPage: false,
  search: '',
  lastKey: null,
  collapsed: Object.freeze({ drawing: false, check: false }),
}) as ProjectChangesState

let current = INITIAL
const listeners = new Set<() => void>()

/** The header now. */
const projectChangesState = (): ProjectChangesState => current

/** Changes part of the header. */
export function setProjectChangesState(patch: Partial<ProjectChangesState>): void {
  const next = { ...current, ...patch }
  if (
    Object.keys(patch).every((key) =>
      Object.is(next[key as keyof ProjectChangesState], current[key as keyof ProjectChangesState]),
    )
  )
    return
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The header, re-rendering when it changes. */
export function useProjectChangesState(): ProjectChangesState {
  return useSyncExternalStore(subscribe, projectChangesState, () => INITIAL)
}
