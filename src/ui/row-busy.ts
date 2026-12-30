/**
 * Per-row progress for a list whose rows run slow actions (the library dialog's cloud actions:
 * Move to organization, Save a copy to organization, open, download, rename, move, Trash and
 * restore of a cloud document). A running row shows a spinner in place of its action button
 * with the action's words as its label, and only that row's actions are disabled; the other rows
 * stay usable. One action per row at a time: a second start on a running row is ignored.
 */
import { useState, useSyncExternalStore } from 'react'

/** The running rows: row key → what is running ("Moving to Smith Garages…"). */
export type RowBusyMap = ReadonlyMap<string, string>

const EMPTY: RowBusyMap = new Map()

/** The running rows of one list, outside React so it can be tested and shared by its rows. */
export class RowBusyTracker {
  private rows: RowBusyMap = EMPTY
  private readonly listeners = new Set<() => void>()

  /** The running rows now (a new map after every change, so it can be a React snapshot). */
  current = (): RowBusyMap => this.rows

  /** What row `key` is running, or undefined. */
  label(key: string): string | undefined {
    return this.rows.get(key)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Runs `action` for row `key`, shown as `label` while it runs; resolves to the action's answer,
   * or undefined when the row was already running (nothing is started). A thrown error ends the
   * row's progress and is passed on.
   */
  async run<T>(key: string, label: string, action: () => Promise<T>): Promise<T | undefined> {
    if (this.rows.has(key)) return undefined
    this.set(new Map(this.rows).set(key, label))
    try {
      return await action()
    } finally {
      const next = new Map(this.rows)
      next.delete(key)
      this.set(next.size ? next : EMPTY)
    }
  }

  private set(rows: RowBusyMap): void {
    this.rows = rows
    for (const listener of [...this.listeners]) listener()
  }
}

/** A `RowBusyTracker` for the component's lifetime and its running rows. */
export function useRowBusy(): { busy: RowBusyMap; tracker: RowBusyTracker } {
  const [tracker] = useState(() => new RowBusyTracker())
  const busy = useSyncExternalStore(tracker.subscribe, tracker.current, tracker.current)
  return { busy, tracker }
}
