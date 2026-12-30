/**
 * Recent commands: the repeatable actions run last, per app, newest first. Recorded where every
 * action runs (`actionHandlers` in the registry, the PDF app's handlers), kept in memory only (Q3:
 * a reload forgets them, as AutoCAD's last command).
 */

/** How many recent commands an app keeps. */
export const RECENT_COMMANDS_KEPT = 10

type Listener = () => void

const recents = new Map<string, readonly string[]>()
const listeners = new Set<Listener>()

/** Notes that `app` ran action `id`; it moves to the front. */
export function recordRecentCommand(app: string, id: string): void {
  const list = recents.get(app) ?? []
  recents.set(app, [id, ...list.filter((other) => other !== id)].slice(0, RECENT_COMMANDS_KEPT))
  for (const listener of listeners) listener()
}

/** No recents yet: one array, so `useSyncExternalStore` sees a stable snapshot. */
const NONE: readonly string[] = []

/** The action ids `app` ran last, newest first. */
export const recentCommands = (app: string): readonly string[] => recents.get(app) ?? NONE

export function subscribeRecentCommands(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Forgets every app's recent commands (tests). */
export function clearRecentCommands(): void {
  recents.clear()
  for (const listener of listeners) listener()
}

let searchSeed = ''

/**
 * Text the command search opens with next time (⌘/Ctrl K in the box, CL4): set just before the
 * app opens the search, taken once by `CommandPaletteDialog` as it opens.
 */
export function seedCommandSearch(text: string): void {
  searchSeed = text
}

/** The seeded text, cleared (empty when none was seeded). */
export function takeCommandSearchSeed(): string {
  const text = searchSeed
  searchSeed = ''
  return text
}
