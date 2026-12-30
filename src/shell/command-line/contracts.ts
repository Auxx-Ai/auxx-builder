/**
 * The command line at the cursor: the contract between the action bars, which publish what they
 * show as typeable entries (CL3), and the box, which reads them. React-free; `use-bar-entries.ts`
 * adds the hook.
 */
import type { FieldSourceMarkKind } from '../../ui/field-source-mark-kind'

/** What a bar entry is, for the box's icon and matching. */
export type BarCommandKind =
  | 'switch'
  | 'choice'
  | 'length'
  | 'angle'
  | 'number'
  | 'count'
  | 'slider'
  | 'text'
  | 'button'

/** One row the box can show for an entry and the text typed after its name. */
export interface BarCommandResult {
  /** Stable among the entry's results (an option's value). */
  id: string
  /** What Enter does, after the entry's label: "on, 600 mm", "Exterior face", "press". */
  detail: string
  /** The field refuses the value: its reason; the row shows it and Enter does nothing. */
  invalid?: string
  /** Writes through the bar's own path (its `emit`, the field's `write`, the insertion store). */
  apply: () => void
}

/** One field or button of the action bar on screen, as the box sees it. */
export interface BarCommandEntry {
  /** Stable within its bar (the field key). */
  id: string
  label: string
  /** Short names (CL11), matched like the label. */
  aliases?: readonly string[]
  kind: BarCommandKind
  /** The value now, as the bar shows it ("Exterior face", "600 mm", "on"); absent for buttons. */
  current?: string
  /** Where a field's value comes from: the mark drawn before the value. */
  sourceMark?: { mark: FieldSourceMarkKind | null; count?: number; label: string }
  /**
   * The rows for `rest`, the text typed after the entry's name ('' when only the name was typed:
   * the current value or the options to choose from).
   */
  resolve: (rest: string) => readonly BarCommandResult[]
}

type Listener = () => void

const published: { owner: string; entries: readonly BarCommandEntry[] }[] = []
const listeners = new Set<Listener>()
let snapshot: readonly BarCommandEntry[] = []

const notify = () => {
  snapshot = published.at(-1)?.entries ?? []
  for (const listener of listeners) listener()
}

/**
 * Publishes the entries of the bar `owner` while it is mounted; returns the unpublish. The most
 * recently published owner still mounted is the bar on screen (the innermost step mounts last);
 * publishing again under the same owner replaces its entries in place.
 */
export function publishBarEntries(owner: string, entries: readonly BarCommandEntry[]): () => void {
  const at = published.findIndex((item) => item.owner === owner)
  if (at >= 0) published[at] = { owner, entries }
  else published.push({ owner, entries })
  notify()
  return () => {
    const index = published.findIndex((item) => item.owner === owner)
    if (index >= 0) published.splice(index, 1)
    notify()
  }
}

/** The entries of the bar on screen (stable between changes, for `useSyncExternalStore`). */
export const barEntries = (): readonly BarCommandEntry[] => snapshot

export function subscribeBarEntries(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Short names of anything that may carry them (fields, options) before the types declare them. */
export const aliasesOf = (value: unknown): readonly string[] => {
  const aliases = (value as { aliases?: unknown } | null)?.aliases
  return Array.isArray(aliases) ? (aliases as string[]) : []
}
