/**
 * The project the shell shows: its tab bar and rail are up, on the project's routes and on a
 * member's plain route (`projectShown`). Not the tab's current project (`document-set.ts`), which a
 * plain document can set quietly: this is what the person sees as "in a project". `ShellFrame`
 * writes it; the apps read it to keep what is outside the project out (the PDF app's tabs, the
 * Recent lists). Kind-neutral and design-free: the PDF chunk imports it.
 */
import { useSyncExternalStore } from 'react'

type Listener = () => void
const listeners = new Set<Listener>()
let shown: string | null = null

/** The id of the project shown, or null. */
export function shownProject(): string | null {
  return shown
}

/** Sets the project shown (null: none); `ShellFrame` only. */
export function setShownProject(id: string | null): void {
  if (id === shown) return
  shown = id
  for (const listener of [...listeners]) listener()
}

export function subscribeShownProject(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The project shown, or null; follows the shell. */
export function useShownProject(): string | null {
  return useSyncExternalStore(subscribeShownProject, shownProject, () => null)
}
